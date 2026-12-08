import React, { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { RigidBody } from '@react-three/rapier';
import { CIRCUITS, TEAMS, ThemeMode } from '../game/constants';
import { CircuitData, sampleTrack } from '../game/trackMath';
import { useGameStore } from '../game/store';

function makeAsphaltTextures(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#262930';
  g.fillRect(0, 0, 512, 512);

  // Subtle paver seams + rubbered-in dark racing groove
  g.fillStyle = 'rgba(12,14,18,0.34)';
  g.fillRect(150, 0, 212, 512);
  g.fillStyle = 'rgba(255,255,255,0.04)';
  g.fillRect(255, 0, 2, 512);

  // Realistic coarse aggregate tarmac grain
  for (let i = 0; i < 12000; i++) {
    const v = 30 + Math.floor(Math.random() * 28);
    g.fillStyle = `rgb(${v},${v + 1},${v + 4})`;
    g.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
  }
  // Crisp white FIA track-limit lines
  g.fillStyle = '#e2e8f0';
  g.fillRect(14, 0, 9, 512);
  g.fillRect(489, 0, 9, 512);

  const map = new THREE.CanvasTexture(c);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1, 240);
  map.anisotropy = 8;
  map.colorSpace = THREE.SRGBColorSpace;

  const bump = new THREE.CanvasTexture(c);
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(1, 240);
  return { map, bump };
}

function makeBarrierBoardTexture(circuitName: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 128;
  const g = c.getContext('2d')!;
  const panels = [
    { bg: '#0f172a', fg: '#f8fafc', txt: 'APEX GP' },
    { bg: '#dc2626', fg: '#ffffff', txt: 'FORMULA 2026' },
    { bg: '#111827', fg: '#facc15', txt: 'PIT WALL' },
    { bg: '#1e293b', fg: '#38bdf8', txt: circuitName },
  ];
  panels.forEach((p, i) => {
    const x = i * 256;
    g.fillStyle = p.bg;
    g.fillRect(x, 0, 256, 128);
    g.fillStyle = 'rgba(255,255,255,0.12)';
    g.fillRect(x, 0, 256, 8);
    g.fillStyle = p.fg;
    g.font = 'bold 28px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(p.txt, x + 128, 66);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(42, 1);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeFacadeTexture(isNight: boolean, isMonaco: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const g = c.getContext('2d')!;
  // Warm plaster / stone base + dark ground-floor shopfront
  g.fillStyle = isNight ? '#1e232d' : isMonaco ? '#d9c3a5' : '#cbd2db';
  g.fillRect(0, 0, 256, 512);
  g.fillStyle = isNight ? '#11141b' : '#3a322a';
  g.fillRect(0, 430, 256, 82);
  // Shopfront awning stripe
  g.fillStyle = isMonaco ? '#991b1b' : '#1e3a5f';
  g.fillRect(0, 424, 256, 12);

  for (let r = 0; r < 11; r++) {
    const y = 14 + r * 36;
    // Subtle cornice / balcony ledge
    g.fillStyle = isNight ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.09)';
    g.fillRect(0, y + 24, 256, 4);
    for (let col = 0; col < 5; col++) {
      const x = 14 + col * 48;
      const lit = isNight && ((r * 11 + col * 7) % 6 === 0);
      // Shutters / frames
      g.fillStyle = isNight ? '#141820' : isMonaco ? '#6b4f3a' : '#475569';
      g.fillRect(x - 3, y - 2, 30, 24);
      // Reflective glass pane
      g.fillStyle = lit ? '#fde68a' : (isNight ? '#0a0e16' : '#263547');
      g.fillRect(x, y, 24, 20);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildRibbonGeometry(data: CircuitData, halfW: number, yOff = 0): THREE.BufferGeometry {
  const pts = data.pts;
  const n = pts.length;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const p = pts[i % n];
    const lx = p.x - p.nx * halfW, lz = p.z - p.nz * halfW;
    const rx = p.x + p.nx * halfW, rz = p.z + p.nz * halfW;
    pos.push(lx, p.y + yOff, lz, rx, p.y + yOff, rz);
    const v = i / n;
    uvs.push(0, v, 1, v);
    if (i < n) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, b, c, b, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// Corner-only red/white FIA kerbs (never runs down flat straights!)
function buildCornerKerbsGeometry(data: CircuitData, halfW: number): THREE.BufferGeometry {
  const pts = data.pts;
  const n = pts.length;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  let vtx = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    if (!a.kerb && !b.kerb) continue;
    const isRed = i % 2 === 0;
    const cr = isRed ? 0.84 : 0.94;
    const cg = isRed ? 0.14 : 0.95;
    const cb = isRed ? 0.14 : 0.96;
    for (const side of [-1, 1]) {
      const w0 = halfW + 0.02;
      const w1 = halfW + 1.08;
      pos.push(
        a.x + a.nx * side * w0, a.y + 0.04, a.z + a.nz * side * w0,
        a.x + a.nx * side * w1, a.y + 0.08, a.z + a.nz * side * w1,
        b.x + b.nx * side * w0, b.y + 0.04, b.z + b.nz * side * w0,
        b.x + b.nx * side * w1, b.y + 0.08, b.z + b.nz * side * w1
      );
      for (let k = 0; k < 4; k++) col.push(cr, cg, cb);
      idx.push(vtx, vtx + 1, vtx + 2, vtx + 1, vtx + 3, vtx + 2);
      vtx += 4;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function buildBarrierGeometry(data: CircuitData, side: -1 | 1, offset: number, height = 1.25): THREE.BufferGeometry {
  const pts = data.pts;
  const n = pts.length;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const p = pts[i % n];
    const bx = p.x + p.nx * side * offset;
    const bz = p.z + p.nz * side * offset;
    pos.push(bx, p.y - 0.1, bz, bx, p.y + height, bz);
    const u = side > 0 ? 1 - i / n : i / n;
    uvs.push(u, 0, u, 1);
    if (i < n) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      if (side > 0) idx.push(a, b, c, b, d, c);
      else idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

export const CircuitWorld: React.FC<{ data: CircuitData; theme: ThemeMode }> = ({ data, theme }) => {
  const cfg = CIRCUITS[data.slug];
  const isNight = theme === 'night';
  const isStorm = theme === 'storm';
  const vscActive = useGameStore((s) => s.vscActive);
  const phase = useGameStore((s) => s.phase);
  const ferrisRef = useRef<THREE.Group>(null);
  const crowdRef = useRef<THREE.InstancedMesh>(null);
  const fencePostRef = useRef<THREE.InstancedMesh>(null);

  const asphalt = useMemo(() => makeAsphaltTextures(), []);
  const barrierTex = useMemo(() => makeBarrierBoardTexture(cfg.name), [cfg.name]);
  const facadeTex = useMemo(() => makeFacadeTexture(isNight, data.slug === 'monaco'), [isNight, data.slug]);

  const { roadGeo, kerbGeo, runoffGeo, wallLGeo, wallRGeo } = useMemo(() => {
    const hw = cfg.trackHalfW;
    return {
      roadGeo: buildRibbonGeometry(data, hw, 0.02),
      kerbGeo: buildCornerKerbsGeometry(data, hw),
      runoffGeo: buildRibbonGeometry(data, hw + 3.0, -0.02),
      wallLGeo: buildBarrierGeometry(data, -1, hw + 2.8, 1.3),
      wallRGeo: buildBarrierGeometry(data, 1, hw + 2.8, 1.3),
    };
  }, [data, cfg.trackHalfW]);

  // Pit lane garages along start/finish straight
  const garages = useMemo(() => {
    const list: { x: number; y: number; z: number; rotY: number; team: typeof TEAMS[0] }[] = [];
    for (let i = 0; i < TEAMS.length; i++) {
      const u = ((0.965 + i * 0.0065) % 1 + 1) % 1;
      const p = sampleTrack(data, u);
      const d = cfg.pitSide * (cfg.trackHalfW + 14.5);
      list.push({
        x: p.x + p.nx * d,
        y: p.y,
        z: p.z + p.nz * d,
        rotY: Math.atan2(p.tx, p.tz),
        team: TEAMS[i],
      });
    }
    return list;
  }, [data, cfg.pitSide, cfg.trackHalfW]);

  // FIA Marshal Digital Light Panels + Open-Frame TV Broadcast Towers
  const marshalPanels = useMemo(() => {
    const arr: { x: number; y: number; z: number; rotY: number; tower: boolean }[] = [];
    for (let i = 0; i < 16; i++) {
      const p = sampleTrack(data, i / 16);
      const side = i % 2 === 0 ? 1 : -1;
      const d = side * (cfg.trackHalfW + 3.5);
      arr.push({
        x: p.x + p.nx * d,
        y: p.y,
        z: p.z + p.nz * d,
        rotY: Math.atan2(p.tx, p.tz),
        tower: i % 3 === 0,
      });
    }
    return arr;
  }, [data, cfg.trackHalfW]);

  // Start gantry at u = 0
  const startPose = useMemo(() => {
    const p = sampleTrack(data, 0);
    return { x: p.x, y: p.y, z: p.z, rotY: Math.atan2(p.tx, p.tz) };
  }, [data]);

  // Catch-fence posts (instanced around the track perimeter)
  React.useLayoutEffect(() => {
    const m = fencePostRef.current;
    if (!m) return;
    const dummy = new THREE.Object3D();
    let idx = 0;
    const step = Math.max(1, Math.floor(data.pts.length / 180));
    for (let i = 0; i < data.pts.length && idx < 360; i += step) {
      const p = data.pts[i];
      for (const side of [-1, 1]) {
        if (idx >= 360) break;
        const d = side * (cfg.trackHalfW + 2.95);
        dummy.position.set(p.x + p.nx * d, p.y + 2.1, p.z + p.nz * d);
        dummy.scale.set(0.08, 4.2, 0.08);
        dummy.updateMatrix();
        m.setMatrixAt(idx++, dummy.matrix);
      }
    }
    m.count = idx;
    m.instanceMatrix.needsUpdate = true;
  }, [data, cfg.trackHalfW]);

  // Instanced OpenStreetMap city buildings
  const bldMeshRef = useRef<THREE.InstancedMesh>(null);
  React.useLayoutEffect(() => {
    const m = bldMeshRef.current;
    if (!m) return;
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const palette = isNight
      ? ['#262c38', '#1e242f', '#2b3240', '#232934']
      : data.slug === 'monaco'
        ? ['#e0c9aa', '#d6b394', '#cbbba6', '#c8aa8a']
        : ['#cfd5dc', '#c0c7d0', '#d8dde3', '#b3bac4'];

    data.buildings.forEach((b, i) => {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const [wx, wz] of b.pts) {
        if (wx < minX) minX = wx;
        if (wx > maxX) maxX = wx;
        if (wz < minZ) minZ = wz;
        if (wz > maxZ) maxZ = wz;
      }
      const sx = Math.max(5, Math.min(46, maxX - minX));
      const sz = Math.max(5, Math.min(46, maxZ - minZ));
      dummy.position.set(b.cx, b.h * 0.5 - 0.5, b.cz);
      dummy.scale.set(sx, b.h, sz);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
      color.set(palette[i % palette.length]);
      m.setColorAt(i, color);
    });
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [data, isNight]);

  // Main Grandstand + 3D Spectators strictly seated on concrete tiers
  const standPose = useMemo(() => {
    const p = sampleTrack(data, 0.004);
    const side = -cfg.pitSide;
    const dist = cfg.trackHalfW + 11.4;
    return {
      x: p.x + p.nx * side * dist,
      y: p.y,
      z: p.z + p.nz * side * dist,
      rotY: Math.atan2(p.tx, p.tz),
    };
  }, [data, cfg.pitSide, cfg.trackHalfW]);

  React.useLayoutEffect(() => {
    const m = crowdRef.current;
    if (!m) return;
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    const shirts = ['#e10600', '#ff8000', '#2563eb', '#facc15', '#f8fafc', '#10b981'];
    let idx = 0;
    for (let row = 0; row < 5; row++) {
      for (let seat = 0; seat < 48; seat++) {
        const u = ((0.986 + seat * 0.00075) % 1 + 1) % 1;
        const p = sampleTrack(data, u);
        const side = -cfg.pitSide;
        const dist = cfg.trackHalfW + 8.6 + row * 1.25;
        dummy.position.set(p.x + p.nx * side * dist, p.y + 1.05 + row * 0.62, p.z + p.nz * side * dist);
        dummy.scale.set(0.36, 0.68, 0.36);
        dummy.updateMatrix();
        m.setMatrixAt(idx, dummy.matrix);
        col.set(shirts[idx % shirts.length]);
        m.setColorAt(idx, col);
        idx++;
      }
    }
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [data, cfg.pitSide, cfg.trackHalfW]);

  useFrame((_, dt) => {
    if (ferrisRef.current) ferrisRef.current.rotation.z += dt * 0.16;
  });

  const panelColor = vscActive ? '#facc15' : phase === 'finished' ? '#f8fafc' : phase === 'racing' ? '#22c55e' : '#111827';
  const groundColor = isNight ? cfg.nightGroundColor : cfg.groundColor;

  return (
    <group>
      {/* Ground plane with Rapier fixed floor collider */}
      <RigidBody type="fixed" name="ground">
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[data.centerX, -0.35, data.centerZ]} receiveShadow>
          <planeGeometry args={[3600, 3600]} />
          <meshStandardMaterial color={groundColor} roughness={0.94} metalness={0.02} />
        </mesh>
      </RigidBody>

      {/* Monaco Port Hercule Water & Moored Superyachts */}
      {cfg.hasWater && (
        <group>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[data.centerX + 180, -0.18, data.centerZ + 120]}>
            <planeGeometry args={[1400, 1400]} />
            <meshStandardMaterial color={isNight ? '#071728' : '#15526d'} roughness={0.14} metalness={0.55} />
          </mesh>
          {[0, 1, 2, 3, 4, 5, 6, 7].map((yi) => (
            <group key={yi} position={[data.centerX + 75 + yi * 22, 0.4, data.centerZ + 55 + (yi % 3) * 18]} rotation={[0, 0.4 + yi * 0.15, 0]}>
              <mesh castShadow>
                <boxGeometry args={[4.2, 1.4, 15]} />
                <meshStandardMaterial color="#f8fafc" roughness={0.25} metalness={0.15} />
              </mesh>
              <mesh position={[0, 1.4, -1.2]}>
                <boxGeometry args={[3.2, 1.4, 7.5]} />
                <meshStandardMaterial color="#e2e8f0" roughness={0.25} />
              </mesh>
              <mesh position={[0, 1.5, -1.2]}>
                <boxGeometry args={[3.3, 0.65, 5.2]} />
                <meshStandardMaterial color="#0f172a" roughness={0.1} metalness={0.85} />
              </mesh>
            </group>
          ))}
        </group>
      )}

      {/* 1:1 PBR Asphalt Track Surface with Rapier Trimesh Collider */}
      <RigidBody type="fixed" colliders="trimesh" friction={1.15} restitution={0.02} name="track">
        <mesh geometry={roadGeo} receiveShadow>
          <meshStandardMaterial
            map={asphalt.map}
            bumpMap={asphalt.bump}
            bumpScale={0.035}
            roughness={isStorm ? 0.24 : 0.82}
            metalness={isStorm ? 0.28 : 0.04}
            side={THREE.DoubleSide}
          />
        </mesh>
      </RigidBody>

      {/* Corner-Only Raised Red/White FIA Kerbs */}
      <mesh geometry={kerbGeo} receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.72} side={THREE.DoubleSide} />
      </mesh>

      {/* Dark Asphalt Runoff Apron */}
      <mesh geometry={runoffGeo} receiveShadow>
        <meshStandardMaterial color={isNight ? '#1b1e24' : '#3a3f4a'} roughness={0.9} side={THREE.DoubleSide} />
      </mesh>

      {/* Left & Right Sponsor-Board Track Barriers with REAL Rapier Wall Colliders */}
      <RigidBody type="fixed" colliders="trimesh" restitution={0.35} friction={0.6} name="wall">
        <mesh geometry={wallLGeo} castShadow receiveShadow>
          <meshStandardMaterial map={barrierTex} roughness={0.55} side={THREE.DoubleSide} />
        </mesh>
        <mesh geometry={wallRGeo} castShadow receiveShadow>
          <meshStandardMaterial map={barrierTex} roughness={0.55} side={THREE.DoubleSide} />
        </mesh>
      </RigidBody>

      {/* Instanced Metallic Catch-Fence Posts */}
      <instancedMesh ref={fencePostRef} args={[undefined, undefined, 360]}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#64748b" metalness={0.75} roughness={0.35} />
      </instancedMesh>

      {/* Slim FIA Start/Finish Gantry + 5 Red Start Lights */}
      <group position={[startPose.x, startPose.y, startPose.z]} rotation={[0, startPose.rotY, 0]}>
        <mesh position={[-cfg.trackHalfW - 1.5, 3.6, 0]} castShadow>
          <boxGeometry args={[0.38, 7.2, 0.38]} />
          <meshStandardMaterial color="#1e293b" metalness={0.7} roughness={0.3} />
        </mesh>
        <mesh position={[cfg.trackHalfW + 1.5, 3.6, 0]} castShadow>
          <boxGeometry args={[0.38, 7.2, 0.38]} />
          <meshStandardMaterial color="#1e293b" metalness={0.7} roughness={0.3} />
        </mesh>
        <mesh position={[0, 6.7, 0]} castShadow>
          <boxGeometry args={[cfg.trackHalfW * 2 + 3.4, 0.72, 0.75]} />
          <meshStandardMaterial color="#0f172a" metalness={0.6} roughness={0.35} />
        </mesh>
        {[-2.4, -1.2, 0, 1.2, 2.4].map((lx, i) => (
          <mesh key={i} position={[lx, 6.1, 0.42]}>
            <sphereGeometry args={[0.2, 10, 10]} />
            <meshStandardMaterial color="#e10600" emissive="#e10600" emissiveIntensity={phase === 'countdown' ? 3.2 : 0.15} />
          </mesh>
        ))}
      </group>

      {/* 11 Real-Scale Team Pit Garages with Glass Upper Paddock Decks & Overhead Gantries */}
      {garages.map((g, i) => (
        <group key={i} position={[g.x, g.y, g.z]} rotation={[0, g.rotY, 0]}>
          <mesh position={[0, 3.2, 0]} castShadow receiveShadow>
            <boxGeometry args={[8.2, 6.4, 12.2]} />
            <meshStandardMaterial color="#181c24" roughness={0.68} metalness={0.25} />
          </mesh>
          {/* Upper Paddock Club Glass Windows */}
          <mesh position={[-cfg.pitSide * 4.14, 4.6, 0]}>
            <boxGeometry args={[0.08, 1.7, 11.4]} />
            <meshStandardMaterial color="#0f172a" roughness={0.12} metalness={0.85} />
          </mesh>
          {/* Team Livery Fascia Banner */}
          <mesh position={[-cfg.pitSide * 4.18, 5.95, 0]}>
            <boxGeometry args={[0.16, 0.75, 12.0]} />
            <meshStandardMaterial color={g.team.color} emissive={g.team.color} emissiveIntensity={isNight ? 0.7 : 0.18} />
          </mesh>
          {/* Overhead Air-Hose Gantry Boom */}
          <mesh position={[-cfg.pitSide * 6.8, 4.4, 0]}>
            <boxGeometry args={[5.5, 0.16, 0.28]} />
            <meshStandardMaterial color="#475569" metalness={0.75} roughness={0.3} />
          </mesh>
        </group>
      ))}

      {/* FIA Digital Marshal Panels & Open-Frame Steel TV Camera Towers */}
      {marshalPanels.map((mp, i) => (
        <group key={i} position={[mp.x, mp.y, mp.z]} rotation={[0, mp.rotY, 0]}>
          <mesh position={[0, 1.9, 0]}>
            <boxGeometry args={[0.2, 1.05, 1.35]} />
            <meshStandardMaterial color="#0b0d12" roughness={0.5} />
          </mesh>
          <mesh position={[0, 1.9, 0]}>
            <boxGeometry args={[0.24, 0.84, 1.14]} />
            <meshStandardMaterial color={panelColor} emissive={panelColor} emissiveIntensity={vscActive || phase === 'racing' ? 2.4 : 0.1} />
          </mesh>
          {mp.tower && (
            <group position={[0, 0, 4.2]}>
              {[[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]].map(([lx, lz], k) => (
                <mesh key={k} position={[lx, 4.5, lz]}>
                  <boxGeometry args={[0.12, 9.0, 0.12]} />
                  <meshStandardMaterial color="#334155" metalness={0.75} roughness={0.35} />
                </mesh>
              ))}
              <mesh position={[0, 9.0, 0]}>
                <boxGeometry args={[2.1, 0.2, 2.1]} />
                <meshStandardMaterial color="#1e293b" metalness={0.6} roughness={0.4} />
              </mesh>
              {/* Broadcast Telephoto Camera + Red On-Air Tally Light */}
              <mesh position={[0, 10.1, 0]}>
                <boxGeometry args={[0.35, 0.35, 0.85]} />
                <meshStandardMaterial color="#0f172a" roughness={0.4} />
              </mesh>
              <mesh position={[0, 10.35, 0.3]}>
                <sphereGeometry args={[0.07, 8, 8]} />
                <meshStandardMaterial color="#ef4444" emissive="#ef4444" emissiveIntensity={3.5} />
              </mesh>
            </group>
          )}
        </group>
      ))}

      {/* Instanced OpenStreetMap City Buildings with Multi-Storey Shuttered Facades */}
      {data.buildings.length > 0 && (
        <instancedMesh ref={bldMeshRef} args={[undefined, undefined, data.buildings.length]} castShadow receiveShadow>
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial map={facadeTex} roughness={0.72} metalness={0.14} />
        </instancedMesh>
      )}

      {/* Main Grandstand Concrete Tiers & Canopy Roof */}
      <group position={[standPose.x, standPose.y, standPose.z]} rotation={[0, standPose.rotY, 0]}>
        {[0, 1, 2, 3, 4].map((row) => (
          <mesh key={row} position={[-cfg.pitSide * (-2.6 + row * 1.25), 0.35 + row * 0.62, 0]} castShadow receiveShadow>
            <boxGeometry args={[1.35, 0.7 + row * 1.24, 155]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.85} />
          </mesh>
        ))}
        <mesh position={[0, 7.6, 0]} castShadow>
          <boxGeometry args={[8.5, 0.28, 158]} />
          <meshStandardMaterial color="#dc2626" roughness={0.5} metalness={0.2} />
        </mesh>
      </group>

      {/* Instanced 3D Cheering Grandstand Crowd */}
      <instancedMesh ref={crowdRef} args={[undefined, undefined, 240]}>
        <capsuleGeometry args={[0.35, 0.55, 4, 6]} />
        <meshStandardMaterial roughness={0.8} />
      </instancedMesh>

      {/* Suzuka Landmark Ferris Wheel */}
      {data.slug === 'suzuka' && (
        <group position={[data.centerX + 95, 34, data.centerZ - 85]}>
          <group ref={ferrisRef}>
            <mesh>
              <torusGeometry args={[28, 0.9, 10, 32]} />
              <meshStandardMaterial color="#f8fafc" emissive="#38bdf8" emissiveIntensity={isNight ? 1.2 : 0.1} />
            </mesh>
          </group>
          <mesh position={[0, -18, 0]}>
            <cylinderGeometry args={[0.8, 2.2, 36, 8]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.6} roughness={0.4} />
          </mesh>
        </group>
      )}
    </group>
  );
};
