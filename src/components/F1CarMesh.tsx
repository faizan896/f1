import React, { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { COMPOUND_COLOR, TeamCfg } from '../game/constants';

interface F1CarMeshProps {
  team: TeamCfg;
  compound: 'S' | 'M' | 'H' | 'I';
  steer?: number;
  speed?: number;
  brake?: number;
  drs?: boolean;
  wingDmg?: number;
  isCockpit?: boolean;
  isPlayer?: boolean;
}

// Smooth lofted 2026 F1 monocoque + nose + engine cover from cross-section rings
function createLoftedChassisGeo(): THREE.BufferGeometry {
  // [z, halfWidth, yBottom, yTop, topRoundness]
  const sections: [number, number, number, number][] = [
    [2.68, 0.08, 0.22, 0.28],
    [2.35, 0.17, 0.22, 0.36],
    [1.85, 0.26, 0.20, 0.48],
    [1.25, 0.34, 0.18, 0.58],
    [0.65, 0.37, 0.16, 0.64],
    [0.05, 0.38, 0.16, 0.66],
    [-0.45, 0.36, 0.16, 0.92], // Airbox rise
    [-1.15, 0.28, 0.18, 0.84], // Engine cover taper
    [-1.78, 0.15, 0.22, 0.60], // Coke-bottle rear
    [-2.08, 0.07, 0.26, 0.42],
  ];
  const radial = 12;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let s = 0; s < sections.length; s++) {
    const [z, hw, yb, yt] = sections[s];
    const yc = (yb + yt) * 0.5;
    const hh = (yt - yb) * 0.5;
    for (let r = 0; r <= radial; r++) {
      const a = (r / radial) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      // Superellipse cross-section for sleek aerodynamic curvature
      const x = Math.sign(ca) * Math.pow(Math.abs(ca), 0.72) * hw;
      const y = yc + Math.sign(sa) * Math.pow(Math.abs(sa), 0.78) * hh;
      pos.push(x, y, z);
    }
  }
  const stride = radial + 1;
  for (let s = 0; s < sections.length - 1; s++) {
    for (let r = 0; r < radial; r++) {
      const a = s * stride + r;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// Smooth undercut sidepod geometry (mirrored left/right)
function createSidepodGeo(side: 1 | -1): THREE.BufferGeometry {
  const sections: [number, number, number, number, number][] = [
    // [z, xIn, xOut, yBot, yTop]
    [0.85, 0.30, 0.74, 0.26, 0.58],
    [0.35, 0.32, 0.84, 0.20, 0.62],
    [-0.30, 0.30, 0.80, 0.18, 0.58],
    [-0.95, 0.24, 0.64, 0.20, 0.50],
    [-1.52, 0.16, 0.36, 0.22, 0.38],
  ];
  const radial = 10;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let s = 0; s < sections.length; s++) {
    const [z, xi, xo, yb, yt] = sections[s];
    const xc = ((xi + xo) * 0.5) * side;
    const hw = (xo - xi) * 0.5;
    const yc = (yb + yt) * 0.5;
    const hh = (yt - yb) * 0.5;
    for (let r = 0; r <= radial; r++) {
      const a = (r / radial) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const x = xc + Math.sign(ca) * Math.pow(Math.abs(ca), 0.75) * hw;
      const y = yc + Math.sign(sa) * Math.pow(Math.abs(sa), 0.75) * hh;
      pos.push(x, y, z);
    }
  }
  const stride = radial + 1;
  for (let s = 0; s < sections.length - 1; s++) {
    for (let r = 0; r < radial; r++) {
      const a = s * stride + r;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// Rounded-shoulder Pirelli F1 tyre via LatheGeometry
function createTyreGeo(width: number, radius = 0.355): THREE.BufferGeometry {
  const hw = width * 0.5;
  const pts = [
    new THREE.Vector2(0.18, -hw),
    new THREE.Vector2(radius - 0.04, -hw),
    new THREE.Vector2(radius, -hw + 0.045),
    new THREE.Vector2(radius, hw - 0.045),
    new THREE.Vector2(radius - 0.04, hw),
    new THREE.Vector2(0.18, hw),
  ];
  const geo = new THREE.LatheGeometry(pts, 24);
  geo.rotateZ(Math.PI / 2);
  return geo;
}

// Shared static geometries across all 22 cars (huge performance win!)
const SHARED = (() => {
  const chassis = createLoftedChassisGeo();
  const podL = createSidepodGeo(-1);
  const podR = createSidepodGeo(1);
  const tyreF = createTyreGeo(0.35);
  const tyreR = createTyreGeo(0.43);

  const rwEp = new THREE.Shape();
  rwEp.moveTo(-0.34, -0.36);
  rwEp.lineTo(0.16, -0.36);
  rwEp.quadraticCurveTo(0.34, -0.08, 0.32, 0.42);
  rwEp.lineTo(-0.24, 0.44);
  rwEp.quadraticCurveTo(-0.36, 0.2, -0.34, -0.36);
  const rwEndplate = new THREE.ExtrudeGeometry(rwEp, { depth: 0.032, bevelEnabled: false });
  rwEndplate.rotateY(Math.PI / 2);
  rwEndplate.translate(-0.016, 0, 0);

  const fwEp = new THREE.Shape();
  fwEp.moveTo(-0.26, 0);
  fwEp.lineTo(0.24, 0);
  fwEp.quadraticCurveTo(0.28, 0.12, 0.14, 0.26);
  fwEp.lineTo(-0.24, 0.22);
  fwEp.closePath();
  const fwEndplate = new THREE.ExtrudeGeometry(fwEp, { depth: 0.024, bevelEnabled: false });
  fwEndplate.rotateY(Math.PI / 2);
  fwEndplate.translate(-0.012, -0.1, 0);

  return { chassis, podL, podR, tyreF, tyreR, rwEndplate, fwEndplate };
})();

export const F1CarMesh: React.FC<F1CarMeshProps> = ({
  team,
  compound,
  steer = 0,
  speed = 0,
  brake = 0,
  drs = false,
  wingDmg = 0,
  isCockpit = false,
  isPlayer = false,
}) => {
  const wheelRefs = useRef<(THREE.Group | null)[]>([]);
  const flPivot = useRef<THREE.Group>(null);
  const frPivot = useRef<THREE.Group>(null);
  const helmetRef = useRef<THREE.Group>(null);
  const drsRef = useRef<THREE.Mesh>(null);
  const brakeDiscMat = useRef<THREE.MeshStandardMaterial>(null);

  useFrame((_, dt) => {
    const spin = speed * dt * 2.85;
    for (const w of wheelRefs.current) {
      if (w) w.rotation.x += spin;
    }
    if (flPivot.current) flPivot.current.rotation.y = THREE.MathUtils.lerp(flPivot.current.rotation.y, -steer * 0.42, Math.min(1, dt * 14));
    if (frPivot.current) frPivot.current.rotation.y = THREE.MathUtils.lerp(frPivot.current.rotation.y, -steer * 0.42, Math.min(1, dt * 14));
    if (helmetRef.current) helmetRef.current.rotation.y = THREE.MathUtils.lerp(helmetRef.current.rotation.y, -steer * 0.55, Math.min(1, dt * 10));
    if (drsRef.current) {
      drsRef.current.rotation.x = THREE.MathUtils.lerp(drsRef.current.rotation.x, drs ? -0.36 : 0.22, Math.min(1, dt * 14));
    }
    if (brakeDiscMat.current) {
      const targetEmissive = brake > 0.2 && speed > 18 ? 3.5 : 0.05;
      brakeDiscMat.current.emissiveIntensity = THREE.MathUtils.lerp(brakeDiscMat.current.emissiveIntensity, targetEmissive, Math.min(1, dt * 8));
    }
  });

  const ringCol = COMPOUND_COLOR[compound] || '#ef4444';
  const paintMat = useMemo(
    () => new THREE.MeshPhysicalMaterial({
      color: team.color,
      roughness: 0.24,
      metalness: 0.28,
      clearcoat: 1.0,
      clearcoatRoughness: 0.14,
    }),
    [team.color]
  );
  const accentMat = useMemo(
    () => new THREE.MeshPhysicalMaterial({
      color: team.accent,
      roughness: 0.26,
      metalness: 0.22,
      clearcoat: 0.85,
      clearcoatRoughness: 0.18,
    }),
    [team.accent]
  );

  return (
    <group>
      {/* Carbon Venturi Underfloor + Rear Diffuser Strakes */}
      <mesh position={[0, 0.13, -0.05]} castShadow receiveShadow>
        <boxGeometry args={[1.66, 0.055, 4.15]} />
        <meshStandardMaterial color="#12141a" roughness={0.48} metalness={0.35} />
      </mesh>
      {[-0.45, -0.22, 0, 0.22, 0.45].map((dx, i) => (
        <mesh key={i} position={[dx, 0.19, -2.05]} rotation={[-0.22, 0, 0]}>
          <boxGeometry args={[0.025, 0.14, 0.38]} />
          <meshStandardMaterial color="#0e1015" roughness={0.5} metalness={0.4} />
        </mesh>
      ))}

      {/* Smooth Lofted Clearcoat Monocoque & Tapered Nose */}
      <mesh geometry={SHARED.chassis} material={paintMat} castShadow receiveShadow />

      {/* Smooth Undercut Sidepods */}
      <mesh geometry={SHARED.podL} material={paintMat} castShadow receiveShadow />
      <mesh geometry={SHARED.podR} material={paintMat} castShadow receiveShadow />

      {/* Sidepod Radiator Intakes (dark recessed mouths) */}
      {[-1, 1].map((sx) => (
        <mesh key={sx} position={[sx * 0.54, 0.44, 0.86]}>
          <boxGeometry args={[0.38, 0.24, 0.04]} />
          <meshStandardMaterial color="#07080c" roughness={0.85} />
        </mesh>
      ))}

      {/* Airbox Intake + Shark Fin + T-Cam Pod */}
      <mesh position={[0, 0.82, -0.40]}>
        <boxGeometry args={[0.20, 0.14, 0.05]} />
        <meshStandardMaterial color="#07080c" roughness={0.8} />
      </mesh>
      <mesh position={[0, 0.90, -1.22]} material={accentMat} castShadow>
        <boxGeometry args={[0.032, 0.28, 0.98]} />
      </mesh>
      <mesh position={[0, 1.03, -0.45]}>
        <boxGeometry args={[0.34, 0.04, 0.06]} />
        <meshStandardMaterial color="#facc15" roughness={0.3} />
      </mesh>

      {/* Halo & Turning Driver Helmet (hidden in cockpit camera) */}
      {!isCockpit && (
        <group>
          <mesh position={[0, 0.74, 0.34]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.33, 0.03, 10, 20, Math.PI]} />
            <meshStandardMaterial color="#11141a" roughness={0.32} metalness={0.55} />
          </mesh>
          <mesh position={[0, 0.64, 0.66]} rotation={[0.45, 0, 0]}>
            <cylinderGeometry args={[0.022, 0.025, 0.24, 8]} />
            <meshStandardMaterial color="#11141a" roughness={0.32} metalness={0.55} />
          </mesh>
          <group ref={helmetRef} position={[0, 0.72, 0.14]}>
            <mesh castShadow>
              <sphereGeometry args={[0.19, 16, 14]} />
              <meshPhysicalMaterial color={isPlayer ? '#facc15' : '#f8fafc'} roughness={0.14} metalness={0.3} clearcoat={1} />
            </mesh>
            <mesh position={[0, 0.015, 0.155]}>
              <boxGeometry args={[0.27, 0.075, 0.06]} />
              <meshPhysicalMaterial color="#05070c" roughness={0.08} metalness={0.92} clearcoat={1} />
            </mesh>
          </group>
        </group>
      )}

      {/* Front Wing Group (droops visibly on wall impact damage) */}
      <group position={[0, -wingDmg * 0.07, 0]} rotation={[0, wingDmg * 0.08, wingDmg * 0.22]}>
        <mesh position={[0, 0.15, 2.52]} rotation={[0.07, 0, 0]} castShadow>
          <boxGeometry args={[1.92, 0.04, 0.42]} />
          <meshStandardMaterial color="#12141a" roughness={0.42} metalness={0.35} />
        </mesh>
        <mesh position={[0, 0.22, 2.40]} rotation={[0.16, 0, 0]} material={paintMat} castShadow>
          <boxGeometry args={[1.84, 0.032, 0.22]} />
        </mesh>
        {[-1, 1].map((sx) => (
          <mesh key={sx} geometry={SHARED.fwEndplate} position={[sx * 0.955, 0.23, 2.52]} castShadow>
            <meshStandardMaterial color="#14171f" roughness={0.4} metalness={0.35} />
          </mesh>
        ))}
      </group>

      {/* Sculpted Rear Wing + Active DRS Flap + Actuator Pod + Beam Wing */}
      <group>
        {[-1, 1].map((sx) => (
          <mesh key={sx} geometry={SHARED.rwEndplate} position={[sx * 0.76, 0.84, -2.06]} castShadow>
            <meshStandardMaterial color="#14171f" roughness={0.4} metalness={0.35} />
          </mesh>
        ))}
        <mesh position={[0, 0.94, -2.0]} rotation={[0.16, 0, 0]} material={paintMat} castShadow>
          <boxGeometry args={[1.5, 0.048, 0.36]} />
        </mesh>
        <mesh ref={drsRef} position={[0, 1.09, -2.06]} material={accentMat} castShadow>
          <boxGeometry args={[1.48, 0.038, 0.23]} />
        </mesh>
        <mesh position={[0, 1.15, -2.02]}>
          <boxGeometry args={[0.075, 0.15, 0.25]} />
          <meshStandardMaterial color="#11141a" roughness={0.4} />
        </mesh>
        <mesh position={[0, 0.70, -1.98]}>
          <boxGeometry args={[0.055, 0.54, 0.11]} />
          <meshStandardMaterial color="#11141a" roughness={0.4} />
        </mesh>
        {/* Beam Wing */}
        <mesh position={[0, 0.48, -2.12]} rotation={[0.2, 0, 0]}>
          <boxGeometry args={[1.24, 0.035, 0.20]} />
          <meshStandardMaterial color="#14171f" roughness={0.45} />
        </mesh>
        {/* FIA Rear Rain / ERS Harvest Light */}
        <mesh position={[0, 0.33, -2.17]}>
          <boxGeometry args={[0.08, 0.15, 0.04]} />
          <meshStandardMaterial color="#ef4444" emissive="#ef4444" emissiveIntensity={brake > 0.2 ? 4.2 : 1.1} />
        </mesh>
      </group>

      {/* Carbon Double-Wishbone Suspension Arms + Pushrods */}
      {[-1, 1].map((sx) => (
        <group key={sx}>
          <mesh position={[sx * 0.48, 0.46, 1.76]} rotation={[0, 0, sx * 0.06]}>
            <boxGeometry args={[0.58, 0.025, 0.048]} />
            <meshStandardMaterial color="#11141a" roughness={0.45} />
          </mesh>
          <mesh position={[sx * 0.48, 0.27, 1.82]}>
            <boxGeometry args={[0.58, 0.025, 0.048]} />
            <meshStandardMaterial color="#11141a" roughness={0.45} />
          </mesh>
          <mesh position={[sx * 0.46, 0.39, 1.84]} rotation={[0, 0, -sx * 0.38]}>
            <boxGeometry args={[0.56, 0.022, 0.032]} />
            <meshStandardMaterial color="#11141a" roughness={0.45} />
          </mesh>
          <mesh position={[sx * 0.48, 0.44, -1.62]}>
            <boxGeometry args={[0.54, 0.025, 0.048]} />
            <meshStandardMaterial color="#11141a" roughness={0.45} />
          </mesh>
          <mesh position={[sx * 0.48, 0.26, -1.65]}>
            <boxGeometry args={[0.54, 0.025, 0.048]} />
            <meshStandardMaterial color="#11141a" roughness={0.45} />
          </mesh>
        </group>
      ))}

      {/* 4 Rounded-Shoulder Pirelli Tyres + Wheel Covers + Glowing Brake Discs */}
      {[
        { x: -0.84, z: 1.82, front: true, pivot: flPivot, i: 0 },
        { x: 0.84, z: 1.82, front: true, pivot: frPivot, i: 1 },
        { x: -0.84, z: -1.62, front: false, pivot: null, i: 2 },
        { x: 0.84, z: -1.62, front: false, pivot: null, i: 3 },
      ].map((w) => {
        const sx = Math.sign(w.x);
        const hw = w.front ? 0.176 : 0.216;
        const inner = (
          <group>
            <group ref={(el) => { wheelRefs.current[w.i] = el; }}>
              <mesh geometry={w.front ? SHARED.tyreF : SHARED.tyreR} castShadow>
                <meshStandardMaterial color="#181a20" roughness={0.78} metalness={0.08} />
              </mesh>
              {/* Satin Wheel Cover */}
              <mesh position={[sx * (hw - 0.01), 0, 0]} rotation={[0, 0, Math.PI / 2]}>
                <cylinderGeometry args={[0.20, 0.20, 0.02, 18]} />
                <meshStandardMaterial color="#1e222b" roughness={0.35} metalness={0.65} />
              </mesh>
              {/* Pirelli Compound Sidewall Ring */}
              <mesh position={[sx * (hw + 0.002), 0, 0]} rotation={[0, Math.PI / 2, 0]}>
                <ringGeometry args={[0.22, 0.255, 24]} />
                <meshBasicMaterial color={ringCol} side={THREE.DoubleSide} />
              </mesh>
            </group>
            {/* Glowing Carbon Brake Disc */}
            <mesh position={[-sx * 0.13, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.19, 0.19, 0.04, 14]} />
              <meshStandardMaterial
                ref={w.i === 0 ? brakeDiscMat : undefined}
                color="#334155"
                emissive="#ff4500"
                emissiveIntensity={brake > 0.2 && speed > 18 ? 3.4 : 0.05}
              />
            </mesh>
          </group>
        );
        return w.front ? (
          <group key={w.i} ref={w.pivot} position={[w.x, 0.355, w.z]}>{inner}</group>
        ) : (
          <group key={w.i} position={[w.x, 0.355, w.z]}>{inner}</group>
        );
      })}
    </group>
  );
};
