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
  const wheelRefs = useRef<(THREE.Mesh | null)[]>([]);
  const flPivot = useRef<THREE.Group>(null);
  const frPivot = useRef<THREE.Group>(null);
  const helmetRef = useRef<THREE.Group>(null);
  const drsRef = useRef<THREE.Mesh>(null);
  const brakeDiscMat = useRef<THREE.MeshStandardMaterial>(null);

  // Sculpted curved rear-wing endplate geometry
  const rwEndplateGeo = useMemo(() => {
    const s = new THREE.Shape();
    s.moveTo(-0.34, -0.36);
    s.lineTo(0.16, -0.36);
    s.quadraticCurveTo(0.34, -0.08, 0.32, 0.42);
    s.lineTo(-0.24, 0.44);
    s.quadraticCurveTo(-0.36, 0.2, -0.34, -0.36);
    const geo = new THREE.ExtrudeGeometry(s, { depth: 0.032, bevelEnabled: false });
    geo.rotateY(Math.PI / 2);
    geo.translate(-0.016, 0, 0);
    return geo;
  }, []);

  // Sculpted curved front-wing endplate geometry
  const fwEndplateGeo = useMemo(() => {
    const s = new THREE.Shape();
    s.moveTo(-0.26, 0);
    s.lineTo(0.24, 0);
    s.quadraticCurveTo(0.28, 0.12, 0.14, 0.26);
    s.lineTo(-0.24, 0.22);
    s.closePath();
    const geo = new THREE.ExtrudeGeometry(s, { depth: 0.024, bevelEnabled: false });
    geo.rotateY(Math.PI / 2);
    geo.translate(-0.012, -0.1, 0);
    return geo;
  }, []);

  useFrame((_, dt) => {
    const spin = speed * dt * 2.9;
    for (const w of wheelRefs.current) {
      if (w) w.rotation.x += spin;
    }
    if (flPivot.current) flPivot.current.rotation.y = THREE.MathUtils.lerp(flPivot.current.rotation.y, -steer * 0.42, Math.min(1, dt * 14));
    if (frPivot.current) frPivot.current.rotation.y = THREE.MathUtils.lerp(frPivot.current.rotation.y, -steer * 0.42, Math.min(1, dt * 14));
    if (helmetRef.current) helmetRef.current.rotation.y = THREE.MathUtils.lerp(helmetRef.current.rotation.y, -steer * 0.55, Math.min(1, dt * 10));
    if (drsRef.current) {
      const targetRot = drs ? -0.38 : 0.22;
      drsRef.current.rotation.x = THREE.MathUtils.lerp(drsRef.current.rotation.x, targetRot, Math.min(1, dt * 14));
    }
    if (brakeDiscMat.current) {
      const targetEmissive = brake > 0.2 && speed > 18 ? 3.2 : 0.05;
      brakeDiscMat.current.emissiveIntensity = THREE.MathUtils.lerp(brakeDiscMat.current.emissiveIntensity, targetEmissive, Math.min(1, dt * 8));
    }
  });

  const ringCol = COMPOUND_COLOR[compound] || '#ef4444';

  return (
    <group>
      {/* Carbon Underfloor & Diffuser */}
      <mesh position={[0, 0.14, 0.05]} castShadow receiveShadow>
        <boxGeometry args={[1.68, 0.07, 4.15]} />
        <meshStandardMaterial color="#111419" roughness={0.55} metalness={0.35} />
      </mesh>
      {/* Main Monocoque Chassis & Nose Cone */}
      <mesh position={[0, 0.42, 0.1]} castShadow>
        <boxGeometry args={[0.72, 0.44, 3.25]} />
        <meshStandardMaterial color={team.color} roughness={0.28} metalness={0.35} />
      </mesh>
      <mesh position={[0, 0.34, 2.08]} rotation={[0.14, 0, 0]} castShadow>
        <boxGeometry args={[0.38, 0.22, 1.15]} />
        <meshStandardMaterial color={team.tip} roughness={0.28} metalness={0.35} />
      </mesh>
      {/* Sculpted Sidepods */}
      {[-1, 1].map((sx) => (
        <group key={sx}>
          <mesh position={[sx * 0.56, 0.4, -0.22]} castShadow>
            <boxGeometry args={[0.48, 0.38, 2.05]} />
            <meshStandardMaterial color={team.color} roughness={0.26} metalness={0.35} />
          </mesh>
          <mesh position={[sx * 0.58, 0.24, -0.22]}>
            <boxGeometry args={[0.44, 0.12, 2.1]} />
            <meshStandardMaterial color={team.low} roughness={0.4} metalness={0.25} />
          </mesh>
          {/* Sidepod accent stripe */}
          <mesh position={[sx * 0.81, 0.44, -0.22]}>
            <boxGeometry args={[0.02, 0.08, 1.85]} />
            <meshStandardMaterial color={team.accent} roughness={0.3} />
          </mesh>
        </group>
      ))}
      {/* Airbox & Shark Fin Engine Cover */}
      <mesh position={[0, 0.78, -0.68]} castShadow>
        <boxGeometry args={[0.34, 0.44, 1.55]} />
        <meshStandardMaterial color={team.color} roughness={0.28} metalness={0.35} />
      </mesh>
      <mesh position={[0, 0.96, -1.25]}>
        <boxGeometry args={[0.04, 0.26, 0.95]} />
        <meshStandardMaterial color={team.accent} roughness={0.35} />
      </mesh>

      {/* Halo & Turning Driver Helmet (hidden in cockpit camera) */}
      {!isCockpit && (
        <group>
          <mesh position={[0, 0.82, 0.32]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.34, 0.032, 8, 18, Math.PI]} />
            <meshStandardMaterial color="#111419" roughness={0.35} metalness={0.5} />
          </mesh>
          <group ref={helmetRef} position={[0, 0.78, 0.12]}>
            <mesh castShadow>
              <sphereGeometry args={[0.2, 14, 12]} />
              <meshStandardMaterial color={isPlayer ? '#facc15' : '#f8fafc'} roughness={0.18} metalness={0.35} />
            </mesh>
            <mesh position={[0, 0.02, 0.17]}>
              <boxGeometry args={[0.28, 0.075, 0.05]} />
              <meshStandardMaterial color="#05070c" roughness={0.1} metalness={0.9} />
            </mesh>
          </group>
        </group>
      )}

      {/* Front Wing Group (droops visibly on crash damage!) */}
      <group
        position={[0, -wingDmg * 0.07, 0]}
        rotation={[0, wingDmg * 0.08, wingDmg * 0.22]}
      >
        <mesh position={[0, 0.16, 2.52]} rotation={[0.08, 0, 0]} castShadow>
          <boxGeometry args={[1.92, 0.045, 0.44]} />
          <meshStandardMaterial color="#14171f" roughness={0.45} metalness={0.3} />
        </mesh>
        <mesh position={[0, 0.23, 2.42]} rotation={[0.18, 0, 0]} castShadow>
          <boxGeometry args={[1.86, 0.035, 0.24]} />
          <meshStandardMaterial color={team.color} roughness={0.3} metalness={0.35} />
        </mesh>
        {[-1, 1].map((sx) => (
          <mesh key={sx} geometry={fwEndplateGeo} position={[sx * 0.955, 0.24, 2.52]} castShadow>
            <meshStandardMaterial color="#14171f" roughness={0.45} metalness={0.3} />
          </mesh>
        ))}
      </group>

      {/* Sculpted Rear Wing + Active DRS Flap + Actuator Pod + Beam Wing */}
      <group>
        {[-1, 1].map((sx) => (
          <mesh key={sx} geometry={rwEndplateGeo} position={[sx * 0.76, 0.84, -2.06]} castShadow>
            <meshStandardMaterial color="#14171f" roughness={0.45} metalness={0.3} />
          </mesh>
        ))}
        <mesh position={[0, 0.94, -2.0]} rotation={[0.16, 0, 0]} castShadow>
          <boxGeometry args={[1.5, 0.05, 0.36]} />
          <meshStandardMaterial color={team.color} roughness={0.28} metalness={0.35} />
        </mesh>
        <mesh ref={drsRef} position={[0, 1.09, -2.06]} castShadow>
          <boxGeometry args={[1.48, 0.04, 0.24]} />
          <meshStandardMaterial color={team.accent} roughness={0.3} metalness={0.35} />
        </mesh>
        {/* DRS Actuator Pod & Swan-Neck Pylon */}
        <mesh position={[0, 1.15, -2.02]}>
          <boxGeometry args={[0.08, 0.16, 0.26]} />
          <meshStandardMaterial color="#111419" roughness={0.45} />
        </mesh>
        <mesh position={[0, 0.72, -1.98]}>
          <boxGeometry args={[0.06, 0.52, 0.12]} />
          <meshStandardMaterial color="#111419" roughness={0.45} />
        </mesh>
        {/* Rear Rain Light */}
        <mesh position={[0, 0.34, -2.18]}>
          <boxGeometry args={[0.09, 0.16, 0.04]} />
          <meshStandardMaterial color="#ef4444" emissive="#ef4444" emissiveIntensity={brake > 0.2 ? 4.0 : 0.8} />
        </mesh>
      </group>

      {/* Double-Wishbone Suspension Arms */}
      {[-1, 1].map((sx) => (
        <group key={sx}>
          <mesh position={[sx * 0.48, 0.44, 1.78]} rotation={[0, 0, sx * 0.06]}>
            <boxGeometry args={[0.56, 0.028, 0.05]} />
            <meshStandardMaterial color="#111419" roughness={0.5} />
          </mesh>
          <mesh position={[sx * 0.48, 0.28, 1.82]}>
            <boxGeometry args={[0.56, 0.028, 0.05]} />
            <meshStandardMaterial color="#111419" roughness={0.5} />
          </mesh>
          <mesh position={[sx * 0.48, 0.44, -1.62]}>
            <boxGeometry args={[0.52, 0.028, 0.05]} />
            <meshStandardMaterial color="#111419" roughness={0.5} />
          </mesh>
        </group>
      ))}

      {/* 4 Wheels with Pirelli Compound Sidewall Rings & Glowing Brake Discs */}
      {[
        { x: -0.84, z: 1.82, front: true, pivot: flPivot, i: 0 },
        { x: 0.84, z: 1.82, front: true, pivot: frPivot, i: 1 },
        { x: -0.84, z: -1.62, front: false, pivot: null, i: 2 },
        { x: 0.84, z: -1.62, front: false, pivot: null, i: 3 },
      ].map((w) => {
        const inner = (
          <group>
            <mesh
              ref={(el) => { wheelRefs.current[w.i] = el; }}
              rotation={[0, 0, Math.PI / 2]}
              castShadow
            >
              <cylinderGeometry args={[0.35, 0.35, w.front ? 0.34 : 0.42, 20]} />
              <meshStandardMaterial color="#16181e" roughness={0.82} metalness={0.08} />
            </mesh>
            {/* Pirelli compound sidewall ring */}
            <mesh position={[Math.sign(w.x) * (w.front ? 0.175 : 0.215), 0, 0]} rotation={[0, Math.PI / 2, 0]}>
              <ringGeometry args={[0.21, 0.25, 20]} />
              <meshBasicMaterial color={ringCol} side={THREE.DoubleSide} />
            </mesh>
            {/* Glowing Carbon Brake Disc */}
            <mesh position={[-Math.sign(w.x) * 0.14, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.19, 0.19, 0.04, 14]} />
              <meshStandardMaterial
                ref={w.i === 0 ? brakeDiscMat : undefined}
                color="#475569"
                emissive="#ff4500"
                emissiveIntensity={brake > 0.2 && speed > 18 ? 3.0 : 0.05}
              />
            </mesh>
          </group>
        );
        return w.front ? (
          <group key={w.i} ref={w.pivot} position={[w.x, 0.35, w.z]}>{inner}</group>
        ) : (
          <group key={w.i} position={[w.x, 0.35, w.z]}>{inner}</group>
        );
      })}
    </group>
  );
};
