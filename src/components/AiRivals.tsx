import React, { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { CuboidCollider, RapierRigidBody, RigidBody } from '@react-three/rapier';
import { AI_DRIVERS, CIRCUITS, TEAMS } from '../game/constants';
import { CircuitData, profileSpeed, sampleTrack } from '../game/trackMath';
import { useGameStore } from '../game/store';
import { F1CarMesh } from './F1CarMesh';

interface AiRivalsProps {
  data: CircuitData;
  aiProgressRef: React.MutableRefObject<{ code: string; color: string; totalProgress: number; u: number }[]>;
}

export const AiRivals: React.FC<AiRivalsProps> = ({ data, aiProgressRef }) => {
  const quali = useGameStore((s) => s.quali);
  const gridSlot = useGameStore((s) => s.gridSlot);
  const resetCounter = useGameStore((s) => s.resetCounter);
  const cfg = CIRCUITS[data.slug];

  const rivals = useMemo(() => {
    const list: {
      code: string;
      team: typeof TEAMS[0];
      pace: number;
      startU: number;
      lane: number;
      compound: 'S' | 'M' | 'H' | 'I';
    }[] = [];
    let aiIdx = 0;
    for (let slot = 0; slot < 22; slot++) {
      if (slot === gridSlot) continue;
      const d = AI_DRIVERS[aiIdx % AI_DRIVERS.length];
      aiIdx++;
      const team = TEAMS.find((t) => t.code === d.team) || TEAMS[0];
      const startU = ((1 - (0.012 + slot * 0.0022)) % 1 + 1) % 1;
      list.push({
        code: d.code,
        team,
        pace: d.pace,
        startU,
        lane: (slot % 2 === 0 ? -1 : 1) * 1.9,
        compound: slot < 10 ? 'S' : 'M',
      });
    }
    return list;
  }, [gridSlot]);

  const bodyRefs = useRef<(RapierRigidBody | null)[]>([]);
  const simState = useRef(
    rivals.map((r) => ({ u: r.startU, lap: 1, speed: 0, lane: r.lane, laneTarget: r.lane, laneT: 3 + Math.random() * 4 }))
  );

  // Reset AI positions on restart
  React.useEffect(() => {
    simState.current = rivals.map((r) => ({
      u: r.startU,
      lap: 1,
      speed: 0,
      lane: r.lane,
      laneTarget: r.lane,
      laneT: 3 + Math.random() * 4,
    }));
  }, [rivals, resetCounter, data]);

  useFrame((_, rawDt) => {
    if (quali) return;
    const dt = Math.min(rawDt, 0.05);
    const st = useGameStore.getState();
    const racing = st.phase === 'racing';
    const vscLim = st.vscActive ? 48.6 : 1e9;
    const wetMul = st.theme === 'storm' ? 0.86 : 1.0;

    const progressOut: { code: string; color: string; totalProgress: number; u: number }[] = [];

    for (let i = 0; i < rivals.length; i++) {
      const r = rivals[i];
      const s = simState.current[i];
      const rb = bodyRefs.current[i];
      if (!s || !rb) continue;

      if (racing) {
        const wantSpeed = Math.min(vscLim, profileSpeed(data, s.u + 6 / data.totalLen) * r.pace * wetMul);
        if (wantSpeed > s.speed) s.speed += Math.min(wantSpeed - s.speed, 16 * dt);
        else s.speed = Math.max(wantSpeed, s.speed - 44 * dt);

        const oldU = s.u;
        s.u = (s.u + (s.speed * dt) / data.totalLen) % 1;
        if (oldU > 0.85 && s.u < 0.15) s.lap += 1;

        s.laneT -= dt;
        if (s.laneT <= 0) {
          s.laneT = 4 + Math.random() * 5;
          s.laneTarget = (Math.random() - 0.5) * (cfg.trackHalfW * 1.15);
        }
        s.lane = THREE.MathUtils.lerp(s.lane, s.laneTarget, Math.min(1, dt * 0.9));
      }

      const p = sampleTrack(data, s.u);
      const wx = p.x + p.nx * s.lane;
      const wz = p.z + p.nz * s.lane;
      const h = Math.atan2(p.tx, p.tz);
      rb.setNextKinematicTranslation({ x: wx, y: p.y + 0.05, z: wz });
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), h);
      rb.setNextKinematicRotation({ x: q.x, y: q.y, z: q.z, w: q.w });

      const base = s.lap === 1 && s.u > 0.85 ? -1 : s.lap - 1;
      progressOut.push({ code: r.code, color: r.team.color, totalProgress: base + s.u, u: s.u });
    }
    aiProgressRef.current = progressOut;
  });

  if (quali) return null;

  return (
    <group>
      {rivals.map((r, i) => {
        const p = sampleTrack(data, r.startU);
        return (
          <RigidBody
            key={`${r.code}-${i}`}
            ref={(el) => { bodyRefs.current[i] = el; }}
            type="kinematicPosition"
            colliders={false}
            position={[p.x + p.nx * r.lane, p.y + 0.05, p.z + p.nz * r.lane]}
            name="rival"
          >
            <CuboidCollider args={[0.9, 0.42, 2.5]} position={[0, 0.45, 0]} />
            <F1CarMesh team={r.team} compound={r.compound} speed={35} />
          </RigidBody>
        );
      })}
    </group>
  );
};
