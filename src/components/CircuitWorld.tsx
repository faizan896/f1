import React, { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { RigidBody } from '@react-three/rapier';
import { CIRCUITS, TEAMS, ThemeMode } from '../game/constants';
import { CircuitData, sampleTrack } from '../game/trackMath';
import { useGameStore } from '../game/store';

function makeAsphaltTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#2d3138';
  g.fillRect(0, 0, 512, 512);
  // Subtle aggregate grain + racing-line rubber + faint lane seams
  for (let i = 0; i < 6000; i++) {
    const v = 36 + Math.floor(Math.random() * 26);
    g.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    g.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
  }
  g.fillStyle = 'rgba(15,17,22,0.28)';
  g.fillRect(140, 0, 232, 512);
  // Crisp white FIA track-limit lines
  g.fillStyle = '#e5e7eb';
  g.fillRect(14, 0, 10, 512);
  g.fillRect(488, 0, 10, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 220);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeKerbTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const g = c.getContext('2d')!;
  for (let i = 0; i < 8; i++) {
    g.fillStyle = i % 2 === 0 ? '#dc2626' : '#f8fafc';
    g.fillRect(0, i * 32, 64, 32);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 90);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeFacadeTexture(isNight: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = isNight ? '#272c36' : '#d8cfc0';
  g.fillRect(0, 0, 256, 256);
  for (let r = 0; r < 8; r++) {
    for (let col = 0; col < 6; col++) {
      const lit = isNight && ((r * 7 + col * 13) % 5 === 0);
      g.fillStyle = lit ? '#fde68a' : (isNight ? '#11151d' : '#2d3748');
      g.fillRect(10 + col * 40, 8 + r * 30, 22, 18);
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

function buildBarrierGeometry(data: CircuitData, side: -1 | 1, offset: number, height = 1.25): THREE.BufferGeometry {
  const pts = data.pts;
  const n = pts.length;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const p = pts[i % n];
    const bx = p.x + p.nx * side * offset;
    const bz = p.z + p.nz * side * offset;
    pos.push(bx, p.y - 0.1, bz, bx, p.y + height, bz);
    if (i < n) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      if (side > 0) idx.push(a, b, c, b, d, c);
      else idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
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

  const asphaltTex = useMemo(() => makeAsphaltTexture(), []);
  const kerbTex = useMemo(() => makeKerbTexture(), []);
  const facadeTex = useMemo(() => makeFacadeTexture(isNight), [isNight]);

  const { roadGeo, kerbLGeo, kerbRGeo, wallLGeo, wallRGeo } = useMemo(() => {
    const hw = cfg.trackHalfW;
    return {
      roadGeo: buildRibbonGeometry(data, hw, 0.02),
      kerbLGeo: buildRibbonGeometry(data, hw + 1.15, 0.005),
      kerbRGeo: buildRibbonGeometry(data, hw + 2.6, -0.02),
      wallLGeo: buildBarrierGeometry(data, -1, hw + 2.8, 1.35),
      wallRGeo: buildBarrierGeometry(data, 1, hw + 2.8, 1.35),
    };
  }, [data, cfg.trackHalfW]);

  // Pit lane garages along the start/finish straight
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

  // FIA Marshal Digital Light Panels around the track
  const marshalPanels = useMemo(() => {
    const arr: { x: number; y: number; z: number; rotY: number }[] = [];
    for (let i = 0; i < 16; i++) {
      const p = sampleTrack(data, i / 16);
      const side = i % 2 === 0 ? 1 : -1;
      const d = side * (cfg.trackHalfW + 3.4);
      arr.push({
        x: p.x + p.nx * d,
        y: p.y + 1.9,
        z: p.z + p.nz * d,
        rotY: Math.atan2(p.tx, p.tz),
      });
    }
    return arr;
  }, [data, cfg.trackHalfW]);

  // Start gantry position at u = 0
  const startPose = useMemo(() => {
    const p = sampleTrack(data, 0);
    return { x: p.x, y: p.y, z: p.z, rotY: Math.atan2(p.tx, p.tz) };
  }, [data]);

  // Instanced OSM city buildings (1 draw call for all 750 real buildings!)
  const bldMeshRef = useRef<THREE.InstancedMesh>(null);
  React.useLayoutEffect(() => {
    const m = bldMeshRef.current;
    if (!m) return;
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const palette = isNight
      ? ['#2c3340', '#232934', '#313946', '#28303d']
      : data.slug === 'monaco'
        ? ['#e6d5bc', '#dfbfa3', '#d4c8b8', '#cbb89d']
        : ['#d4d8dd', '#c7ccd4', '#dde1e6', '#b8bec7'];

    data.buildings.forEach((b, i) => {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const [wx, wz] of b.pts) {
        if (wx < minX) minX = wx;
        if (wx > maxX) maxX = wx;
        if (wz < minZ) minZ = wz;
        if (wz > maxZ) maxZ = wz;
      }
      const sx = Math.max(5, Math.min(48, maxX - minX));
      const sz = Math.max(5, Math.min(48, maxZ - minZ));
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

  // Main Grandstand structure directly under the 3D crowd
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

  // 3D Instanced Cheering Grandstand Spectators seated on the concrete tiers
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
        dummy.scale.set(0.38, 0.72, 0.38);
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
          <meshStandardMaterial color={groundColor} roughness={0.92} metalness={0.02} />
        </mesh>
      </RigidBody>

      {/* Monaco Port Hercule Mediterranean Water */}
      {cfg.hasWater && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[data.centerX + 180, -0.18, data.centerZ + 120]}>
          <planeGeometry args={[1400, 1400]} />
          <meshStandardMaterial color={isNight ? '#0a1f36' : '#1a5f7a'} roughness={0.18} metalness={0.45} />
        </mesh>
      )}

      {/* 1:1 Asphalt Track Ribbon with Rapier Trimesh Collider */}
      <RigidBody type="fixed" colliders="trimesh" friction={1.15} restitution={0.02} name="track">
        <mesh geometry={roadGeo} receiveShadow>
          <meshStandardMaterial
            map={asphaltTex}
            roughness={isStorm ? 0.28 : 0.78}
            metalness={isStorm ? 0.25 : 0.05}
            side={THREE.DoubleSide}
          />
        </mesh>
      </RigidBody>

      {/* Red/White FIA Kerbs & Runoff Apron */}
      <mesh geometry={kerbLGeo} receiveShadow>
        <meshStandardMaterial map={kerbTex} roughness={0.72} side={THREE.DoubleSide} />
      </mesh>
      <mesh geometry={kerbRGeo} receiveShadow>
        <meshStandardMaterial color={isNight ? '#22262e' : '#64748b'} roughness={0.88} side={THREE.DoubleSide} />
      </mesh>

      {/* Left & Right Track Barriers with REAL Rapier Wall Colliders */}
      <RigidBody type="fixed" colliders="trimesh" restitution={0.35} friction={0.6} name="wall">
        <mesh geometry={wallLGeo} castShadow receiveShadow>
          <meshStandardMaterial color="#e2e8f0" roughness={0.55} side={THREE.DoubleSide} />
        </mesh>
        <mesh geometry={wallRGeo} castShadow receiveShadow>
          <meshStandardMaterial color="#e2e8f0" roughness={0.55} side={THREE.DoubleSide} />
        </mesh>
      </RigidBody>

      {/* Start/Finish Gantry + 5 Red Start Lights */}
      <group position={[startPose.x, startPose.y, startPose.z]} rotation={[0, startPose.rotY, 0]}>
        <mesh position={[-cfg.trackHalfW - 1.5, 3.6, 0]} castShadow>
          <boxGeometry args={[0.45, 7.2, 0.45]} />
          <meshStandardMaterial color="#1e293b" metalness={0.6} roughness={0.35} />
        </mesh>
        <mesh position={[cfg.trackHalfW + 1.5, 3.6, 0]} castShadow>
          <boxGeometry args={[0.45, 7.2, 0.45]} />
          <meshStandardMaterial color="#1e293b" metalness={0.6} roughness={0.35} />
        </mesh>
        <mesh position={[0, 6.8, 0]} castShadow>
          <boxGeometry args={[cfg.trackHalfW * 2 + 3.4, 1.0, 0.9]} />
          <meshStandardMaterial color="#0f172a" metalness={0.5} roughness={0.4} />
        </mesh>
        {[-2.4, -1.2, 0, 1.2, 2.4].map((lx, i) => (
          <mesh key={i} position={[lx, 6.1, 0.5]}>
            <sphereGeometry args={[0.22, 10, 10]} />
            <meshStandardMaterial color="#e10600" emissive="#e10600" emissiveIntensity={phase === 'countdown' ? 3.0 : 0.15} />
          </mesh>
        ))}
      </group>

      {/* 11 Real-Scale Team Pit Garages + Overhead Air-Hose Gantries */}
      {garages.map((g, i) => (
        <group key={i} position={[g.x, g.y, g.z]} rotation={[0, g.rotY, 0]}>
          <mesh position={[0, 3.2, 0]} castShadow receiveShadow>
            <boxGeometry args={[8.2, 6.4, 12.2]} />
            <meshStandardMaterial color="#181c24" roughness={0.7} metalness={0.2} />
          </mesh>
          {/* Team livery fascia banner */}
          <mesh position={[-cfg.pitSide * 4.18, 5.4, 0]}>
            <boxGeometry args={[0.15, 1.05, 12.0]} />
            <meshStandardMaterial color={g.team.color} emissive={g.team.color} emissiveIntensity={isNight ? 0.6 : 0.15} />
          </mesh>
          {/* Overhead pit-box gantry boom */}
          <mesh position={[-cfg.pitSide * 6.8, 4.4, 0]}>
            <boxGeometry args={[5.5, 0.18, 0.3]} />
            <meshStandardMaterial color="#334155" metalness={0.7} roughness={0.3} />
          </mesh>
        </group>
      ))}

      {/* FIA Digital Marshal Panels */}
      {marshalPanels.map((mp, i) => (
        <group key={i} position={[mp.x, mp.y, mp.z]} rotation={[0, mp.rotY, 0]}>
          <mesh>
            <boxGeometry args={[0.2, 1.1, 1.4]} />
            <meshStandardMaterial color="#0b0d12" roughness={0.5} />
          </mesh>
          <mesh position={[0, 0, 0]}>
            <boxGeometry args={[0.24, 0.88, 1.18]} />
            <meshStandardMaterial color={panelColor} emissive={panelColor} emissiveIntensity={vscActive || phase === 'racing' ? 2.4 : 0.1} />
          </mesh>
        </group>
      ))}

      {/* Instanced OpenStreetMap City Buildings */}
      {data.buildings.length > 0 && (
        <instancedMesh ref={bldMeshRef} args={[undefined, undefined, data.buildings.length]} castShadow receiveShadow>
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial map={facadeTex} roughness={0.72} metalness={0.12} />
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
