import * as THREE from 'three';
import { ShaderPass } from 'three/addons/jsm/postprocessing/ShaderPass.js';

// Beyond the foreground the depth buffer cannot resolve the AO kernel.
// Reject far samples before normalizing sub-pixel depth differences.
export function limitOcclusion(pass) {
  const material = pass.gtaoMaterial;
  material.fragmentShader = material.fragmentShader
    .replace('vec3 viewPos = getViewPosition(vUv, depth);', `$&
      if (-viewPos.z > 95.) discard;`)
    .replace('ao = pow(ao, scale);', `$&
      ao = mix(ao, 1., smoothstep(50., 95., -viewPos.z));`);
}

// Work on display-referred pixels so that a tiny specular highlight doesn't
// smear across the car. The HUD is rendered separately at native resolution.
export function cameraFinish() {
  return new ShaderPass({
    uniforms: { tDiffuse: { value: null }, velocity: { value: 0 } },
    vertexShader: `
      varying vec2 coord;
      void main() {
        coord = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform sampler2D tDiffuse;
      uniform float velocity;
      varying vec2 coord;
      float luma(vec3 c) { return dot(c, vec3(.299, .587, .114)); }
      void main() {
        vec2 px = 1. / vec2(textureSize(tDiffuse, 0));
        vec3 c = texture2D(tDiffuse, coord).rgb;
        float l = luma(c);
        float a = luma(texture2D(tDiffuse, coord + px * vec2(-1.,1.)).rgb);
        float b = luma(texture2D(tDiffuse, coord + px).rgb);
        float d = luma(texture2D(tDiffuse, coord - px).rgb);
        float e = luma(texture2D(tDiffuse, coord + px * vec2(1.,-1.)).rgb);
        float lo = min(l, min(min(a,b), min(d,e)));
        float hi = max(l, max(max(a,b), max(d,e)));
        if (hi - lo > max(.046, hi * .12)) {
          vec2 edge = vec2(d+e-a-b, a+d-b-e);
          vec2 dir = px * clamp(edge / (min(abs(edge.x),abs(edge.y)) + .03 + .04*hi), -6., 6.);
          vec3 inner = .5 * (texture2D(tDiffuse, coord - dir/6.).rgb + texture2D(tDiffuse, coord + dir/6.).rgb);
          vec3 outer = .5 * inner + .25 * (texture2D(tDiffuse, coord - dir*.5).rgb + texture2D(tDiffuse, coord + dir*.5).rgb);
          c = mix(c, luma(outer) < lo || luma(outer) > hi ? inner : outer, .83);
        }
        vec2 r = coord - vec2(.5,.54);
        float rim = smoothstep(.21, .63, length(r));
        if (velocity * rim > .02) {
          vec2 stepUV = r * velocity * rim * .008;
          c = .4*c + .15*(texture2D(tDiffuse,coord-stepUV).rgb + texture2D(tDiffuse,coord+stepUV).rgb
                        + texture2D(tDiffuse,coord-2.*stepUV).rgb + texture2D(tDiffuse,coord+2.*stepUV).rgb);
        }
        c = mix(vec3(luma(c)), c, .94);
        c = c * (1. - rim*.14) + vec3(.006,.009,.015) * (1.-luma(c));
        gl_FragColor = vec4(c, 1.);
      }`
  });
}

// One local reflection plane, faded out on the raised Suzuka crossing.
// The reflected camera clips at the road, not at its own near plane.
export function wetRoad() {
  const mirror = new THREE.PerspectiveCamera();
  const target = new THREE.WebGLRenderTarget(768, 432, { type: THREE.HalfFloatType });
  const projection = new THREE.Matrix4();
  const plane = new THREE.Plane(), clip = new THREE.Vector4(), corner = new THREE.Vector4();
  const along = new THREE.Vector3(), up = new THREE.Vector3();
  const height = { value: 0 };

  function bind(material) {
    material.onBeforeCompile = (shader) => {
      shader.uniforms.reflectedScene = { value: target.texture };
      shader.uniforms.mirrorMatrix = { value: projection };
      shader.uniforms.roadHeight = height;
      shader.vertexShader = `varying vec3 roadPos;\n` + shader.vertexShader.replace(
        '#include <project_vertex>', `#include <project_vertex>
          roadPos = (modelMatrix * vec4(transformed,1.)).xyz;`);
      shader.fragmentShader = `
        varying vec3 roadPos;
        uniform sampler2D reflectedScene;
        uniform mat4 mirrorMatrix;
        uniform float roadHeight;
      ` + shader.fragmentShader.replace('#include <opaque_fragment>', `
        vec4 q = mirrorMatrix * vec4(roadPos, 1.);
        vec2 st = q.xy / max(q.w, .01) * .5 + .5;
        float edge = max(abs(st.x-.5),abs(st.y-.5));
        float amount = (1.-smoothstep(.46,.5,edge)) * (1.-smoothstep(.03,.32,abs(roadPos.y-roadHeight)));
        vec2 grit = texture2D(normalMap,vNormalMapUv).rg - .5;
        float pool = smoothstep(.32,.68,texture2D(normalMap, vNormalMapUv*.29).g);
        st += grit * vec2(.045,.15) * (1.-pool*.75);
        vec2 ripple = vec2(.0008,.006) * (1.-pool*.8);
        vec3 reflection = texture2D(reflectedScene,st).rgb * .5 +
          .25*(texture2D(reflectedScene,st+ripple).rgb+texture2D(reflectedScene,st-ripple).rgb);
        float grazing = pow(1.-clamp(abs(cameraPosition.y-roadPos.y) / max(length(vViewPosition),.1),0.,1.), 4.);
        outgoingLight = mix(outgoingLight, reflection, amount*(.035+.52*grazing)*(.44+.56*pool));
        #include <opaque_fragment>`);
    };
  }
  function render(renderer, scene, camera, road, y) {
    height.value = y;
    mirror.position.copy(camera.position);
    mirror.position.y = 2*y - camera.position.y;
    camera.getWorldDirection(along);
    along.y *= -1;
    up.set(0,1,0).applyQuaternion(camera.quaternion);
    up.y *= -1;
    mirror.up.copy(up);
    mirror.lookAt(along.add(mirror.position));
    mirror.updateMatrixWorld();
    mirror.projectionMatrix.copy(camera.projectionMatrix);
    plane.setComponents(0,1,0,-y-.025).applyMatrix4(mirror.matrixWorldInverse);
    clip.set(...plane.normal.toArray(), plane.constant);
    corner.set(Math.sign(clip.x),Math.sign(clip.y),1,1).applyMatrix4(camera.projectionMatrixInverse);
    clip.multiplyScalar(2 / clip.dot(corner));
    const p = mirror.projectionMatrix.elements;
    p[2] = clip.x; p[6] = clip.y; p[10] = clip.z + 1; p[14] = clip.w;
    mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
    projection.multiplyMatrices(mirror.projectionMatrix,mirror.matrixWorldInverse);
    const previous = renderer.getRenderTarget(), shadows = renderer.shadowMap.autoUpdate;
    road.visible = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(target);
    try {
      renderer.render(scene,mirror);
    } finally {
      renderer.setRenderTarget(previous);
      renderer.shadowMap.autoUpdate = shadows;
      road.visible = true;
    }
  }
  return { bind, render };
}
