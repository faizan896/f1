import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { CuboidCollider, RapierRigidBody, RigidBody } from '@react-three/rapier';
import { CIRCUITS, PIT_SPEED, TOTAL_LAPS } from '../game/constants';
import { CircuitData, nearestTrackPoint, profileSpeed, sampleTrack } from '../game/trackMath';
import { getTeamByCode, useGameStore } from '../game/store';
import { f1Audio } from '../game/audio';
import { F1CarMesh } from './F1CarMesh';

export const touchInput = { gas: false, brake: false, left: false, right: false, boost: false };

const GEAR_SPEEDS = [0, 34, 48, 60, 71, 80, 88, 95, 102]; // m/s per gear

interface PlayerCarProps {
  data: CircuitData;
  aiProgressRef: React.MutableRefObject<{ code: string; color: string; totalProgress: number; u: number }[]>;
}

export const PlayerCar: React.FC<PlayerCarProps> = ({ data, aiProgressRef }) => {
  const { camera } = useThree();
  const bodyRef = useRef<RapierRigidBody>(null);
  const keys = useRef<Record<string, boolean>>({});
  const steerVal = useRef(0);
  const camPos = useRef(new THREE.Vector3());
  const camLook = useRef(new THREE.Vector3());
  const hudTick = useRef(0);
  const lapStart = useRef(0);
  const lastU = useRef(0);
  const curLap = useRef(1);
  const totalProg = useRef(0);
  const topSpd = useRef(0);
  const bestLapRef = useRef<number | null>(null);
  const vscDone = useRef(false);
  const vscOverT = useRef(0);
  const vscWarned = useRef(false);
  const pitGun1 = useRef(false);
  const pitGun2 = useRef(false);
  const pitFitted = useRef(false);
  const manualGear = useRef(1);
  const autoplay = useMemo(() => new URLSearchParams(window.location.search).get('autoplay') === '1', []);

  const [vis, setVis] = useState({ steer: 0, speed: 0, brake: 0, drs: false });

  const phase = useGameStore((s) => s.phase);
  const teamCode = useGameStore((s) => s.teamCode);
  const camMode = useGameStore((s) => s.camMode);
  const gridSlot = useGameStore((s) => s.gridSlot);
  const quali = useGameStore((s) => s.quali);
  const compound = useGameStore((s) => s.compound);
  const wingDmg = useGameStore((s) => s.wingDmg);
  const resetCounter = useGameStore((s) => s.resetCounter);

  const team = useMemo(() => getTeamByCode(teamCode), [teamCode]);
  const cfg = CIRCUITS[data.slug];

  // Grid spawn position based on earned qualifying slot (or P12 default)
  const spawn = useMemo(() => {
    const slot = quali ? 0 : gridSlot;
    const uBack = ((1 - (0.012 + slot * 0.0022)) % 1 + 1) % 1;
    const p = sampleTrack(data, uBack);
    const side = (slot % 2 === 0 ? -1 : 1) * 1.9;
    return {
      x: p.x + p.nx * side,
      y: p.y + 0.55,
      z: p.z + p.nz * side,
      rotY: Math.atan2(p.tx, p.tz),
      u: uBack,
    };
  }, [data, gridSlot, quali]);

  // Reset Rapier rigid body cleanly on race/circuit restart
  useEffect(() => {
    const rb = bodyRef.current;
    if (!rb) return;
    rb.setTranslation({ x: spawn.x, y: spawn.y, z: spawn.z }, true);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), spawn.rotY);
    rb.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    rb.setLinvel({ x: 0, y: 0, z: 0 }, true);
    rb.setAngvel({ x: 0, y: 0, z: 0 }, true);
    lastU.current = spawn.u;
    curLap.current = 1;
    totalProg.current = spawn.u - 1;
    lapStart.current = 0;
    topSpd.current = 0;
    bestLapRef.current = null;
    vscDone.current = false;
    vscOverT.current = 0;
    vscWarned.current = false;
    manualGear.current = 1;
    const fx = Math.sin(spawn.rotY), fz = Math.cos(spawn.rotY);
    camPos.current.set(spawn.x - fx * 6.8, spawn.y + 2.4, spawn.z - fz * 6.8);
    camLook.current.set(spawn.x + fx * 6, spawn.y + 0.7, spawn.z + fz * 6);
  }, [spawn, resetCounter]);

  // 5-Red-Light Countdown Timer
  useEffect(() => {
    if (phase !== 'countdown') return;
    f1Audio.init();
    const timers: number[] = [];
    for (let i = 1; i <= 5; i++) {
      timers.push(window.setTimeout(() => {
        useGameStore.getState().updateTelemetry({ countdownLights: i });
        f1Audio.playBeep(440, 0.1, 0.1);
      }, i * 520));
    }
    timers.push(window.setTimeout(() => {
      useGameStore.getState().updateTelemetry({
        phase: 'racing',
        countdownLights: 0,
        bannerMsg: 'LIGHTS OUT AND AWAY WE GO!',
      });
      f1Audio.playBeep(880, 0.18, 0.14);
      setTimeout(() => useGameStore.getState().setBanner(null), 1600);
    }, 3100));
    return () => timers.forEach(clearTimeout);
  }, [phase, resetCounter]);

  // Keyboard listeners
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      keys.current[e.code] = true;
      const st = useGameStore.getState();
      if (e.code === 'KeyC' && !e.repeat) st.cycleCam();
      if (e.code === 'KeyL' && !e.repeat && st.phase === 'racing') {
        st.toggleLimiter();
        f1Audio.playBeep(st.limiter ? 620 : 440, 0.08, 0.1);
        setTimeout(() => useGameStore.getState().setBanner(null), 1200);
      }
      if (e.code === 'KeyB' && !e.repeat && st.phase === 'racing') st.callBox();
      if (e.code === 'KeyE' && !e.repeat) manualGear.current = Math.min(8, manualGear.current + 1);
      if (e.code === 'KeyQ' && !e.repeat) manualGear.current = Math.max(1, manualGear.current - 1);
      if (e.code === 'KeyR' && !e.repeat && st.phase === 'racing') {
        const rb = bodyRef.current;
        if (rb) {
          const p = sampleTrack(data, lastU.current);
          rb.setTranslation({ x: p.x, y: p.y + 0.6, z: p.z }, true);
          const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(p.tx, p.tz));
          rb.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
          rb.setLinvel({ x: 0, y: 0, z: 0 }, true);
        }
      }
    };
    const onUp = (e: KeyboardEvent) => { keys.current[e.code] = false; };
    const onBlur = () => { keys.current = {}; };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [data]);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const rb = bodyRef.current;
    if (!rb) return;
    const st = useGameStore.getState();
    f1Audio.enabled = st.soundOn;

    const pos = rb.translation();
    const rot = rb.rotation();
    const vel = rb.linvel();
    const quat = new THREE.Quaternion(rot.x, rot.y, rot.z, rot.w);
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(quat);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(quat);
    const fwdSpeed = vel.x * fwd.x + vel.z * fwd.z;
    const latSpeed = vel.x * right.x + vel.z * right.z;

    const near = nearestTrackPoint(data, pos.x, pos.z, lastU.current);
    const pt = near.pt;

    // Input aggregation (Keyboard + Touch + Gamepad + Autoplay)
    let gas = (keys.current['KeyW'] || keys.current['ArrowUp'] || touchInput.gas) ? 1 : 0;
    let brk = (keys.current['KeyS'] || keys.current['ArrowDown'] || touchInput.brake) ? 1 : 0;
    let steerIn = ((keys.current['KeyD'] || keys.current['ArrowRight'] || touchInput.right) ? 1 : 0)
      - ((keys.current['KeyA'] || keys.current['ArrowLeft'] || touchInput.left) ? 1 : 0);
    let boost = !!(keys.current['Space'] || touchInput.boost);

    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = pads[0];
    if (gp) {
      if (Math.abs(gp.axes[0]) > 0.08) steerIn = gp.axes[0];
      if (gp.buttons[7]?.value > 0.05) gas = Math.max(gas, gp.buttons[7].value);
      if (gp.buttons[6]?.value > 0.05) brk = Math.max(brk, gp.buttons[6].value);
      if (gp.buttons[0]?.pressed) boost = true;
    }

    // Autopilot demo / verification mode
    if (autoplay && st.phase === 'racing') {
      const lookPt = sampleTrack(data, pt.u + 26 / data.totalLen);
      const wantH = Math.atan2(lookPt.x - pos.x, lookPt.z - pos.z);
      const curH = Math.atan2(fwd.x, fwd.z);
      let dh = wantH - curH;
      while (dh > Math.PI) dh -= Math.PI * 2;
      while (dh < -Math.PI) dh += Math.PI * 2;
      steerIn = Math.max(-1, Math.min(1, -dh * 2.2));
      const targetV = profileSpeed(data, pt.u) * 0.92;
      gas = fwdSpeed < targetV ? 1 : 0;
      brk = fwdSpeed > targetV + 6 ? 0.8 : 0;
      boost = pt.curv < 0.08;
    }

    steerVal.current = THREE.MathUtils.lerp(steerVal.current, steerIn, Math.min(1, dt * 10));

    let curSpeed = Math.max(0, fwdSpeed);
    let drsOpen = false;
    let pitStage = st.pitStage;
    let pitT = st.pitT;
    let pitDur = st.pitDur;
    let newWingDmg = st.wingDmg;
    let newTyre = st.tyre;
    let newErs = st.ers;
    let newCompound = st.compound;
    let newVscActive = st.vscActive;
    let newVscTimer = st.vscTimer;
    let newPenalty = st.penaltySec;

    if (st.phase === 'racing') {
      const nextTime = st.raceTime + dt;

      // Pit stop trigger when BOX called near pit entry (u > 0.93)
      if (!pitStage && st.boxCalled && pt.u > 0.93 && pt.u < 0.98) {
        pitStage = 'lane';
        pitT = 0;
        const repair = newWingDmg > 0.15;
        pitDur = repair ? 4.4 : 2.4;
        pitGun1.current = false;
        pitGun2.current = false;
        pitFitted.current = false;
        if (!autoplay && !st.limiter && curSpeed > 26.4) {
          newPenalty += 5;
          st.setBanner('+5s PENALTY · PIT SPEEDING');
          st.setRadio('5-second penalty for speeding in the pit lane! Press L for the 80 km/h limiter.');
        } else {
          st.setBanner(repair ? 'PIT ENTRY · WING REPAIR + TYRES' : 'PIT ENTRY · 80 KM/H LIMITER');
        }
      }

      if (pitStage) {
        // Guided pit-lane stop + tyre change + front-wing repair
        pitT += dt;
        const pitD = cfg.pitSide * (cfg.trackHalfW + 8.0);
        if (pitStage === 'lane') {
          const targetP = sampleTrack(data, 0.985);
          rb.setTranslation({ x: targetP.x + targetP.nx * pitD, y: targetP.y + 0.52, z: targetP.z + targetP.nz * pitD }, true);
          rb.setLinvel({ x: 0, y: 0, z: 0 }, true);
          if (pitT > 0.9) { pitStage = 'stopped'; pitT = 0; st.setBanner('PIT STOP · CHANGING TYRES'); }
        } else if (pitStage === 'stopped') {
          rb.setLinvel({ x: 0, y: 0, z: 0 }, true);
          if (!pitGun1.current && pitT > 0.4) { pitGun1.current = true; f1Audio.playWheelGun(); }
          if (!pitGun2.current && pitT > 1.35) { pitGun2.current = true; f1Audio.playWheelGun(); }
          if (!pitFitted.current && pitT > 1.3) {
            pitFitted.current = true;
            newTyre = 100;
            newWingDmg = 0;
            newCompound = st.theme === 'storm' ? 'I' : (newCompound === 'S' ? 'M' : 'S');
          }
          if (pitT >= pitDur) {
            pitStage = 'exit';
            pitT = 0;
            f1Audio.playBeep(980, 0.14, 0.12);
            st.setBanner(`${pitDur.toFixed(1)}s STOP · RELEASE!`);
            st.setRadio('Good stop! Fresh tyres fitted — push on the exit!');
          }
        } else if (pitStage === 'exit') {
          const exitP = sampleTrack(data, 0.03);
          const h = Math.atan2(exitP.tx, exitP.tz);
          rb.setTranslation({ x: exitP.x, y: exitP.y + 0.55, z: exitP.z }, true);
          const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), h);
          rb.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
          rb.setLinvel({ x: exitP.tx * PIT_SPEED, y: 0, z: exitP.tz * PIT_SPEED }, true);
          pitStage = null;
          st.updateTelemetry({ boxCalled: false });
          setTimeout(() => useGameStore.getState().setBanner(null), 1600);
        }
      } else {
        // Real Rapier F1 Vehicle Dynamics
        const up = st.career.up;
        const engineMul = 1 + up.engine * 0.025;
        const aeroMul = 1 + up.aero * 0.035;
        const brakeMul = 1 + up.brakes * 0.03;
        const tyreMul = (0.76 + (newTyre / 100) * 0.24) * (1 + up.tyres * 0.02);
        const wetMul = st.theme === 'storm' ? (newCompound === 'I' ? 0.93 : 0.72) : 1.0;

        drsOpen = boost && newErs > 2 && curSpeed > 32 && pt.curv < 0.14;
        if (drsOpen) newErs = Math.max(0, newErs - 18 * dt);
        else newErs = Math.min(100, newErs + (brk > 0.1 ? 16 : 6) * dt);

        const maxSpd = st.limiter ? PIT_SPEED : (91 + (drsOpen ? 7 : 0)) * engineMul;
        const driveAccel = (gas * 24 * engineMul * (drsOpen ? 1.18 : 1.0) * Math.max(0.25, 1 - (curSpeed / maxSpd) * 0.65));
        const brakeDecel = brk * 44 * brakeMul * wetMul;

        // Forward force + aerodynamic drag + lateral Pacejka grip restoring force
        const fwUndersteer = 1 - newWingDmg * 0.3;
        const latGrip = (11.5 + curSpeed * 0.14) * aeroMul * tyreMul * wetMul * fwUndersteer;
        const netFwd = driveAccel - brakeDecel - 0.0022 * curSpeed * curSpeed;

        let newFwd = Math.max(0, Math.min(maxSpd, fwdSpeed + netFwd * dt));
        if (st.limiter && newFwd > PIT_SPEED) newFwd = Math.max(PIT_SPEED, fwdSpeed - 28 * dt);
        const dampedLat = latSpeed * Math.max(0, 1 - latGrip * dt);

        // Keep car smoothly hugging the 3D track elevation (Monaco hills & Suzuka bridge)
        const targetY = pt.y + 0.45;
        const vy = (targetY - pos.y) * 14;
        rb.setLinvel({
          x: fwd.x * newFwd + right.x * dampedLat,
          y: Math.max(-10, Math.min(10, vy)),
          z: fwd.z * newFwd + right.z * dampedLat,
        }, true);

        // Steering yaw rate scaled cleanly by speed & front-wing grip
        const steerRate = -steerVal.current * (2.25 * fwUndersteer) * Math.min(1, curSpeed / 14) / (1 + curSpeed * 0.014);
        rb.setAngvel({ x: 0, y: steerRate, z: 0 }, true);

        // Tyre wear
        newTyre = Math.max(15, newTyre - (0.38 + Math.abs(steerVal.current) * 0.55) * dt);
        curSpeed = newFwd;
      }

      // Lap detection
      if (lastU.current > 0.85 && pt.u < 0.15 && totalProg.current > -0.1) {
        const lapT = nextTime - lapStart.current;
        if (lapT > 12) {
          if (bestLapRef.current == null || lapT < bestLapRef.current) bestLapRef.current = lapT;
          lapStart.current = nextTime;
          curLap.current += 1;
          if (st.quali) {
            st.finishQualifying(lapT, cfg.poleSec);
          } else if (curLap.current > TOTAL_LAPS) {
            st.finishRace();
          } else {
            st.setBanner(`LAP ${curLap.current} / ${TOTAL_LAPS}`);
            setTimeout(() => useGameStore.getState().setBanner(null), 1600);
          }
        }
      }
      lastU.current = pt.u;
      const lapBase = curLap.current === 1 && pt.u > 0.85 && totalProg.current < 0.1 ? -1 : curLap.current - 1;
      totalProg.current = lapBase + pt.u;

      // Lap 2 Virtual Safety Car (VSC) incident
      if (!st.quali && !vscDone.current && !autoplay && curLap.current === 2 && pt.u > 0.25 && pt.u < 0.42) {
        vscDone.current = true;
        newVscActive = true;
        newVscTimer = 14;
        st.setBanner('VIRTUAL SAFETY CAR · STAY UNDER 175 KM/H');
        st.setRadio('Virtual Safety Car deployed! Stay under 175 km/h — cheap pit window is open.');
        f1Audio.playBeep(740, 0.14, 0.12);
      }
      if (newVscActive) {
        newVscTimer -= dt;
        if (!pitStage && curSpeed > 51.4) {
          vscOverT.current += dt;
          if (vscOverT.current > 1.8 && !vscWarned.current) {
            vscWarned.current = true;
            newPenalty += 5;
            st.setBanner('+5s PENALTY · VSC SPEEDING');
            st.setRadio('5-second penalty for exceeding the VSC delta!');
          }
        } else {
          vscOverT.current = Math.max(0, vscOverT.current - dt);
        }
        if (newVscTimer <= 0) {
          newVscActive = false;
          st.setBanner('VSC ENDING — GREEN FLAG!');
          st.setRadio('Green flag! Push now!');
          f1Audio.playBeep(920, 0.14, 0.12);
          setTimeout(() => useGameStore.getState().setBanner(null), 1800);
        }
      }

      // Compute gear & RPM
      let gear = 1;
      if (st.assists.autoGear) {
        for (let g = 1; g <= 8; g++) {
          if (curSpeed >= GEAR_SPEEDS[g - 1] * 0.86) gear = g;
        }
      } else {
        gear = manualGear.current;
      }
      const gLo = GEAR_SPEEDS[gear - 1] * 0.72;
      const gHi = GEAR_SPEEDS[gear];
      const rpm = Math.round(4800 + Math.max(0, Math.min(1, (curSpeed - gLo) / Math.max(10, gHi - gLo))) * 7900);
      const kmh = Math.round(curSpeed * 3.6);
      if (kmh > topSpd.current) topSpd.current = kmh;

      f1Audio.update(rpm, curSpeed, gear, gas, drsOpen, pt.u, true);

      // Sync HUD telemetry at ~18 Hz (smooth & React-friendly)
      hudTick.current += dt;
      if (hudTick.current > 0.055) {
        hudTick.current = 0;
        const allCars = [
          { code: 'YOU', color: team.color, totalProgress: totalProg.current, isPlayer: true },
          ...(st.quali ? [] : aiProgressRef.current.map((a) => ({ code: a.code, color: a.color, totalProgress: a.totalProgress, isPlayer: false }))),
        ].sort((a, b) => b.totalProgress - a.totalProgress);

        const pIdx = allCars.findIndex((c) => c.isPlayer);
        const startI = Math.max(0, Math.min(allCars.length - 5, pIdx - 2));
        const leaderProg = allCars[0]?.totalProgress || 0;
        const standings = allCars.slice(startI, startI + 5).map((c, idx) => {
          const rank = startI + idx + 1;
          const gapSec = Math.max(0, (leaderProg - c.totalProgress) * (data.totalLen / 65));
          return {
            code: c.code,
            color: c.color,
            pos: rank,
            gap: rank === 1 ? 'LEADER' : `+${gapSec.toFixed(1)}s`,
            isPlayer: c.isPlayer,
          };
        });

        st.updateTelemetry({
          raceTime: nextTime,
          lap: Math.min(TOTAL_LAPS, curLap.current),
          bestLap: bestLapRef.current,
          topSpeed: topSpd.current,
          speedKmh: kmh,
          rpm,
          gear,
          drs: drsOpen,
          ers: newErs,
          tyre: newTyre,
          compound: newCompound,
          wingDmg: newWingDmg,
          latG: +(steerVal.current * Math.min(4.2, curSpeed * 0.055)).toFixed(1),
          longG: +((gas * 1.4 - brk * 4.5)).toFixed(1),
          vscActive: newVscActive,
          vscTimer: Math.max(0, newVscTimer),
          penaltySec: newPenalty,
          pitStage,
          pitT,
          pitDur,
          standings,
          playerPos: pIdx + 1,
        });
        setVis({ steer: steerVal.current, speed: curSpeed, brake: brk, drs: drsOpen });
      }
    } else {
      f1Audio.update(4800, 0, 1, 0, false, pt.u, false);
    }

    // Smooth R3F Broadcast & Onboard Cameras
    const desiredPos = new THREE.Vector3();
    const desiredLook = new THREE.Vector3();
    if (camMode === 'cockpit') {
      desiredPos.set(pos.x + fwd.x * 0.25, pos.y + 0.94, pos.z + fwd.z * 0.25);
      desiredLook.set(pos.x + fwd.x * 24, pos.y + 0.72, pos.z + fwd.z * 24);
      camera.position.copy(desiredPos);
      camera.lookAt(desiredLook);
    } else if (camMode === 'tcam') {
      desiredPos.set(pos.x - fwd.x * 0.65, pos.y + 1.42, pos.z - fwd.z * 0.65);
      desiredLook.set(pos.x + fwd.x * 22, pos.y + 0.75, pos.z + fwd.z * 22);
      camera.position.lerp(desiredPos, Math.min(1, dt * 18));
      camera.lookAt(desiredLook);
    } else if (camMode === 'wing') {
      desiredPos.set(pos.x + fwd.x * 2.1, pos.y + 0.42, pos.z + fwd.z * 2.1);
      desiredLook.set(pos.x + fwd.x * 26, pos.y + 0.35, pos.z + fwd.z * 26);
      camera.position.copy(desiredPos);
      camera.lookAt(desiredLook);
    } else if (camMode === 'rear') {
      desiredPos.set(pos.x + fwd.x * 4.8, pos.y + 1.65, pos.z + fwd.z * 4.8);
      desiredLook.set(pos.x - fwd.x * 8, pos.y + 0.65, pos.z - fwd.z * 8);
      camera.position.lerp(desiredPos, Math.min(1, dt * 12));
      camera.lookAt(desiredLook);
    } else if (camMode === 'tv') {
      const towerU = Math.floor(pt.u * 12) / 12 + 0.04;
      const tp = sampleTrack(data, towerU);
      desiredPos.set(tp.x + tp.nx * (cfg.trackHalfW + 12), tp.y + 8.5, tp.z + tp.nz * (cfg.trackHalfW + 12));
      camera.position.lerp(desiredPos, Math.min(1, dt * 4));
      camera.lookAt(pos.x, pos.y + 0.6, pos.z);
    } else {
      // Dynamic Chase Camera (pulls back slightly on acceleration)
      const dist = 5.6 + Math.min(1.6, curSpeed * 0.018);
      desiredPos.set(pos.x - fwd.x * dist, pos.y + 2.05, pos.z - fwd.z * dist);
      desiredLook.set(pos.x + fwd.x * 9, pos.y + 0.75, pos.z + fwd.z * 9);
      camPos.current.lerp(desiredPos, Math.min(1, dt * 10));
      camLook.current.lerp(desiredLook, Math.min(1, dt * 14));
      camera.position.copy(camPos.current);
      camera.lookAt(camLook.current);
    }
  });

  return (
    <RigidBody
      ref={bodyRef}
      colliders={false}
      mass={798}
      linearDamping={0.4}
      angularDamping={3.2}
      enabledRotations={[false, true, false]}
      position={[spawn.x, spawn.y, spawn.z]}
      onCollisionEnter={({ other }) => {
        if (other.rigidBodyObject?.name === 'wall') {
          const st = useGameStore.getState();
          if (st.phase === 'racing' && st.speedKmh > 95) {
            const nextDmg = Math.min(1, st.wingDmg + 0.34);
            st.updateTelemetry({ wingDmg: nextDmg });
            if (st.wingDmg < 0.2 && nextDmg >= 0.2) {
              st.setRadio('Front wing damage! Press B to box this lap for a new nose.');
            }
          }
        }
      }}
    >
      <CuboidCollider args={[0.92, 0.42, 2.55]} position={[0, 0.48, 0]} />
      <F1CarMesh
        team={team}
        compound={compound}
        steer={vis.steer}
        speed={vis.speed}
        brake={vis.brake}
        drs={vis.drs}
        wingDmg={wingDmg}
        isCockpit={camMode === 'cockpit'}
        isPlayer
      />
    </RigidBody>
  );
};
