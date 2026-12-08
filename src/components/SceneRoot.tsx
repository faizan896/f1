import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import { Environment, Stars } from '@react-three/drei';
import { Physics } from '@react-three/rapier';
import { Bloom, EffectComposer, Vignette } from '@react-three/postprocessing';
import { ThemeMode } from '../game/constants';
import { CircuitData, loadCircuitData } from '../game/trackMath';
import { useGameStore } from '../game/store';
import { CircuitWorld } from './CircuitWorld';
import { PlayerCar } from './PlayerCar';
import { AiRivals } from './AiRivals';

const THEME_LIGHT: Record<ThemeMode, {
  sunPos: [number, number, number];
  sunCol: string;
  sunInt: number;
  hemiSky: string;
  hemiGnd: string;
  hemiInt: number;
  fog: string;
  skyTop: string;
  skyMid: string;
  skyBot: string;
}> = {
  day: {
    sunPos: [150, 175, 95],
    sunCol: '#fff6e5',
    sunInt: 2.35,
    hemiSky: '#7ab8f5',
    hemiGnd: '#596354',
    hemiInt: 0.72,
    fog: '#a7cce8',
    skyTop: '#1d4ed8',
    skyMid: '#60a5fa',
    skyBot: '#dbeafe',
  },
  sunset: {
    sunPos: [220, 46, -110],
    sunCol: '#ff9e52',
    sunInt: 2.75,
    hemiSky: '#e88a5a',
    hemiGnd: '#3a2c2b',
    hemiInt: 0.62,
    fog: '#b87654',
    skyTop: '#1e1b4b',
    skyMid: '#9a3412',
    skyBot: '#fb923c',
  },
  night: {
    sunPos: [80, 120, 60],
    sunCol: '#93c5fd',
    sunInt: 0.85,
    hemiSky: '#1e293b',
    hemiGnd: '#0b0e16',
    hemiInt: 0.55,
    fog: '#090d18',
    skyTop: '#030712',
    skyMid: '#0f172a',
    skyBot: '#1e293b',
  },
  storm: {
    sunPos: [60, 110, 40],
    sunCol: '#cbd5e1',
    sunInt: 1.2,
    hemiSky: '#64748b',
    hemiGnd: '#272c33',
    hemiInt: 0.58,
    fog: '#475569',
    skyTop: '#1e293b',
    skyMid: '#475569',
    skyBot: '#64748b',
  },
};

const GradientSkyDome: React.FC<{ top: string; mid: string; bot: string; cx: number; cz: number }> = ({ top, mid, bot, cx, cz }) => {
  const tex = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 4;
    c.height = 256;
    const g = c.getContext('2d')!;
    const gr = g.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0.0, top);
    gr.addColorStop(0.45, mid);
    gr.addColorStop(0.56, bot);
    gr.addColorStop(1.0, bot);
    g.fillStyle = gr;
    g.fillRect(0, 0, 4, 256);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, [top, mid, bot]);

  return (
    <mesh position={[cx, 0, cz]}>
      <sphereGeometry args={[2600, 32, 20]} />
      <meshBasicMaterial map={tex} side={THREE.BackSide} depthWrite={false} fog={false} />
    </mesh>
  );
};

export const SceneRoot: React.FC = () => {
  const circuit = useGameStore((s) => s.circuit);
  const theme = useGameStore((s) => s.theme);
  const [data, setData] = useState<CircuitData | null>(null);
  const aiProgressRef = useRef<{ code: string; color: string; totalProgress: number; u: number }[]>([]);

  useEffect(() => {
    let alive = true;
    loadCircuitData(circuit).then((d) => {
      if (alive) setData(d);
    });
    return () => { alive = false; };
  }, [circuit]);

  const lt = THEME_LIGHT[theme];

  return (
    <Canvas
      shadows
      dpr={[1, 1.5]}
      camera={{ fov: 54, near: 0.2, far: 4500 }}
      gl={{
        antialias: true,
        powerPreference: 'high-performance',
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: theme === 'sunset' ? 1.05 : theme === 'night' ? 1.12 : 0.96,
      }}
      style={{ width: '100vw', height: '100vh', display: 'block' }}
    >
      <color attach="background" args={[lt.fog]} />
      <fog attach="fog" args={[lt.fog, 160, 1050]} />

      <GradientSkyDome top={lt.skyTop} mid={lt.skyMid} bot={lt.skyBot} cx={data?.centerX ?? 0} cz={data?.centerZ ?? 0} />
      {theme === 'night' && <Stars radius={320} depth={80} count={2400} factor={3.5} fade />}

      <Environment preset={theme === 'night' ? 'night' : theme === 'sunset' ? 'sunset' : 'city'} environmentIntensity={theme === 'night' ? 0.35 : 0.65} />
      <hemisphereLight args={[lt.hemiSky, lt.hemiGnd, lt.hemiInt]} />
      <directionalLight
        position={lt.sunPos}
        intensity={lt.sunInt}
        color={lt.sunCol}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0004}
        shadow-camera-far={950}
        shadow-camera-left={-220}
        shadow-camera-right={220}
        shadow-camera-top={220}
        shadow-camera-bottom={-220}
      />

      {data && (
        <Physics key={data.slug} gravity={[0, -24, 0]}>
          <CircuitWorld data={data} theme={theme} />
          <PlayerCar data={data} aiProgressRef={aiProgressRef} />
          <AiRivals data={data} aiProgressRef={aiProgressRef} />
        </Physics>
      )}

      <EffectComposer multisampling={0}>
        <Bloom intensity={theme === 'night' ? 0.65 : 0.22} luminanceThreshold={0.92} mipmapBlur />
        <Vignette eskil={false} offset={0.22} darkness={0.42} />
      </EffectComposer>
    </Canvas>
  );
};
