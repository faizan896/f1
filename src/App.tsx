import React, { useEffect } from 'react';
import { SceneRoot } from './components/SceneRoot';
import { HudOverlay } from './components/HudOverlay';

export const App: React.FC = () => {
  useEffect(() => {
    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }, []);

  return (
    <div style={{ width: '100vw', height: '100vh', overflow: 'hidden', position: 'relative', background: '#0b0d12' }}>
      <SceneRoot />
      <HudOverlay />
    </div>
  );
};

export default App;
