import React, { useEffect, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Environment, Sky, Stars } from '@react-three/drei';
import { Physics } from '@react-three/rapier';
import { Bloom, EffectComposer } from '@react-three/postprocessing';
import { CircuitData, loadCircuitData } from '../game/trackMath';
import { useGameStore } from '../game/store';
import { CircuitWorld } from './CircuitWorld';
import { PlayerCar } from './PlayerCar';
import { AiRivals } from './AiRivals';

const THEME_LIGHT = {
  day: { sunPos: [140, 160, 90] as [number, number, number], sunCol: '#fff8ec', sunInt: 1.9, amb: 0.65, fog: '#9bc4e8' },
  sunset: { sunPos: [220, 42, -110] as [number, number, number], sunCol: '#ffb570', sunInt: 2.3, amb: 0.55, fog: '#d99a6c' },
  night: { sunPos: [80, 120, 60] as [number, number, number], sunCol: '#93c5fd', sunInt: 0.85, amb: 0.45, fog: '#0b101d' },
  storm: { sunPos: [60, 110, 40] as [number, number, number], sunCol: '#cbd5e1', sunInt: 1.15, amb: 0.52, fog: '#475569' },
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
      camera={{ fov: 56, near: 0.2, far: 2400 }}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
      style={{ width: '100vw', height: '100vh', display: 'block' }}
    >
      <color attach="background" args={[lt.fog]} />
      <fog attach="fog" args={[lt.fog, 180, 1150]} />

      {theme === 'night' ? (
        <Stars radius={320} depth={80} count={2400} factor={3.5} fade />
      ) : (
        <Sky
          distance={4500}
          sunPosition={lt.sunPos}
          inclination={theme === 'sunset' ? 0.48 : 0.6}
          turbidity={theme === 'storm' ? 12 : theme === 'sunset' ? 8 : 3}
          rayleigh={theme === 'sunset' ? 3.2 : 1.1}
        />
      )}

      <Environment preset={theme === 'night' ? 'night' : theme === 'sunset' ? 'sunset' : 'city'} />
      <ambientLight intensity={lt.amb} />
      <directionalLight
        position={lt.sunPos}
        intensity={lt.sunInt}
        color={lt.sunCol}
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-camera-far={900}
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
        <Bloom intensity={theme === 'night' ? 0.65 : 0.25} luminanceThreshold={0.9} mipmapBlur />
      </EffectComposer>
    </Canvas>
  );
};
