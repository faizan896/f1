import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';
import { EffectComposer } from 'three/addons/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/jsm/postprocessing/OutputPass.js';
import { RGBELoader } from 'three/addons/jsm/loaders/RGBELoader.js';
import { GLTFLoader } from 'three/addons/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/jsm/libs/meshopt_decoder.module.js';
import { cameraFinish, limitOcclusion, wetRoad } from './optics.js';

/* ============================================================================
   APEX F1 // Milestone 1: Playable 3D Browser F1 Game on Lusail Circuit
   Three.js 60fps Toon Daylight + Night Floodlights · WebAudio V6 Engine
   ============================================================================ */

const $ = (id) => document.getElementById(id);
const isToonTheme = () => state.theme === 'day' || state.theme === 'sunset';

const scene3dEl = $('scene3d');
const overlayCanvas = $('overlayCanvas');
const overlayCtx = overlayCanvas.getContext('2d');
const minimapCanvas = $('minimapCanvas');
const minimapCtx = minimapCanvas.getContext('2d');

const TRACK_SCALE = 250;
let TRACK_HALF_W = 8.4;
const RAW_TO_UNITS = 0.1; // OpenF1 decimetres -> metres: the world is true 1:1 scale (1 unit = 1 m)
const TRACK_STEP = 4; // resampled centre-line spacing in metres
const CIRCUITS = {
  lusail: { file: 'lusail-track.json', name: 'LUSAIL', gp: 'QATAR GRAND PRIX', kicker: 'LUSAIL INTERNATIONAL CIRCUIT', biome: 'desert', halfW: 7.5, runoff: 0x64748b, gravel: '#e3bf86' },
  monaco: { file: 'monaco-track.json', name: 'MONACO', gp: 'MONACO GRAND PRIX', kicker: 'CIRCUIT DE MONACO', biome: 'harbor', halfW: 5.6, grip: 0.9, runoff: 0xa8a29e, gravel: null, tunnel: [0.455, 0.53] },
  monza:  { file: 'monza-track.json',  name: 'MONZA',  gp: 'ITALIAN GRAND PRIX', kicker: 'AUTODROMO NAZIONALE MONZA', biome: 'forest', halfW: 7.2, runoff: 0x5b6472, gravel: '#cdbf9c', paint: 0x15803d },
  suzuka: { file: 'suzuka-track.json', name: 'SUZUKA', gp: 'JAPANESE GRAND PRIX', kicker: 'SUZUKA INTERNATIONAL RACING COURSE', biome: 'park', halfW: 6.8, runoff: 0x4d7c0f, gravel: '#d8c9a3', bridge: { u: 0.844, height: 7.5, sigma: 0.012 } }
};
const TOTAL_LAPS = 3;
const COMPOUND_COLOR = { S: '#E10600', M: '#EAB308', H: '#E5E7EB', I: '#22C55E' };

const input = {
  gas: false,
  brake: false,
  left: false,
  right: false,
  boost: false
};

const state = {
  phase: 'menu',       // 'menu' | 'countdown' | 'racing' | 'finished'
  theme: 'day',        // 'day' | 'sunset' | 'night' | 'storm'
  camMode: 'chase',    // chase | cockpit | onboard (T-cam) | wing | rear | tv | heli | photo
  audioOn: true,
  playerTeam: { code: 'YOU', color: '#F47600', name: 'McLaren' },
  trackPts: [],
  minimapBounds: null,
  driversData: [],
  cars: [],
  player: null,
  raceTime: 0,
  lapStartTime: 0,
  bestLap: null,
  topSpeed: 0,
  cameraShake: 0,
  bannerTimer: 0,
  lastHudRender: 0,
  lightningFlash: 0,
  circuit: 'lusail',
  trackLen: 1840,
  sunOffset: new THREE.Vector3(160, 210, 120)
};

// Three.js scene globals
let renderer, scene, camera;
let hemiLight, sunLight, rimLight;
let worldGroup, circuitNightGroup, circuitToonGroup, ferrisWheel = null;
let nightGroup, toonGroup, worldGroundNight, worldGroundToon, gridHelper;
let toonGradientMap;
let asphaltMatNight, asphaltMatToon, asphaltMatStorm, asphaltMesh;
let kerbMatNight, kerbMatToon, kerbMeshes = [];
let runoffMatNight, runoffMatToon, runoffMesh;
let gantryLights = [];
let outlineMeshes = [];
let marshalLedMats = [];
const MARSHAL_OFF = 0x0c0e12;
let nightEmissiveMats = [];
let nightDimMats = [];
let floodSpots = [];
let tunnelRoof = [];
let dbgCam = null;
let hazeRT = null, hazeScene, hazeCam, hazeMat, carLight, dynLight = { tunnel: 0, flood: 0 };
let horizonGroup = null, horizonLayers = [];
const standFootprints = [];
let animatedProps = [];
let skyDomeMesh, skyTextures = {}, sunDiscMesh, cloudGroup, starPoints;
let carMeshes = new Map();
let sparkPoints, sparkPosArr, sparkVel = [];
let rainLines, rainPosArr;
let sprayPoints, sprayPosArr, sprayVel = [], sprayCursor = 0;
let camSmoothPos = new THREE.Vector3(0, 60, 100);
let camSmoothLook = new THREE.Vector3(0, 0, 0);

// WebAudio F1 V6 Hybrid Engine, Turbo/ERS, Wheel-Gun, Wind & Crowd Synthesizer
let audioCtx = null;
let engOsc1 = null, engOsc2 = null, engOsc3 = null, engFilter = null, engGain = null, ersGain = null;
let engSampleSrc = null, engSampleGain = null, engSampleFilter = null, engSampleReady = false;
let windFilter = null, windGain = null, crowdFilter = null, crowdGain = null, lastAudioGear = 1;

function initAudio() {
  if (audioCtx) {
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  audioCtx = new AC();
  engOsc1 = audioCtx.createOscillator();
  engOsc2 = audioCtx.createOscillator();
  engOsc3 = audioCtx.createOscillator();
  engFilter = audioCtx.createBiquadFilter();
  engGain = audioCtx.createGain();
  ersGain = audioCtx.createGain();

  engOsc1.type = 'sawtooth';
  engOsc2.type = 'sawtooth';
  engOsc3.type = 'sine';
  engFilter.type = 'lowpass';
  engFilter.frequency.value = 560;
  engFilter.Q.value = 3.6;
  engGain.gain.value = 0.0;
  ersGain.gain.value = 0.0;

  // Soft saturation for warm V6 exhaust grit
  const shaper = audioCtx.createWaveShaper();
  const curve = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const x = (i * 2) / 256 - 1; curve[i] = Math.tanh(x * 2.2); }
  shaper.curve = curve;

  engOsc1.connect(engFilter);
  engOsc2.connect(engFilter);
  engFilter.connect(shaper);
  shaper.connect(engGain);
  engGain.connect(audioCtx.destination);
  engOsc3.connect(ersGain);
  ersGain.connect(audioCtx.destination);

  engOsc1.start();
  engOsc2.start();
  engOsc3.start();

  // Real recorded Formula 1 engine sample loop (CC BY-SA 3.0 Wikimedia Commons, Brawn-Mercedes BGP 001)
  engSampleFilter = audioCtx.createBiquadFilter();
  engSampleFilter.type = 'lowpass';
  engSampleFilter.frequency.value = 1800;
  engSampleGain = audioCtx.createGain();
  engSampleGain.gain.value = 0;
  engSampleFilter.connect(engSampleGain);
  engSampleGain.connect(audioCtx.destination);
  fetch('./assets/audio/f1_engine_loop.mp3')
    .then((r) => r.arrayBuffer())
    .then((ab) => audioCtx.decodeAudioData(ab))
    .then((decoded) => {
      engSampleSrc = audioCtx.createBufferSource();
      engSampleSrc.buffer = decoded;
      engSampleSrc.loop = true;
      engSampleSrc.connect(engSampleFilter);
      engSampleSrc.start();
      engSampleReady = true;
    })
    .catch(() => {});

  // Shared white noise buffer for tyre squeal, high-speed wind rush, and grandstand crowd roar
  const len = audioCtx.sampleRate * 2;
  const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
  const noise = audioCtx.createBufferSource();
  noise.buffer = buf; noise.loop = true;
  squealFilter = audioCtx.createBiquadFilter();
  squealFilter.type = 'bandpass'; squealFilter.frequency.value = 1500; squealFilter.Q.value = 9;
  squealGain = audioCtx.createGain(); squealGain.gain.value = 0;
  noise.connect(squealFilter); squealFilter.connect(squealGain); squealGain.connect(audioCtx.destination);

  windFilter = audioCtx.createBiquadFilter();
  windFilter.type = 'bandpass'; windFilter.frequency.value = 380; windFilter.Q.value = 0.7;
  windGain = audioCtx.createGain(); windGain.gain.value = 0;
  noise.connect(windFilter); windFilter.connect(windGain); windGain.connect(audioCtx.destination);

  crowdFilter = audioCtx.createBiquadFilter();
  crowdFilter.type = 'bandpass'; crowdFilter.frequency.value = 680; crowdFilter.Q.value = 1.8;
  crowdGain = audioCtx.createGain(); crowdGain.gain.value = 0;
  noise.connect(crowdFilter); crowdFilter.connect(crowdGain); crowdGain.connect(audioCtx.destination);
  noise.start();

  rumbleOsc = audioCtx.createOscillator();
  rumbleOsc.type = 'square'; rumbleOsc.frequency.value = 38;
  const rf = audioCtx.createBiquadFilter(); rf.type = 'lowpass'; rf.frequency.value = 160;
  rumbleGain = audioCtx.createGain(); rumbleGain.gain.value = 0;
  rumbleOsc.connect(rf); rf.connect(rumbleGain); rumbleGain.connect(audioCtx.destination);
  rumbleOsc.start();
}
let squealFilter = null, squealGain = null, rumbleOsc = null, rumbleGain = null;

function playShiftPop(up = true) {
  if (!state.audioOn || !audioCtx) return;
  const t = audioCtx.currentTime;
  const o = audioCtx.createOscillator(), g = audioCtx.createGain();
  o.type = 'triangle';
  o.frequency.setValueAtTime(up ? 140 : 190, t);
  o.frequency.exponentialRampToValueAtTime(48, t + 0.055);
  g.gain.setValueAtTime(up ? 0.06 : 0.08, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
  o.connect(g); g.connect(audioCtx.destination);
  o.start(t); o.stop(t + 0.065);
}

function playWheelGun() {
  if (!state.audioOn || !audioCtx) return;
  const t = audioCtx.currentTime;
  // Twin pneumatic F1 wheel-gun zing burst (front + rear staggered by 70ms)
  for (const off of [0, 0.075]) {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(2200, t + off);
    o.frequency.exponentialRampToValueAtTime(3600, t + off + 0.14);
    o.frequency.exponentialRampToValueAtTime(1600, t + off + 0.28);
    g.gain.setValueAtTime(0.001, t + off);
    g.gain.linearRampToValueAtTime(0.055, t + off + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, t + off + 0.3);
    const f = audioCtx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2800; f.Q.value = 3;
    o.connect(f); f.connect(g); g.connect(audioCtx.destination);
    o.start(t + off); o.stop(t + off + 0.31);
  }
}

function playBeep(freq = 440, dur = 0.14, vol = 0.12) {
  if (!state.audioOn || !audioCtx) return;
  const o = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  o.type = 'sine';
  o.frequency.value = freq;
  g.gain.setValueAtTime(vol, audioCtx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
  o.connect(g);
  g.connect(audioCtx.destination);
  o.start();
  o.stop(audioCtx.currentTime + dur);
}

function updateEngineAudio(player) {
  if (!audioCtx || !engGain) return;
  const t = audioCtx.currentTime;
  if (!state.audioOn || state.phase === 'menu' || state.phase === 'finished') {
    engGain.gain.setTargetAtTime(0, t, 0.08);
    if (engSampleGain) engSampleGain.gain.setTargetAtTime(0, t, 0.08);
    if (ersGain) ersGain.gain.setTargetAtTime(0, t, 0.08);
    if (windGain) windGain.gain.setTargetAtTime(0, t, 0.08);
    if (crowdGain) crowdGain.gain.setTargetAtTime(0, t, 0.08);
    if (squealGain) { squealGain.gain.setTargetAtTime(0, t, 0.08); rumbleGain.gain.setTargetAtTime(0, t, 0.08); }
    return;
  }
  if (player.gear && player.gear !== lastAudioGear && state.phase === 'racing') {
    playShiftPop(player.gear > lastAudioGear);
    lastAudioGear = player.gear;
  }
  if (squealGain && player.phys) {
    const sq = Math.max(player.slide || 0, player.lockup ? 0.8 : 0, (player.wheelspin || 0) * 0.7) * Math.min(1, Math.abs(player.speed) / 15);
    squealGain.gain.setTargetAtTime(sq * 0.05, t, 0.05);
    squealFilter.frequency.setTargetAtTime(1100 + sq * 900 + (player.lockup ? 500 : 0), t, 0.05);
    const kerb = player.onKerb && Math.abs(player.speed) > 15 ? 1 : 0;
    rumbleOsc.frequency.setTargetAtTime(22 + Math.abs(player.speed) * 0.55, t, 0.05);
    rumbleGain.gain.setTargetAtTime(kerb * 0.07, t, 0.03);
  }
  const rpmNorm = Math.max(0, Math.min(1, (player.rpm - 4500) / 8500));
  const baseFreq = 72 + rpmNorm * 215 + (player.drs ? 24 : 0);
  engOsc1.frequency.setTargetAtTime(baseFreq, t, 0.025);
  engOsc2.frequency.setTargetAtTime(baseFreq * 1.503, t, 0.025);
  const thr = player.phys ? player.phys.thr : (input.gas ? 1 : 0);
  const cut = player.phys && (player.phys.limiter || player.phys.shiftT > 0) ? 0.45 : 1;
  engFilter.frequency.setTargetAtTime((380 + rpmNorm * 1650 + thr * 420) * cut, t, 0.02);
  const targetVol = state.phase === 'countdown' ? 0.045 : (0.035 + rpmNorm * 0.06 + thr * 0.032) * cut;
  if (engSampleReady && engSampleSrc && engSampleGain) {
    engSampleSrc.playbackRate.setTargetAtTime(0.55 + rpmNorm * 1.45 + (player.drs ? 0.08 : 0), t, 0.03);
    engSampleFilter.frequency.setTargetAtTime((900 + rpmNorm * 3200 + thr * 900) * cut, t, 0.03);
    engSampleGain.gain.setTargetAtTime(targetVol * 2.4, t, 0.04);
    engGain.gain.setTargetAtTime(targetVol * 0.25, t, 0.04);
  } else {
    engGain.gain.setTargetAtTime(targetVol, t, 0.04);
  }
  if (engOsc3 && ersGain) {
    engOsc3.frequency.setTargetAtTime(1350 + rpmNorm * 2300 + (player.drs ? 420 : 0), t, 0.04);
    ersGain.gain.setTargetAtTime((thr * 0.008 + (input.boost ? 0.012 : 0)) * (0.3 + rpmNorm * 0.7), t, 0.05);
  }
  if (windGain && windFilter) {
    const spNorm = Math.max(0, Math.min(1, (Math.abs(player.speed) - 35) / 55));
    windFilter.frequency.setTargetAtTime(260 + spNorm * 720, t, 0.08);
    windGain.gain.setTargetAtTime(spNorm * spNorm * 0.035, t, 0.08);
  }
  if (crowdGain) {
    const nearStand = (player.u < 0.07 || player.u > 0.93) ? 1 : 0;
    const crowdVol = nearStand && state.phase === 'racing' ? (0.016 + Math.min(1, Math.abs(player.speed) / 80) * 0.022) : 0;
    crowdGain.gain.setTargetAtTime(crowdVol, t, 0.25);
  }
}

/* ===================== 1. TRACK SPLINE (REAL LUSAIL DATA) ===================== */
function buildTrackSpline(rawPts, cfg = CIRCUITS.lusail) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of rawPts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const k = RAW_TO_UNITS * (cfg.scaleMul || 1);
  const angle = -0.32;
  const ca = Math.cos(angle), sa = Math.sin(angle);
  state.rawXform = { cx, cy, k, ca, sa };

  const ctrl = rawPts.map(([x, y]) => {
    const nx = (x - cx) * k;
    const ny = -(y - cy) * k;
    return { x: nx * ca - ny * sa, z: nx * sa + ny * ca };
  });
  // Drop a duplicated closing point, then resample a closed centripetal Catmull-Rom to TRACK_STEP metres
  const c0 = ctrl[0], cl = ctrl[ctrl.length - 1];
  if (Math.hypot(c0.x - cl.x, c0.z - cl.z) < 1) ctrl.pop();
  const pts = resampleClosed(ctrl, TRACK_STEP);
  const nRaw = ctrl.length;

  const n = pts.length;
  const R = n / nRaw; // index windows below were tuned for the raw OpenF1 spacing
  // Optional overpass elevation (Suzuka figure-8 crossover bridge)
  if (cfg.bridge) {
    const { u, height, sigma } = cfg.bridge;
    for (let i = 0; i < n; i++) {
      let du = Math.abs(i / n - u);
      if (du > 0.5) du = 1 - du;
      pts[i].y = height * Math.exp(-(du * du) / (2 * sigma * sigma));
    }
  }
  let perim = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    perim += Math.hypot(b.x - a.x, b.z - a.z);
  }
  state.trackLen = perim;
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 2 + n) % n];
    const next = pts[(i + 2) % n];
    const tx = next.x - prev.x;
    const tz = next.z - prev.z;
    const len = Math.hypot(tx, tz) || 1;
    pts[i].tx = tx / len;
    pts[i].tz = tz / len;
    pts[i].nx = -pts[i].tz;
    pts[i].nz = pts[i].tx;
  }
  for (let i = 0; i < n; i++) {
    const w4 = Math.round(4 * R);
    const p2 = pts[(i - w4 + n) % n];
    const n2 = pts[(i + w4) % n];
    const a1 = Math.atan2(p2.tz, p2.tx);
    const a2 = Math.atan2(n2.tz, n2.tx);
    let da = Math.abs(a2 - a1);
    if (da > Math.PI) da = 2 * Math.PI - da;
    pts[i].curv = Math.min(1, da * 1.55);
  }
  // Signed curvature (1/units) smoothed, plus distance along the lap
  const kRaw = [];
  let cum = 0;
  for (let i = 0; i < n; i++) {
    pts[i].s = cum;
    const nx2 = pts[(i + 1) % n];
    cum += Math.hypot(nx2.x - pts[i].x, nx2.z - pts[i].z);
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    let dth = Math.atan2(b.tz, b.tx) - Math.atan2(a.tz, a.tx);
    while (dth > Math.PI) dth -= Math.PI * 2;
    while (dth < -Math.PI) dth += Math.PI * 2;
    const ds = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    kRaw.push(dth / ds);
  }
  for (let i = 0; i < n; i++) {
    let acc = 0, accW = 0;
    const w12 = Math.round(12 * R);
    for (let k = -w12; k <= w12; k++) {
      const v = kRaw[(i + k + n) % n];
      if (Math.abs(k) <= 3) { pts[i].kc = (pts[i].kc || 0) + v / 7; }
      acc += v; accW++;
    }
    pts[i].kWide = acc / accW;
  }
  // Racing line: hug the inside of the corner around the apex
  const hw = cfg.halfW || 8.4;
  for (let i = 0; i < n; i++) {
    const k = pts[i].kWide;
    pts[i].rl = Math.sign(k) * Math.min(1, Math.abs(k) / 0.012) * hw * 0.58;
  }

  // Minimap bounding box
  let bx0 = Infinity, bx1 = -Infinity, bz0 = Infinity, bz1 = -Infinity;
  for (const p of pts) {
    if (p.x < bx0) bx0 = p.x;
    if (p.x > bx1) bx1 = p.x;
    if (p.z < bz0) bz0 = p.z;
    if (p.z > bz1) bz1 = p.z;
  }
  state.minimapBounds = { bx0, bx1, bz0, bz1 };
  state.idxScale = R;
  buildTrackGrid(pts);
  buildSpeedProfile(pts, cfg.grip || 1);
  return pts;
}

function resampleClosed(ctrl, step) {
  const m = ctrl.length;
  const P = (i) => ctrl[((i % m) + m) % m];
  // Dense centripetal Catmull-Rom samples, then walk them at an even arc-length step
  const dense = [];
  for (let i = 0; i < m; i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    const segs = Math.max(4, Math.ceil(Math.hypot(p2.x - p1.x, p2.z - p1.z) / 0.5));
    for (let s = 0; s < segs; s++) {
      const t = s / segs, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      dense.push({ x: f(p0.x, p1.x, p2.x, p3.x), z: f(p0.z, p1.z, p2.z, p3.z) });
    }
  }
  let total = 0;
  for (let i = 0; i < dense.length; i++) {
    const a = dense[i], b = dense[(i + 1) % dense.length];
    total += Math.hypot(b.x - a.x, b.z - a.z);
  }
  const n = Math.round(total / step);
  const st = total / n;
  const out = [{ x: dense[0].x, z: dense[0].z, y: 0 }];
  let acc = 0, target = st;
  for (let i = 0; i < dense.length && out.length < n; i++) {
    const a = dense[i], b = dense[(i + 1) % dense.length];
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    while (acc + L >= target && out.length < n) {
      const f = (target - acc) / (L || 1);
      out.push({ x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, y: 0 });
      target += st;
    }
    acc += L;
  }
  return out;
}

// OpenF1 decimetre frame -> world metres (same transform as the track)
function rawToWorld(x, y) {
  const { cx, cy, k, ca, sa } = state.rawXform;
  const nx = (x - cx) * k, ny = -(y - cy) * k;
  return { x: nx * ca - ny * sa, z: nx * sa + ny * ca };
}

// Uniform grid over the centre-line so "is this spot clear of the track" queries stay fast at 1:1 scale
const GRID_CELL = 24;
function buildTrackGrid(pts) {
  const g = new Map();
  pts.forEach((p, i) => {
    const key = Math.floor(p.x / GRID_CELL) + ',' + Math.floor(p.z / GRID_CELL);
    if (!g.has(key)) g.set(key, []);
    g.get(key).push(i);
  });
  state.trackGrid = g;
}

// Realistic speed trace: corner speed from lateral grip, then braking/traction limits along the lap
function buildSpeedProfile(pts, grip = 1) {
  const n = pts.length;
  // Same grip, downforce, drag and power numbers as the player's car (see CAR), so the AI drives the car's real limit
  const V_MAX = 89;
  const latA = (vv) => gripAccel(vv, CAR.mu * grip) * 0.97;
  const aBrk = (vv) => gripAccel(vv, CAR.mu * grip) * 0.93 + (CAR.cd * vv * vv) / CAR.m;
  const aAcc = (vv) => Math.min(gripAccel(vv, CAR.mu * grip) * 0.5, enginePower(11000) / (CAR.m * Math.max(vv, 5))) - (CAR.cd * vv * vv) / CAR.m;
  const v = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let k = 0;
    let kPeak = 0;
    for (let j = -3; j <= 3; j++) {
      const kj = Math.abs(pts[(i + j + n) % n].kc || 0);
      k += kj;
      if (Math.abs(j) <= 1) kPeak = Math.max(kPeak, kj);
    }
    // Tight hairpins: the averaged curvature underestimates the apex, so respect most of the peak
    k = Math.max(k / 7, kPeak * 0.8);
    // Solve v^2 * k = latA(v): corner speed with downforce (fixed-point, converges in a few steps)
    let vc = 30;
    for (let it = 0; it < 14; it++) vc = Math.min(V_MAX, Math.sqrt(latA(vc) / Math.max(1e-5, k)));
    v[i] = vc;
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let i = n - 1; i >= 0; i--) {
      const nx = (i + 1) % n;
      const ds = Math.hypot(pts[nx].x - pts[i].x, pts[nx].z - pts[i].z);
      v[i] = Math.min(v[i], Math.sqrt(v[nx] * v[nx] + 2 * aBrk(v[nx]) * ds));
    }
    for (let i = 0; i < n; i++) {
      const pv = (i - 1 + n) % n;
      const ds = Math.hypot(pts[i].x - pts[pv].x, pts[i].z - pts[pv].z);
      v[i] = Math.min(v[i], Math.sqrt(v[pv] * v[pv] + 2 * Math.max(0, aAcc(v[pv])) * ds));
    }
  }
  state.speedProfile = v;
  state.refLap = estimateRefLap();
}
function profileSpeed(u) {
  const v = state.speedProfile, n = v.length;
  const f = (((u % 1) + 1) % 1) * n, i0 = Math.floor(f) % n;
  return v[i0] + (v[(i0 + 1) % n] - v[i0]) * (f - Math.floor(f));
}

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (3 * p1 - p0 - 3 * p2 + p3) * t3);
}

function sampleTrack(u) {
  const pts = state.trackPts;
  const n = pts.length;
  const wrapped = ((u % 1) + 1) % 1;
  const idx = wrapped * n;
  const i0 = Math.floor(idx) % n;
  const i1 = (i0 + 1) % n;
  const f = idx - Math.floor(idx);
  const a = pts[i0], b = pts[i1];
  const a0 = pts[(i0 - 1 + n) % n], b1 = pts[(i1 + 1) % n];
  const tx = a.tx + (b.tx - a.tx) * f;
  const tz = a.tz + (b.tz - a.tz) * f;
  const tl = Math.hypot(tx, tz) || 1;
  return {
    x: catmull(a0.x, a.x, b.x, b1.x, f),
    y: catmull(a0.y || 0, a.y || 0, b.y || 0, b1.y || 0, f),
    z: catmull(a0.z, a.z, b.z, b1.z, f),
    tx: tx / tl,
    tz: tz / tl,
    nx: -tz / tl,
    nz: tx / tl,
    curv: a.curv + (b.curv - a.curv) * f,
    kc: a.kc || 0
  };
}

function findNearestTrackPoint(wx, wz, hintIdx = -1) {
  const pts = state.trackPts;
  const n = pts.length;
  let bestIdx = 0;
  let bestD2 = Infinity;

  if (hintIdx >= 0) {
    // Fast local window search around last known index
    const win = 24;
    for (let k = -win; k <= win; k++) {
      const i = (hintIdx + k + n) % n;
      const dx = wx - pts[i].x;
      const dz = wz - pts[i].z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) { bestD2 = d2; bestIdx = i; }
    }
  }
  if (bestD2 > 480) {
    // Full fallback search
    for (let i = 0; i < n; i++) {
      const dx = wx - pts[i].x;
      const dz = wz - pts[i].z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) { bestD2 = d2; bestIdx = i; }
    }
  }
  const p = pts[bestIdx];
  // Project onto the neighbouring segment so progress and height are continuous, not 4 m steps
  const q = pts[(bestIdx + 1) % n], o = pts[(bestIdx - 1 + n) % n];
  const along = (wx - p.x) * p.tx + (wz - p.z) * p.tz;
  let f;
  if (along >= 0) f = Math.min(1, along / (Math.hypot(q.x - p.x, q.z - p.z) || 1));
  else f = -Math.min(1, -along / (Math.hypot(p.x - o.x, p.z - o.z) || 1));
  const u = (((bestIdx + f) / n) % 1 + 1) % 1;
  const s = sampleTrack(u);
  const latDist = (wx - s.x) * s.nx + (wz - s.z) * s.nz;
  return { idx: bestIdx, u, latDist, pt: p, y: s.y };
}

/* ===================== 2. PROCEDURAL TEXTURES ===================== */
function makeToonGradient() {
  const data = new Uint8Array([95, 95, 95, 255, 178, 178, 178, 255, 255, 255, 255, 255]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}

function makeAsphaltTexture(mode) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = mode === 'night' ? '#171922' : '#2e3440';
  ctx.fillRect(0, 0, 256, 256);

  const groove = ctx.createLinearGradient(0, 0, 256, 0);
  groove.addColorStop(0, 'rgba(0,0,0,0)');
  groove.addColorStop(0.35, 'rgba(0,0,0,0.26)');
  groove.addColorStop(0.5, 'rgba(0,0,0,0.34)');
  groove.addColorStop(0.65, 'rgba(0,0,0,0.26)');
  groove.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = groove;
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 1400; i++) {
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.07)';
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  // Resurfacing seams: faint transverse joins between laid sections of asphalt
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  ctx.fillRect(0, 96, 256, 1);
  ctx.fillRect(0, 224, 256, 1);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 1);
  tex.anisotropy = 8;
  return tex;
}

function makeKerbTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#d0201a';
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = '#f1f2f0';
  ctx.fillRect(0, 64, 64, 64);
  // Rubber picked up on the track-side ramp and thin joins between the kerb blocks
  const g = ctx.createLinearGradient(0, 0, 22, 0);
  g.addColorStop(0, 'rgba(20,20,24,0.35)');
  g.addColorStop(1, 'rgba(20,20,24,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 22, 128);
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.fillRect(0, 0, 64, 1);
  ctx.fillRect(0, 64, 64, 1);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeToonDesertTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#e8c48e';
  ctx.fillRect(0, 0, 512, 512);
  // soft wind-blown patches
  for (let i = 0; i < 46; i++) {
    const x = Math.random() * 512, y = Math.random() * 512, r = 30 + Math.random() * 70;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const tone = Math.random() < 0.5 ? '214,164,104' : '246,220,170';
    g.addColorStop(0, `rgba(${tone},0.35)`);
    g.addColorStop(1, `rgba(${tone},0)`);
    ctx.fillStyle = g;
    for (const ox of [-512, 0, 512]) for (const oy of [-512, 0, 512]) {
      ctx.save(); ctx.translate(ox, oy); ctx.fillRect(x - r, y - r, r * 2, r * 2); ctx.restore();
    }
  }
  // tileable wind ripples
  ctx.strokeStyle = 'rgba(190,140,84,0.28)';
  ctx.lineWidth = 2;
  for (let row = 0; row < 26; row++) {
    const y0 = row * (512 / 26), ph = Math.random() * Math.PI * 2;
    ctx.beginPath();
    for (let x = 0; x <= 512; x += 8) {
      const y = y0 + Math.sin((x / 512) * Math.PI * 4 + ph) * 5;
      x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // grit specks
  for (let i = 0; i < 1600; i++) {
    ctx.fillStyle = Math.random() < 0.5 ? 'rgba(120,84,48,0.35)' : 'rgba(255,240,210,0.5)';
    ctx.fillRect(Math.random() * 512, Math.random() * 512, 1.5, 1.5);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(26, 26);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCheckerTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d');
  for (let x = 0; x < 8; x++) {
    for (let y = 0; y < 4; y++) {
      ctx.fillStyle = (x + y) % 2 === 0 ? '#ffffff' : '#090b10';
      ctx.fillRect(x * 16, y * 16, 16, 16);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.magFilter = THREE.NearestFilter;
  return tex;
}

/* ===================== 3. BUILD 3D CIRCUIT WORLD ===================== */
// Offsets toward the centre of a tight turn are clamped so ribbons never fold over themselves
function safeOffset(p, o) {
  const k = p.kc || 0;
  if (o * k <= 0 || Math.abs(k) < 1e-4) return o;
  return Math.sign(o) * Math.min(Math.abs(o), 0.82 / Math.abs(k));
}

function buildRibbonCustom(pts, innerFn, outerFn, yHeight, vTile = 20, range = null) {
  const n = pts.length;
  const positions = [];
  const uvs = [];
  const indices = [];
  const i0 = range ? range[0] : 0;
  const i1 = range ? range[1] : n;
  for (let i = i0; i <= i1; i++) {
    const p = pts[((i % n) + n) % n];
    const py = (p.y || 0) + yHeight;
    const oi = safeOffset(p, innerFn(p, i));
    const oo = safeOffset(p, outerFn(p, i));
    positions.push(
      p.x + p.nx * oi, py, p.z + p.nz * oi,
      p.x + p.nx * oo, py, p.z + p.nz * oo
    );
    const lapS = p.s + Math.floor(i / n) * state.trackLen;
    const v = lapS / vTile;
    uvs.push(0, v, 1, v);
  }
  for (let i = 0; i < i1 - i0; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    indices.push(a, b, c, b, d, c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildRibbonGeometry(pts, innerOffset, outerOffset, yHeight, vTile = 20, range = null) {
  return buildRibbonCustom(pts, () => innerOffset, () => outerOffset, yHeight, vTile, range);
}

// Kerb runs on one side: the inside of each corner (turn-in to apex) and the outside of its exit.
// Flags pts[i].kerbL / kerbR so the physics only rumbles where a kerb is actually drawn.
function markKerbs(pts, side) {
  const n = pts.length, key = side > 0 ? 'kerbR' : 'kerbL';
  const sk = pts.map((_, i) => {
    let a = 0;
    for (let k = -3; k <= 3; k++) a += pts[(i + k + n) % n].kWide || 0;
    return a / 7;
  });
  const flag = new Array(n).fill(false);
  const R_MAX = 200; // gently curving straights (Suzuka, Albert Park) carry no kerbs
  for (let i = 0; i < n; i++) {
    if (Math.abs(sk[i]) < 1 / R_MAX) continue;
    if (Math.sign(sk[i]) === side) for (let k = -2; k <= 2; k++) flag[(i + k + n) % n] = true;
    else for (let k = 2; k <= 9; k++) flag[(i + k) % n] = true;
  }
  const start = flag.indexOf(false);
  const runs = [];
  if (start < 0) return runs;
  let a = -1;
  for (let j = 1; j <= n; j++) {
    const i = start + j;
    const f = flag[i % n];
    if (f && a < 0) a = i;
    if (!f && a >= 0) { if (i - a >= 4) runs.push([a, i - 1]); a = -1; }
  }
  for (const p of pts) p[key] = false;
  for (const [i0, i1] of runs) for (let i = i0; i <= i1; i++) pts[i % n][key] = true;
  return runs;
}

// Raised kerb profile: flush with the track edge, ramps up, flat top, lip down to the run-off.
// Stripes are 1.2 m red / 1.2 m white along the real distance, and the ends taper into the ground.
function buildKerbGeometry(pts, side, runs) {
  if (!runs.length) return null;
  const n = pts.length, hw = TRACK_HALF_W;
  const prof = [[hw, 0.046, 0], [hw + 0.3, 0.1, 0.27], [hw + 1.1, 0.1, 0.95], [hw + 1.16, 0.03, 1]];
  const pos = [], uv = [], idx = [];
  let base = 0;
  for (const [i0, i1] of runs) {
    const len = i1 - i0 + 1;
    let s = 0;
    for (let j = 0; j < len; j++) {
      const p = pts[(i0 + j) % n];
      if (j) { const q = pts[(i0 + j - 1) % n]; s += Math.hypot(p.x - q.x, p.z - q.z); }
      const e = Math.min(1, j / 2, (len - 1 - j) / 2);
      for (const [d, y, u] of prof) {
        const o = safeOffset(p, side * d);
        pos.push(p.x + p.nx * o, (p.y || 0) + 0.046 + (y - 0.046) * e, p.z + p.nz * o);
        uv.push(u, s / 2.4);
      }
      if (j) for (let c = 0; c < 3; c++) {
        const a0 = base + (j - 1) * 4 + c, b0 = base + j * 4 + c;
        idx.push(a0, a0 + 1, b0, a0 + 1, b0 + 1, b0);
      }
    }
    base += len * 4;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function addOutlineShell(mesh, scale = 1.09) {
  const mat = new THREE.MeshBasicMaterial({ color: 0x090b10, side: THREE.BackSide });
  const shell = new THREE.Mesh(mesh.geometry, mat);
  shell.scale.setScalar(scale);
  shell.visible = isToonTheme();
  mesh.add(shell);
  outlineMeshes.push(shell);
  return shell;
}

/* ===================== LOOK: "REAL LIGHT" (?look=real) ===================== */
// Same clean shapes, physically based light: PBR materials, sky-lit environment, soft shadows,
// ambient occlusion, aerial-perspective haze and bloom. No ink outlines, no stepped toon bands.
// LOOK: 'real' (full), 'lite' (real light without AO, for phones) or 'toon' (original outlined style)
const IS_PHONE = window.matchMedia('(pointer: coarse)').matches || Math.min(window.innerWidth, window.innerHeight) < 600;
const LOOK = (() => {
  let v = new URLSearchParams(location.search).get('look');
  if (!v) { try { v = localStorage.getItem('apexLook'); } catch (err) { /* ignore */ } }
  return ['real', 'lite', 'toon'].includes(v) ? v : (IS_PHONE ? 'lite' : 'real');
})();
const REAL = LOOK !== 'toon';
let composer = null, gtaoPass = null, bloomPass = null, realEnvRT = null, pmremGen = null;
let finishPass, roadMirror;
const realMatCache = new WeakMap();
const realMatPairs = new Map();
let realTick = 0;
const REAL_SKY = {};

function realMat(m) {
  if (!m || !m.isMeshToonMaterial) return m;
  let r = realMatCache.get(m);
  if (!r) {
    r = new THREE.MeshStandardMaterial({
      map: m.map, alphaMap: m.alphaMap, emissiveMap: m.emissiveMap, transparent: m.transparent, opacity: m.opacity,
      side: m.side, vertexColors: m.vertexColors, alphaTest: m.alphaTest, depthWrite: m.depthWrite,
      roughness: 0.86, metalness: 0, envMapIntensity: 0.85, polygonOffset: m.polygonOffset,
      polygonOffsetFactor: m.polygonOffsetFactor, polygonOffsetUnits: m.polygonOffsetUnits
    });
    if (m.userData.pbr) Object.assign(r, { roughness: 1, metalness: m.userData.pbr.metalnessMap ? 1 : 0, envMapIntensity: 1 }, m.userData.pbr);
    r.color = m.userData.pbr && m.userData.pbr.color ? m.userData.pbr.color : m.color;
    r.emissive = m.emissive;
    r.emissiveIntensity = m.emissiveIntensity;
    realMatCache.set(m, r);
    realMatPairs.set(m, r);
    r.addEventListener('dispose', () => {
      realMatPairs.delete(m);
      realMatCache.delete(m);
    });
  }
  return r;
}

function realConvert(root = scene) {
  root.traverse((o) => {
    if (!o.isMesh && !o.isInstancedMesh) return;
    if (Array.isArray(o.material)) o.material = o.material.map(realMat);
    else if (o.material && o.material.isMeshToonMaterial) {
      o.material = realMat(o.material);
      if (!o.material.transparent && o.geometry && o.geometry.type !== 'PlaneGeometry') o.castShadow = true;
    }
  });
  for (const shell of outlineMeshes) shell.visible = false;
  for (const e of carMeshes.values()) {
    const paint = realMatCache.get(e.bodyMatToon);
    if (paint) { paint.roughness = 0.32; paint.metalness = 0.15; paint.envMapIntensity = 1.2; }
    const carbon = realMatCache.get(e.carbonMatToon);
    if (carbon) { carbon.roughness = 0.45; carbon.metalness = 0.2; }
    for (const bp of e.bodyParts) bp.material = paint || bp.material;
    for (const cp of e.carbonParts) cp.material = carbon || cp.material;
    const liv = realMatCache.get(e.liveryMatToon);
    if (liv) { liv.roughness = 0.3; liv.metalness = 0.2; liv.envMapIntensity = 1.25; }
    for (const lp of e.liveryParts) lp.material = liv || lp.material;
  }
  for (const [m, r] of realMatPairs) {
    r.emissiveIntensity = m.emissiveIntensity;
    r.opacity = m.opacity;
    r.visible = m.visible;
    if (!(m.userData.pbr && m.userData.pbr.map) && r.map !== m.map) { r.map = m.map; r.needsUpdate = true; }
  }
}

function bindLookRow() {
  document.body.dataset.look = LOOK;
  document.querySelectorAll('#lookRow [data-look]').forEach((b) => {
    b.classList.toggle('active', b.dataset.look === LOOK);
    b.addEventListener('click', () => {
      if (b.dataset.look === LOOK) return;
      try { localStorage.setItem('apexLook', b.dataset.look); } catch (err) { /* ignore */ }
      const u = new URL(location.href);
      u.searchParams.delete('look');
      location.href = u.toString();
    });
  });
}

function initRealLook() {
  bindLookRow();
  if (!REAL) return;
  REAL_SKY.day = makeSkyGradientTex([[0, '#2f63ad'], [0.3, '#5f92d0'], [0.46, '#a9c6e6'], [0.52, '#cfdcea'], [1, '#8a97a3']]);
  REAL_SKY.sunset = makeSkyGradientTex([[0, '#1f2a52'], [0.3, '#5c5a86'], [0.43, '#c98a78'], [0.5, '#ffb877'], [0.54, '#ffd09a'], [1, '#4a3a32']]);
  REAL_SKY.night = makeSkyGradientTex([[0, '#03050c'], [0.4, '#0a1022'], [0.5, '#1a2236'], [1, '#05070d']]);
  REAL_SKY.storm = makeSkyGradientTex([[0, '#3b4451'], [0.45, '#6c7683'], [0.52, '#8b949e'], [1, '#3a4048']]);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const lite = LOOK === 'lite';
  sunLight.shadow.mapSize.set(lite ? 2048 : 4096, lite ? 2048 : 4096);
  if (lite) renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  Object.assign(sunLight.shadow.camera, { left: -80, right: 80, top: 80, bottom: -80 });
  sunLight.shadow.camera.updateProjectionMatrix();
  sunLight.shadow.bias = -0.000055;
  sunLight.shadow.normalBias = 0.024;
  sunLight.shadow.radius = 3;
  pmremGen = new THREE.PMREMGenerator(renderer);
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  if (!lite) {
    gtaoPass = new GTAOPass(scene, camera, window.innerWidth, window.innerHeight);
    limitOcclusion(gtaoPass);
    gtaoPass.updateGtaoMaterial({ radius: 1.6, distanceExponent: 1.4, thickness: 1.5, scale: 1.1, samples: 12 });
    gtaoPass.blendIntensity = 0.85;
    // Smoke, spray, glass and glows must not cast AO: hide sprites and see-through meshes in the AO depth/normal pass
    gtaoPass.overrideVisibility = function () {
      const cache = this._visibilityCache;
      this.scene.traverseVisible((o) => {
        const m = o.material;
        if (o.isPoints || o.isLine || o.isSprite || m?.alphaTest > 0 || (m?.transparent && m.opacity < 0.95)) {
          cache.set(o, true);
          o.visible = false;
        }
      });
    };
    gtaoPass.restoreVisibility = function () {
      for (const o of this._visibilityCache.keys()) o.visible = true;
      this._visibilityCache.clear();
    };
    composer.addPass(gtaoPass);
  }
  const bs = lite ? 0.5 : 1;
  bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth * bs, window.innerHeight * bs), 0.22, 0.55, 0.92);
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());
  if (!lite) {
    finishPass = cameraFinish();
    composer.addPass(finishPass);
    roadMirror = wetRoad();
  }
  if (!lite) loadTeamCar('mclaren');
}

const REAL_HDRI_CACHE = {};
const rgbeLoader = new RGBELoader();
const pbrTexLoader = new THREE.TextureLoader();

function loadPbrTex(url, srgb = false, repX = 1, repY = 1) {
  const t = pbrTexLoader.load(url);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repX, repY);
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const PBR_TRACK = {
  map: loadPbrTex('./assets/textures/asphalt_track_diffuse.jpg', true, 1.5, 1),
  normalMap: loadPbrTex('./assets/textures/asphalt_track_nor_gl.jpg', false, 1.5, 1),
  roughnessMap: loadPbrTex('./assets/textures/asphalt_track_rough.jpg', false, 1.5, 1),
  normalScale: new THREE.Vector2(0.85, 0.85),
};
const PBR_PIT = {
  map: loadPbrTex('./assets/textures/asphalt_pit_lane_diffuse.jpg', true, 1, 1),
  normalMap: loadPbrTex('./assets/textures/asphalt_pit_lane_nor_gl.jpg', false, 1, 1),
  roughnessMap: loadPbrTex('./assets/textures/asphalt_pit_lane_rough.jpg', false, 1, 1),
  normalScale: new THREE.Vector2(0.75, 0.75),
};
const PBR_CONCRETE = {
  map: loadPbrTex('./assets/textures/brushed_concrete_diffuse.jpg', true, 2, 1),
  normalMap: loadPbrTex('./assets/textures/brushed_concrete_nor_gl.jpg', false, 2, 1),
  normalScale: new THREE.Vector2(0.6, 0.6),
};
const PBR_GRASS = {
  map: loadPbrTex('./assets/textures/aerial_grass_rock_diffuse.jpg', true, 240, 240),
  roughnessMap: loadPbrTex('./assets/textures/aerial_grass_rock_rough.jpg', false, 240, 240),
};
const sharedSurfaceMaps = new Set([PBR_TRACK, PBR_PIT, PBR_CONCRETE, PBR_GRASS]
  .flatMap(surface => Object.values(surface).filter(value => value.isTexture)));

function applyHdriEnv(theme, tex, rig) {
  if (!REAL || !pmremGen || state.theme !== theme) return;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  if (realEnvRT) realEnvRT.dispose();
  realEnvRT = pmremGen.fromEquirectangular(tex);
  scene.environment = realEnvRT.texture;
  scene.environmentIntensity = rig.env;
  scene.background = tex;
  scene.backgroundIntensity = rig.background;
  if (skyDomeMesh) skyDomeMesh.visible = false;
}

// Per-theme light rig for the real look (called at the end of applyTheme)
function applyRealTheme(theme) {
  if (!REAL) return;
  const rig = {
    day: { sun: 0xffedd0, si: 3.6, sky: 0xabcaff, gnd: 0x85735c, hi: 0.42, env: 0.38, background: 0.53, fog: 0xb1cbee, fd: 0.00136, exp: 0.82, bloom: 0.10 },
    sunset: { sun: 0xffb371, si: 3.9, sky: 0xbacaff, gnd: 0x946043, hi: 0.68, env: 0.33, background: 0.58, fog: 0xbfa5a1, fd: 0.00126, exp: 0.92, bloom: 0.14 },
    night: { sun: 0xd9e6ff, si: 1.92, sky: 0x99baff, gnd: 0x212431, hi: 0.59, env: 0.34, background: 0.052, fog: 0x243352, fd: 0.0024, exp: 0.98, bloom: 0.23 },
    storm: { sun: 0xe4edff, si: 0.63, sky: 0x9db8dc, gnd: 0x444352, hi: 0.57, env: 0.32, background: 0.32, fog: 0x97acbc, fd: 0.005, exp: 0.81, bloom: 0.13 }
  }[theme];
  sunLight.color.setHex(rig.sun);
  sunLight.intensity = rig.si;
  hemiLight.color.setHex(rig.sky);
  hemiLight.groundColor.setHex(rig.gnd);
  hemiLight.intensity = rig.hi;
  state.sunBase = rig.si;
  state.hemiBase = rig.hi;
  rimLight.intensity = 0;
  scene.fog = new THREE.FogExp2(rig.fog, rig.fd);
  updateHorizonColors();
  scene.background = new THREE.Color(rig.fog);
  renderer.toneMappingExposure = rig.exp;
  if (bloomPass) bloomPass.strength = rig.bloom;
  skyDomeMesh.visible = true;
  skyDomeMesh.material.map = REAL_SKY[theme];
  skyDomeMesh.material.needsUpdate = true;
  if (cloudGroup) cloudGroup.visible = false;
  // Photographic Poly Haven CC0 HDRI sky + IBL environment (cached per theme)
  if (REAL_HDRI_CACHE[theme]) {
    applyHdriEnv(theme, REAL_HDRI_CACHE[theme], rig);
  } else {
    if (pmremGen) {
      const envScene = new THREE.Scene();
      envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), new THREE.MeshBasicMaterial({ map: REAL_SKY[theme], side: THREE.BackSide })));
      if (realEnvRT) realEnvRT.dispose();
      realEnvRT = pmremGen.fromScene(envScene, 0.04);
      scene.environment = realEnvRT.texture;
      scene.environmentIntensity = rig.env;
    }
    rgbeLoader.load(`./assets/hdris/${theme}.hdr`, (hdrTex) => {
      // The night panorama contains a 79,872-unit light source that swamps bloom.
      if (theme === 'night') {
        const pixels = hdrTex.image.data;
        const limit = hdrTex.type === THREE.HalfFloatType ? THREE.DataUtils.toHalfFloat(18) : 18;
        for (let i = 0; i < pixels.length; i++) pixels[i] = Math.min(pixels[i], limit);
      }
      REAL_HDRI_CACHE[theme] = hdrTex;
      applyHdriEnv(theme, hdrTex, rig);
    });
  }
  realConvert();
}

function renderReal() {
  if (++realTick % 20 === 0) realConvert();
  if (finishPass) {
    const driving = ['chase', 'cockpit', 'onboard', 'wing'].includes(state.camMode) && !CINE.on;
    finishPass.uniforms.velocity.value = driving ? THREE.MathUtils.smoothstep(state.player?.speed || 0, 34, 92) : 0;
  }
  if (roadMirror && state.theme === 'storm') {
    roadMirror.render(renderer, scene, camera, asphaltMesh, (state.player?.y || 0) + .04);
  }
  composer.render();
}

function initThreeScene() {
  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  scene3dEl.appendChild(renderer.domElement);

  scene = new THREE.Scene();
  toonGradientMap = makeToonGradient();
  camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.3, 6000);

  hemiLight = new THREE.HemisphereLight(0xe0f2fe, 0xd9a066, 1.1);
  scene.add(hemiLight);

  sunLight = new THREE.DirectionalLight(0xffffff, 2.0);
  sunLight.position.set(160, 240, 120);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 30;
  sunLight.shadow.camera.far = 750;
  const d = 210;
  sunLight.shadow.camera.left = -d;
  sunLight.shadow.camera.right = d;
  sunLight.shadow.camera.top = d;
  sunLight.shadow.camera.bottom = -d;
  sunLight.shadow.bias = -0.0005;
  scene.add(sunLight);

  rimLight = new THREE.DirectionalLight(0x3b82f6, 0.4);
  rimLight.position.set(-180, 90, -160);
  scene.add(rimLight);

  nightGroup = new THREE.Group();
  toonGroup = new THREE.Group();
  scene.add(nightGroup, toonGroup);

  const gGeo = new THREE.PlaneGeometry(9000, 9000);
  worldGroundNight = new THREE.Mesh(
    gGeo,
    new THREE.MeshStandardMaterial({ color: 0x06070b, roughness: 0.92 })
  );
  worldGroundNight.rotation.x = -Math.PI / 2;
  worldGroundNight.position.y = -0.25;
  worldGroundNight.receiveShadow = true;
  nightGroup.add(worldGroundNight);

  gridHelper = new THREE.GridHelper(1200, 60, 0x1a1e2e, 0x0f121c);
  gridHelper.position.y = -0.22;
  nightGroup.add(gridHelper);

  worldGroundToon = new THREE.Mesh(
    gGeo,
    new THREE.MeshToonMaterial({ map: makeToonDesertTexture(), gradientMap: toonGradientMap })
  );
  worldGroundToon.rotation.x = -Math.PI / 2;
  worldGroundToon.position.y = -0.25;
  worldGroundToon.receiveShadow = true;
  toonGroup.add(worldGroundToon);

  scene.add(sunLight.target);
  buildSkyDome();
  buildSparks();
  buildSmoke();
  buildHaze();
  buildRainAndSpray();
}

function disposeObject(root, extraMaterials = []) {
  const materials = new Set(extraMaterials);
  root.traverse((o) => {
    if (o.isInstancedMesh) o.dispose();
    if (o.geometry) o.geometry.dispose();
    if (Array.isArray(o.material)) o.material.forEach(m => materials.add(m));
    else if (o.material) materials.add(o.material);
  });
  const maps = new Set();
  for (const m of materials) {
    if (!m) continue;
    for (const k of ['map', 'emissiveMap', 'normalMap', 'roughnessMap', 'alphaMap']) {
      if (m[k] && !sharedSurfaceMaps.has(m[k])) maps.add(m[k]);
    }
    m.dispose();
  }
  for (const map of maps) map.dispose();
}

function buildWorldForCircuit() {
  if (worldGroup) {
    scene.remove(worldGroup);
    // Weather switches leave inactive surface materials outside the scene graph.
    const surfaces = [asphaltMatToon, asphaltMatStorm, asphaltMatNight, runoffMatToon, runoffMatNight, kerbMatToon, kerbMatNight];
    disposeObject(worldGroup, surfaces.flatMap(mat => [mat, realMatCache.get(mat)]));
  }
  kerbMeshes = [];
  terrainVtxCache = new Map();
  state.landMask = null;
  gantryLights = [];
  marshalLedMats = [];
  nightEmissiveMats = [];
  nightDimMats = [];
  floodSpots = [];
  tunnelRoof = [];
  horizonLayers = [];
  standFootprints.length = 0;
  if (horizonGroup) { scene.remove(horizonGroup); horizonGroup.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); horizonGroup = null; }
  animatedProps = [];
  ferrisWheel = null;
  worldGroup = new THREE.Group();
  circuitNightGroup = new THREE.Group();
  circuitToonGroup = new THREE.Group();
  worldGroup.add(circuitNightGroup, circuitToonGroup);
  scene.add(worldGroup);

  buildCircuitWorld();
  buildTracksideLandmarks();
  buildBiome(CIRCUITS[state.circuit].biome);
  buildTvStations();

  outlineMeshes = outlineMeshes.filter((m) => {
    let o = m;
    while (o.parent) o = o.parent;
    return o === scene;
  });
}

async function loadCircuit(slug) {
  if (!CIRCUITS[slug]) slug = 'lusail';
  const cfg = CIRCUITS[slug];
  const res = await fetch(`./data/${cfg.file}`);
  const data = await res.json();
  if (!state.driversData.length) {
    state.driversData = data.drivers || (await (await fetch(`./data/${CIRCUITS.lusail.file}`)).json()).drivers;
  }
  state.circuit = slug;
  TRACK_HALF_W = cfg.halfW;
  state.trackPts = buildTrackSpline(data.track, cfg);
  PITL = { ok: false };
  state.osm = null;
  try {
    const r = await fetch(`./data/${slug}-buildings.json`);
    if (r.ok) state.osm = prepareOsm(await r.json());
  } catch (e) { state.osm = null; }

  // Swap the ground on the toon material and its real-light twin, or realConvert copies the old map back
  const grass = REAL && ['forest', 'park'].includes(cfg.biome);
  const groundTex = grass ? PBR_GRASS.map : makeGroundTexture(cfg.biome);
  const gm = worldGroundToon.userData.baseMaterial ??= worldGroundToon.material;
  if (gm.map !== PBR_GRASS.map) gm.map?.dispose();
  gm.map = groundTex;
  if (REAL) {
    const twin = realMat(gm);
    twin.map = groundTex;
    twin.roughnessMap = grass ? PBR_GRASS.roughnessMap : null;
    twin.needsUpdate = true;
  }
  buildWorldForCircuit();
  setupRaceGrid();
  applyTheme(state.theme);

  $('hudCircuit').textContent = cfg.name;
  $('modalKicker').textContent = `OPEN-SOURCE 3D WEBGL RACER · ${cfg.kicker}`;
  $('finishKicker').textContent = `CHEQUERED FLAG · ${cfg.gp}`;
  $('circuitGrid').querySelectorAll('.circuit-opt').forEach((b) => b.classList.toggle('active', b.dataset.circuit === slug));
}

// Clear of every other part of the circuit (used for scenery placement)
function isClearOfTrack(wx, wz, minDist) {
  if (PITL.ok && inPitZone(wx, wz)) return false;
  const pts = state.trackPts;
  const m2 = minDist * minDist;
  const g = state.trackGrid;
  const r = Math.ceil(minDist / GRID_CELL);
  const gx = Math.floor(wx / GRID_CELL), gz = Math.floor(wz / GRID_CELL);
  for (let ix = gx - r; ix <= gx + r; ix++) {
    for (let iz = gz - r; iz <= gz + r; iz++) {
      const cell = g.get(ix + ',' + iz);
      if (!cell) continue;
      for (const i of cell) {
        const dx = wx - pts[i].x, dz = wz - pts[i].z;
        if (dx * dx + dz * dz < m2) return false;
      }
    }
  }
  return true;
}

/* ===================== 3C. PIT LANE, TEAM GARAGES & PIT CREW (1:1) ===================== */
// Laid out like a real pit complex: pit wall, 7 m fast lane, 5 m working lane with team boxes,
// then 14 m-wide team garages with an upper glass floor. s = metres from the start line.
let PITL = { ok: false };
const PIT_GAR_W = 14;
const PIT_GAR_DEPTH = 15;
const pitSmooth = (t) => { const k = Math.max(0, Math.min(1, t)); return k * k * (3 - 2 * k); };
function pitTrackS(u) { let s = (((u % 1) + 1) % 1) * state.trackLen; if (s > state.trackLen / 2) s -= state.trackLen; return s; }

function pitTeams() {
  const seen = new Map();
  for (const d of state.driversData) if (!seen.has(d.team_name)) seen.set(d.team_name, '#' + (d.team_colour || '888888'));
  return [...seen.entries()].map(([name, color]) => ({ name, color }));
}

function playerTeamName() {
  const pt = state.playerTeam;
  const teams = PITL.teams || [];
  const byName = teams.find((t) => t.name.toLowerCase().startsWith(pt.name.toLowerCase().split(' ')[0]));
  return (byName || teams.find((t) => t.color.toLowerCase() === pt.color.toLowerCase()) || teams[0] || {}).name;
}

function planPitLane() {
  PITL = { ok: false };
  const hw = TRACK_HALF_W, L = state.trackLen;
  const teams = pitTeams();
  const P = {
    ok: false, side: 1, hw, wallD: hw + 2.6, laneD: hw + 7, boxD: hw + 12.4, garD: hw + 15.6,
    ramp: 70, teams, garHalf: (teams.length * PIT_GAR_W) / 2
  };
  const pt = (s, d, side) => { const p = sampleTrack(s / L); return { x: p.x + p.nx * side * d, z: p.z + p.nz * side * d, p }; };
  const okAt = (s, d, side) => {
    const q = pt(s, d, side);
    const k = q.p.kc || 0;
    if (side * k > 0 && 1 / Math.abs(k) < d + 30) return false; // inside of a tight bend
    return isClearOfTrack(q.x, q.z, d - 2.5);
  };
  const garOk = (side) => {
    for (let s = -P.garHalf - 12; s <= P.garHalf + 12; s += 6) {
      if (!okAt(s, P.garD + PIT_GAR_DEPTH + 2, side) || !okAt(s, P.garD + 4, side)) return false;
    }
    return true;
  };
  const reach = (side, dir) => {
    let last = P.garHalf + 12;
    for (let s = P.garHalf + 12; s <= P.garHalf + 170; s += 6) {
      if (!okAt(dir * s, P.laneD + 4, side)) break;
      last = s;
    }
    return last;
  };
  // Score each side: room for the complex, plus real OSM buildings where the real paddock stands
  const osmScore = (side) => {
    if (!state.osm) return 0;
    let a = 0;
    for (const b of state.osm.buildings) {
      const [cx, cz] = b.c;
      const near = findNearestTrackPoint(cx, cz);
      const s = pitTrackS(near.u);
      if (Math.abs(s) < P.garHalf + 40 && near.latDist * side > hw + 6 && near.latDist * side < hw + 60) a += Math.abs(b.A);
    }
    return a;
  };
  const cands = [1, -1].filter(garOk).map((side) => {
    const out = reach(side, 1), inn = reach(side, -1);
    return { side, out, inn, score: Math.min(out, inn) + osmScore(side) * 0.01 };
  }).filter((c) => c.out >= P.garHalf + 12 + P.ramp * 0.8 && c.inn >= P.garHalf + 12 + P.ramp * 0.8);
  if (!cands.length) { PITL = P; return; }
  cands.sort((a, b) => b.score - a.score);
  const c = cands[0];
  P.side = c.side;
  P.sIn = -Math.min(c.inn, P.garHalf + 150);
  P.sOut = Math.min(c.out, P.garHalf + 130);
  P.ramp = Math.min(75, (Math.min(-P.sIn, P.sOut) - P.garHalf - 12) * 0.9);
  P.ok = true;
  teams.forEach((t, i) => { t.s = -P.garHalf + PIT_GAR_W * (i + 0.5); t.busy = null; t.crew = []; t.stop = null; });
  // Exclusion polygon so trackside scenery and OSM buildings stay out of the complex
  const outer = [], inner = [];
  for (let s = P.sIn - 8; s <= P.sOut + 8; s += 6) {
    const dOut = Math.abs(s) < P.garHalf + 20 ? P.garD + PIT_GAR_DEPTH + 8 : P.laneD + 8;
    outer.push(pt(s, dOut, P.side));
    inner.push(pt(s, hw + 0.6, P.side));
  }
  P.zone = [...outer, ...inner.reverse()];
  const xs = P.zone.map((q) => q.x), zs = P.zone.map((q) => q.z);
  P.bb = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  PITL = P;
}

function inPitZone(x, z) {
  const P = PITL;
  if (!P.ok || x < P.bb[0] || x > P.bb[1] || z < P.bb[2] || z > P.bb[3]) return false;
  return pointInPoly(x, z, P.zone);
}

// Lateral distance (on the pit side) of the pit-lane path at s, optionally swinging into a box
function pitPathD(s, boxS = null) {
  const P = PITL;
  const k = Math.min(pitSmooth((s - P.sIn) / P.ramp), pitSmooth((P.sOut - s) / P.ramp));
  let d = P.hw - 2 + (P.laneD - P.hw + 2) * k;
  if (boxS != null) {
    const w = s < boxS ? pitSmooth((s - (boxS - 30)) / 28) : pitSmooth(1 - (s - boxS - 1) / 24);
    d += (P.boxD - P.laneD) * w;
  }
  return d;
}

function pitWorld(s, d) {
  const p = sampleTrack(s / state.trackLen);
  const o = PITL.side * d;
  return { x: p.x + p.nx * o, z: p.z + p.nz * o, y: p.y || 0, p };
}

function makeTeamSignTexture(name, color) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 96;
  const x = c.getContext('2d');
  x.fillStyle = '#0b0f19'; x.fillRect(0, 0, 512, 96);
  x.fillStyle = color; x.fillRect(0, 0, 18, 96); x.fillRect(0, 86, 512, 10);
  x.fillStyle = '#ffffff';
  x.font = '800 54px "Chakra Petch", system-ui, sans-serif';
  x.textBaseline = 'middle';
  x.fillText(name.toUpperCase(), 40, 46, 452);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function buildPitComplex() {
  const P = PITL;
  if (!P.ok) return;
  const L = state.trackLen, n = state.trackPts.length, side = P.side;
  const iIn = Math.floor((P.sIn / L) * n), iOut = Math.ceil((P.sOut / L) * n);
  const sOfI = (i) => (i / n) * L;
  const garWin = (s) => pitSmooth((P.garHalf + 30 - Math.abs(s)) / 20);
  const toon = (color) => new THREE.MeshToonMaterial({ color, gradientMap: toonGradientMap });

  // Pit-lane asphalt, then painted lines
  const laneMat = new THREE.MeshToonMaterial({ map: makeAsphaltTexture('toon'), color: 0xd4d4d8, gradientMap: toonGradientMap, side: THREE.DoubleSide });
  laneMat.userData.pbr = { map: PBR_PIT.map, normalMap: PBR_PIT.normalMap, normalScale: PBR_PIT.normalScale, roughnessMap: PBR_PIT.roughnessMap, roughness: 0.88, metalness: 0.05 };
  const lane = new THREE.Mesh(buildRibbonCustom(state.trackPts,
    () => side * (P.hw + 1.4),
    (p, i) => { const s = sOfI(i); return side * (pitPathD(s) + 3.6 + (P.garD + 0.3 - P.laneD - 3.6) * garWin(s)); },
    0.03, 20, [iIn, iOut]), laneMat);
  lane.receiveShadow = true;
  worldGroup.add(lane);
  const white = new THREE.MeshBasicMaterial({ color: 0xf8fafc, side: THREE.DoubleSide });
  const line = (fnD, a, b, w, mat = white, y = 0.06) => {
    const i0 = Math.floor((a / L) * n), i1 = Math.ceil((b / L) * n);
    if (i1 <= i0) return;
    worldGroup.add(new THREE.Mesh(buildRibbonCustom(state.trackPts, (p, i) => side * (fnD(sOfI(i)) - w / 2), (p, i) => side * (fnD(sOfI(i)) + w / 2), y, 20, [i0, i1]), mat));
  };
  line((s) => pitPathD(s) - 3.6, P.sIn, P.sIn + P.ramp, 0.3); // pit-entry line
  line((s) => pitPathD(s) - 3.6, P.sOut - P.ramp, P.sOut, 0.3); // pit-exit line
  line(() => P.laneD + 3.5, -P.garHalf - 6, P.garHalf + 6, 0.2); // fast lane / working lane
  // Pit speed limit lines across the lane
  for (const s of [P.sIn + P.ramp, P.sOut - P.ramp]) {
    const a = pitWorld(s, P.wallD + 0.5), b = pitWorld(s, P.laneD + 3.5);
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.02, Math.hypot(b.x - a.x, b.z - a.z)), new THREE.MeshBasicMaterial({ color: 0xfacc15 }));
    m.position.set((a.x + b.x) / 2, a.y + 0.06, (a.z + b.z) / 2);
    m.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);
    worldGroup.add(m);
  }

  // Pit wall (1.1 m concrete + 3 m debris fence) between the track and the fast lane
  const wallMat = toon(0xe5e7eb);
  const wallItems = [];
  for (let s = P.sIn + P.ramp * 0.55; s < P.sOut - P.ramp * 0.55; s += 4) {
    const a = pitWorld(s, P.wallD), b = pitWorld(s + 4, P.wallD);
    wallItems.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2, rot: Math.atan2(b.x - a.x, b.z - a.z), len: Math.hypot(b.x - a.x, b.z - a.z) + 0.05, tnx: a.p.nx, tnz: a.p.nz });
  }
  addInstanced(new THREE.BoxGeometry(0.8, 1.1, 1), wallMat, wallItems, (d, t) => { d.position.set(t.x, t.y + 0.55, t.z); d.rotation.set(0, t.rot, 0); d.scale.set(1, 1, t.len); });
  addInstanced(new THREE.BoxGeometry(0.82, 0.12, 1), new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.45, metalness: 0.1 }), wallItems, (d, t) => { d.position.set(t.x, t.y + 1.12, t.z); d.rotation.set(0, t.rot, 0); d.scale.set(1, 1, t.len); }, false);
  // fence leans over the race track, which lies on the -side of the pit wall
  const towardTrack = (t) => Math.cos(t.rot) * -P.side * t.tnx - Math.sin(t.rot) * -P.side * t.tnz;
  buildCatchFence(wallItems.map((t) => ({ ...t, y: t.y + 1.18, rot: t.rot + (towardTrack(t) < 0 ? Math.PI : 0) })));

  // Garages, team pit-wall stands and the paddock building above
  const floorMat = toon(0xcbd5e1), shellMat = toon(0xe2e8f0), roofMat = toon(0x334155), darkMat = toon(0x1e293b);
  const glassMat = new THREE.MeshToonMaterial({ color: 0x7dd3fc, emissive: 0x0c4a6e, emissiveIntensity: 0.2, gradientMap: toonGradientMap });
  nightEmissiveMats.push(glassMat);
  const lightMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
  const blanketGeo = new THREE.CylinderGeometry(0.37, 0.37, 0.36, 14);
  const W = PIT_GAR_W, D = PIT_GAR_DEPTH;
  for (const t of P.teams) {
    const c = pitWorld(t.s, P.garD);
    const ahead = pitWorld(t.s + 1, P.garD);
    const g = new THREE.Group();
    g.position.set(c.x, c.y, c.z);
    // Local frame: +z along the lane, +x away from the track, front of the garage at x = 0
    g.rotation.y = Math.atan2(ahead.x - c.x, ahead.z - c.z);
    // local +x points back towards the track's -normal, so "away from the track" is x * -side
    const box = (w, h, dd, mat, x, y, z, outline = 0) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, dd), mat); m.position.set(-x * side, y, z); m.castShadow = true; m.receiveShadow = true; if (outline) addOutlineShell(m, outline); g.add(m); return m; };
    const teamMat = toon(new THREE.Color(t.color));
    box(D, 0.08, W, floorMat, D / 2, 0.04, 0);
    box(0.4, 5.6, W, teamMat, D, 2.8, 0);                       // back wall in team colour
    box(D, 5.6, 0.3, shellMat, D / 2, 2.8, -W / 2);              // dividing walls
    box(D, 5.6, 0.3, shellMat, D / 2, 2.8, W / 2);
    box(D + 4, 0.5, W + 0.3, roofMat, D / 2 - 2, 5.85, 0, 1.02); // garage roof + canopy over the working lane
    box(D - 2, 3.6, W - 0.6, glassMat, D / 2 + 1, 7.95, 0);       // upper-floor hospitality glass
    box(D, 0.4, W + 0.3, roofMat, D / 2, 9.95, 0);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.8, 1.5), new THREE.MeshBasicMaterial({ map: makeTeamSignTexture(t.name, t.color) }));
    sign.position.set(2.05 * side, 5.3, 0);
    sign.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    g.add(sign);
    for (const z of [-3.5, 3.5]) box(6, 0.08, 0.3, lightMat, D / 2, 5.55, z);       // strip lights
    for (const z of [-5.6, 5.6]) {
      box(1.1, 1.0, 0.7, new THREE.MeshToonMaterial({ color: 0xdc2626, gradientMap: toonGradientMap }), D - 1.2, 0.5, z); // tool trolleys
      box(0.1, 0.9, 1.6, darkMat, D - 0.3, 3.2, z * 0.55);                          // timing monitors
    }
    // Tyre racks: stacks of blanketed tyres ready for the stop
    const blanket = new THREE.MeshToonMaterial({ color: new THREE.Color(t.color).lerp(new THREE.Color(0x0b0f19), 0.35), gradientMap: toonGradientMap });
    for (let k = 0; k < 4; k++) for (let h = 0; h < 2; h++) {
      const ty = new THREE.Mesh(blanketGeo, blanket);
      ty.position.set(-(D - 2.4 - k * 0.85) * side, 0.2 + h * 0.37, -W / 2 + 1);
      ty.castShadow = true;
      g.add(ty);
    }
    // Painted yellow pit-box stop marks on the working lane + overhead air-hose gantry & release light
    const boxX = -(P.garD - P.boxD);
    const markMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.6, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const mark = (w, dd, x, z) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, dd), markMat); m.rotation.x = -Math.PI / 2; m.position.set(-x * side, 0.055, z); g.add(m); };
    mark(0.14, 6.2, boxX - 1.55, 0);
    mark(0.14, 6.2, boxX + 1.55, 0);
    mark(2.8, 0.16, boxX, 1.92);       // front-tyre stop line
    mark(0.85, 0.14, boxX, 2.95);      // front-wing target bar
    mark(0.14, 0.65, boxX, 2.65);      // centre-line stem
    // Overhead F1 gantry boom extending from the garage over the pit box
    const gantryMat = new THREE.MeshStandardMaterial({ color: 0x1e2430, roughness: 0.4, metalness: 0.55 });
    const hoseMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.75 });
    box(0.22, 4.7, 0.22, gantryMat, 0.25, 2.35, -2.2);
    box(0.22, 4.7, 0.22, gantryMat, 0.25, 2.35, 2.2);
    box(Math.abs(boxX) + 1.9, 0.18, 0.22, gantryMat, boxX * 0.5 - 0.65, 4.65, 1.92);
    box(Math.abs(boxX) + 1.9, 0.18, 0.22, gantryMat, boxX * 0.5 - 0.65, 4.65, -1.68);
    box(0.16, 0.16, 4.2, gantryMat, boxX, 4.65, 0.12);
    // Four hanging compressed-air wheel-gun hoses
    for (const [hx, hz] of [[boxX - 1.25, 1.92], [boxX + 1.25, 1.92], [boxX - 1.25, -1.68], [boxX + 1.25, -1.68]]) {
      const hose = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 2.3, 6), hoseMat);
      hose.position.set(-hx * side, 3.5, hz);
      g.add(hose);
    }
    // Overhead release traffic-light housing hanging in front of the driver
    box(0.55, 0.28, 0.18, gantryMat, boxX, 3.05, 2.75);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.5, 6), gantryMat);
    stem.position.set(-boxX * side, 3.85, 2.75);
    g.add(stem);
    const relMat = new THREE.MeshStandardMaterial({ color: 0x111827, emissive: 0x000000, emissiveIntensity: 0, roughness: 0.25 });
    const relLens = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.16, 0.2), relMat);
    relLens.position.set(-boxX * side, 3.05, 2.75);
    g.add(relLens);
    t.releaseMat = relMat;
    worldGroup.add(g);

    // Team stand on the pit wall facing the garage: desk, monitors and a roof
    const w0 = pitWorld(t.s, P.wallD + 1.1), w1 = pitWorld(t.s + 1, P.wallD + 1.1);
    const st = new THREE.Group();
    st.position.set(w0.x, w0.y, w0.z);
    st.rotation.y = Math.atan2(w1.x - w0.x, w1.z - w0.z);
    const sb = (w, h, dd, mat, x, y) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, dd), mat); m.position.set(-x * side, y, 0); m.castShadow = true; st.add(m); return m; };
    sb(1.2, 1.1, 5, darkMat, 0, 0.55);
    sb(0.12, 0.6, 4.4, darkMat, -0.3, 1.45);
    sb(1.8, 0.12, 5.6, teamMat, 0, 2.7);
    for (const z of [-2.6, 2.6]) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.7, 0.08), darkMat); post.position.set(-0.5 * side, 1.35, z); st.add(post); }
    worldGroup.add(st);
  }
  // End walls and a long roofline so the building reads as one paddock block
  for (const s of [-P.garHalf - 0.3, P.garHalf + 0.3]) {
    const c = pitWorld(s, P.garD + D / 2), a = pitWorld(s + 1, P.garD + D / 2);
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.6, 10.2, D), shellMat);
    m.position.set(c.x, c.y + 5.1, c.z);
    m.rotation.y = Math.atan2(a.x - c.x, a.z - c.z) + Math.PI / 2;
    m.castShadow = true;
    addOutlineShell(m, 1.02);
    worldGroup.add(m);
  }

  // PIT IN / PIT OUT and 80 km/h boards
  for (const [s, txt] of [[P.sIn - 40, 'PIT IN'], [P.sIn + P.ramp, '80'], [P.sOut - P.ramp, 'END 80'], [P.sOut + 10, 'PIT OUT']]) {
    const q = pitWorld(s, P.hw + (txt === 'PIT IN' ? 3 : 1.2) + (txt === '80' || txt === 'END 80' ? P.laneD - P.hw + 2.5 : 0));
    const a = pitWorld(s + 1, P.hw);
    const brd = new THREE.Group();
    brd.position.set(q.x, q.y, q.z);
    brd.rotation.y = Math.atan2(a.x - q.x, a.z - q.z) + Math.PI;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.2, 0.16), darkMat);
    post.position.y = 1.1;
    const face = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.0, 0.12), new THREE.MeshBasicMaterial({ map: makeSignTexture(txt, '#ffffff', '#0b0f19', '#e10600') }));
    face.position.y = 2.1;
    brd.add(post, face);
    worldGroup.add(brd);
  }

  buildPitCrew();
}

/* --- pit crew: 16 articulated human crew per team, choreographed tyre change --- */
const CREW_N = 16;
// Car-local stations (x right, z forward):
// 0-1: front & rear jacks; 2-5: 4 wheel gunners (FL,FR,RL,RR);
// 6-9: 4 tyre-off crew; 10-13: 4 tyre-on crew; 14-15: 2 sidepod stabilisers
const CREW_STATIONS = [
  [0, 3.65], [0, -3.25],
  [-1.52, 1.92], [1.52, 1.92], [-1.54, -1.68], [1.54, -1.68],
  [-1.85, 1.15], [1.85, 1.15], [-1.88, -2.35], [1.88, -2.35],
  [-1.85, 2.68], [1.85, 2.68], [-1.88, -0.95], [1.88, -0.95],
  [-1.32, 0.2], [1.32, 0.2]
];
let crewTorso = null, crewBelt = null, crewHelmet = null, crewVisor = null;
let crewLegs = null, crewBoots = null, crewArms = null;
let crewGuns = null, crewJacks = null, crewTyres = null, crewTyreRings = null;
const _cm = new THREE.Matrix4(), _cq = new THREE.Quaternion(), _cs = new THREE.Vector3(), _cp = new THREE.Vector3(), _ce = new THREE.Euler();

function buildPitCrew() {
  const P = PITL;
  const total = P.teams.length * CREW_N;
  const suitMat = () => new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonGradientMap });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x161a22, roughness: 0.75, metalness: 0.1 });
  const visorMat = new THREE.MeshStandardMaterial({ color: 0x090d14, roughness: 0.1, metalness: 0.9 });
  const gunMat = new THREE.MeshStandardMaterial({ color: 0x3b4252, roughness: 0.35, metalness: 0.65 });
  const jackMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.35, metalness: 0.7 });
  const rubberMat = new THREE.MeshStandardMaterial({ color: 0x1b1e24, roughness: 0.85, metalness: 0.05 });
  const ringC = document.createElement('canvas'); ringC.width = ringC.height = 128;
  const rx2 = ringC.getContext('2d');
  rx2.fillStyle = '#181b22'; rx2.fillRect(0, 0, 128, 128);
  rx2.strokeStyle = '#ffffff'; rx2.lineWidth = 9;
  rx2.beginPath(); rx2.arc(64, 64, 50, 0, Math.PI * 2); rx2.stroke();
  rx2.fillStyle = '#2b303b'; rx2.beginPath(); rx2.arc(64, 64, 38, 0, Math.PI * 2); rx2.fill();
  rx2.fillStyle = '#11141a'; rx2.beginPath(); rx2.arc(64, 64, 16, 0, Math.PI * 2); rx2.fill();
  const ringTex = new THREE.CanvasTexture(ringC); ringTex.colorSpace = THREE.SRGBColorSpace;
  const ringMat = new THREE.MeshStandardMaterial({ map: ringTex, color: 0xffffff, roughness: 0.5, metalness: 0.2 });

  const torsoGeo = new THREE.CylinderGeometry(0.185, 0.145, 0.56, 8);
  torsoGeo.scale(1.18, 1, 0.72);
  const beltGeo = new THREE.BoxGeometry(0.31, 0.11, 0.20);
  const helmGeo = new THREE.SphereGeometry(0.135, 12, 10);
  helmGeo.scale(0.95, 1.04, 1.12);
  const visorGeo = new THREE.BoxGeometry(0.19, 0.072, 0.075);
  const legGeo = new THREE.CylinderGeometry(0.068, 0.055, 0.44, 7);
  const bootGeo = new THREE.BoxGeometry(0.105, 0.085, 0.23);
  const armGeo = new THREE.CylinderGeometry(0.05, 0.042, 0.34, 6);
  // Pneumatic wheel gun (barrel + handle)
  const gunGeo = new THREE.BoxGeometry(0.1, 0.14, 0.34);
  // Quick-jack (cradle + angled lift bar)
  const jackGeo = new THREE.BoxGeometry(0.28, 0.12, 1.45);
  // Rounded pit tyre + coloured compound sidewall ring
  const tyreGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.36, 16).rotateZ(Math.PI / 2);
  const ringGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.372, 16).rotateZ(Math.PI / 2);

  crewTorso = new THREE.InstancedMesh(torsoGeo, suitMat(), total);
  crewBelt = new THREE.InstancedMesh(beltGeo, suitMat(), total);
  const helmMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.22, metalness: 0.25 });
  crewHelmet = new THREE.InstancedMesh(helmGeo, helmMat, total);
  crewVisor = new THREE.InstancedMesh(visorGeo, visorMat, total);
  crewLegs = new THREE.InstancedMesh(legGeo, suitMat(), total * 4);
  crewBoots = new THREE.InstancedMesh(bootGeo, darkMat, total * 2);
  crewArms = new THREE.InstancedMesh(armGeo, suitMat(), total * 4);
  crewGuns = new THREE.InstancedMesh(gunGeo, gunMat, 16);
  crewJacks = new THREE.InstancedMesh(jackGeo, jackMat, 8);
  crewTyres = new THREE.InstancedMesh(tyreGeo, rubberMat, 24);
  crewTyreRings = new THREE.InstancedMesh(ringGeo, ringMat, 24);

  const col = new THREE.Color(), darkCol = new THREE.Color(), helmCol = new THREE.Color(), gloveCol = new THREE.Color(0x181c24);
  function W2(k) { return -PIT_GAR_W / 2 + 1.0 + k * ((PIT_GAR_W - 2.0) / (CREW_N - 1)); }
  P.crewIdleOff = W2;
  P.teams.forEach((t, ti) => {
    t.crew = [];
    col.set(t.color);
    darkCol.copy(col).lerp(new THREE.Color(0x0b0f19), 0.38);
    helmCol.copy(col).lerp(new THREE.Color(0x111827), 0.28);
    for (let k = 0; k < CREW_N; k++) {
      const idx = ti * CREW_N + k;
      const idle = pitWorld(t.s + W2(k), P.garD + 1.2 + (k % 2) * 0.9);
      t.crew.push({ x: idle.x, z: idle.z, y: idle.y, yaw: 0, crouch: 0, armPitch: 0, armRaise: 0, armSpread: 0 });
      crewTorso.setColorAt(idx, col);
      crewBelt.setColorAt(idx, darkCol);
      crewHelmet.setColorAt(idx, k < 2 ? new THREE.Color(0xf1f5f9) : helmCol);
      for (let s = 0; s < 4; s++) {
        crewLegs.setColorAt(idx * 4 + s, s < 2 ? col : darkCol);
        crewArms.setColorAt(idx * 4 + s, s < 2 ? col : gloveCol);
      }
    }
  });
  const all = [crewTorso, crewBelt, crewHelmet, crewVisor, crewLegs, crewBoots, crewArms, crewGuns, crewJacks, crewTyres, crewTyreRings];
  for (const m of all) {
    m.castShadow = true;
    m.frustumCulled = false;
  }
  for (const m of [crewGuns, crewJacks, crewTyres, crewTyreRings]) {
    for (let i = 0; i < m.count; i++) m.setMatrixAt(i, _cm.makeScale(0, 0, 0));
  }
  worldGroup.add(...all);
  updatePitCrew(0);
}

function teamOf(c) { return PITL.ok ? PITL.teams.find((t) => t.name === (c.isPlayer ? playerTeamName() : c.team)) : null; }

function updatePitCrew(dt) {
  const P = PITL;
  if (!P.ok || !crewTorso) return;
  let tyreI = 0, jackI = 0, gunI = 0;
  const wheelZ = [1.92, 1.92, -1.68, -1.68], wheelX = [-0.82, 0.82, -0.80, 0.80];
  const rCol = new THREE.Color();
  const putPart = (mesh, idx, wx, wy, wz, rx, ry, rz, sx = 1, sy = 1, sz = 1) => {
    _cp.set(wx, wy, wz);
    _cq.setFromEuler(_ce.set(rx, ry, rz, 'YXZ'));
    _cs.set(sx, sy, sz);
    mesh.setMatrixAt(idx, _cm.compose(_cp, _cq, _cs));
  };
  const putTyre = (wx, wy, wz, yaw, comp) => {
    if (tyreI >= crewTyres.count) return;
    putPart(crewTyres, tyreI, wx, wy, wz, 0, yaw, 0);
    putPart(crewTyreRings, tyreI, wx, wy, wz, 0, yaw, 0);
    crewTyreRings.setColorAt(tyreI, rCol.set(COMPOUND_COLOR[comp] || '#eab308'));
    tyreI++;
  };

  P.teams.forEach((t, ti) => {
    const st = t.stop;
    const car = st && st.car;
    const active = car && car.pit && (car.pit.stage === 'stopped' || (car.pit.stage === 'lane' && car.pit.s > t.s - 140) || (car.pit.stage === 'exit' && car.pit.s < t.s + 8));
    const box = pitWorld(t.s, P.boxD);
    const nxt = pitWorld(t.s + 1, P.boxD);
    const hd = Math.atan2(nxt.x - box.x, nxt.z - box.z);
    const fx = Math.sin(hd), fz = Math.cos(hd), rx = Math.cos(hd), rz = -Math.sin(hd);
    const phase = car && car.pit.stage === 'stopped' ? car.pit.t : -1;
    const dur = car && car.pit ? car.pit.dur : 2.4;
    const oldComp = (car && car.pit && car.pit.oldCompound) || (car && car.compound) || 'S';
    const newComp = (car && car.pit && car.pit.newCompound) || 'M';

    // Overhead release traffic light: red during stop, amber as jacks drop, green on release
    if (t.releaseMat) {
      if (car && car.pit && car.pit.stage === 'stopped') {
        const colHex = phase > dur - 0.15 ? 0x22c55e : phase > dur - 0.48 ? 0xf59e0b : 0xef4444;
        t.releaseMat.emissive.setHex(colHex);
        t.releaseMat.emissiveIntensity = 1.8;
      } else if (car && car.pit && car.pit.stage === 'exit' && car.pit.s < t.s + 12) {
        t.releaseMat.emissive.setHex(0x22c55e);
        t.releaseMat.emissiveIntensity = 1.6;
      } else {
        t.releaseMat.emissive.setHex(0x000000);
        t.releaseMat.emissiveIntensity = 0;
      }
    }

    t.crew.forEach((m, k) => {
      let tx, tz, ty = box.y, yaw, crouch = 0, armPitch = 0.08, armRaise = 0, armSpread = 0;
      if (active) {
        let [lx, lz] = CREW_STATIONS[k];
        // Front jack steps cleanly aside before release so the car never clips him
        if (k === 0) {
          const clear = (phase >= 0 && phase > dur - 0.55) || (car.pit.stage === 'exit');
          if (clear) { lx += -P.side * 1.45; lz += 0.25; }
          crouch = phase >= 0 && phase < dur - 0.45 ? 0.35 : 0.1;
          armPitch = clear ? 0.2 : -0.75;
        } else if (k === 1) {
          crouch = phase >= 0 && phase < dur - 0.4 ? 0.45 : 0.15;
          armPitch = -0.8;
        } else if (k >= 2 && k <= 5) {
          // Wheel gunners: kneel facing wheel, lunge in on nut-off and nut-on, raise arm when done
          const w = k - 2, sgn = Math.sign(wheelX[w]);
          const zip = phase >= 0 && ((phase > 0.15 && phase < 0.62) || (phase > 1.32 && phase < 1.82));
          const done = phase >= 0 && phase >= 1.82;
          lx -= sgn * (zip ? 0.28 : 0);
          crouch = done ? 0.45 : 0.92;
          armPitch = done ? -0.35 : -1.18;
          armRaise = done ? 1 : 0;
        } else if (k >= 6 && k <= 9) {
          // Tyre-off crew: step in to pull old tyre outward at 0.50-0.95s, then step back holding it
          const w = k - 6, sgn = Math.sign(wheelX[w]);
          const pull = phase >= 0 && phase > 0.50 && phase < 1.05 ? Math.sin(Math.min(1, (phase - 0.50) / 0.55) * Math.PI) : 0;
          const hold = phase >= 0 && phase >= 0.85;
          lx -= sgn * (pull * 0.45 - (hold ? 0.38 : 0));
          lz += (wheelZ[w] - lz) * pull * 0.4;
          crouch = 0.55 + pull * 0.25;
          armPitch = -0.95;
          armSpread = hold || pull > 0.1 ? 0.28 : 0.12;
        } else if (k >= 10 && k <= 13) {
          // Tyre-on crew: wait holding fresh tyre, lunge in to fit at 0.90-1.35s, then step clear
          const w = k - 10, sgn = Math.sign(wheelX[w]);
          const fit = phase >= 0 && phase > 0.88 && phase < 1.38 ? Math.sin(Math.min(1, (phase - 0.88) / 0.50) * Math.PI) : 0;
          const done = phase >= 0 && phase >= 1.38;
          lx -= sgn * (fit * 0.48 - (done ? 0.4 : 0));
          lz += (wheelZ[w] - lz) * fit * 0.45;
          crouch = done ? 0.25 : 0.6 + fit * 0.22;
          armPitch = done ? 0.1 : -0.98;
          armSpread = done ? 0 : 0.3;
        } else {
          // Sidepod stabilisers
          crouch = 0.45;
          armPitch = -0.95;
          armSpread = 0.18;
        }
        tx = box.x + rx * lx + fx * lz;
        tz = box.z + rz * lx + fz * lz;
        if (k >= 2 && k <= 13) {
          const w = (k - 2) % 4;
          const wx = box.x + rx * wheelX[w] + fx * wheelZ[w], wz = box.z + rz * wheelX[w] + fz * wheelZ[w];
          yaw = Math.atan2(wx - tx, wz - tz);
        } else {
          yaw = Math.atan2(box.x - tx, box.z - tz);
        }
      } else {
        const idle = pitWorld(t.s + P.crewIdleOff(k), P.garD + 1.2 + (k % 2) * 0.9);
        tx = idle.x; tz = idle.z; ty = idle.y;
        yaw = Math.atan2(box.x - tx, box.z - tz);
      }
      const kk = dt === 0 ? 1 : Math.min(1, dt * (active ? 8 : 2.5));
      m.x += (tx - m.x) * kk; m.z += (tz - m.z) * kk; m.y = ty;
      m.crouch += (crouch - m.crouch) * (dt === 0 ? 1 : Math.min(1, dt * 11));
      m.armPitch += (armPitch - m.armPitch) * (dt === 0 ? 1 : Math.min(1, dt * 12));
      m.armRaise += (armRaise - m.armRaise) * (dt === 0 ? 1 : Math.min(1, dt * 12));
      m.armSpread += (armSpread - m.armSpread) * (dt === 0 ? 1 : Math.min(1, dt * 10));
      m.yaw = yaw;

      // Pose articulated human skeleton in world space
      const idx = ti * CREW_N + k;
      const mfX = Math.sin(m.yaw), mfZ = Math.cos(m.yaw), mrX = Math.cos(m.yaw), mrZ = -Math.sin(m.yaw);
      const cr = m.crouch;
      const vib = active && phase >= 0 && k >= 2 && k <= 5 && ((phase > 0.15 && phase < 0.62) || (phase > 1.32 && phase < 1.82)) ? Math.sin(phase * 55) * 0.018 : 0;
      const hipY = m.y + 0.88 - cr * 0.42 + vib;
      const lean = cr * 0.42;
      const shFwd = Math.sin(lean) * 0.46;
      const shY = hipY + Math.cos(lean) * 0.48;

      // Pelvis / belt
      putPart(crewBelt, idx, m.x, hipY, m.z, lean * 0.4, m.yaw, 0);
      // Torso
      putPart(crewTorso, idx, m.x + mfX * shFwd * 0.55, hipY + Math.cos(lean) * 0.27, m.z + mfZ * shFwd * 0.55, lean, m.yaw, 0);
      // Helmet + visor facing forward
      const hX = m.x + mfX * (shFwd + 0.05), hY = shY + 0.19, hZ = m.z + mfZ * (shFwd + 0.05);
      putPart(crewHelmet, idx, hX, hY, hZ, lean * 0.35, m.yaw, 0);
      putPart(crewVisor, idx, hX + mfX * 0.11, hY + 0.01, hZ + mfZ * 0.11, lean * 0.35, m.yaw, 0);

      // Legs (thigh + shin) + boots
      const thighPitch = -cr * 1.05;
      const shinPitch = cr * 0.78;
      for (let sideS = 0; sideS < 2; sideS++) {
        const sgn = sideS === 0 ? -1 : 1;
        const lx = mrX * sgn * 0.11, lz = mrZ * sgn * 0.11;
        const kneeF = Math.sin(-thighPitch) * 0.38;
        const kneeY = hipY - Math.cos(thighPitch) * 0.38;
        putPart(crewLegs, idx * 4 + sideS, m.x + lx + mfX * kneeF * 0.5, (hipY + kneeY) * 0.5, m.z + lz + mfZ * kneeF * 0.5, thighPitch, m.yaw, 0);
        const footF = kneeF - Math.sin(shinPitch) * 0.34;
        const footY = Math.max(m.y + 0.05, kneeY - Math.cos(shinPitch) * 0.38);
        putPart(crewLegs, idx * 4 + 2 + sideS, m.x + lx + mfX * (kneeF + footF) * 0.5, (kneeY + footY) * 0.5, m.z + lz + mfZ * (kneeF + footF) * 0.5, shinPitch, m.yaw, 0);
        putPart(crewBoots, idx * 2 + sideS, m.x + lx + mfX * (footF + 0.05), m.y + 0.045, m.z + lz + mfZ * (footF + 0.05), 0, m.yaw, 0);
      }

      // Arms (upper arm + forearm/glove)
      for (let sideS = 0; sideS < 2; sideS++) {
        const sgn = sideS === 0 ? -1 : 1;
        const raised = sideS === 1 ? m.armRaise : 0;
        const ap = raised > 0.1 ? -Math.PI * 0.85 * raised : m.armPitch;
        const sp = m.armSpread * sgn;
        const sx0 = m.x + mfX * shFwd + mrX * sgn * 0.23;
        const sz0 = m.z + mfZ * shFwd + mrZ * sgn * 0.23;
        const eF = Math.sin(-ap) * 0.3, eY = shY - Math.cos(ap) * 0.3;
        putPart(crewArms, idx * 4 + sideS, sx0 + mfX * eF * 0.5 + mrX * sp * 0.35, (shY + eY) * 0.5, sz0 + mfZ * eF * 0.5 + mrZ * sp * 0.35, ap, m.yaw, -sp * 0.6);
        const fp = raised > 0.1 ? ap : Math.max(-1.5, ap - 0.35);
        const hF = eF + Math.sin(-fp) * 0.28, hY2 = eY - Math.cos(fp) * 0.28;
        putPart(crewArms, idx * 4 + 2 + sideS, sx0 + mfX * (eF + hF) * 0.5 + mrX * sp * 0.7, (eY + hY2) * 0.5, sz0 + mfZ * (eF + hF) * 0.5 + mrZ * sp * 0.7, fp, m.yaw, -sp * 0.3);
      }

      // Pneumatic wheel gun in each gunner's hands while active
      if (active && k >= 2 && k <= 5 && gunI < crewGuns.count) {
        const gFwd = shFwd + 0.44;
        const gY = Math.max(m.y + 0.34, shY - 0.14);
        putPart(crewGuns, gunI++, m.x + mfX * gFwd, gY, m.z + mfZ * gFwd, 0, m.yaw, 0);
      }

      // Fresh tyres held by tyre-on crew (10..13) as the car approaches and until fitted
      if (active && k >= 10 && k <= 13 && (phase < 0 || phase < 0.92)) {
        const w = k - 10;
        putTyre(m.x + mfX * 0.46, m.y + 0.44, m.z + mfZ * 0.46, hd, newComp);
      }
      // Old tyres held by tyre-off crew (6..9) after removal
      if (active && k >= 6 && k <= 9 && phase >= 0.98) {
        putTyre(m.x + mfX * 0.46, m.y + 0.44, m.z + mfZ * 0.46, hd, oldComp);
      }
    });

    if (active) {
      // Front & rear quick-jacks: tilt down to lift car, swing clear with front jackman
      const lifted = car.jack > 0.01;
      const frontClear = phase >= 0 && phase > dur - 0.55 || (car.pit.stage === 'exit');
      if (jackI < crewJacks.count) {
        const fOff = frontClear ? -P.side * 1.65 : 0;
        const fFwd = frontClear ? 3.45 : 3.05;
        putPart(crewJacks, jackI++, box.x + fx * fFwd + rx * fOff, box.y + 0.14 + (lifted ? car.jack : 0), box.z + fz * fFwd + rz * fOff, lifted ? 0.12 : 0.02, hd, 0);
      }
      if (jackI < crewJacks.count) {
        putPart(crewJacks, jackI++, box.x + fx * -2.75, box.y + 0.14 + (lifted ? car.jack : 0), box.z + fz * -2.75, lifted ? -0.12 : -0.02, hd, 0);
      }
    }

    if (phase >= 0) {
      // Active wheel swap animation: old tyre pulled off (0.58-0.98s), fresh tyre slotted on (0.92-1.32s)
      for (let w = 0; w < 4; w++) {
        const sgn = Math.sign(wheelX[w]);
        const wx = box.x + rx * wheelX[w] + fx * wheelZ[w], wz = box.z + rz * wheelX[w] + fz * wheelZ[w];
        if (phase > 0.58 && phase < 0.98) {
          const a = (phase - 0.58) / 0.40;
          putTyre(wx + rx * sgn * (0.2 + a * 1.15), box.y + 0.36 + car.jack * (1 - a * 0.5), wz + rz * sgn * (0.2 + a * 1.15), hd, oldComp);
        }
        if (phase >= 0.92 && phase < 1.32) {
          const a = (phase - 0.92) / 0.40;
          putTyre(wx + rx * sgn * (1.25 * (1 - a)), box.y + 0.36 + car.jack, wz + rz * sgn * (1.25 * (1 - a)), hd, newComp);
        }
      }
    }
  });

  for (let i = tyreI; i < crewTyres.count; i++) { crewTyres.setMatrixAt(i, _cm.makeScale(0, 0, 0)); crewTyreRings.setMatrixAt(i, _cm.makeScale(0, 0, 0)); }
  for (let i = jackI; i < crewJacks.count; i++) crewJacks.setMatrixAt(i, _cm.makeScale(0, 0, 0));
  for (let i = gunI; i < crewGuns.count; i++) crewGuns.setMatrixAt(i, _cm.makeScale(0, 0, 0));
  for (const m of [crewTorso, crewBelt, crewHelmet, crewVisor, crewLegs, crewBoots, crewArms, crewGuns, crewJacks, crewTyres, crewTyreRings]) {
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }
}

/* --- driving through the pit lane (player and AI share this) --- */
function pitEnter(c, s) {
  const t = teamOf(c);
  const nextComp = state.theme === 'storm' ? 'I' : (c.lap >= TOTAL_LAPS ? 'S' : (c.compound === 'S' ? 'M' : 'S'));
  const repair = (c.wingDmg || 0) > 0.15;
  if (c.isPlayer && !state.autopilot && !state.limiter && c.speed > 26.4) {
    state.penaltySec = (state.penaltySec || 0) + 5;
    showBanner('+5s PENALTY · PIT SPEEDING', 2400);
    sayRadio('5-second penalty for speeding in the pit lane. Hit L for the 80 km/h limiter next time.', { prio: 2, dur: 4.5 });
  }
  c.pit = { stage: 'lane', s, v: c.speed, s0: s, d0: PITL.side * (c.isPlayer ? (c.lat || 0) : c.laneOffset), t: 0, team: t, sb: t ? t.s : 0, dur: repair ? 4.4 : 2.4, repair, oldCompound: c.compound, newCompound: nextComp };
  c.jack = 0;
}

// Returns true once the car has rejoined the track
function pitStep(c, dt) {
  const P = PITL, pit = c.pit, t = pit.team;
  const limS = P.sIn + P.ramp, limEnd = P.sOut - P.ramp;
  if (pit.stage === 'lane') {
    if (t && t.busy && t.busy !== c) pit.wait = true;
    else { pit.wait = false; if (t) { t.busy = c; if (!t.stop || t.stop.car !== c) t.stop = { car: c }; } }
    const stopAt = pit.sb - (pit.wait ? 9 : 0);
    let vMax = pit.s < limS ? Math.sqrt(PIT_SPEED * PIT_SPEED + 2 * 26 * Math.max(0, limS - pit.s)) : PIT_SPEED;
    vMax = Math.min(vMax, Math.sqrt(2 * 7 * Math.max(0, stopAt - pit.s)));
    pit.v = Math.min(pit.v + 10 * dt, vMax);
    if (!pit.wait && stopAt - pit.s < 0.12) {
      pit.stage = 'stopped'; pit.v = 0; pit.t = 0;
      if (c.isPlayer) { showBanner('PIT STOP', 900); playBeep(520, 0.1, 0.1); }
    }
  } else if (pit.stage === 'stopped') {
    pit.v = 0;
    pit.t += dt;
    c.jack = pit.t < 0.22 ? 0 : pit.t < 0.38 ? (pit.t - 0.22) / 0.16 * 0.11 : pit.t > pit.dur - 0.45 ? Math.max(0, (pit.dur - 0.24 - pit.t) / 0.21) * 0.11 : 0.11;
    if (c.isPlayer && !pit.gun1 && pit.t > 0.42) { pit.gun1 = true; playWheelGun(); }
    if (c.isPlayer && !pit.gun2 && pit.t > 1.38) { pit.gun2 = true; playWheelGun(); }
    if (!pit.fitted && pit.t > 1.3) {
      pit.fitted = true;
      c.compound = pit.newCompound || (state.theme === 'storm' ? 'I' : (c.lap >= TOTAL_LAPS ? 'S' : 'M'));
      c.tyre = 100;
      if (pit.repair) c.wingDmg = 0;
      const e = carMeshes.get(c.id);
      if (e && e.ringMat) e.ringMat.color.set(COMPOUND_COLOR[c.compound] || '#22c55e');
    }
    const e = carMeshes.get(c.id);
    if (e) {
      const showW = !(pit.t > 0.62 && pit.t < 1.3);
      e.wheels.forEach((w) => { w.visible = showW; });
      if (e.glbWheels) e.glbWheels.forEach((w) => { w.visible = showW; });
    }
    if (pit.t >= pit.dur) {
      pit.stage = 'exit';
      c.jack = 0;
      if (t) t.busy = null;
      if (c.isPlayer) {
        const name = ({ S: 'Softs', M: 'Mediums', H: 'Hards', I: 'Inters' })[c.compound];
        showBanner(`${pit.dur.toFixed(1)}s STOP · ${name.toUpperCase()}`, 1600);
        sayRadio(`Good stop. ${name} fitted, release, release!`, { prio: 2, dur: 3.6 });
        playBeep(980, 0.12, 0.12);
      }
    }
  } else {
    pit.v = Math.min(pit.v + 9 * dt, pit.s < limEnd ? PIT_SPEED : 80);
    if (c.isPlayer && pit.s >= limEnd && !pit.limOff) { pit.limOff = true; showBanner('PIT EXIT · LIMITER OFF', 1200); }
  }
  const dAt = (s) => {
    let d = pitPathD(s, pit.stage === 'exit' && s > pit.sb + 26 ? null : pit.sb);
    if (s - pit.s0 < 45) d += (pit.d0 - pitPathD(pit.s0)) * (1 - pitSmooth((s - pit.s0) / 45));
    return d;
  };
  // Queue on the fast lane, but allow passing a car pulled into its box.
  for (const other of state.cars) {
    if (other === c || (!other.pit && pit.s < limEnd)) continue;
    const gap = (other.pit ? other.pit.s : pitTrackS(other.u)) - pit.s;
    if (gap <= 0 || gap > 28) continue;
    const lane = other.pit ? other.pitLat : other.isPlayer ? other.lat : other.laneOffset;
    const nextD = dAt(pit.s + Math.min(6, gap));
    if (Math.abs(P.side * nextD - lane) > 2.6) continue;
    const room = Math.max(0, gap - 6.2);
    pit.v = Math.min(pit.v, Math.sqrt(other.speed ** 2 + 24 * room), room / Math.max(dt, .0001));
  }
  pit.s += pit.v * dt;
  c.pitS = pit.s;
  const q = pitWorld(pit.s, dAt(pit.s)), q2 = pitWorld(pit.s + 0.8, dAt(pit.s + 0.8));
  c.wx = q.x; c.wz = q.z;
  c.heading = Math.atan2(q2.x - q.x, q2.z - q.z);
  c.speed = pit.v;
  c.pitLat = PITL.side * dAt(pit.s);
  if (pit.stage === 'exit' && pit.s >= P.sOut) {
    if (t && t.stop && t.stop.car === c) t.stop = null;
    c.pit = null;
    c.pitDone = true;
    return true;
  }
  return false;
}

function findCornerApexes(minCurv = 0.42, minGap = 0.03) {
  const pts = state.trackPts;
  const n = pts.length;
  const peaks = [];
  for (let i = 0; i < n; i++) {
    const c = pts[i].curv;
    if (c < minCurv) continue;
    let isPeak = true;
    const w3 = Math.round(3 * (state.idxScale || 1));
    for (let k = -w3; k <= w3; k++) {
      if (k && pts[(i + k + n) % n].curv > c) { isPeak = false; break; }
    }
    if (isPeak) peaks.push({ u: i / n, curv: c });
  }
  const out = [];
  for (const p of peaks) {
    if (out.every((o) => Math.min(Math.abs(o.u - p.u), 1 - Math.abs(o.u - p.u)) > minGap)) out.push(p);
  }
  return out;
}


function buildCircuitWorld() {
  const pts = state.trackPts;

  // Runoff apron
  const runoffGeo = buildRibbonGeometry(pts, -(TRACK_HALF_W + 5.8), TRACK_HALF_W + 5.8, -0.04);
  runoffMatNight = new THREE.MeshStandardMaterial({ color: 0x222834, map: PBR_CONCRETE.map, normalMap: PBR_CONCRETE.normalMap, normalScale: PBR_CONCRETE.normalScale, roughness: 0.9, side: THREE.DoubleSide });
  const surf = CIRCUITS[state.circuit];
  runoffMatToon = new THREE.MeshToonMaterial({ color: surf.runoff || 0x475569, gradientMap: toonGradientMap, side: THREE.DoubleSide });
  runoffMatToon.userData.pbr = { map: PBR_CONCRETE.map, normalMap: PBR_CONCRETE.normalMap, normalScale: PBR_CONCRETE.normalScale, roughness: 0.88, metalness: 0.04 };
  runoffMesh = new THREE.Mesh(runoffGeo, runoffMatToon);
  runoffMesh.receiveShadow = true;
  worldGroup.add(runoffMesh);

  // Asphalt ribbon with real photographic Poly Haven CC0 race-track PBR textures
  const asphaltGeo = buildRibbonGeometry(pts, -TRACK_HALF_W, TRACK_HALF_W, 0.04);
  const nightTex = REAL ? null : makeAsphaltTexture('night');
  asphaltMatNight = new THREE.MeshStandardMaterial({
    map: REAL ? PBR_TRACK.map : nightTex,
    normalMap: REAL ? PBR_TRACK.normalMap : null,
    normalScale: PBR_TRACK.normalScale,
    roughnessMap: REAL ? PBR_TRACK.roughnessMap : null,
    color: REAL ? new THREE.Color(1.45, 1.58, 1.74) : 0xffffff,
    roughness: 0.82,
    metalness: 0.08,
    side: THREE.DoubleSide
  });
  asphaltMatStorm = new THREE.MeshStandardMaterial({
    map: REAL ? PBR_TRACK.map : nightTex,
    normalMap: REAL ? PBR_TRACK.normalMap : null,
    normalScale: new THREE.Vector2(.33, .33),
    color: 0xabbccf,
    roughness: 0.27,
    metalness: 0.04,
    side: THREE.DoubleSide
  });
  if (roadMirror) {
    asphaltMatStorm.envMapIntensity = .36;
    roadMirror.bind(asphaltMatStorm);
  }
  asphaltMatToon = new THREE.MeshToonMaterial({ map: makeAsphaltTexture('toon'), gradientMap: toonGradientMap, side: THREE.DoubleSide });
  asphaltMatToon.userData.pbr = {
    map: PBR_TRACK.map,
    normalMap: PBR_TRACK.normalMap,
    normalScale: PBR_TRACK.normalScale,
    roughnessMap: PBR_TRACK.roughnessMap,
    roughness: 0.88,
    metalness: 0.05,
    color: new THREE.Color(1.5, 1.62, 1.8),
  };
  asphaltMesh = new THREE.Mesh(asphaltGeo, asphaltMatToon);
  asphaltMesh.receiveShadow = true;
  worldGroup.add(asphaltMesh);

  // Painted white track-limit lines run the full lap; raised red/white kerbs sit only at the corners
  const lineMat = new THREE.MeshStandardMaterial({
    color: 0xf1f5f9, roughness: 0.55, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3
  });
  for (const side of [-1, 1]) {
    const a = side * (TRACK_HALF_W - 0.22), b = side * TRACK_HALF_W;
    const line = new THREE.Mesh(buildRibbonGeometry(pts, Math.min(a, b), Math.max(a, b), 0.045), lineMat);
    line.receiveShadow = true;
    worldGroup.add(line);
  }
  const kerbTex = makeKerbTexture();
  kerbMatNight = new THREE.MeshStandardMaterial({ map: kerbTex, roughness: 0.65, side: THREE.DoubleSide });
  kerbMatToon = new THREE.MeshToonMaterial({ map: kerbTex, gradientMap: toonGradientMap, side: THREE.DoubleSide });
  for (const side of [-1, 1]) {
    const geo = buildKerbGeometry(pts, side, markKerbs(pts, side));
    if (!geo) continue;
    const k = new THREE.Mesh(geo, kerbMatToon);
    k.receiveShadow = true;
    worldGroup.add(k);
    kerbMeshes.push(k);
  }
  buildTrackSurfaceDetail(surf);

  // Start/Finish Chequered Strip + Gantry at u = 0
  const sf = sampleTrack(0);
  const sfAngle = Math.atan2(sf.tx, sf.tz);
  const sfStrip = new THREE.Mesh(
    new THREE.PlaneGeometry(TRACK_HALF_W * 2, 3.6),
    new THREE.MeshBasicMaterial({ map: makeCheckerTexture(), side: THREE.DoubleSide })
  );
  sfStrip.rotation.x = -Math.PI / 2;
  sfStrip.rotation.z = -sfAngle;
  sfStrip.position.set(sf.x, 0.08, sf.z);
  worldGroup.add(sfStrip);

  const gantry = new THREE.Group();
  gantry.position.set(sf.x, 0, sf.z);
  gantry.rotation.y = sfAngle;

  // Slim start gantry: two steel legs and a shallow beam carrying the five red-light pods
  const pMat = new THREE.MeshStandardMaterial({ color: 0x2b303b, roughness: 0.45, metalness: 0.3 });
  const lp = new THREE.Mesh(new THREE.BoxGeometry(0.6, 10.5, 0.6), pMat);
  lp.position.set(-TRACK_HALF_W - 2.2, 5.25, 0);
  lp.castShadow = true;
  addOutlineShell(lp, 1.09);

  const rp = new THREE.Mesh(new THREE.BoxGeometry(0.6, 10.5, 0.6), pMat);
  rp.position.set(TRACK_HALF_W + 2.2, 5.25, 0);
  rp.castShadow = true;
  addOutlineShell(rp, 1.09);

  const beam = new THREE.Mesh(new THREE.BoxGeometry((TRACK_HALF_W + 2.5) * 2, 1.0, 0.8), pMat);
  beam.position.set(0, 10.0, 0);
  beam.castShadow = true;
  addOutlineShell(beam, 1.05);

  for (let i = -2; i <= 2; i++) {
    const lMat = new THREE.MeshBasicMaterial({ color: 0x22c55e });
    const lMesh = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.6, 0.9), lMat);
    lMesh.position.set(i * 2.4, 10.0, 0);
    gantry.add(lMesh);
    gantryLights.push(lMat);
  }
  gantry.add(lp, rp, beam);
  worldGroup.add(gantry);

  // Pit lane, garages & crew on the side of the straight with room (and the real paddock)
  const sideClear = (side, dist, halfLen, need) => [-0.5, 0, 0.5].every((f) => {
    const px = sf.x + sf.nx * side * dist + sf.tx * halfLen * 2 * f;
    const pz = sf.z + sf.nz * side * dist + sf.tz * halfLen * 2 * f;
    return isClearOfTrack(px, pz, need);
  });
  planPitLane();
  buildPitComplex();
  const pitSide = PITL.ok ? PITL.side : null;
  const standSide = pitSide ? -pitSide : -1;
  if (sideClear(standSide, 22, 28, TRACK_HALF_W + 9) && sideClear(standSide, 30, 28, TRACK_HALF_W + 9)) {
    const standGroup = new THREE.Group();
    standGroup.position.set(sf.x + sf.nx * standSide * 22, 0, sf.z + sf.nz * standSide * 22);
    standGroup.rotation.y = sfAngle + (standSide > 0 ? Math.PI : 0);
    buildDetailedStand(standGroup, 56, 0xe10600,
      new THREE.MeshToonMaterial({ map: makeCrowdTexture(), gradientMap: toonGradientMap }),
      new THREE.MeshToonMaterial({ color: 0x1e2433, gradientMap: toonGradientMap }), true);
    worldGroup.add(standGroup);
  }

  // 18 Lusail Floodlight Towers + Soft Night Pools
  const poolCvs = document.createElement('canvas');
  poolCvs.width = 128;
  poolCvs.height = 128;
  const pCtx = poolCvs.getContext('2d');
  const pGrad = pCtx.createRadialGradient(64, 64, 4, 64, 64, 62);
  pGrad.addColorStop(0, 'rgba(219, 234, 254, 0.24)');
  pGrad.addColorStop(0.5, 'rgba(147, 197, 253, 0.08)');
  pGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  pCtx.fillStyle = pGrad;
  pCtx.fillRect(0, 0, 128, 128);
  const poolTex = new THREE.CanvasTexture(poolCvs);

  const mastGeo = new THREE.CylinderGeometry(0.28, 0.55, 24, 6);
  const mastMat = new THREE.MeshStandardMaterial({ color: 0x3b4254, roughness: 0.5 });
  const headGeo = new THREE.BoxGeometry(3.8, 1.6, 0.9);

  const towerCount = Math.max(14, Math.round(state.trackLen / (REAL && state.circuit === 'lusail' ? 65 : 280)));
  for (let i = 0; i < towerCount; i++) {
    const u = (i / towerCount + 0.025) % 1;
    const p = sampleTrack(u);
    const side = i % 2 === 0 ? 1 : -1;
    const dist = TRACK_HALF_W + 24;
    const tx0 = p.x + p.nx * side * dist, tz0 = p.z + p.nz * side * dist;
    if (!isClearOfTrack(tx0, tz0, TRACK_HALF_W + 16)) continue;
    const tower = new THREE.Group();
    tower.position.set(tx0, p.y, tz0);
    tower.lookAt(p.x, 0, p.z);
    floodSpots.push({ x: p.x + p.nx * side * (dist * 0.4), z: p.z + p.nz * side * (dist * 0.4) });

    const mast = new THREE.Mesh(mastGeo, mastMat);
    mast.position.y = 12;
    mast.castShadow = true;
    addOutlineShell(mast, 1.12);

    const head = new THREE.Mesh(headGeo, new THREE.MeshBasicMaterial({ color: 0xf8fafc }));
    head.position.set(0, 24.2, 0.6);
    head.rotation.x = 0.45;
    addOutlineShell(head, 1.1);

    tower.add(mast, head);
    if (REAL) {
      const lamps = new THREE.Mesh(new THREE.PlaneGeometry(3.65, 1.49),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(11, 13, 16) }));
      lamps.position.copy(head.position);
      lamps.rotation.copy(head.rotation);
      lamps.translateZ(.46);
      tower.localToWorld(lamps.position);
      lamps.quaternion.premultiply(tower.quaternion);
      circuitNightGroup.add(lamps);
    }
    worldGroup.add(tower);

    const pool = new THREE.Mesh(
      new THREE.PlaneGeometry(58, 58),
      new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(p.x, p.y + 0.07, p.z);
    circuitNightGroup.add(pool);
  }
}

function makeSkyGradientTex(stops, stars = false) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  for (const [pos, col] of stops) g.addColorStop(pos, col);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  if (stars) {
    for (let i = 0; i < 180; i++) {
      const a = 0.3 + Math.random() * 0.7;
      ctx.fillStyle = `rgba(255,255,255,${a.toFixed(2)})`;
      ctx.fillRect(Math.random() * 256, Math.random() * 115, 1.5, 1.5);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function buildSkyDome() {
  skyTextures.day = makeSkyGradientTex([[0, '#0284c7'], [0.38, '#38bdf8'], [0.54, '#bae6fd'], [0.68, '#fde68a'], [1, '#e7c697']]);
  skyTextures.sunset = makeSkyGradientTex([[0, '#1e1b4b'], [0.24, '#7c2d12'], [0.44, '#ea580c'], [0.56, '#fb923c'], [0.68, '#fde047'], [1, '#431407']]);
  skyTextures.night = makeSkyGradientTex([[0, '#02040a'], [0.42, '#070b18'], [0.58, '#111827'], [1, '#030408']]);
  skyTextures.storm = makeSkyGradientTex([[0, '#0f172a'], [0.45, '#1e293b'], [0.65, '#334155'], [1, '#0f172a']]);

  skyDomeMesh = new THREE.Mesh(
    new THREE.SphereGeometry(2400, 24, 16),
    new THREE.MeshBasicMaterial({ map: skyTextures.day, side: THREE.BackSide, fog: false, depthWrite: false })
  );
  scene.add(skyDomeMesh);

  // Glowing Sun / Moon Disc
  sunDiscMesh = new THREE.Mesh(
    new THREE.CircleGeometry(42, 24),
    new THREE.MeshBasicMaterial({ color: 0xfef08a, fog: false })
  );
  sunDiscMesh.position.set(420, 260, -340);
  sunDiscMesh.lookAt(0, 0, 0);
  skyDomeMesh.add(sunDiscMesh);

  // Stylized Low-Poly Clouds for Day / Sunset / Storm
  cloudGroup = new THREE.Group();
  const cMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 });
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + 0.2;
    const r = 280 + (i % 4) * 95;
    const cg = new THREE.Group();
    cg.position.set(Math.cos(a) * r, 95 + (i % 3) * 28, Math.sin(a) * r);
    for (let k = 0; k < 3; k++) {
      const puff = new THREE.Mesh(new THREE.BoxGeometry(24 - k * 4, 9 + (k === 1 ? 4 : 0), 14), cMat);
      puff.position.set((k - 1) * 14, k === 1 ? 3 : 0, (k % 2) * 4);
      cg.add(puff);
    }
    cg.lookAt(0, cg.position.y, 0);
    cloudGroup.add(cg);
  }
  skyDomeMesh.add(cloudGroup);

  // Crisp pixel stars (a texture smears into blobs on a dome this size)
  const starPos = [];
  const rnd = seededRand(0.88);
  for (let i = 0; i < 700; i++) {
    const th = rnd() * Math.PI * 2;
    const ph = 0.12 + rnd() * 1.3;
    starPos.push(Math.cos(th) * Math.cos(ph) * 880, Math.sin(ph) * 880, Math.sin(th) * Math.cos(ph) * 880);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
  starPoints = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.85 }));
  skyDomeMesh.add(starPoints);
}

/* ===================== 4B. MILESTONE 2: TRACKSIDE LANDMARKS & WEATHER ===================== */
function makeSignTexture(text, bg = '#ffffff', fg = '#0b0f19', accent = '#e10600') {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = bg;
  x.fillRect(0, 0, 256, 128);
  x.fillStyle = accent;
  x.fillRect(0, 0, 256, 18);
  x.strokeStyle = '#0b0f19';
  x.lineWidth = 8;
  x.strokeRect(4, 4, 248, 120);
  x.fillStyle = fg;
  x.font = 'bold 58px "Chakra Petch", sans-serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText(text, 128, 74);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}


function makeCrowdTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = '#1e293b';
  x.fillRect(0, 0, 256, 128);
  const colors = ['#f47600', '#e10600', '#38bdf8', '#22c55e', '#facc15', '#ffffff', '#e879f9', '#94a3b8'];
  for (let row = 0; row < 8; row++) {
    x.fillStyle = row % 2 === 0 ? '#273449' : '#1e293b';
    x.fillRect(0, row * 16, 256, 16);
    for (let col = 0; col < 32; col++) {
      if ((row * 31 + col * 17) % 5 === 0) continue;
      x.fillStyle = colors[(row * 7 + col * 13) % colors.length];
      x.fillRect(col * 8 + 2, row * 16 + 4, 5, 8);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 1);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function buildTracksideLandmarks() {
  const crowdTex = makeCrowdTexture();
  const crowdMat = new THREE.MeshToonMaterial({ map: crowdTex, gradientMap: toonGradientMap });
  const cfg = CIRCUITS[state.circuit];
  const corners = findCornerApexes();

  const pillarMat = new THREE.MeshToonMaterial({ color: 0x1e2433, gradientMap: toonGradientMap });
  // 2. Grandstands on the outside of the biggest corners (only where there is room)
  const roofColors = [0xe10600, 0x0284c7, 0xf47600, 0x22c55e];
  const standCorners = [...corners].sort((a, b) => b.curv - a.curv).slice(0, 6);
  let standsBuilt = 0;
  for (const c of standCorners) {
    if (standsBuilt >= 4) break;
    const p = sampleTrack(c.u);
    const ahead = sampleTrack(c.u + 0.01);
    const cross = p.tx * ahead.tz - p.tz * ahead.tx;
    const side = cross > 0 ? -1 : 1; // outside of the turn (centre lies toward +n when turning left)
    const len = 40;
    const dist = TRACK_HALF_W + 15;
    const wx = p.x + p.nx * side * dist;
    const wz = p.z + p.nz * side * dist;
    const endsClear = [-0.5, 0.5].every((f) => isClearOfTrack(wx + p.tx * len * f, wz + p.tz * len * f, TRACK_HALF_W + 9));
    const backClear = isClearOfTrack(p.x + p.nx * side * (dist + 14), p.z + p.nz * side * (dist + 14), TRACK_HALF_W + 9);
    if (!isClearOfTrack(wx, wz, TRACK_HALF_W + 10) || !endsClear || !backClear) continue;
    const grp = new THREE.Group();
    grp.position.set(wx, 0, wz);
    grp.rotation.y = Math.atan2(p.tx, p.tz) + (side > 0 ? Math.PI : 0);

    buildDetailedStand(grp, len, roofColors[standsBuilt % roofColors.length], crowdMat, pillarMat, standsBuilt === 0);
    worldGroup.add(grp);
    standsBuilt++;
  }

  const sf = sampleTrack(0);

  // 4. 150 / 100 / 50 braking boards at every detected corner
  const postMat = new THREE.MeshStandardMaterial({ color: 0x3a3f4a, roughness: 0.5, metalness: 0.4 });
  const metresToU = (m) => m / state.trackLen;
  const brkLabels = [
    { m: 150, txt: '150' },
    { m: 100, txt: '100' },
    { m: 50, txt: '50' }
  ];
  const texCache = new Map();
  const getSignMat = (txt, bg, fg, accent) => {
    const key = txt + bg;
    if (!texCache.has(key)) {
      texCache.set(key, new THREE.MeshStandardMaterial({ map: makeSignTexture(txt, bg, fg, accent), roughness: 0.6 }));
    }
    return texCache.get(key);
  };

  for (const c of corners) {
    const ahead = sampleTrack(c.u + 0.006);
    const apex = sampleTrack(c.u);
    const turnRight = (apex.tx * ahead.tz - apex.tz * ahead.tx) > 0;
    const outside = turnRight ? 1 : -1;
    const brakeU = c.u - metresToU(40); // boards count down to the turn-in point, just before the apex
    for (const bl of brkLabels) {
      const p = sampleTrack(brakeU - metresToU(bl.m));
      const dist = TRACK_HALF_W + 3.2;
      const bx = p.x + p.nx * outside * dist;
      const bz = p.z + p.nz * outside * dist;
      if (!isClearOfTrack(bx, bz, TRACK_HALF_W + 1.5)) continue;
      const board = new THREE.Group();
      board.position.set(bx, p.y, bz);
      board.rotation.y = Math.atan2(p.tx, p.tz) + Math.PI;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.2, 0.1), postMat);
      post.position.y = 1.1;
      const face = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.15, 0.16), getSignMat(bl.txt, '#ffffff', '#0b0f19', '#e10600'));
      face.position.y = 1.85;
      board.add(post, face);
      worldGroup.add(board);
    }
  }

  // 5. Barriers all the way round: TecPro blocks where cars arrive fast (corners),
  //    concrete walls carrying advertising hoardings on the straights. Never across the pit lane.
  const concMat = new THREE.MeshToonMaterial({ color: 0xc9c6bf, gradientMap: toonGradientMap });
  const capMat = new THREE.MeshToonMaterial({ color: 0x9a978f, gradientMap: toonGradientMap });
  const tecMat = new THREE.MeshToonMaterial({ map: makeTecproTexture(), gradientMap: toonGradientMap });
  const tecTopMat = new THREE.MeshToonMaterial({ color: 0x3a3d44, gradientMap: toonGradientMap });
  const ads = makeHoardingMats(cfg.name);
  const WALL_H = 1.1;
  const wallGeo = new THREE.BoxGeometry(0.8, WALL_H, 1);
  const buckets = new Map();
  const fenceSegs = [];
  const pts = state.trackPts;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const corner = Math.max(Math.abs(a.kWide || 0), Math.abs(b.kWide || 0)) > 1 / 150;
    for (const side of [-1, 1]) {
      const dist = TRACK_HALF_W + 5.7;
      const oa = safeOffset(a, side * dist), ob = safeOffset(b, side * dist);
      const ax = a.x + a.nx * oa, az = a.z + a.nz * oa;
      const bx = b.x + b.nx * ob, bz = b.z + b.nz * ob;
      const mx = (ax + bx) / 2, mz = (az + bz) / 2;
      if (!isClearOfTrack(mx, mz, TRACK_HALF_W + 5.2) || inPitZone(mx, mz)) continue;
      const segLen = Math.hypot(bx - ax, bz - az);
      let rot = Math.atan2(bx - ax, bz - az);
      // the +x face (hoarding) must face the track
      if (Math.cos(rot) * -a.nx * side - Math.sin(rot) * -a.nz * side < 0) rot += Math.PI;
      const y = (a.y + b.y) / 2;
      dummy.position.set(mx, y + WALL_H / 2, mz);
      dummy.rotation.set(0, rot, 0);
      dummy.scale.set(1, 1, segLen + 0.04);
      dummy.updateMatrix();
      const key = corner ? 'tec' : 'ad' + (Math.floor(i / 3) % ads.length);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(dummy.matrix.clone());
      fenceSegs.push({ x: mx, y: y + WALL_H, z: mz, rot, len: segLen + 0.04 });
    }
  }
  for (const [key, mats] of buckets) {
    const m = key === 'tec'
      ? [tecMat, tecMat, tecTopMat, tecTopMat, tecMat, tecMat]
      : [ads[+key.slice(2)], concMat, capMat, concMat, concMat, concMat];
    const im = new THREE.InstancedMesh(wallGeo, m, mats.length);
    mats.forEach((mm, i) => im.setMatrixAt(i, mm));
    im.castShadow = true;
    im.receiveShadow = true;
    worldGroup.add(im);
  }
  buildCatchFence(fenceSegs);

  // 6. FIA digital marshal light panels + Stage 7 trackside marshals in orange overalls with live flags.
  //    Panels stay dark unless a flag is active (start green, yellow for slow car, chequered at finish).
  const panelCount = Math.max(10, Math.round(state.trackLen / 110));
  const panelMat = new THREE.MeshStandardMaterial({ color: 0x23272f, roughness: 0.5, metalness: 0.4 });
  const mSuitMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.82 });
  const mDarkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.78 });
  const mSkinMat = new THREE.MeshStandardMaterial({ color: 0xe0ac69, roughness: 0.7 });
  const mCapMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.55 });
  const mPoleMat = new THREE.MeshStandardMaterial({ color: 0xd1d5db, roughness: 0.4, metalness: 0.6 });
  // Chequered flag canvas texture for race finish
  const chkC = document.createElement('canvas');
  chkC.width = 64; chkC.height = 48;
  const chkCtx = chkC.getContext('2d');
  for (let r = 0; r < 6; r++) for (let c = 0; c < 8; c++) {
    chkCtx.fillStyle = (r + c) % 2 ? '#111827' : '#f8fafc';
    chkCtx.fillRect(c * 8, r * 8, 8, 8);
  }
  const chkTex = new THREE.CanvasTexture(chkC);
  chkTex.colorSpace = THREE.SRGBColorSpace;
  const marshalPosts = [];
  for (let i = 0; i < panelCount; i++) {
    const u = (i / panelCount + 0.015) % 1;
    const p = sampleTrack(u);
    const side = i % 2 === 0 ? -1 : 1;
    const dist = TRACK_HALF_W + 5.6;
    const mx = p.x + p.nx * side * dist;
    const mz = p.z + p.nz * side * dist;
    if (!isClearOfTrack(mx, mz, TRACK_HALF_W + 2) || inPitZone(mx, mz)) continue;
    const mp = new THREE.Group();
    mp.position.set(mx, p.y, mz);
    mp.rotation.y = Math.atan2(p.tx, p.tz) + Math.PI;
    const mPost = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.3, 0.1), panelMat);
    mPost.position.y = 1.15;
    const mFrame = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.9, 0.14), panelMat);
    mFrame.position.y = 2.6;
    const mLedMat = new THREE.MeshBasicMaterial({ color: MARSHAL_OFF });
    const mLed = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.74, 0.16), mLedMat);
    mLed.position.y = 2.6;
    marshalLedMats.push(mLedMat);
    mp.add(mPost, mFrame, mLed);

    // Human FIA trackside marshal standing behind the barrier beside the panel, facing the track
    const mg = new THREE.Group();
    mg.position.set(0, 0, -1.25);
    mg.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
    const legL = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.075, 0.78, 6), mSuitMat);
    legL.position.set(-0.11, 0.44, 0);
    const legR = legL.clone(); legR.position.x = 0.11;
    const bootL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.24), mDarkMat);
    bootL.position.set(-0.11, 0.06, 0.04);
    const bootR = bootL.clone(); bootR.position.x = 0.11;
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.56, 0.24), mSuitMat);
    torso.position.set(0, 1.12, 0);
    const belt = new THREE.Mesh(new THREE.BoxGeometry(0.43, 0.08, 0.25), mDarkMat);
    belt.position.set(0, 0.86, 0);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 7, 6), mSkinMat);
    head.position.set(0, 1.56, 0);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.14, 0.09, 7), mCapMat);
    cap.position.set(0, 1.64, 0);
    const armL = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.055, 0.54, 5), mSuitMat);
    armL.position.set(-0.27, 1.12, 0);
    armL.rotation.z = 0.12;
    // Flag arm pivot at right shoulder
    const armPiv = new THREE.Group();
    armPiv.position.set(0.26, 1.34, 0);
    const armR = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.055, 0.54, 5), mSuitMat);
    armR.position.set(0, -0.24, 0.04);
    armR.rotation.x = -0.3;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1.15, 5), mPoleMat);
    pole.position.set(0, -0.45, 0.58);
    pole.rotation.x = Math.PI * 0.42;
    const flagMat = new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.7, side: THREE.DoubleSide });
    const flagGeo = new THREE.PlaneGeometry(0.76, 0.52, 4, 1);
    flagGeo.translate(0.38, 0, 0);
    const flagMesh = new THREE.Mesh(flagGeo, flagMat);
    flagMesh.position.set(0, -0.58, 0.92);
    flagMesh.rotation.y = Math.PI / 2;
    armPiv.add(armR, pole, flagMesh);
    mg.add(legL, legR, bootL, bootR, torso, belt, head, cap, armL, armPiv);
    mp.add(mg);
    worldGroup.add(mp);
    marshalPosts.push({
      x: mx, z: mz, idx: i, mLedMat, armPiv, flagMesh, flagMat,
      basePos: flagGeo.attributes.position.array.slice(),
      mode: 'idle'
    });
  }
  if (marshalPosts.length) {
    animatedProps.push((t) => {
      const finished = state.phase === 'finished';
      const startGreen = state.phase === 'racing' && (state.raceTime || 0) < 6;
      const blink = Math.floor(t * 4) % 2 === 0;
      for (let i = 0; i < marshalPosts.length; i++) {
        const m = marshalPosts[i];
        let mode = 'idle';
        if (finished) mode = i === 0 ? 'cheq' : 'green';
        else if (state.vsc && state.vsc.active) mode = 'yellow';
        else if (startGreen) mode = 'green';
        else if (state.cars) {
          for (let k = 0; k < state.cars.length; k++) {
            const c = state.cars[k];
            if (!c || c.wx == null || c.pit || c.speed >= 14) continue;
            const dx = c.wx - m.x, dz = c.wz - m.z;
            if (dx * dx + dz * dz < 6400) { mode = 'yellow'; break; }
          }
        }
        if (mode !== m.mode) {
          m.mode = mode;
          if (mode === 'cheq') {
            m.flagMat.map = chkTex; m.flagMat.color.setHex(0xffffff); m.flagMat.needsUpdate = true;
          } else {
            if (m.flagMat.map) { m.flagMat.map = null; m.flagMat.needsUpdate = true; }
            m.flagMat.color.setHex(mode === 'yellow' ? 0xfacc15 : 0x22c55e);
          }
        }
        if (mode === 'idle') {
          m.mLedMat.color.setHex(MARSHAL_OFF);
          m.armPiv.rotation.x = 0.35 + Math.sin(t * 1.4 + i) * 0.04;
          m.armPiv.rotation.z = 0;
        } else {
          const ledCol = mode === 'yellow' ? (blink ? 0xfacc15 : MARSHAL_OFF)
            : mode === 'cheq' ? (blink ? 0xf8fafc : 0x22c55e) : 0x22c55e;
          m.mLedMat.color.setHex(ledCol);
          const wave = Math.sin(t * 8.5 + i * 1.3);
          m.armPiv.rotation.x = -1.15 + wave * 0.38;
          m.armPiv.rotation.z = 0.25 + Math.cos(t * 8.5 + i * 1.3) * 0.22;
          const pa = m.flagMesh.geometry.attributes.position;
          for (let v = 0; v < pa.count; v++) {
            const x = m.basePos[v * 3];
            pa.setZ(v, Math.sin(t * 12 + x * 4.5 + i) * 0.14 * x);
          }
          pa.needsUpdate = true;
        }
      }
    });
  }
}

/* ===================== 4F. TERRAIN ELEVATION + LAYERED HORIZON ===================== */
function hash2(x, z) {
  const h = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return h - Math.floor(h);
}
function valueNoise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const a = hash2(xi, zi), b = hash2(xi + 1, zi), c = hash2(xi, zi + 1), d = hash2(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, z, oct = 4) {
  let sum = 0, amp = 0.5, f = 1;
  for (let i = 0; i < oct; i++) { sum += valueNoise(x * f, z * f) * amp; f *= 2.03; amp *= 0.5; }
  return sum / 0.9375;
}

const TERRAIN_STYLE = {
  desert: { amp: 26, flat: 95, ramp: 260, scale: 1 / 160, ridge: true, cols: [0xe9c48f, 0xd9a066, 0xc98a4e] },
  harbor: { amp: 130, flat: 80, ramp: 330, scale: 1 / 320, sector: [0.12, 1.08], cols: [0x8a9a5b, 0x4d6b2a, 0x8b8178] },
  forest: { amp: 34, flat: 110, ramp: 320, scale: 1 / 230, cols: [0x5a8f1c, 0x3f6212, 0x2f4d10] },
  park:   { amp: 78, flat: 100, ramp: 300, scale: 1 / 190, cols: [0x65a30d, 0x3f6212, 0x2d4a12] }
};

function trackDistance(x, z) {
  const pts = state.trackPts;
  let best = Infinity;
  for (let i = 0; i < pts.length; i += 6) {
    const dx = x - pts[i].x, dz = z - pts[i].z;
    const d = dx * dx + dz * dz;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

function terrainHeight(x, z, biome, d = trackDistance(x, z)) {
  const st = TERRAIN_STYLE[biome];
  const b = state.minimapBounds;
  const cx = (b.bx0 + b.bx1) / 2, cz = (b.bz0 + b.bz1) / 2;
  const t = Math.min(1, Math.max(0, (d - TRACK_HALF_W - st.flat) / st.ramp));
  const rampK = t * t * (3 - 2 * t);
  let n = fbm(x * st.scale + 11.3, z * st.scale - 4.7);
  if (st.ridge) n = 0.35 + 0.65 * Math.abs(Math.sin(x * 0.012 + n * 4.2)) * n * 1.4;
  let sector = 1;
  if (st.sector) {
    const a = Math.atan2(z - cz, x - cx);
    // Mountains rise on the real landward side (north for Monaco) when map data gives us north
    const centre = state.osm ? state.osm.northAngle : (st.sector[0] + st.sector[1]) * Math.PI / 2;
    const half = (st.sector[1] - st.sector[0]) * Math.PI / 2;
    let da = a - centre;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    const inside = half - Math.abs(da);
    sector = Math.min(1, Math.max(-0.4, inside * 2.2 + 0.25));
  }
  const far = Math.min(1, Math.max(0, (d - 520) / 400));
  return rampK * st.amp * (0.35 + n) * sector * (1 + far * 0.6) - 0.6;
}

function terrainGridSpec() {
  const b = state.minimapBounds;
  const radius = Math.max(b.bx1 - b.bx0, b.bz1 - b.bz0) / 2;
  return { cx: (b.bx0 + b.bx1) / 2, cz: (b.bz0 + b.bz1) / 2, size: (radius + 820) * 2, seg: 150 };
}

// Height of the triangulated terrain mesh itself (not the smooth noise function), so objects
// placed on the hills sit exactly on the faces that are drawn
let terrainVtxCache = new Map();
function terrainMeshHeight(x, z, biome) {
  const { cx, cz, size, seg } = terrainGridSpec();
  const cell = size / seg;
  const gx = (x - cx + size / 2) / cell, gz = (z - cz + size / 2) / cell;
  const ix = Math.max(0, Math.min(seg - 1, Math.floor(gx))), iz = Math.max(0, Math.min(seg - 1, Math.floor(gz)));
  const fx = gx - ix, fz = gz - iz;
  const hv = (i, k) => {
    const key = biome + (i * 1000 + k);
    let v = terrainVtxCache.get(key);
    if (v === undefined) { v = terrainHeight(cx - size / 2 + i * cell, cz - size / 2 + k * cell, biome); terrainVtxCache.set(key, v); }
    return v;
  };
  const ha = hv(ix, iz), hb = hv(ix, iz + 1), hc = hv(ix + 1, iz + 1), hd = hv(ix + 1, iz);
  // PlaneGeometry splits each cell along the b-d diagonal: faces (a,b,d) and (b,c,d)
  if (fx + fz <= 1) return ha + (hd - ha) * fx + (hb - ha) * fz;
  return hc + (hb - hc) * (1 - fx) + (hd - hc) * (1 - fz);
}

function buildTerrain(biome) {
  const st = TERRAIN_STYLE[biome];
  if (!st) return;
  const { cx, cz, size, seg } = terrainGridSpec();
  const geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const cols = new Float32Array(pos.count * 3);
  const cLow = new THREE.Color(st.cols[0]), cMid = new THREE.Color(st.cols[1]), cHigh = new THREE.Color(st.cols[2]);
  const tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + cx, z = pos.getZ(i) + cz;
    const h = terrainHeight(x, z, biome);
    pos.setY(i, h);
    const k = Math.min(1, Math.max(0, h / st.amp));
    if (k < 0.5) tmp.copy(cLow).lerp(cMid, k * 2); else tmp.copy(cMid).lerp(cHigh, (k - 0.5) * 2);
    const jitter = 0.94 + hash2(x * 0.07, z * 0.07) * 0.12;
    cols[i * 3] = tmp.r * jitter; cols[i * 3 + 1] = tmp.g * jitter; cols[i * 3 + 2] = tmp.b * jitter;
  }
  // Where the real city climbs the hills (Monaco), drape its streets and plazas over the slope
  const LM = state.landMask;
  let cityMap = null;
  if (LM) {
    const alpha = LM.alphaC.getContext('2d').getImageData(0, 0, LM.S, LM.S).data;
    cityMap = LM.map;
    const uv = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i) + cx, z = pos.getZ(i) + cz;
      const u = (x - LM.x0) / LM.size, v = (z - LM.z0) / LM.size;
      uv[i * 2] = u; uv[i * 2 + 1] = 1 - v;
      const px = Math.floor(u * LM.S), py = Math.floor(v * LM.S);
      const hV = pos.getY(i);
      if (hV < 3.5 && px >= 0 && py >= 0 && px < LM.S && py < LM.S && alpha[(py * LM.S + px) * 4] > 127) cols[i * 3] = cols[i * 3 + 1] = cols[i * 3 + 2] = 1;
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const flatGeo = REAL ? geo : geo.toNonIndexed();
  flatGeo.computeVertexNormals();
  if (!REAL) geo.dispose();
  const mat = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradientMap, map: cityMap });
  if (REAL && (biome === 'forest' || biome === 'park')) {
    mat.map = PBR_GRASS.map;
    mat.userData.pbr = { color: new THREE.Color(3.6, 2.3, 3.2) };
  }
  nightDimMats.push(mat);
  const terrain = new THREE.Mesh(flatGeo, mat);
  terrain.position.set(cx, 0, cz);
  terrain.receiveShadow = true;
  worldGroup.add(terrain);

  // Forest / villas dotted over the raised ground so the hills read at scale
  const rnd = seededRand(0.77);
  const items = [];
  const woodland = REAL && (biome === 'forest' || biome === 'park');
  const density = woodland && LOOK !== 'lite' ? 3 : 1;
  for (let k = 0; k < 2600 * density && items.length < 900 * density; k++) {
    const x = cx + (rnd() - 0.5) * size * 0.92, z = cz + (rnd() - 0.5) * size * 0.92;
    const d = trackDistance(x, z);
    if (d < TRACK_HALF_W + st.flat + 30) continue;
    if (terrainHeight(x, z, biome, d) < st.amp * 0.12) continue;
    const h = terrainMeshHeight(x, z, biome);
    if (isInsideBuilding(x, z, 6)) continue;
    items.push({ x, z, h, r: rnd(), k: Math.min(1, h / st.amp) });
  }
  if (biome === 'desert') return;
  if (biome === 'harbor') {
    const villaMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonGradientMap });
    const roofMat = new THREE.MeshToonMaterial({ color: 0xc2410c, gradientMap: toonGradientMap });
    // With real map data the slopes already carry the real city, so only add villas past it
    const villas = items.filter((it) => it.k < 0.55 && (!state.osm || trackDistance(it.x, it.z) > 700)).slice(0, 360);
    const pal = [0xfde2c8, 0xfff1e6, 0xf6e7b4, 0xfcd5ce, 0xe8d5c4];
    const vm = addInstanced(new THREE.BoxGeometry(1, 1, 1), villaMat, villas, (dm, it) => {
      const w = 5 + it.r * 6;
      dm.position.set(it.x, it.h + 2.5, it.z);
      dm.rotation.set(0, it.r * 6.28, 0);
      dm.scale.set(w, 5 + it.r * 5, w * 0.8);
    }, false);
    addInstanced(new THREE.ConeGeometry(0.75, 0.45, 4, 1), roofMat, villas, (dm, it) => {
      const w = 5 + it.r * 6;
      dm.position.set(it.x, it.h + 5 + it.r * 5 - 2.5 + 2.5 + 1, it.z);
      dm.rotation.set(0, it.r * 6.28 + Math.PI / 4, 0);
      dm.scale.set(w, 5, w * 0.8);
    }, false);
    if (vm) villas.forEach((it, i) => vm.setColorAt(i, new THREE.Color(pal[i % pal.length])));
    if (vm && vm.instanceColor) vm.instanceColor.needsUpdate = true;
    nightDimMats.push(villaMat, roofMat);
  }
  const treeItems = biome === 'harbor' ? items.filter((it) => it.k >= 0.35).slice(0, 380) : items;
  if (REAL) {
    if (woodland) {
      const groves = scatterNearTrack(LOOK === 'lite' ? 140 : 560, 48, 200, 41);
      for (const tree of groves) tree.h = Math.max(-.25, terrainMeshHeight(tree.x, tree.z, biome));
      plantTrees(groves, 'broadleaf', 1.62);
    }
    return plantTrees(treeItems, biome === 'harbor' ? 'broadleaf' : 'pine', 1.45);
  }
  const treeMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonGradientMap });
  nightDimMats.push(treeMat);
  const treePal = biome === 'park' ? [0x2f5d1a, 0x3f6212, 0x365314] : biome === 'harbor' ? [0x3f5f2a, 0x4d6b2a, 0x556b2f] : [0x234e17, 0x2f5d1a, 0x3f6212];
  // Deciduous / blossom canopies are round, only conifers are cones
  const roundPal = biome === 'park' ? [0xf9a8d4, 0xfbcfe8, 0x4d7c0f] : biome === 'forest' ? [0xb45309, 0xd97706, 0x4d7c0f] : [];
  const isRound = (it) => roundPal.length && Math.floor(it.r * 131) % 3 === 0;
  const coneItems = treeItems.filter((it) => !isRound(it));
  const roundItems = treeItems.filter(isRound);
  const tm = addInstanced(new THREE.ConeGeometry(1, 1, 6), treeMat, coneItems, (dm, it) => {
    const hgt = 9 + it.r * 9;
    dm.position.set(it.x, it.h + hgt / 2 - 0.5, it.z);
    dm.rotation.set(0, it.r * 3, 0);
    dm.scale.set(3 + it.r * 2, hgt, 3 + it.r * 2);
  }, false);
  if (tm) {
    coneItems.forEach((it, i) => tm.setColorAt(i, new THREE.Color(treePal[Math.floor(it.r * 97) % treePal.length])));
    tm.instanceColor.needsUpdate = true;
  }
  const rm = addInstanced(new THREE.IcosahedronGeometry(1, 0), treeMat, roundItems, (dm, it) => {
    const sz = 3.2 + it.r * 2.4;
    dm.position.set(it.x, it.h + sz * 0.9 + 1.5, it.z);
    dm.rotation.set(it.r * 2, it.r * 5, 0);
    dm.scale.set(sz * 1.2, sz, sz * 1.15);
  }, false);
  if (rm) {
    roundItems.forEach((it, i) => rm.setColorAt(i, new THREE.Color(roundPal[Math.floor(it.r * 53) % roundPal.length])));
    rm.instanceColor.needsUpdate = true;
  }
}

function buildHorizon(biome) {
  if (REAL) return; // the HDR panorama already supplies the distant skyline
  const st = TERRAIN_STYLE[biome];
  if (!st) return;
  horizonGroup = new THREE.Group();
  const layers = [
    { r: 1650, h: biome === 'harbor' ? 150 : 70, t: 0.38, freq: 9 },
    { r: 1850, h: biome === 'harbor' ? 210 : 105, t: 0.6, freq: 6 },
    { r: 2050, h: biome === 'harbor' ? 260 : 140, t: 0.8, freq: 4 }
  ];
  if (biome === 'desert') layers.forEach((l) => { l.h *= 0.45; });
  layers.forEach((L, li) => {
    const segs = 160;
    const positions = [];
    const idx = [];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const n = fbm(Math.cos(a) * L.freq + li * 7.1, Math.sin(a) * L.freq - li * 3.3, 4);
      let top = L.h * (0.25 + n * n * 1.3);
      if (st.sector) {
        const s0 = st.sector[0] * Math.PI, s1 = st.sector[1] * Math.PI;
        const aa = a > Math.PI ? a - Math.PI * 2 : a;
        const inside = aa > s0 - 0.5 && aa < s1 + 0.5;
        if (!inside) top *= 0.18;
      }
      positions.push(Math.cos(a) * L.r, -40, Math.sin(a) * L.r, Math.cos(a) * L.r, top, Math.sin(a) * L.r);
    }
    for (let i = 0; i < segs; i++) {
      const a = i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(idx);
    const mat = new THREE.MeshBasicMaterial({ color: st.cols[2], fog: false, side: THREE.DoubleSide, depthWrite: true });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = -1 - li;
    mesh.frustumCulled = false;
    horizonGroup.add(mesh);
    horizonLayers.push({ mat, t: L.t, base: new THREE.Color(st.cols[2]) });
  });
  scene.add(horizonGroup);
}

function updateHorizonColors() {
  if (!horizonLayers.length || !scene.fog) return;
  const fogCol = scene.fog.color;
  const dark = state.theme === 'night' ? 0.18 : state.theme === 'storm' ? 0.45 : 1;
  for (const L of horizonLayers) {
    L.mat.color.copy(L.base).multiplyScalar(dark).lerp(fogCol, L.t);
  }
}

/* ===================== 4E. TRACK SURFACE DETAIL (racing line, skid marks, gravel, paint) ===================== */
function makeStreakTexture(core = 0.55, streaks = 70, asAlpha = false) {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const x = c.getContext('2d');
  const ink = asAlpha ? '255,255,255' : '0,0,0';
  x.clearRect(0, 0, 64, 256);
  if (asAlpha) { x.fillStyle = '#000'; x.fillRect(0, 0, 64, 256); }
  const g = x.createLinearGradient(0, 0, 64, 0);
  g.addColorStop(0, `rgba(${ink},0)`);
  g.addColorStop(0.5, `rgba(${ink},${core})`);
  g.addColorStop(1, `rgba(${ink},0)`);
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 256);
  const rnd = seededRand(core);
  for (let i = 0; i < streaks; i++) {
    x.fillStyle = `rgba(${ink},${0.15 + rnd() * 0.3})`;
    x.fillRect(8 + rnd() * 48, rnd() * 256, 1 + rnd() * 2, 30 + rnd() * 90);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

function makeGravelTexture(col) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = col;
  x.fillRect(0, 0, 128, 128);
  const rnd = seededRand(0.53);
  for (let i = 0; i < 700; i++) {
    x.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.18)';
    x.fillRect(rnd() * 128, rnd() * 128, 2, 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function fadeRibbonEnds(geo) {
  const cnt = geo.attributes.position.count;
  const col = new Float32Array(cnt * 4);
  const rows = cnt / 2;
  for (let r = 0; r < rows; r++) {
    const t = r / Math.max(1, rows - 1);
    const a = Math.pow(Math.sin(Math.PI * t), 0.8) * (0.55 + 0.45 * t);
    for (let k = 0; k < 2; k++) col.set([1, 1, 1, a], (r * 2 + k) * 4);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
  return geo;
}

function gridSlot(slot) {
  const u = 1 - .006 - slot * 8.2 / state.trackLen;
  const p = sampleTrack(u);
  const lane = slot % 2 === 0 ? -2.4 : 2.4;
  return { u, wx: p.x + p.nx * lane, wz: p.z + p.nz * lane, heading: Math.atan2(p.tx, p.tz), lane, y: p.y };
}

function paintStartingGrid() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 512;
  const ctx = c.getContext('2d');
  const random = seededRand(.45);
  ctx.strokeStyle = '#e6e5db';
  ctx.lineWidth = 9;
  ctx.strokeRect(13, 20, 230, 482);
  ctx.clearRect(25, 489, 206, 23);
  ctx.fillStyle = '#ffc021';
  ctx.fillRect(0, 414, 48, 7);
  ctx.fillRect(208, 414, 48, 7);
  for (let i = 0; i < 500; i++) {
    ctx.fillStyle = `rgba(12,10,9,${random() * .12})`;
    ctx.fillRect((i % 2 ? 56 : 197) + random() * 26 - 13, random() * 460, random() * 2, random() * 130);
  }
  for (let i = 0; i < 4200; i++) ctx.clearRect(random() * 256, random() * 512, random() * 2, random() * 4);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const mat = new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, roughness: .71,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -3 });
  const geo = new THREE.PlaneGeometry(2.85, 5.85).rotateX(-Math.PI / 2);
  const slots = Array.from({ length: 22 }, (_, i) => gridSlot(i));
  addInstanced(geo, mat, slots, (d, g) => {
    const du = 2.9 / state.trackLen;
    const slope = Math.atan2(sampleTrack(g.u + du).y - sampleTrack(g.u - du).y, 5.8);
    d.position.set(g.wx, g.y + .053, g.wz);
    d.rotation.set(-slope, g.heading, 0, 'YXZ');
  }, false);
}

function buildTrackSurfaceDetail(cfg) {
  paintStartingGrid();
  const pts = state.trackPts;
  const n = pts.length;
  const overlay = (map, opacity) => new THREE.MeshBasicMaterial({
    map, color: 0x000000, transparent: true, opacity, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
  });
  // Rubbered-in racing line
  const rubber = new THREE.Mesh(
    buildRibbonCustom(pts, (p) => p.rl - 1.6, (p) => p.rl + 1.6, 0.05, 26),
    overlay(makeStreakTexture(0.5, 60), 0.4)
  );
  rubber.renderOrder = 1;
  worldGroup.add(rubber);

  // Braking skid marks into each corner
  const skidMat = overlay(null, 0.5);
  skidMat.vertexColors = true;
  skidMat.alphaMap = makeStreakTexture(0.8, 120, true);
  for (const c of findCornerApexes()) {
    const iApex = Math.round(c.u * n);
    const len = Math.round(6 + c.curv * 10);
    for (const off of [-0.85, 0.85]) {
      const lane = (off > 0 ? 0.6 : -0.6);
      const skid = new THREE.Mesh(
        fadeRibbonEnds(buildRibbonCustom(pts, (p) => p.rl + off + lane - 0.16, (p) => p.rl + off + lane + 0.16, 0.055, 9, [iApex - len - 2, iApex - 2])),
        skidMat
      );
      skid.renderOrder = 2;
      worldGroup.add(skid);
    }
  }

  // Gravel traps on the outside of the corners
  if (cfg.gravel) {
    const gravelMat = new THREE.MeshToonMaterial({ map: makeGravelTexture(cfg.gravel), gradientMap: toonGradientMap, side: THREE.DoubleSide });
    for (const c of findCornerApexes(0.5)) {
      const iApex = Math.round(c.u * n);
      const p = pts[iApex % n];
      const outside = (p.kc || 0) > 0 ? -1 : 1;
      const inner = TRACK_HALF_W + 1.7, outer = TRACK_HALF_W + 5.6;
      const g = new THREE.Mesh(
        buildRibbonGeometry(pts, outside > 0 ? inner : -outer, outside > 0 ? outer : -inner, -0.02, 6, [iApex - 3, iApex + 9]),
        gravelMat
      );
      g.receiveShadow = true;
      worldGroup.add(g);
    }
  }

  // Painted run-off band (Monza green)
  if (cfg.paint) {
    const paintMat = new THREE.MeshToonMaterial({ color: cfg.paint, gradientMap: toonGradientMap, side: THREE.DoubleSide });
    for (const side of [-1, 1]) {
      const a = side * (TRACK_HALF_W + 1.5), b = side * (TRACK_HALF_W + 3.2);
      const band = new THREE.Mesh(buildRibbonGeometry(pts, Math.min(a, b), Math.max(a, b), -0.03), paintMat);
      band.receiveShadow = true;
      worldGroup.add(band);
    }
  }
}

/* ===================== 4D. DETAILED SCENERY KIT (facades, layered trees, crowds, life) ===================== */
const FACADE_TILE_W = 28;   // world units covered by one facade texture tile (8 window bays of 3.5 m)
const FACADE_TILE_H = 25.6; // 8 floors of 3.2 m
const FACADE_GF = 4.2;      // shop / lobby ground floor
const FACADE_PARAPET = 0.7;

// ---------- Real buildings from OpenStreetMap (tools/osm_buildings.py), drawn in the toon style ----------
const OSM_LOW = new Set(['garage', 'garages', 'shed', 'carport', 'roof', 'hut', 'kiosk', 'toilets', 'service', 'transformer_tower', 'container', 'cabin']);
const OSM_PLAIN = new Set([...OSM_LOW, 'industrial', 'warehouse', 'hangar', 'grandstand', 'stadium', 'construction', 'parking', 'storage_tank']);
const OSM_GRID = 32;

function prepareOsm(json) {
  const { cx, cy, k, ca, sa } = state.rawXform;
  const [nx, ny] = json.north || [0, 1];
  const northAngle = Math.atan2(nx * sa - ny * ca, nx * ca + ny * sa);
  const toW = (pp) => pp.map(([x, y]) => rawToWorld(x, y));
  const clear = TRACK_HALF_W + 7.5;
  const buildings = [];
  for (const b of json.buildings || []) {
    if (REAL && b.t === 'grandstand') continue; // replaced by open spectator tiers
    const poly = toW(b.p);
    let ok = true, minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, A = 0, gx = 0, gz = 0;
    for (let i = 0; i < poly.length && ok; i++) {
      const a = poly[i], c = poly[(i + 1) % poly.length];
      const L = Math.hypot(c.x - a.x, c.z - a.z);
      for (let s = 0; s < L; s += 3) {
        const f = s / L;
        if (!isClearOfTrack(a.x + (c.x - a.x) * f, a.z + (c.z - a.z) * f, clear)) { ok = false; break; }
      }
      minX = Math.min(minX, a.x); maxX = Math.max(maxX, a.x); minZ = Math.min(minZ, a.z); maxZ = Math.max(maxZ, a.z);
      A += a.x * c.z - c.x * a.z;
      gx += a.x; gz += a.z;
    }
    if (!ok) continue;
    // A building straddling the track (no vertex near it) still has the centre-line inside it
    const mid = state.trackPts.find((p) => p.x > minX && p.x < maxX && p.z > minZ && p.z < maxZ && pointInPoly(p.x, p.z, poly));
    if (mid) continue;
    buildings.push({ ...b, poly, A: A / 2, bb: [minX, maxX, minZ, maxZ], c: [gx / poly.length, gz / poly.length], col: b.c });
  }
  const grid = new Map();
  buildings.forEach((b, i) => {
    for (let ix = Math.floor(b.bb[0] / OSM_GRID); ix <= Math.floor(b.bb[1] / OSM_GRID); ix++) {
      for (let iz = Math.floor(b.bb[2] / OSM_GRID); iz <= Math.floor(b.bb[3] / OSM_GRID); iz++) {
        const key = ix + ',' + iz;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(i);
      }
    }
  });
  return {
    northAngle,
    buildings,
    grid,
    roads: (json.roads || []).map((r) => ({ w: r.w, pts: toW(r.p) })),
    areas: (json.areas || []).map((a) => ({ k: a.k, pts: toW(a.p) }))
  };
}

function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.z > z) !== (b.z > z) && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

function isInsideBuilding(x, z, pad = 0) {
  const o = state.osm;
  if (!o) return false;
  const r = Math.ceil(pad / OSM_GRID);
  const gx = Math.floor(x / OSM_GRID), gz = Math.floor(z / OSM_GRID);
  for (let ix = gx - r; ix <= gx + r; ix++) {
    for (let iz = gz - r; iz <= gz + r; iz++) {
      for (const i of o.grid.get(ix + ',' + iz) || []) {
        const b = o.buildings[i];
        if (x < b.bb[0] - pad || x > b.bb[1] + pad || z < b.bb[2] - pad || z > b.bb[3] + pad) continue;
        if (pointInPoly(x, z, b.poly)) return true;
        if (pad > 0) {
          for (let k = 0; k < b.poly.length; k++) {
            const p = b.poly[k], q = b.poly[(k + 1) % b.poly.length];
            const dx = q.x - p.x, dz = q.z - p.z;
            const t = Math.max(0, Math.min(1, ((x - p.x) * dx + (z - p.z) * dz) / (dx * dx + dz * dz || 1)));
            if (Math.hypot(p.x + dx * t - x, p.z + dz * t - z) < pad) return true;
          }
        }
      }
    }
  }
  return false;
}

function osmHeight(b, biome, rnd) {
  if (b.h) return b.h;
  const t = b.t;
  const area = Math.abs(b.A);
  if (OSM_LOW.has(t)) return 3.2 + rnd * 1.5;
  if (t === 'grandstand') return 11 + rnd * 4;
  if (['industrial', 'warehouse', 'hangar', 'storage_tank'].includes(t)) return 7 + rnd * 5;
  if (['church', 'cathedral', 'chapel'].includes(t)) return 16 + rnd * 10;
  if (['house', 'detached', 'semidetached_house', 'villa', 'bungalow', 'terrace', 'farm'].includes(t)) return 6.5 + rnd * 3.5;
  if (biome === 'harbor') {
    // Monte-Carlo is packed with mid- and high-rise blocks
    if (area < 120) return 9 + rnd * 7;
    return 3.2 * Math.round(5 + rnd * rnd * 11) + 1;
  }
  if (['apartments', 'hotel', 'office', 'commercial', 'retail', 'residential'].includes(t)) return 3.2 * Math.round(3 + rnd * 4) + 1;
  return area > 600 ? 8 + rnd * 6 : 4.5 + rnd * 4;
}

function buildOsmCity(biome) {
  const o = state.osm;
  if (!o || !o.buildings.length) return;
  const style = biome === 'harbor' || biome === 'forest' ? 'riviera' : 'modern';
  const set = makeFacadeSet(style);
  const wallMats = set.variants.map((t) => facadeMat(t, true));
  const shopMat = facadeMat(set.shop, true);
  const plainMat = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradientMap, side: THREE.DoubleSide });
  nightDimMats.push(plainMat);
  const roofMat = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradientMap, side: THREE.DoubleSide });
  nightDimMats.push(roofMat);
  const palettes = {
    harbor: [0xf3dcc2, 0xf0d2c6, 0xefe3b8, 0xe4d4c4, 0xf7efe4, 0xe9c5a3, 0xdde4ea, 0xf1cfc4, 0xeeeae4, 0xe8d9b0],
    forest: [0xefdcc0, 0xe4c39c, 0xf3ebde, 0xdfb68e, 0xd3c3a8, 0xf0dca0, 0xe9d6c8],
    desert: [0xf1ece2, 0xe4d9c6, 0xd5c7aa, 0xf6f4ef, 0xd3d9df, 0xc9ccd0],
    park: [0xf2f3f4, 0xe1e5ea, 0xe5e2de, 0xdce4ee, 0xf1ead6, 0xd4d4d0]
  };
  const pal = palettes[biome] || palettes.park;
  const roofPal = biome === 'harbor' || biome === 'forest'
    ? [0xb4532a, 0x9c4a2a, 0xa8a29e, 0x8b8680, 0xc0b9ae, 0x6b6560]
    : [0x8b8680, 0x6b6763, 0xa8a29e, 0x737b86, 0xb9b6b0];
  const mkBuf = () => ({ pos: [], nor: [], uv: [], col: [] });
  const W = wallMats.map(mkBuf), SH = mkBuf(), P = mkBuf(), R = mkBuf();
  const col = new THREE.Color(), rc = new THREE.Color(), pc = new THREE.Color();
  const hasTerrain = !!TERRAIN_STYLE[biome];
  const HOUSES = new Set(['house', 'detached', 'semidetached_house', 'villa', 'bungalow', 'terrace', 'farm']);
  const quad = (D, a, c, ya, yb, nx, nz, uvs, cc) => {
    const pts = [[a, ya, 0], [c, ya, 1], [c, yb, 2], [a, ya, 0], [c, yb, 2], [a, yb, 3]];
    for (const [p, y, k] of pts) {
      D.pos.push(p.x, y, p.z);
      D.nor.push(nx, 0, nz);
      if (uvs) D.uv.push(uvs[k][0], uvs[k][1]);
      D.col.push(cc.r, cc.g, cc.b);
    }
  };
  o.buildings.forEach((b, bi) => {
    if (PITL.ok && (inPitZone(b.c[0], b.c[1]) || b.poly.some((q) => inPitZone(q.x, q.z)))) return;
    const rnd = hash2(b.c[0] * 0.37 + bi, b.c[1] * 0.29);
    const rnd2 = hash2(b.c[1] * 0.53 - bi, b.c[0] * 0.17);
    const h = osmHeight(b, biome, rnd);
    let ground = 0, foundation = 0;
    if (hasTerrain) {
      ground = Infinity;
      const n = b.poly.length;
      for (let i = 0; i < n; i++) {
        const p = b.poly[i], q = b.poly[(i + 1) % n];
        const start = terrainMeshHeight(p.x, p.z, biome);
        const middle = terrainMeshHeight((p.x + q.x) / 2, (p.z + q.z) / 2, biome);
        ground = Math.min(ground, start, middle);
        foundation = Math.max(foundation, start, middle);
      }
      ground = Math.max(-0.3, ground);
    }
    const raised = b.m || b.t === 'roof';
    const y0 = ground - 1 + (b.m || (b.t === 'roof' ? Math.max(0, h - 0.6) : 0)) + (raised ? 1 : 0);
    col.setHex(pal[Math.floor(rnd * 977) % pal.length]);
    if (b.col) { try { col.setStyle(b.col); col.lerp(new THREE.Color(0xffffff), 0.35); } catch (e) { /* keep palette */ } }
    if (b.n && /casino/i.test(b.n)) col.setHex(0xf1e2b8);
    rc.setHex(roofPal[Math.floor(rnd * 613) % roofPal.length]);
    if (b.rc) { try { rc.setStyle(b.rc); } catch (e) { /* keep palette */ } }
    if (b.t === 'grandstand') { col.setHex(0xb4b9bf); rc.setHex(0x9aa3ad); }
    rc.offsetHSL(0, 0, (rnd2 - 0.5) * 0.06);
    const plain = OSM_PLAIN.has(b.t) || h < 4.5 || (raised && (!REAL || h - b.m < 4.5 || b.t === 'roof'));
    if (REAL && !raised && biome === 'harbor') ground += (foundation - ground) * .68;
    const shop = !plain && !HOUSES.has(b.t) && h >= 9 && foundation - ground < 2;
    // Ground floor, whole storeys of facade, then a parapet, so no window is ever cut in half
    const gTop = Math.max(y0, shop ? ground + FACADE_GF : ground + 0.3);
    const pTop = plain ? ground + h : gTop + Math.max(1, Math.round((ground + h - FACADE_PARAPET - gTop) / 3.2)) * 3.2;
    const y1 = plain ? ground + h : pTop + FACADE_PARAPET;
    const vi = facadeVariant(style, y1 - ground, rnd2);
    const vOff = Math.floor(rnd * 8) / 8, uOff = Math.floor(rnd2 * 8) / 8;
    pc.copy(col).multiplyScalar(0.86);
    const sgn = b.A >= 0 ? 1 : -1;
    const poly = b.poly;
    let u = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], c = poly[(i + 1) % poly.length];
      const L = Math.hypot(c.x - a.x, c.z - a.z);
      if (L < 0.05) continue;
      const nx = ((c.z - a.z) / L) * sgn, nz = (-(c.x - a.x) / L) * sgn;
      // start each wall on a whole bay so windows sit evenly between the corners
      const bays = Math.max(1, Math.round(L / 3.5));
      const u0 = uOff + u / 8, u1 = uOff + (u + bays) / 8;
      u += bays;
      if (plain) { quad(P, a, c, y0, y1, nx, nz, null, col); continue; }
      if (shop) {
        const s0 = (y0 - ground) / FACADE_GF;
        quad(SH, a, c, y0, gTop, nx, nz, [[u0, s0], [u1, s0], [u1, 1], [u0, 1]], col);
      } else if (y0 < gTop) quad(P, a, c, y0, gTop, nx, nz, null, pc);
      const v1 = vOff + (pTop - gTop) / FACADE_TILE_H;
      quad(W[vi], a, c, gTop, pTop, nx, nz, [[u0, vOff], [u1, vOff], [u1, v1], [u0, v1]], col);
      quad(P, a, c, pTop, y1, nx, nz, null, pc);
    }
    const contour = poly.map((p) => new THREE.Vector2(p.x, p.z));
    let tris;
    try { tris = THREE.ShapeUtils.triangulateShape(contour, []); } catch (e) { tris = []; }
    for (const [i0, i1, i2] of tris) {
      const a = poly[i0], c = poly[i1], d = poly[i2];
      const up = (c.z - a.z) * (d.x - a.x) - (c.x - a.x) * (d.z - a.z) > 0;
      for (const p of up ? [a, c, d] : [a, d, c]) {
        R.pos.push(p.x, y1, p.z);
        R.nor.push(0, 1, 0);
        R.col.push(rc.r, rc.g, rc.b);
      }
    }
  });
  const mk = (D, mat, withUv) => {
    if (!D.pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(D.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(D.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(D.col, 3));
    if (withUv) g.setAttribute('uv', new THREE.Float32BufferAttribute(D.uv, 2));
    const m = new THREE.Mesh(g, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    worldGroup.add(m);
    return m;
  };
  W.forEach((D, i) => mk(D, wallMats[i], true));
  mk(SH, shopMat, true);
  mk(P, plainMat, false);
  mk(R, roofMat, false);
}

// Paint the real street plan, parks and building plots into a land mask canvas
function paintOsmLand(colCtx, alphaCtx, k, x0, z0, landCol) {
  const o = state.osm;
  if (!o) return;
  const path = (ctx, pts, close) => {
    ctx.beginPath();
    pts.forEach((p, i) => { const px = (p.x - x0) * k, py = (p.z - z0) * k; if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py); });
    if (close) ctx.closePath();
  };
  // Alpha: the land is solid wherever the city is, so the sea never shows through between blocks
  // (real harbour / marina water is cut back out afterwards, then quays and piers are restored)
  const cover = (ctx, col) => {
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.fillStyle = ctx.strokeStyle = col;
    for (const b of o.buildings) { path(ctx, b.poly, true); ctx.lineWidth = 18 * k; ctx.fill(); ctx.stroke(); }
    for (const a of o.areas) { if (a.k === 'water') continue; path(ctx, a.pts, true); ctx.fill(); }
    for (const r of o.roads) { path(ctx, r.pts, false); ctx.lineWidth = (r.w + 8) * k; ctx.stroke(); }
  };
  const ac = alphaCtx;
  cover(ac, '#fff');
  ac.fillStyle = '#000';
  for (const a of o.areas) { if (a.k === 'water') { path(ac, a.pts, true); ac.fill(); } }
  ac.fillStyle = ac.strokeStyle = '#fff';
  for (const b of o.buildings) { path(ac, b.poly, true); ac.lineWidth = 4 * k; ac.fill(); ac.stroke(); }
  for (const r of o.roads) { path(ac, r.pts, false); ac.lineWidth = (r.w + 4) * k; ac.stroke(); }

  // Colour: plazas and pavements, parks, then asphalt streets with kerb stones and centre lines
  const cc = colCtx;
  cover(cc, landCol);
  for (const b of o.buildings) {
    path(cc, b.poly, true);
    cc.fillStyle = cc.strokeStyle = '#cfc7b8';
    cc.lineWidth = 7 * k;
    cc.fill(); cc.stroke();
  }
  for (const a of o.areas) {
    if (a.k === 'water') continue;
    path(cc, a.pts, true);
    cc.fillStyle = a.k === 'park' ? '#7f9a4e' : '#c9c1b2';
    cc.fill();
  }
  const roads = o.roads.filter((r) => r.w >= 3);
  for (const r of roads) { path(cc, r.pts, false); cc.strokeStyle = '#d9d3c8'; cc.lineWidth = (r.w + 4) * k; cc.stroke(); }
  for (const r of roads) { path(cc, r.pts, false); cc.strokeStyle = '#8f8a82'; cc.lineWidth = (r.w + 0.8) * k; cc.stroke(); }
  for (const r of roads) { path(cc, r.pts, false); cc.strokeStyle = '#55585e'; cc.lineWidth = r.w * k; cc.stroke(); }
  cc.setLineDash([3 * k, 4 * k]);
  for (const r of roads) {
    if (r.w < 6) continue;
    path(cc, r.pts, false);
    cc.strokeStyle = 'rgba(236,236,232,0.7)';
    cc.lineWidth = Math.max(1, 0.25 * k);
    cc.stroke();
  }
  cc.setLineDash([]);
}

function seededRand(seed) {
  let s = Math.max(1, Math.floor(seed * 2147483646) % 2147483647);
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

// Facade texture sets. Each texture covers 8 bays x 8 floors (FACADE_TILE_W x FACADE_TILE_H).
// Three canvases per variant: albedo, night-window emissive, and a roughness(G)/metalness(B) map
// so glass reflects the sky in the real-light look.
function makeFacadeSet(style) {
  const S = 1024, B = S / 8;
  const mk = (seed, paint, w = S, h = S) => {
    const cs = [0, 1, 2].map(() => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; });
    const [a, e, r] = cs.map((c) => c.getContext('2d'));
    a.fillStyle = '#ffffff'; a.fillRect(0, 0, w, h);
    e.fillStyle = '#000000'; e.fillRect(0, 0, w, h);
    r.fillStyle = 'rgb(0,232,0)'; r.fillRect(0, 0, w, h);
    const rand = seededRand(seed);
    // plaster / concrete grain
    for (let i = 0; i < (w * h) / 900; i++) {
      a.fillStyle = `rgba(${rand() < 0.5 ? '0,0,0' : '255,255,255'},${(rand() * 0.05).toFixed(3)})`;
      a.fillRect(rand() * w, rand() * h, 2 + rand() * 4, 2 + rand() * 4);
    }
    // glass: albedo + mirror-ish roughness/metalness, optional warm/cool night light
    const glass = (x, y, gw, gh, lit, tone = '#6f8299') => {
      const g = a.createLinearGradient(0, y, 0, y + gh);
      g.addColorStop(0, tone); g.addColorStop(1, '#3d4a5a');
      a.fillStyle = g; a.fillRect(x, y, gw, gh);
      r.fillStyle = 'rgb(0,40,90)'; r.fillRect(x, y, gw, gh);
      if (lit > 0) {
        const warm = rand() < 0.7;
        const k = (0.35 + rand() * 0.65) * lit;
        e.fillStyle = warm ? `rgba(255,196,110,${k})` : `rgba(214,232,255,${k})`;
        e.fillRect(x, y, gw, gh);
        // curtains / blinds break up the lit pane
        if (rand() < 0.5) { e.fillStyle = 'rgba(0,0,0,0.55)'; e.fillRect(x, y, gw, gh * (0.2 + rand() * 0.5)); }
      }
    };
    const rect = (x, y, rw, rh, col, ctx = a) => { ctx.fillStyle = col; ctx.fillRect(x, y, rw, rh); };
    paint({ a, e, r, rand, glass, rect, B, S, w, h });
    const tex = cs.map((c, i) => {
      const t = new THREE.CanvasTexture(c);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      if (i < 2) t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      return t;
    });
    return { map: tex[0], emissiveMap: tex[1], rmMap: tex[2] };
  };
  const litP = (rand, p) => (rand() < p ? 1 : 0);

  // Belle-epoque Riviera block: tall windows, louvred shutters (some closed), iron balconies, cornices
  const belle = (seed, shutter, stone) => mk(seed, ({ a, rand, glass, rect, B, S }) => {
    for (let fy = 0; fy < 8; fy++) {
      const y0 = fy * B;
      rect(0, y0 + B - 7, S, 7, 'rgba(0,0,0,0.13)');
      rect(0, y0 + B - 9, S, 2, 'rgba(255,255,255,0.35)');
      if (stone && fy % 4 === 3) for (let k = 0; k < S; k += 32) rect(k, y0 + 4, 30, 1, 'rgba(0,0,0,0.12)');
      for (let bx = 0; bx < 8; bx++) {
        const x0 = bx * B, wx = x0 + B * 0.35, ww = B * 0.3, wy = y0 + B * 0.2, wh = B * 0.6;
        rect(wx - 4, wy - 7, ww + 8, 5, 'rgba(255,255,255,0.55)'); // moulded lintel
        rect(wx - 3, wy + wh, ww + 6, 4, 'rgba(0,0,0,0.18)');       // sill shadow
        const st = rand();
        glass(wx, wy, ww, wh, litP(rand, 0.2), '#56606b');
        rect(wx + ww / 2 - 1, wy, 2, wh, '#e7e5e4');
        rect(wx, wy + wh * 0.42, ww, 2, '#e7e5e4');
        const louvre = (sx, sw) => {
          rect(sx, wy, sw, wh, shutter);
          for (let k = 0; k < 14; k++) rect(sx, wy + (k * wh) / 14, sw, 2, 'rgba(0,0,0,0.22)');
        };
        if (st < 0.22) { louvre(wx, ww / 2); louvre(wx + ww / 2, ww / 2); } // closed
        else if (st < 0.32) louvre(wx, ww / 2);                                // half closed
        if (st >= 0.22) { louvre(wx - ww * 0.47, ww * 0.45); louvre(wx + ww * 1.02, ww * 0.45); }
        if ((fy + bx) % 3 === 0) {
          rect(wx - ww * 0.3, wy + wh - 3, ww * 1.6, 5, '#2a2d31');
          for (let k = 0; k <= 10; k++) rect(wx - ww * 0.3 + (k * ww * 1.6) / 10, wy + wh * 0.74, 2, wh * 0.26, '#2a2d31');
          rect(wx - ww * 0.3, wy + wh * 0.74, ww * 1.6, 2, '#2a2d31');
        }
      }
    }
  });
  // 1970s Monte-Carlo apartment tower: deep balconies, glass railings, striped awnings
  const tower = (seed) => mk(seed, ({ a, rand, glass, rect, B, S }) => {
    const awn = ['#b45309', '#1e3a8a', '#0f766e', '#e7e5e4', '#9f1239'];
    for (let fy = 0; fy < 8; fy++) {
      const y0 = fy * B;
      rect(0, y0, S, B, 'rgba(0,0,0,0.07)');            // recessed wall behind the balconies
      for (let bx = 0; bx < 8; bx++) {
        const x0 = bx * B;
        glass(x0 + 20, y0 + B * 0.12, B - 32, B * 0.62, litP(rand, 0.18), '#64788c');
        rect(x0 + 20 + (B - 32) / 2, y0 + B * 0.12, 3, B * 0.62, '#d6d3d1');
        if (rand() < 0.35) {
          const c = awn[Math.floor(rand() * awn.length)];
          for (let k = 0; k < 8; k++) rect(x0 + 16 + k * ((B - 24) / 8), y0 + B * 0.1, (B - 24) / 8, B * 0.16, k % 2 ? '#f5f5f4' : c);
        }
      }
      rect(0, y0 + B * 0.76, S, B * 0.16, 'rgba(203,213,225,0.55)'); // glass railing
      rect(0, y0 + B * 0.76, S, 3, '#e7e5e4');
      rect(0, y0 + B * 0.92, S, B * 0.08, '#f5f5f4');                 // balcony slab edge
      rect(0, y0 + B - 2, S, 2, 'rgba(0,0,0,0.25)');
      for (let bx = 0; bx < 8; bx += 2) rect(bx * B, y0 + B * 0.76, 4, B * 0.24, '#cbd5e1');
    }
  });
  // Curtain-wall office tower: storey-high glass, mullions, dark spandrel band per floor
  const curtain = (seed, tone) => mk(seed, ({ a, rand, glass, rect, B, S }) => {
    for (let fy = 0; fy < 8; fy++) {
      const y0 = fy * B;
      const floorLit = rand() < 0.3;
      for (let bx = 0; bx < 8; bx++) {
        const x0 = bx * B;
        const lit = floorLit ? (rand() < 0.8 ? 0.8 : 0) : litP(rand, 0.08);
        glass(x0 + 16, y0, B / 2 - 18, B * 0.8, lit, tone);
        glass(x0 + B / 2 + 2, y0, B / 2 - 4, B * 0.8, lit, tone);
        rect(x0 + B / 2 - 2, y0, 4, B * 0.8, '#94a3b8');
        rect(x0 + 12, y0, 4, B, '#94a3b8');
      }
      rect(0, y0 + B * 0.8, S, B * 0.2, '#334155');
      rect(0, y0 + B * 0.8, S, 3, '#cbd5e1');
    }
  });
  // Offices / hotels with horizontal ribbon windows between concrete bands and slim fins
  const ribbon = (seed) => mk(seed, ({ a, rand, glass, rect, B, S }) => {
    for (let fy = 0; fy < 8; fy++) {
      const y0 = fy * B;
      const floorLit = rand() < 0.22;
      for (let bx = 0; bx < 8; bx++) glass(bx * B + 16, y0 + B * 0.22, B - 16, B * 0.52, floorLit ? 0.75 : litP(rand, 0.1), '#61758a');
      rect(0, y0 + B * 0.74, S, 4, 'rgba(0,0,0,0.25)');
      for (let bx = 0; bx < 8; bx++) rect(bx * B + 12, y0 + B * 0.16, 6, B * 0.62, '#e2e8f0');
    }
  });
  // Residential block: punched windows, small balconies, a few AC units
  const resi = (seed) => mk(seed, ({ a, rand, glass, rect, B, S }) => {
    for (let fy = 0; fy < 8; fy++) {
      const y0 = fy * B;
      rect(0, y0 + B - 5, S, 5, 'rgba(0,0,0,0.1)');
      for (let bx = 0; bx < 8; bx++) {
        const x0 = bx * B;
        const big = bx % 3 === 1;
        const ww = big ? B * 0.55 : B * 0.34, wx = x0 + (B - ww) / 2 + 6, wy = y0 + B * (big ? 0.16 : 0.24), wh = B * (big ? 0.7 : 0.44);
        glass(wx, wy, ww, wh, litP(rand, 0.2), '#58687a');
        rect(wx - 3, wy - 3, ww + 6, 3, 'rgba(0,0,0,0.25)');
        if (big) {
          rect(wx - 6, wy + wh * 0.62, ww + 12, wh * 0.38, 'rgba(226,232,240,0.85)');
          rect(wx - 6, wy + wh * 0.62, ww + 12, 3, '#475569');
        } else if (rand() < 0.2) rect(wx + ww * 0.15, wy + wh + 6, ww * 0.7, 14, '#d6d3d1');
      }
    }
  });
  // Ground-floor strip (1 floor, FACADE_GF tall): shop fronts with awnings, doors and signs
  const shops = (seed, riviera) => mk(seed, ({ a, e, r, rand, glass, rect, B, w, h }) => {
    rect(0, h - 14, w, 14, riviera ? '#a8a29e' : '#64748b');           // stone / steel plinth
    for (let bx = 0; bx < 8; bx++) {
      const x0 = bx * B;
      const door = rand() < 0.25;
      const gx = x0 + 18, gw = B - 30, gy = h * 0.32, gh = h * 0.6;
      glass(gx, gy, gw, gh, 0, riviera ? '#4b5563' : '#5b6f84');
      if (rand() < 0.75) { rect(gx, gy, gw, gh, `rgba(255,205,140,${(0.45 + rand() * 0.5).toFixed(2)})`, e); }
      rect(gx - 4, gy - 4, gw + 8, 4, '#1f2937');
      rect(gx - 4, gy, 4, gh, '#1f2937'); rect(gx + gw, gy, 4, gh, '#1f2937');
      if (door) rect(gx + gw * 0.36, gy + gh * 0.08, gw * 0.28, gh * 0.92, '#111827');
      if (riviera && rand() < 0.7) {
        const c = ['#14532d', '#7f1d1d', '#1e3a8a', '#44403c', '#b45309'][Math.floor(rand() * 5)];
        for (let k = 0; k < 6; k++) rect(gx - 6 + k * ((gw + 12) / 6), h * 0.12, (gw + 12) / 6, h * 0.16, k % 2 && rand() < 0.6 ? '#f5f5f4' : c);
        rect(gx - 6, h * 0.28, gw + 12, 3, 'rgba(0,0,0,0.35)');
      } else {
        rect(gx, h * 0.14, gw, h * 0.12, ['#0f172a', '#e7e5e4', '#1e293b', '#7c2d12'][Math.floor(rand() * 4)]);
        if (rand() < 0.5) rect(gx + gw * 0.2, h * 0.17, gw * 0.6, h * 0.05, 'rgba(255,240,210,0.9)', e);
      }
    }
  }, S, B);

  if (style === 'riviera') {
    return {
      variants: [belle(0.31, '#3f6b4a', false), belle(0.57, '#7c5a3c', true), tower(0.83)],
      shop: shops(0.19, true)
    };
  }
  return {
    variants: [curtain(0.77, '#6f8aa6'), ribbon(0.44), resi(0.62)],
    shop: shops(0.91, false)
  };
}

// Pick a facade variant: Riviera = [belle-green, belle-brown, tower]; modern = [curtain, ribbon, residential]
function facadeVariant(style, h, rnd) {
  if (style === 'riviera') return h >= 24 ? (rnd < 0.75 ? 2 : 1) : rnd < 0.45 ? 0 : rnd < 0.88 ? 1 : 2;
  if (h >= 30) return rnd < 0.65 ? 0 : 1;
  if (h < 12) return 2;
  return rnd < 0.3 ? 0 : rnd < 0.6 ? 1 : 2;
}

function facadeMat(t, vertexColors = false) {
  const m = new THREE.MeshToonMaterial({
    map: t.map, emissiveMap: t.emissiveMap, emissive: 0xffffff, emissiveIntensity: 0,
    gradientMap: toonGradientMap, vertexColors, side: vertexColors ? THREE.DoubleSide : THREE.FrontSide
  });
  m.userData.pbr = { roughnessMap: t.rmMap, metalnessMap: t.rmMap };
  nightEmissiveMats.push(m);
  return m;
}

// Box with UVs in world units so windows keep the same size on every building
function makeBuildingGeo(w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  const faceDims = [[d, h], [d, h], [0, 0], [0, 0], [w, h], [w, h]]; // px nx py ny pz nz
  for (let f = 0; f < 6; f++) {
    const [fw, fh] = faceDims[f];
    for (let k = 0; k < 4; k++) {
      const idx = f * 4 + k;
      if (!fw) {
        uv.setXY(idx, 0.01, 0.02); // roofs sample plain wall
      } else {
        uv.setXY(idx, uv.getX(idx) * (fw / FACADE_TILE_W), uv.getY(idx) * (fh / FACADE_TILE_H));
      }
    }
  }
  uv.needsUpdate = true;
  g.translate(0, h / 2, 0);
  return g;
}

function buildCityBlocks(items, style, palette, opts = {}) {
  const mats = makeFacadeSet(style).variants.map((t) => facadeMat(t));
  const floorsList = opts.floors || [3, 5, 8];
  const widths = opts.widths || [8, 12];
  const buckets = new Map();
  items.forEach((it, i) => {
    const r = seededRand(it.r + 0.013 * i);
    const floors = floorsList[Math.floor(r() * floorsList.length)];
    const wi = widths[Math.floor(r() * widths.length)];
    const di = widths[Math.floor(r() * widths.length)];
    const vi = facadeVariant(style, floors * 3.2, r());
    const key = `${wi}x${di}x${floors}x${vi}`;
    if (!buckets.has(key)) buckets.set(key, { wi, di, vi, h: floors * 3.2 + 0.4, list: [] });
    buckets.get(key).list.push({ ...it, rot: it.rot ?? r() * Math.PI, color: palette[Math.floor(r() * palette.length)], roofType: r() });
  });
  const col = new THREE.Color();
  const roofTerracotta = new THREE.MeshToonMaterial({ color: 0xc2410c, gradientMap: toonGradientMap });
  const parapetMat = new THREE.MeshToonMaterial({ color: 0x57534e, gradientMap: toonGradientMap });
  const acMat = new THREE.MeshToonMaterial({ color: 0xd6d3d1, gradientMap: toonGradientMap });
  const hipRoofs = [], flatRoofs = [];
  for (const b of buckets.values()) {
    const im = addInstanced(makeBuildingGeo(b.wi, b.h, b.di), mats[b.vi], b.list, (dm, it) => {
      dm.position.set(it.x, it.y || 0, it.z);
      dm.rotation.set(0, it.rot, 0);
      dm.scale.setScalar(1);
    });
    if (im) {
      b.list.forEach((it, i) => im.setColorAt(i, col.setHex(it.color)));
      im.instanceColor.needsUpdate = true;
    }
    for (const it of b.list) {
      const top = { x: it.x, z: it.z, y: (it.y || 0) + b.h, rot: it.rot, w: b.wi, d: b.di };
      if (style === 'riviera' && it.roofType < 0.55) hipRoofs.push(top);
      else flatRoofs.push(top);
    }
  }
  // Terracotta hip roofs (riviera) / parapet + rooftop plant (modern)
  addInstanced(new THREE.ConeGeometry(0.72, 0.5, 4, 1), roofTerracotta, hipRoofs, (dm, t) => {
    dm.position.set(t.x, t.y + 1.2, t.z);
    dm.rotation.set(0, t.rot + Math.PI / 4, 0);
    dm.scale.set(t.w * 1.05, 4.8, t.d * 1.05);
  });
  addInstanced(new THREE.BoxGeometry(1, 0.9, 1), parapetMat, flatRoofs, (dm, t) => {
    dm.position.set(t.x, t.y + 0.45, t.z);
    dm.rotation.set(0, t.rot, 0);
    dm.scale.set(t.w + 0.5, 1, t.d + 0.5);
  });
  addInstanced(new THREE.BoxGeometry(2.4, 1.6, 2), acMat, flatRoofs.filter((_, k) => k % 2 === 0), (dm, t) => {
    dm.position.set(t.x + Math.cos(t.rot) * t.w * 0.2, t.y + 1.7, t.z - Math.sin(t.rot) * t.d * 0.2);
    dm.rotation.set(0, t.rot, 0);
    dm.scale.setScalar(1);
  });
}

// Crossed cutouts with shared upward normals avoid alternating light/dark planes.
function plantTrees(items, kind, size = 1) {
  const plants = items.filter(t => !inPitZone(t.x, t.z) && !standFootprints.some(stand => {
    const x = t.x - stand.x, z = t.z - stand.z;
    return Math.abs(x * stand.c - z * stand.s) < 11 && Math.abs(x * stand.s + z * stand.c) < stand.half + 5;
  }));
  if (!plants.length) return;
  const map = pbrTexLoader.load(`./assets/textures/${kind}.webp`);
  map.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({ map, alphaTest: .39, side: THREE.DoubleSide, roughness: .94 });
  const count = LOOK === 'lite' || size > 1 ? 2 : 3;
  const geo = new THREE.PlaneGeometry(1, 1).translate(0, .5, 0);
  for (let i = 0; i < 4; i++) geo.attributes.normal.setXYZ(i, i % 2 ? .4 : -.4, .92, 0);
  mat.onBeforeCompile = s => {
    s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\n normal *= faceDirection;');
  };
  const aspect = { pine: .57, palm: .77, broadleaf: .82, sakura: .85, autumn: .81 }[kind];
  const trees = addInstanced(geo, mat, plants.flatMap(t => Array(count).fill(t)), (d, t, i) => {
    const h = size * (kind === 'pine' ? 10 : 6.5) * (1 + t.r * .77);
    d.position.set(t.x, (t.h ?? t.y ?? -.18) - .15, t.z);
    d.rotation.set(0, t.r * 6.28 + i % count * Math.PI / count, 0);
    d.scale.set(h * aspect, h, 1);
  }, LOOK !== 'lite' && size === 1);
  const tint = new THREE.Color();
  plants.forEach((t, i) => {
    tint.setRGB(.77 + t.r * .44, .88 + t.r * .23, .91 + t.r * .12);
    for (let k = 0; k < count; k++) trees.setColorAt(i * count + k, tint);
  });
}

// Layered stylised trees with per-instance colour jitter
function buildLayeredTrees(items, kind) {
  if (!items.length) return;
  if (REAL) return plantTrees(items, kind);
  const trunkMat = new THREE.MeshToonMaterial({ color: 0x5b3a24, gradientMap: toonGradientMap });
  const leafMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonGradientMap });
  nightDimMats.push(leafMat);
  const palettes = {
    pine: [0x166534, 0x14532d, 0x15803d, 0x1d6b3a],
    broadleaf: [0x4d7c0f, 0x3f6212, 0x65a30d, 0x15803d],
    autumn: [0xea580c, 0xd97706, 0xb45309, 0xf59e0b],
    sakura: [0xf9a8d4, 0xf472b6, 0xfbcfe8, 0xfda4af]
  };
  const pal = palettes[kind] || palettes.broadleaf;
  const col = new THREE.Color();
  const tint = (im, offset = 0) => {
    if (!im) return;
    items.forEach((it, i) => {
      col.setHex(pal[(i + offset) % pal.length]);
      col.offsetHSL(0, 0, (it.r - 0.5) * 0.06);
      im.setColorAt(i, col);
    });
    im.instanceColor.needsUpdate = true;
  };
  const sc = (it) => 0.75 + it.r * 0.65;
  addInstanced(new THREE.CylinderGeometry(0.3, 0.5, 1, 5), trunkMat, items, (d, it) => {
    const s = sc(it);
    const h = kind === 'pine' ? 3 : 3.6;
    d.position.set(it.x, (it.y || 0) + (h * s) / 2, it.z);
    d.rotation.set(0, 0, 0);
    d.scale.set(s, h * s, s);
  });
  if (kind === 'pine') {
    const tiers = [[3.6, 4.2, 3.4], [2.8, 3.6, 5.8], [1.9, 3.0, 8.0]];
    tiers.forEach(([rad, h, y], k) => {
      const im = addInstanced(new THREE.ConeGeometry(rad, h, 7), leafMat, items, (d, it) => {
        const s = sc(it);
        d.position.set(it.x, (it.y || 0) + y * s, it.z);
        d.rotation.set(0, it.r * 6 + k, 0);
        d.scale.setScalar(s);
      });
      tint(im, k);
    });
  } else {
    const blobs = [[0, 5.4, 0, 2.9], [1.7, 4.6, 0.8, 2.1], [-1.5, 4.8, -0.9, 2.2], [0.3, 6.8, -0.4, 1.9]];
    blobs.forEach(([ox, oy, oz, rad], k) => {
      const im = addInstanced(new THREE.IcosahedronGeometry(rad, 0), leafMat, items, (d, it) => {
        const s = sc(it);
        const a = it.r * 6.28;
        const rx = ox * Math.cos(a) - oz * Math.sin(a), rz = ox * Math.sin(a) + oz * Math.cos(a);
        d.position.set(it.x + rx * s, (it.y || 0) + oy * s, it.z + rz * s);
        d.rotation.set(it.r * 2, it.r * 5 + k, 0);
        d.scale.setScalar(s);
      });
      tint(im, k);
    });
    if (kind === 'sakura') {
      // fallen petals under each cherry tree
      const petalMat = new THREE.MeshStandardMaterial({ color: 0xfbcfe8, roughness: 0.9, transparent: true, opacity: 0.75, depthWrite: false });
      addInstanced(new THREE.CircleGeometry(3.6, 10), petalMat, items, (d, it) => {
        d.position.set(it.x, -0.18, it.z);
        d.rotation.set(-Math.PI / 2, 0, it.r * 6);
        d.scale.setScalar(sc(it));
      }, false);
    }
  }
}

function buildPalms(items) {
  if (!items.length) return;
  if (REAL) return plantTrees(items, 'palm');
  const trunkMat = new THREE.MeshToonMaterial({ color: 0x8b5a3c, gradientMap: toonGradientMap });
  const frondMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonGradientMap, side: THREE.DoubleSide });
  nightDimMats.push(frondMat);
  const s = (it) => 0.85 + it.r * 0.4;
  // two-segment leaning trunk
  for (let seg = 0; seg < 2; seg++) {
    addInstanced(new THREE.CylinderGeometry(0.26 - seg * 0.05, 0.4 - seg * 0.06, 3.4, 6), trunkMat, items, (d, it) => {
      const k = s(it);
      const lean = (it.r - 0.5) * 0.5;
      d.position.set(it.x + Math.sin(lean) * (seg * 3.2 + 1.7) * k * 0.35, (1.7 + seg * 3.2) * k, it.z);
      d.rotation.set(0, 0, -lean * (0.4 + seg * 0.5));
      d.scale.setScalar(k);
    });
  }
  // six drooping fronds per palm
  const frondGeo = new THREE.ConeGeometry(0.9, 4.6, 3, 1);
  frondGeo.rotateX(Math.PI / 2);
  frondGeo.translate(0, 0, 2.3);
  frondGeo.scale(1, 0.25, 1);
  const col = new THREE.Color();
  for (let f = 0; f < 6; f++) {
    const im = addInstanced(frondGeo, frondMat, items, (d, it) => {
      const k = s(it);
      const lean = (it.r - 0.5) * 0.5;
      d.position.set(it.x + Math.sin(lean) * 6.4 * k * 0.35, 6.6 * k, it.z);
      d.rotation.set(0.42 + (f % 2) * 0.16, (f / 6) * Math.PI * 2 + it.r * 3, 0, 'YXZ');
      d.scale.setScalar(k);
    });
    if (im) {
      items.forEach((it, i) => im.setColorAt(i, col.setHex([0x15803d, 0x16a34a, 0x166534][(i + f) % 3])));
      im.instanceColor.needsUpdate = true;
    }
  }
}

// Fine diamond chain-link: thin dark wire on a transparent canvas, mip-mapped so it fades to a soft veil with distance
function makeFenceTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d');
  x.clearRect(0, 0, 128, 128);
  x.strokeStyle = 'rgba(58, 64, 74, 0.95)';
  x.lineWidth = 1.4;
  for (let i = -128; i < 256; i += 16) {
    x.beginPath(); x.moveTo(i, 0); x.lineTo(i + 128, 128); x.stroke();
    x.beginPath(); x.moveTo(i + 128, 0); x.lineTo(i, 128); x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

function makeTecproTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const x = c.getContext('2d');
  for (let k = 0; k < 4; k++) {
    x.fillStyle = k % 2 ? '#eef0f2' : '#c8241c';
    x.fillRect(k * 64, 0, 64, 64);
    x.fillStyle = 'rgba(0,0,0,0.28)';
    x.fillRect(k * 64, 0, 2, 64);
    x.fillStyle = 'rgba(0,0,0,0.12)';
    x.fillRect(k * 64, 30, 64, 3);
  }
  x.fillStyle = 'rgba(0,0,0,0.25)';
  x.fillRect(0, 58, 256, 6);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// Trackside advertising hoardings (fictional, project-owned names) printed on the concrete walls
function makeHoardingMats(circuitName) {
  const designs = [
    ['APEX GP', '#0b0f19', '#ffffff', '#e10600'],
    ['FORMULA 2026', '#e10600', '#ffffff', '#ffffff'],
    [circuitName, '#f4f5f7', '#0b0f19', '#e10600'],
    ['OPEN F1 DATA', '#0f4c45', '#ffffff', '#5eead4'],
    ['PIT WALL', '#13235b', '#ffffff', '#ffc906']
  ];
  return designs.map(([txt, bg, fg, acc]) => {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 128;
    const x = c.getContext('2d');
    x.fillStyle = bg; x.fillRect(0, 0, 512, 128);
    x.fillStyle = acc; x.fillRect(0, 104, 512, 6);
    x.fillStyle = 'rgba(0,0,0,0.3)'; x.fillRect(0, 118, 512, 10);
    x.fillStyle = fg;
    x.font = 'italic 800 64px "Chakra Petch", "Arial Black", sans-serif';
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(txt, 256, 56, 470);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return new THREE.MeshToonMaterial({ map: t, gradientMap: toonGradientMap });
  });
}

// Debris catch-fence on top of the barriers: posts every segment and a top section angled toward the track
function buildCatchFence(segments) {
  if (!segments.length) return;
  const tex = makeFenceTexture();
  const FH = 3.2, CANT = 0.9;
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide });
  const mesh = (h) => {
    const g = new THREE.PlaneGeometry(1, h);
    g.rotateY(Math.PI / 2);
    // texture tile = 0.5 m (16 px cells -> 6 cm diamonds); segments are ~4 m long
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 8, uv.getY(i) * h * 2);
    return g;
  };
  const panels = addInstanced(mesh(FH), mat, segments, (d, s) => {
    d.position.set(s.x, s.y + FH / 2, s.z);
    d.rotation.set(0, s.rot, 0);
    d.scale.set(1, 1, s.len);
  }, false);
  const tops = addInstanced(mesh(CANT), mat, segments, (d, s) => {
    // +x local faces the track: lean the top section 40 degrees over it
    d.position.set(s.x + Math.cos(s.rot) * 0.29, s.y + FH + 0.34, s.z - Math.sin(s.rot) * 0.29);
    d.rotation.set(0, s.rot, -0.7);
    d.scale.set(1, 1, s.len);
  }, false);
  for (const im of [panels, tops]) if (im) { im.receiveShadow = false; im.renderOrder = 1; }
  const postMat = new THREE.MeshToonMaterial({ color: 0x4b5160, gradientMap: toonGradientMap });
  if (REAL) {
    for (const y of [.15, FH * .55, FH]) {
      addInstanced(new THREE.BoxGeometry(.03, .035, 1), postMat, segments, (d, s) => {
        d.position.set(s.x, s.y + y, s.z);
        d.rotation.set(0, s.rot, 0);
        d.scale.set(1, 1, s.len);
      }, false);
    }
  }
  addInstanced(new THREE.BoxGeometry(0.09, FH, 0.09), postMat, segments, (d, s) => {
    d.position.set(s.x, s.y + FH / 2, s.z);
    d.rotation.set(0, s.rot, 0);
    d.scale.setScalar(1);
  }, false);
  const armGeo = new THREE.BoxGeometry(0.07, CANT, 0.07);
  addInstanced(armGeo, postMat, segments, (d, s) => {
    d.position.set(s.x + Math.cos(s.rot) * 0.29, s.y + FH + 0.34, s.z - Math.sin(s.rot) * 0.29);
    d.rotation.set(0, s.rot, -0.7);
    d.scale.setScalar(1);
  }, false);
}

// Stepped grandstand with crowd tiers, roof, team flags and a giant screen
function buildDetailedStand(grp, len, roofColor, crowdMat, pillarMat, withScreen) {
  standFootprints.push({ x: grp.position.x, z: grp.position.z, half: len / 2,
    c: Math.cos(grp.rotation.y), s: Math.sin(grp.rotation.y) });
  const tierMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.88 });
  const riserMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.9 });
  for (let t = 0; t < 4; t++) {
    const tier = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.5, len), [riserMat, tierMat, tierMat, tierMat, tierMat, tierMat]);
    tier.rotation.y = Math.PI;
    tier.position.set(-3.6 + t * 2.4, 0.75 + t * 1.5, 0);
    tier.castShadow = true;
    tier.receiveShadow = true;
    grp.add(tier);
  }
  const back = new THREE.Mesh(new THREE.BoxGeometry(0.6, 9, len), tierMat);
  back.position.set(4.4, 4.5, 0);
  addOutlineShell(back, 1.02);
  const canopy = new THREE.Mesh(
    new THREE.BoxGeometry(12, 0.6, len + 2),
    new THREE.MeshToonMaterial({ color: roofColor, gradientMap: toonGradientMap })
  );
  canopy.position.set(-0.6, 9.8, 0);
  canopy.rotation.z = -0.08;
  canopy.castShadow = true;
  addOutlineShell(canopy, 1.03);
  grp.add(back, canopy);
  for (const zf of [-0.42, -0.14, 0.14, 0.42]) {
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.5, 9.6, 0.5), pillarMat);
    col.position.set(4.2, 4.8, len * zf);
    grp.add(col);
    if (REAL) {
      const steel = new THREE.Mesh(new THREE.BoxGeometry(11.4, .2, .18), pillarMat);
      steel.rotation.z = -.08;
      steel.position.set(-.55, 9.42, len * zf);
      const brace = new THREE.Mesh(new THREE.BoxGeometry(4.9, .14, .15), pillarMat);
      brace.rotation.z = -.42;
      brace.position.set(2, 8.24, len * zf);
      grp.add(steel, brace);
    }
  }
  const flagColors = [0xf47600, 0xe10600, 0x3671c6, 0x27f4d2, 0x229971, 0xffffff];
  for (let i = 0; i < 5; i++) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.2, 4), pillarMat);
    const z = (i / 4 - 0.5) * len * 0.85;
    pole.position.set(-0.4, 11.6, z);
    const flagGeo = new THREE.PlaneGeometry(1.8, 1.1, 6, 1);
    flagGeo.translate(0.9, 0, 0);
    const flag = new THREE.Mesh(flagGeo, new THREE.MeshStandardMaterial({ color: flagColors[i % flagColors.length], roughness: 0.72, side: THREE.DoubleSide }));
    flag.position.set(-0.4, 12.6, z);
    flag.rotation.y = Math.PI / 2;
    grp.add(pole, flag);
    const base = flagGeo.attributes.position.array.slice();
    animatedProps.push((t) => {
      const pa = flag.geometry.attributes.position;
      for (let v = 0; v < pa.count; v++) {
        const x = base[v * 3];
        pa.setZ(v, Math.sin(t * 6 + x * 2.6 + i) * 0.16 * x);
      }
      pa.needsUpdate = true;
    });
  }
  // Stage 7: 3D instanced cheering spectators seated on the 4 stepped tiers
  const fanCols = [0xe10600, 0xf47600, 0x1e3a8a, 0x27f4d2, 0x229971, 0xf8fafc, 0xfacc15, 0x334155, 0x0ea5e9];
  const headCols = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xeabca0, 0x70402c];
  const rndF = seededRand((len * 13.7 + (roofColor % 97) / 97) % 1);
  const fans = [];
  const stepZ = REAL ? .62 : len > 45 ? 0.92 : 0.8;
  for (let t = 0; t < 4; t++) {
    for (const rowOff of [-0.55, 0.45]) {
      const xBase = -3.7 + t * 2.4 + rowOff;
      const yBase = 1.5 + t * 1.5 + (rowOff > 0 ? 0.36 : 0);
      if (rowOff > 0) {
        const step = new THREE.Mesh(new THREE.BoxGeometry(1.1, .36, len), tierMat);
        step.position.set(xBase, yBase - .18, 0);
        grp.add(step);
      }
      for (let z = -len * 0.46; z <= len * 0.46; z += stepZ) {
        if (rndF() < 0.16) continue; // realistic occasional empty seats
        fans.push({
          x: xBase + (rndF() - 0.5) * 0.2,
          y: yBase,
          z: z + (rndF() - 0.5) * 0.18,
          ph: rndF() * Math.PI * 2,
          sp: 4.5 + rndF() * 3.5,
          h: 0.92 + rndF() * 0.16,
          col: fanCols[Math.floor(rndF() * fanCols.length)],
          hCol: headCols[Math.floor(rndF() * headCols.length)]
        });
      }
    }
  }
  if (fans.length) {
    const bodyIM = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.2, 0.15, 0.56, 7),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86 }),
      fans.length
    );
    const headIM = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.135, 6, 5),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72 }),
      fans.length
    );
    const _cf = new THREE.Color(), _df = new THREE.Object3D();
    const arms = new THREE.InstancedMesh(new THREE.CylinderGeometry(.048, .062, .48, 5), bodyIM.material, fans.length * 2);
    const caps = new THREE.InstancedMesh(new THREE.SphereGeometry(.14, 7, 4, 0, Math.PI * 2, 0, 1.38), bodyIM.material, fans.length);
    fans.forEach((f, i) => {
      _cf.setHex(f.col); bodyIM.setColorAt(i, _cf);
      caps.setColorAt(i, _cf.setHex(i % 3 ? 0x362921 : f.col));
      _cf.setHex(f.hCol); headIM.setColorAt(i, _cf);
      arms.setColorAt(i * 2, _cf);
      arms.setColorAt(i * 2 + 1, _cf);
    });
    bodyIM.instanceColor.needsUpdate = true;
    headIM.instanceColor.needsUpdate = true;
    grp.add(bodyIM, headIM, arms, caps);
    let lastActive = true;
    const updateFans = (t) => {
      // Excitement ramps up when player car is near this grandstand
      let excite = 0;
      const pc = state.player;
      if (pc && pc.wx != null) {
        const dx = pc.wx - grp.position.x, dz = pc.wz - grp.position.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < 180 * 180) excite = Math.max(0, 1 - Math.sqrt(d2) / 180);
      }
      if (state.phase === 'finished') excite = Math.max(excite, 0.85);
      if (excite < 0.02 && !lastActive) return;
      lastActive = excite >= 0.02;
      for (let i = 0; i < fans.length; i++) {
        const f = fans[i];
        const hop = excite > 0.02 ? Math.max(0, Math.sin(t * f.sp + f.ph + f.z * 0.22)) * excite * .11 : 0;
        const bh = 0.56 * f.h;
        _df.position.set(f.x, f.y + bh * 0.5 + hop, f.z);
        _df.rotation.set(0, 0, Math.sin(t * 2.5 + f.ph) * 0.06 * (0.3 + excite));
        _df.scale.set(.78, f.h, 1);
        _df.updateMatrix();
        bodyIM.setMatrixAt(i, _df.matrix);
        _df.position.set(f.x, f.y + bh + 0.14 + hop * 1.15, f.z);
        _df.rotation.set(0, 0, 0);
        _df.scale.setScalar(1);
        _df.updateMatrix();
        headIM.setMatrixAt(i, _df.matrix);
        _df.position.y += .035;
        _df.scale.set(1.05, .83, 1);
        _df.updateMatrix();
        caps.setMatrixAt(i, _df.matrix);
        const cheer = i % 3 === 0 ? 1.32 + 1.25 * excite + hop * 3 : .7;
        for (let a = 0; a < 2; a++) {
          const side = a ? 1 : -1;
          _df.position.set(f.x - .24 * Math.sin(cheer), f.y + bh + hop - .07 - .24 * Math.cos(cheer), f.z + side * .19);
          _df.rotation.set(side * .15, 0, -cheer);
          _df.scale.setScalar(1);
          _df.updateMatrix();
          arms.setMatrixAt(i * 2 + a, _df.matrix);
        }
      }
      bodyIM.instanceMatrix.needsUpdate = true;
      headIM.instanceMatrix.needsUpdate = true;
      caps.instanceMatrix.needsUpdate = arms.instanceMatrix.needsUpdate = true;
    };
    updateFans(0);
    animatedProps.push(updateFans);
  }
  if (withScreen) {
    const screenTex = makeSignTexture('LIVE', '#020617', '#38bdf8', '#e10600');
    const scr = new THREE.Mesh(new THREE.BoxGeometry(0.5, 5, 9), [
      new THREE.MeshStandardMaterial({ map: screenTex, emissiveMap: screenTex, emissive: 0xffffff, emissiveIntensity: 0.55, roughness: 0.4 }),
      pillarMat, pillarMat, pillarMat, pillarMat, pillarMat
    ]);
    scr.rotation.y = Math.PI;
    scr.position.set(5.2, 13.5, len * 0.5 - 6);
    addOutlineShell(scr, 1.04);
    grp.add(scr);
  }
}


// City land drawn as a fat stroke of the circuit, so the harbour shows wherever the city ends
function buildLandMask(halfWidth, landCol, edgeCol) {
  const b = state.minimapBounds;
  const pad = state.osm ? 720 : halfWidth + 20;
  const x0 = b.bx0 - pad, z0 = b.bz0 - pad;
  const W = b.bx1 - b.bx0 + pad * 2, H = b.bz1 - b.bz0 + pad * 2;
  const S = state.osm ? 4096 : 2048;
  const k = S / Math.max(W, H);
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = S; return c; };
  const colC = mk(), alphaC = mk();
  const stroke = (ctx, width, style) => {
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.lineWidth = width * k;
    ctx.strokeStyle = style;
    ctx.beginPath();
    state.trackPts.forEach((p, i) => {
      const px = (p.x - x0) * k, py = (p.z - z0) * k;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.stroke();
  };
  const cc = colC.getContext('2d');
  cc.fillStyle = '#ffffff'; // white = leave the terrain's own vertex colour where there is no city
  cc.fillRect(0, 0, S, S);
  stroke(cc, halfWidth * 2 + 6, edgeCol);
  stroke(cc, halfWidth * 2, landCol);
  const ac = alphaC.getContext('2d');
  ac.fillStyle = '#000';
  ac.fillRect(0, 0, S, S);
  stroke(ac, halfWidth * 2 + 6, '#fff');
  paintOsmLand(cc, ac, k, x0, z0, landCol);
  stroke(cc, halfWidth * 2 + 6, edgeCol);
  stroke(cc, halfWidth * 2, landCol);
  const map = new THREE.CanvasTexture(colC);
  map.colorSpace = THREE.SRGBColorSpace;
  const alphaMap = new THREE.CanvasTexture(alphaC);
  const size = S / k;
  map.anisotropy = 8;
  state.landMask = { map, alphaC, x0, z0, size, S };
  const land = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.MeshToonMaterial({ map, alphaMap, alphaTest: 0.5, gradientMap: toonGradientMap })
  );
  nightDimMats.push(land.material);
  land.rotation.x = -Math.PI / 2;
  land.position.set(x0 + size / 2, -0.16, z0 + size / 2);
  land.receiveShadow = true;
  worldGroup.add(land);
}

function makeWaveTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = '#ffffff';
  x.fillRect(0, 0, 256, 256);
  const rnd = seededRand(0.19);
  for (let i = 0; i < 220; i++) {
    x.fillStyle = `rgba(255,255,255,${0.4 + rnd() * 0.5})`;
    x.fillRect(rnd() * 256, rnd() * 256, 10 + rnd() * 26, 2);
    x.fillStyle = `rgba(3, 105, 161, ${0.15 + rnd() * 0.2})`;
    x.fillRect(rnd() * 256, rnd() * 256, 14 + rnd() * 30, 3);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(60, 60);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Superyachts with pointed hulls, layered decks, tinted glass; they bob on the swell
function buildYachts(yachts) {
  if (!yachts.length) return;
  const hullShape = new THREE.Shape();
  hullShape.moveTo(-2.2, -7);
  hullShape.lineTo(2.2, -7);
  hullShape.lineTo(2.3, 3);
  hullShape.quadraticCurveTo(1.6, 6.4, 0, 8);
  hullShape.quadraticCurveTo(-1.6, 6.4, -2.3, 3);
  hullShape.lineTo(-2.2, -7);
  const hullGeo = new THREE.ExtrudeGeometry(hullShape, { depth: 1.8, bevelEnabled: false });
  hullGeo.rotateX(-Math.PI / 2);
  const deckGeo = new THREE.ExtrudeGeometry(hullShape, { depth: 0.12, bevelEnabled: false });
  deckGeo.rotateX(-Math.PI / 2);
  deckGeo.scale(0.92, 1, 0.92);
  const white = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonGradientMap });
  const navy = new THREE.MeshToonMaterial({ color: 0x1e3a8a, gradientMap: toonGradientMap });
  const teak = new THREE.MeshToonMaterial({ color: 0xc08457, gradientMap: toonGradientMap });
  const glass = new THREE.MeshBasicMaterial({ color: 0x0f172a });
  const parts = [
    { geo: hullGeo, mat: navy, y: -0.6, sx: 1, sy: 1, sz: 1, oz: 0 },
    { geo: deckGeo, mat: teak, y: 1.2, sx: 1, sy: 1, sz: 1, oz: 0 },
    { geo: new THREE.BoxGeometry(3.4, 1.4, 7), mat: white, y: 2.0, oz: -1.2 },
    { geo: new THREE.BoxGeometry(3.5, 0.5, 6.2), mat: glass, y: 2.1, oz: -1.0 },
    { geo: new THREE.BoxGeometry(2.6, 1.1, 4.2), mat: white, y: 3.2, oz: -1.8 },
    { geo: new THREE.BoxGeometry(2.7, 0.4, 3.6), mat: glass, y: 3.3, oz: -1.6 },
    { geo: new THREE.CylinderGeometry(0.08, 0.08, 3, 4), mat: white, y: 5.2, oz: -2 }
  ];
  const meshes = parts.map((pt) => {
    const im = new THREE.InstancedMesh(pt.geo, pt.mat, yachts.length);
    im.castShadow = true;
    worldGroup.add(im);
    return im;
  });
  const dummy = new THREE.Object3D();
  const place = (t) => {
    yachts.forEach((y, i) => {
      const s = 0.9 + y.r * 0.7;
      const bob = Math.sin(t * 1.1 + i * 1.7) * 0.18;
      const roll = Math.sin(t * 0.9 + i) * 0.03;
      parts.forEach((pt, k) => {
        const ca = Math.cos(y.a), sa = Math.sin(y.a);
        const oz = (pt.oz || 0) * s;
        dummy.position.set(y.x + sa * oz, (pt.y * s) + bob, y.z + ca * oz);
        dummy.rotation.set(0, y.a, roll, 'YXZ');
        dummy.scale.setScalar(s);
        dummy.updateMatrix();
        meshes[k].setMatrixAt(i, dummy.matrix);
      });
    });
    meshes.forEach((m) => { m.instanceMatrix.needsUpdate = true; });
  };
  place(0);
  animatedProps.push(place);
}

/* ===================== 4C. MILESTONE 3: CIRCUIT BIOMES ===================== */
function makeGroundTexture(biome) {
  if (biome === 'desert') return makeToonDesertTexture();
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');
  const palette = {
    harbor: ['#0e7490', 'rgba(255,255,255,0.08)'],
    forest: ['#4d7c0f', 'rgba(20, 83, 45, 0.28)'],
    park: ['#65a30d', 'rgba(22, 101, 52, 0.24)']
  }[biome] || ['#ecc896', 'rgba(0,0,0,0.1)'];
  ctx.fillStyle = palette[0];
  ctx.fillRect(0, 0, 512, 512);
  ctx.fillStyle = palette[1];
  if (biome === 'harbor') {
    for (let i = 0; i < 260; i++) ctx.fillRect(Math.random() * 512, Math.random() * 512, 14 + Math.random() * 22, 2);
  } else {
    for (let x = 0; x < 512; x += 64) ctx.fillRect(x, 0, 32, 512); // mown grass stripes
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(22, 22);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Scatter positions near the circuit that keep clear of every part of the track
function scatterNearTrack(count, minClear, maxDist, seed = 1) {
  count = Math.round(count * Math.min(3, state.trackLen / 1900)); // densities were tuned on a ~1.9 km world
  let s = seed;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  const out = [];
  let tries = 0;
  while (out.length < count && tries < count * 12) {
    tries++;
    const p = sampleTrack(rand());
    const side = rand() < 0.5 ? -1 : 1;
    const dist = minClear + rand() * (maxDist - minClear);
    const wx = p.x + p.nx * side * dist;
    const wz = p.z + p.nz * side * dist;
    if (!isClearOfTrack(wx, wz, minClear)) continue;
    if (isInsideBuilding(wx, wz, 3)) continue;
    out.push({ x: wx, z: wz, r: rand() });
  }
  return out;
}

function addInstanced(geo, mat, items, makeMatrix, castShadow = true) {
  if (!items.length) return null;
  const im = new THREE.InstancedMesh(geo, mat, items.length);
  const dummy = new THREE.Object3D();
  items.forEach((it, i) => {
    makeMatrix(dummy, it, i);
    dummy.updateMatrix();
    im.setMatrixAt(i, dummy.matrix);
  });
  im.castShadow = castShadow;
  im.receiveShadow = true;
  worldGroup.add(im);
  return im;
}

function buildTrees(items, crownColor, crownStyle = 'cone') {
  const trunkMat = new THREE.MeshToonMaterial({ color: 0x5b3a24, gradientMap: toonGradientMap });
  const crownMat = new THREE.MeshToonMaterial({ color: crownColor, gradientMap: toonGradientMap });
  addInstanced(new THREE.CylinderGeometry(0.35, 0.55, 4, 5), trunkMat, items, (d, it) => {
    d.position.set(it.x, 2, it.z);
    d.rotation.set(0, 0, 0);
    d.scale.setScalar(0.8 + it.r * 0.6);
  });
  const crownGeo = crownStyle === 'ball' ? new THREE.IcosahedronGeometry(3.1, 0) : new THREE.ConeGeometry(3.2, 8.5, 6);
  addInstanced(crownGeo, crownMat, items, (d, it) => {
    const sc = 0.8 + it.r * 0.6;
    d.position.set(it.x, (crownStyle === 'ball' ? 5.6 : 7.6) * sc, it.z);
    d.rotation.set(0, it.r * 6, 0);
    d.scale.setScalar(sc);
  });
}

function buildBiome(biome) {
  const sf = sampleTrack(0);
  worldGroundToon.visible = biome !== 'harbor';
  worldGroundNight.visible = biome !== 'harbor';
  const b = state.minimapBounds;
  const cx = (b.bx0 + b.bx1) / 2, cz = (b.bz0 + b.bz1) / 2;
  const radius = Math.max(b.bx1 - b.bx0, b.bz1 - b.bz0) / 2;

  if (biome === 'desert') {
    // Desert palms, dune horizon & the Lusail race-control tower
    buildPalms(scatterNearTrack(54, TRACK_HALF_W + 16, TRACK_HALF_W + 60, 7));

    // Desert scrub, rocks and tyre-mark tracks from service vehicles in the infield
    const scrub = scatterNearTrack(160, TRACK_HALF_W + 12, TRACK_HALF_W + 90, 31);
    const scrubMat = new THREE.MeshToonMaterial({ color: 0x7c7a3a, gradientMap: toonGradientMap });
    const scrubMat2 = new THREE.MeshToonMaterial({ color: 0x9a8f4e, gradientMap: toonGradientMap });
    const rockMat = new THREE.MeshToonMaterial({ color: 0xb08356, gradientMap: toonGradientMap });
    const scrubGeo = new THREE.IcosahedronGeometry(0.9, 0);
    [scrubMat, scrubMat2].forEach((m, k) => {
      addInstanced(scrubGeo, m, scrub.filter((_, i) => i % 3 === k), (d, it) => {
        const sc = 0.6 + it.r * 0.9;
        d.position.set(it.x, sc * 0.35, it.z);
        d.rotation.set(it.r * 3, it.r * 7, 0);
        d.scale.set(sc * 1.3, sc * 0.7, sc * 1.2);
      });
    });
    addInstanced(new THREE.DodecahedronGeometry(1, 0), rockMat, scrub.filter((_, i) => i % 3 === 2), (d, it) => {
      const sc = 0.5 + it.r * 1.6;
      d.position.set(it.x, sc * 0.25, it.z);
      d.rotation.set(it.r * 5, it.r * 11, it.r * 2);
      d.scale.set(sc * 1.4, sc * 0.6, sc);
    });

    // Lusail / Doha glass skyline on the horizon (lights up at night)
    const sky = [];
    const rnd = seededRand(0.42);
    for (let i = 0; i < 26; i++) {
      const a = -0.9 + rnd() * 1.6;
      const r = radius + 150 + rnd() * 120;
      const sx = cx + Math.cos(a) * r, sz = cz + Math.sin(a) * r;
      if (isClearOfTrack(sx, sz, 40)) sky.push({ x: sx, z: sz, r: rnd() });
    }
    buildCityBlocks(sky, 'modern', [0xe2e8f0, 0xcbd5e1, 0xbae6fd, 0xf1f5f9], { floors: [10, 16, 24, 34], widths: [12, 16] });

    const towerGrp = new THREE.Group();
    towerGrp.position.set(sf.x + sf.nx * 44, 0, sf.z + sf.nz * 44);
    const tShaft = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 6.2, 42, 8), new THREE.MeshToonMaterial({ color: 0x1e293b, gradientMap: toonGradientMap }));
    tShaft.position.y = 21;
    tShaft.castShadow = true;
    addOutlineShell(tShaft, 1.04);
    const tCrown = new THREE.Mesh(new THREE.CylinderGeometry(9.5, 5.2, 7.5, 8), new THREE.MeshToonMaterial({ color: 0xf8fafc, gradientMap: toonGradientMap }));
    tCrown.position.y = 43.5;
    addOutlineShell(tCrown, 1.04);
    const tRing1Mat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.4, metalness: 0.3, emissive: 0xe10600, emissiveIntensity: 0 });
    const tRing2Mat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.4, metalness: 0.3, emissive: 0x38bdf8, emissiveIntensity: 0 });
    nightEmissiveMats.push(tRing1Mat, tRing2Mat);
    const tRing1 = new THREE.Mesh(new THREE.TorusGeometry(9.6, 0.45, 6, 16), tRing1Mat);
    tRing1.rotation.x = Math.PI / 2;
    tRing1.position.y = 46.8;
    const tRing2 = new THREE.Mesh(new THREE.TorusGeometry(6.8, 0.35, 6, 16), tRing2Mat);
    tRing2.rotation.x = Math.PI / 2;
    tRing2.position.y = 39.2;
    const tSpire = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.6, 14, 6), new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.5, metalness: 0.4 }));
    tSpire.position.y = 54;
    towerGrp.add(tShaft, tCrown, tRing1, tRing2, tSpire);
    worldGroup.add(towerGrp);
  }

  if (biome === 'harbor') {
    // Mediterranean sea everywhere, with a city "land" band wrapped around the circuit
    const sea = new THREE.Mesh(
      new THREE.PlaneGeometry(9000, 9000),
      new THREE.MeshStandardMaterial({ color: 0x0284c7, map: makeWaveTexture(), roughness: 0.2, metalness: 0.3 })
    );
    sea.rotation.x = -Math.PI / 2;
    sea.position.y = -0.4;
    worldGroup.add(sea);
    animatedProps.push((t) => { sea.material.map.offset.set(t * 0.004, t * 0.0025); });
    buildLandMask(state.osm ? TRACK_HALF_W + 14 : TRACK_HALF_W + 62, '#d6cfc2', '#78716c');

    // Pastel Monte-Carlo apartment blocks: shuttered windows, balconies, terracotta roofs
    const pastel = [0xfde2c8, 0xfcd5ce, 0xf6e7b4, 0xe8d5c4, 0xfff1e6, 0xf2c6a0, 0xd9e7f5, 0xfecaca];
    const blocks = (state.osm ? [] : scatterNearTrack(190, TRACK_HALF_W + 13, TRACK_HALF_W + 54, 11)).map((it) => {
      const tp = findNearestTrackPoint(it.x, it.z, -1).pt;
      return { ...it, rot: Math.atan2(tp.tx, tp.tz) }; // facades line up with the street
    });
    buildCityBlocks(blocks, 'riviera', pastel, { floors: [3, 4, 6, 8], widths: [8, 11] });
    buildPalms(scatterNearTrack(40, TRACK_HALF_W + 9, TRACK_HALF_W + 13, 21));

    // Superyachts moored out in the open harbour water (verified against land mask + hills)
    const yachts = [];
    const LM = state.landMask;
    const lmAlpha = LM ? LM.alphaC.getContext('2d').getImageData(0, 0, LM.S, LM.S).data : null;
    const isWater = (x, z) => {
      if (terrainHeight(x, z, 'harbor') > 0) return false;
      if (!LM) return true;
      const px = Math.floor(((x - LM.x0) / LM.size) * LM.S);
      const py = Math.floor(((z - LM.z0) / LM.size) * LM.S);
      if (px < 0 || py < 0 || px >= LM.S || py >= LM.S) return true;
      return lmAlpha[(py * LM.S + px) * 4] < 64;
    };
    for (let i = 0; i < 500 && yachts.length < 32; i++) {
      const p = sampleTrack(i / 500);
      for (const side of [-1, 1]) {
        const d = TRACK_HALF_W + (state.osm ? 26 : 78) + (i % 7) * 14;
        const wx = p.x + p.nx * side * d, wz = p.z + p.nz * side * d;
        if (isClearOfTrack(wx, wz, TRACK_HALF_W + 22) && isWater(wx, wz) && yachts.every((y) => Math.hypot(y.x - wx, y.z - wz) > 24)) {
          yachts.push({ x: wx, z: wz, r: (i * 0.137) % 1, a: Math.atan2(p.tx, p.tz) });
        }
      }
    }
    buildYachts(yachts);

    // The Monaco tunnel (Portier -> Nouvelle Chicane) with ceiling light strip
    const [t0, t1] = CIRCUITS.monaco.tunnel;
    const tunnelMat = new THREE.MeshToonMaterial({ color: 0x94a3b8, gradientMap: toonGradientMap, side: THREE.DoubleSide });
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xfde68a });
    const tunnelSegs = [];
    const n = state.trackPts.length;
    for (let i = Math.floor(t0 * n); i < Math.floor(t1 * n); i++) tunnelSegs.push(i);
    const tw = TRACK_HALF_W + 6.2;
    const ti0 = Math.floor(t0 * n), ti1 = Math.floor(t1 * n);
    // One continuous shell (no stepped boxes): left wall, ceiling, roof deck, seaward fascia
    const shell = [
      [[-tw, 0], [-tw, 7.1]],
      [[-tw, 7.1], [tw, 7.1]],
      [[-tw - 1.2, 8.4], [tw + 1.4, 8.4]],
      [[-tw - 1.2, 0], [-tw - 1.2, 8.4]],
      [[tw + 1.4, 6.2], [tw + 1.4, 8.4]],
      [[tw, 6.2], [tw + 1.4, 6.2]]
    ];
    const deckMat = new THREE.MeshLambertMaterial({ color: 0xb9b3a4, side: THREE.DoubleSide });
    shell.forEach(([pa, pb], k) => {
      const positions = [], indices = [];
      for (let i = ti0; i <= ti1; i++) {
        const p = state.trackPts[i % n];
        for (const [o, y] of [pa, pb]) {
          const oo = safeOffset(p, o);
          positions.push(p.x + p.nx * oo, (p.y || 0) + y, p.z + p.nz * oo);
        }
      }
      for (let i = 0; i < ti1 - ti0; i++) {
        const q = i * 2;
        indices.push(q, q + 1, q + 2, q + 1, q + 3, q + 2);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      g.setIndex(indices);
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, k === 2 ? deckMat : tunnelMat);
      m.castShadow = k === 2;
      m.receiveShadow = true;
      worldGroup.add(m);
      if (k !== 0 && k !== 3) tunnelRoof.push(m);
    });
    // Seaward side opens onto the harbour through a row of arches
    addInstanced(new THREE.BoxGeometry(1.2, 6.2, 1.6), tunnelMat, tunnelSegs.filter((_, k) => k % 3 === 0), (d, i) => {
      const a = state.trackPts[i];
      const o = safeOffset(a, tw + 0.7);
      d.position.set(a.x + a.nx * o, (a.y || 0) + 3.1, a.z + a.nz * o);
      d.rotation.set(0, Math.atan2(a.tx, a.tz), 0);
      d.scale.setScalar(1);
    });
    // Roof garden on the tunnel deck (kept low so the Heli camera can still see the car)
    const garden = [];
    for (let i = ti0 + 2; i < ti1 - 2; i += 3) {
      const p = state.trackPts[i % n];
      const o = safeOffset(p, -tw - 0.2);
      garden.push({ x: p.x + p.nx * o, z: p.z + p.nz * o, y: (p.y || 0) + 8.4 });
    }
    const planterMat = new THREE.MeshToonMaterial({ color: 0x9a3412, gradientMap: toonGradientMap });
    const shrubMat = new THREE.MeshToonMaterial({ color: 0x3f6212, gradientMap: toonGradientMap });
    tunnelRoof.push(addInstanced(new THREE.BoxGeometry(1.4, 0.6, 1.4), planterMat, garden, (d, g) => { d.position.set(g.x, g.y + 0.3, g.z); d.rotation.set(0, 0, 0); d.scale.setScalar(1); }));
    tunnelRoof.push(addInstanced(new THREE.IcosahedronGeometry(0.9, 0), shrubMat, garden, (d, g) => { d.position.set(g.x, g.y + 1.2, g.z); d.rotation.set(0, g.x, 0); d.scale.setScalar(1); }));
    addInstanced(new THREE.BoxGeometry(0.8, 0.2, 2.2), lampMat, tunnelSegs.filter((_, k) => k % 2 === 0), (d, i) => {
      const a = state.trackPts[i];
      d.position.set(a.x, 6.95, a.z);
      d.rotation.set(0, Math.atan2(a.tx, a.tz), 0);
      d.scale.setScalar(1);
    }, false);

    // Casino de Monte-Carlo: add its signature copper domes onto the real OSM Casino footprint
    if (state.osm) {
      const cb = state.osm.buildings.find((b) => b.n && /casino/i.test(b.n));
      if (cb) {
        const domeMat = new THREE.MeshStandardMaterial({ color: 0x3b7a57, roughness: 0.45, metalness: 0.35 });
        let gnd = Infinity;
        for (const q of cb.poly) gnd = Math.min(gnd, terrainMeshHeight(q.x, q.z, 'harbor'));
        const topY = Math.max(-0.3, gnd) + osmHeight(cb, 'harbor', 0.5);
        for (const dx of [-8, 8]) {
          const dome = new THREE.Mesh(new THREE.SphereGeometry(3.4, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), domeMat);
          dome.position.set(cb.c[0] + dx, topY, cb.c[1]);
          worldGroup.add(dome);
        }
      }
    }
    // Fallback Casino de Monte-Carlo when no OSM data
    const cp = sampleTrack(0.215);
    for (const side of state.osm ? [] : [-1, 1]) {
      const wx = cp.x + cp.nx * side * (TRACK_HALF_W + 22), wz = cp.z + cp.nz * side * (TRACK_HALF_W + 22);
      if (!isClearOfTrack(wx, wz, TRACK_HALF_W + 14)) continue;
      const casino = new THREE.Group();
      casino.position.set(wx, 0, wz);
      casino.rotation.y = Math.atan2(cp.tx, cp.tz);
      const hall = new THREE.Mesh(new THREE.BoxGeometry(14, 9, 24), new THREE.MeshToonMaterial({ color: 0xfef3c7, gradientMap: toonGradientMap }));
      hall.position.y = 4.5;
      hall.castShadow = true;
      addOutlineShell(hall, 1.03);
      const domeMat = new THREE.MeshToonMaterial({ color: 0x15803d, gradientMap: toonGradientMap });
      for (const z of [-9, 9]) {
        const dome = new THREE.Mesh(new THREE.SphereGeometry(3, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2), domeMat);
        dome.position.set(0, 9, z);
        casino.add(dome);
      }
      casino.add(hall);
      worldGroup.add(casino);
      break;
    }

  }

  if (biome === 'forest') {
    // Royal Park of Monza: dense pine forest with autumn trees
    buildLayeredTrees(scatterNearTrack(300, TRACK_HALF_W + 14, TRACK_HALF_W + 85, 3), 'pine');
    buildLayeredTrees(scatterNearTrack(110, TRACK_HALF_W + 14, TRACK_HALF_W + 80, 4), 'broadleaf');
    buildLayeredTrees(scatterNearTrack(70, TRACK_HALF_W + 16, TRACK_HALF_W + 70, 5), 'autumn');

    // Remains of the old high-speed banking (Sopraelevata), weathered concrete in the trees
    const arcR = 70, arcW = 13, arcSpan = 1.9;
    let best = null;
    for (let i = 0; i < 60 && !best; i++) {
      const p = sampleTrack(i / 60);
      for (const side of [-1, 1]) {
        const d = TRACK_HALF_W + 50 + arcR;
        const cx2 = p.x + p.nx * side * d, cz2 = p.z + p.nz * side * d;
        const a0 = Math.atan2(p.z - cz2, p.x - cx2) - arcSpan / 2;
        let ok = true;
        for (let k = 0; k <= 12 && ok; k++) {
          const a = a0 + (k / 12) * arcSpan;
          for (const rr of [arcR - 2, arcR + arcW + 2]) {
            if (!isClearOfTrack(cx2 + Math.cos(a) * rr, cz2 + Math.sin(a) * rr, TRACK_HALF_W + 24)) ok = false;
          }
        }
        if (ok) { best = { cx: cx2, cz: cz2, a0 }; break; }
      }
    }
    if (best) {
      const seg = 48;
      const pos = [], idx = [], col = [];
      const prof = [[0, 0], [arcW * 0.35, 1.6], [arcW * 0.7, 4.6], [arcW, 9.2], [arcW + 0.6, 10.2], [arcW + 0.6, -1]];
      for (let k = 0; k <= seg; k++) {
        const a = best.a0 + (k / seg) * arcSpan;
        const ca = Math.cos(a), sa = Math.sin(a);
        prof.forEach(([r, y], j) => {
          const wx = best.cx + ca * (arcR + r), wz = best.cz + sa * (arcR + r);
          pos.push(wx, y, wz);
          const stain = 0.78 + 0.22 * Math.sin(k * 1.7 + j * 2.3) * Math.sin(k * 0.37);
          const moss = j < 2 ? 0.08 : 0;
          col.push(0.66 * stain - moss, 0.64 * stain, 0.6 * stain - moss);
        });
      }
      const pc = prof.length;
      for (let k = 0; k < seg; k++) {
        for (let j = 0; j < pc - 1; j++) {
          const q = k * pc + j;
          idx.push(q, q + pc, q + 1, q + 1, q + pc, q + pc + 1);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      const bank = new THREE.Mesh(g, new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradientMap, side: THREE.DoubleSide }));
      bank.castShadow = true;
      bank.receiveShadow = true;
      worldGroup.add(bank);
      // Support buttresses under the outer lip
      const butt = [];
      for (let k = 1; k < seg; k += 3) butt.push(best.a0 + (k / seg) * arcSpan);
      addInstanced(new THREE.BoxGeometry(1.4, 10, 2.2), new THREE.MeshToonMaterial({ color: 0x8b8680, gradientMap: toonGradientMap }), butt, (d, a) => {
        d.position.set(best.cx + Math.cos(a) * (arcR + arcW + 1.6), 4.8, best.cz + Math.sin(a) * (arcR + arcW + 1.6));
        d.rotation.set(0, -a, 0);
        d.scale.setScalar(1);
      });
    }

    // The famous podium overhanging the main straight
    const pp = sampleTrack(0.985);
    const podium = new THREE.Group();
    podium.position.set(pp.x, 0, pp.z);
    podium.rotation.y = Math.atan2(pp.tx, pp.tz);
    const deckMat = new THREE.MeshToonMaterial({ color: 0x1e293b, gradientMap: toonGradientMap });
    const deck = new THREE.Mesh(new THREE.BoxGeometry(TRACK_HALF_W * 2 + 10, 1.4, 10), deckMat);
    deck.position.set(-4, 13, 0);
    deck.castShadow = true;
    addOutlineShell(deck, 1.03);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(TRACK_HALF_W * 2 + 10, 1.2, 0.3), new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.45, metalness: 0.2 }));
    rail.position.set(-4, 14.3, 5);
    const pylon = new THREE.Mesh(new THREE.BoxGeometry(2.2, 13, 10), deckMat);
    pylon.position.set(-(TRACK_HALF_W + 8), 6.5, 0);
    addOutlineShell(pylon, 1.04);
    podium.add(deck, rail, pylon);
    worldGroup.add(podium);

  }

  if (biome === 'park') {
    // Suzuka: cherry blossoms, green park trees, the crossover bridge & the giant ferris wheel
    buildLayeredTrees(scatterNearTrack(150, TRACK_HALF_W + 14, TRACK_HALF_W + 65, 9), 'sakura');
    buildLayeredTrees(scatterNearTrack(140, TRACK_HALF_W + 16, TRACK_HALF_W + 75, 13), 'pine');
    buildLayeredTrees(scatterNearTrack(60, TRACK_HALF_W + 16, TRACK_HALF_W + 70, 17), 'broadleaf');

    // Bridge piers under the raised figure-8 crossover section
    const bridge = CIRCUITS.suzuka.bridge;
    const pierMat = new THREE.MeshToonMaterial({ color: 0x9ca3af, gradientMap: toonGradientMap });
    const n = state.trackPts.length;
    const piers = [];
    for (let k = -14; k <= 14; k += 2) {
      const i = (Math.round(bridge.u * n) + k + n) % n;
      const pt = state.trackPts[i];
      if (pt.y < 2.2) continue;
      for (const side of [-1, 1]) piers.push({ x: pt.x + pt.nx * side * (TRACK_HALF_W + 3), z: pt.z + pt.nz * side * (TRACK_HALF_W + 3), h: pt.y });
    }
    addInstanced(new THREE.BoxGeometry(1.6, 1, 1.6), pierMat, piers, (d, it) => {
      d.position.set(it.x, it.h / 2, it.z);
      d.rotation.set(0, 0, 0);
      d.scale.set(1, it.h, 1);
    });

    // Giant ferris wheel (rotates in the main loop)
    let spot = null;
    for (let i = 0; i < 40 && !spot; i++) {
      const p = sampleTrack(0.02 + i * 0.01);
      for (const side of [-1, 1]) {
        const wx = p.x + p.nx * side * (TRACK_HALF_W + 48), wz = p.z + p.nz * side * (TRACK_HALF_W + 48);
        if (isClearOfTrack(wx, wz, TRACK_HALF_W + 36)) { spot = { x: wx, z: wz, a: Math.atan2(p.tx, p.tz) }; break; }
      }
    }
    if (spot) {
      const base = new THREE.Group();
      base.position.set(spot.x, 0, spot.z);
      base.rotation.y = spot.a;
      const legMat = new THREE.MeshToonMaterial({ color: 0xf8fafc, gradientMap: toonGradientMap });
      for (const s of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(1.2, 30, 1.2), legMat);
        leg.position.set(s * 7, 14, 0);
        leg.rotation.z = s * 0.24;
        base.add(leg);
      }
      ferrisWheel = new THREE.Group();
      ferrisWheel.position.y = 28;
      const rimMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.45, metalness: 0.3, emissive: 0xef4444, emissiveIntensity: 0 });
      nightEmissiveMats.push(rimMat);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(22, 0.6, 6, 40), rimMat);
      ferrisWheel.add(rim);
      const cabinColors = [0xfacc15, 0x38bdf8, 0xf472b6, 0x22c55e, 0xf97316, 0xa78bfa];
      for (let k = 0; k < 24; k++) {
        const ang = (k / 24) * Math.PI * 2;
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.25, 22, 0.25), legMat);
        spoke.position.set(Math.cos(ang) * 11, Math.sin(ang) * 11, 0);
        spoke.rotation.z = ang + Math.PI / 2;
        const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.2, 2.2), new THREE.MeshToonMaterial({ color: cabinColors[k % cabinColors.length], gradientMap: toonGradientMap }));
        cabin.position.set(Math.cos(ang) * 22, Math.sin(ang) * 22, 0);
        ferrisWheel.add(spoke, cabin);
      }
      base.add(ferrisWheel);
      worldGroup.add(base);
    }

  }

  buildOsmCity(biome);
  // Populate real OSM parks and gardens with trees so green spaces aren't flat polygons
  if (state.osm && biome !== 'desert') {
    const parkTrees = [];
    const rnd = seededRand(0.61);
    const hasT = !!TERRAIN_STYLE[biome];
    for (const a of state.osm.areas) {
      if (a.k !== 'park' || a.pts.length < 3 || parkTrees.length >= 160) continue;
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const q of a.pts) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); z0 = Math.min(z0, q.z); z1 = Math.max(z1, q.z); }
      const nTry = Math.min(10, Math.max(2, Math.floor(((x1 - x0) * (z1 - z0)) / 360)));
      for (let k = 0; k < nTry && parkTrees.length < 160; k++) {
        const tx = x0 + rnd() * (x1 - x0), tz = z0 + rnd() * (z1 - z0);
        if (!pointInPoly(tx, tz, a.pts)) continue;
        if (!isClearOfTrack(tx, tz, TRACK_HALF_W + 9) || isInsideBuilding(tx, tz, 3) || (PITL.ok && inPitZone(tx, tz))) continue;
        const ty = hasT ? Math.max(0, terrainMeshHeight(tx, tz, biome)) : 0;
        parkTrees.push({ x: tx, z: tz, y: ty, r: rnd() });
      }
    }
    if (parkTrees.length) buildLayeredTrees(parkTrees, biome === 'park' ? 'sakura' : 'broadleaf');
  }
  buildTerrain(biome);
  buildHorizon(biome);
}

function buildRainAndSpray() {
  // 1,100 Slanted 3D Rain Streak Lines centered dynamically around the camera in STORM mode
  const rainCount = 1100;
  rainPosArr = new Float32Array(rainCount * 6);
  for (let i = 0; i < rainCount; i++) {
    const x = (Math.random() - 0.5) * 115;
    const y = Math.random() * 44;
    const z = (Math.random() - 0.5) * 115;
    rainPosArr[i * 6] = x;
    rainPosArr[i * 6 + 1] = y;
    rainPosArr[i * 6 + 2] = z;
    rainPosArr[i * 6 + 3] = x - 0.25;
    rainPosArr[i * 6 + 4] = y - 0.83;
    rainPosArr[i * 6 + 5] = z;
  }
  const rGeo = new THREE.BufferGeometry();
  rGeo.setAttribute('position', new THREE.BufferAttribute(rainPosArr, 3));
  const rMat = new THREE.LineBasicMaterial({
    color: 0xdbeafe,
    transparent: true,
    opacity: 0.22,
    depthWrite: false
  });
  rainLines = new THREE.LineSegments(rGeo, rMat);
  rainLines.visible = false;
  scene.add(rainLines);

  // 240 Rooster-tail water spray particles behind cars in STORM mode
  const sprayCount = 240;
  sprayPosArr = new Float32Array(sprayCount * 3);
  for (let i = 0; i < sprayCount; i++) {
    sprayPosArr[i * 3 + 1] = -99;
    sprayVel.push({ vx: 0, vy: 0, vz: 0, life: 0 });
  }
  const sGeo = new THREE.BufferGeometry();
  sGeo.setAttribute('position', new THREE.BufferAttribute(sprayPosArr, 3));
  const sMat = new THREE.PointsMaterial({
    color: 0xe2e8f0,
    map: mistTexture(),
    size: 1.35,
    transparent: true,
    opacity: 0.22,
    depthWrite: false
  });
  sprayPoints = new THREE.Points(sGeo, sMat);
  sprayPoints.frustumCulled = false;
  sprayPoints.visible = false;
  scene.add(sprayPoints);
}

function emitSpray(wx, wz, fx, fz, count = 2, wy = 0) {
  for (let k = 0; k < count; k++) {
    const i = sprayCursor % sprayVel.length;
    sprayCursor++;
    sprayPosArr[i * 3] = wx - fx * 2.5 + (Math.random() - 0.5) * 1.4;
    sprayPosArr[i * 3 + 1] = wy + 0.35 + Math.random() * 0.4;
    sprayPosArr[i * 3 + 2] = wz - fz * 2.5 + (Math.random() - 0.5) * 1.4;
    sprayVel[i] = {
      vx: -fx * 8 + (Math.random() - 0.5) * 3,
      vy: 1.8 + Math.random() * 2.4,
      vz: -fz * 8 + (Math.random() - 0.5) * 3,
      life: 0.35 + Math.random() * 0.25
    };
  }
}

/* ===================== 4. SCULPTED 3D F1 CARS ===================== */
// Box whose width/height taper from the rear (z-) to the front (z+), bottom-anchored at y=0
function taperGeo(len, wRear, wFront, hRear, hFront, liftRear = 0, liftFront = 0) {
  const g = new THREE.BoxGeometry(1, 1, len, 1, 1, 2);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const t = pos.getZ(i) / len + 0.5;
    const w = wRear + (wFront - wRear) * t;
    const h = hRear + (hFront - hRear) * t;
    const lift = liftRear + (liftFront - liftRear) * t;
    pos.setX(i, pos.getX(i) * w);
    pos.setY(i, (pos.getY(i) + 0.5) * h + lift);
  }
  g.computeVertexNormals();
  return g;
}

// 2026 liveries: base paint, lower body, accent stripe, nose tip and wing colour per team
const TEAM_LIVERY = [
  ['mclaren', { base: '#f47600', low: '#16181d', accent: '#f8fafc', wing: '#f47600' }],
  ['ferrari', { base: '#d40f2c', low: '#a10b22', accent: '#f8fafc', wing: '#d40f2c' }],
  ['red bull', { base: '#254087', low: '#162758', accent: '#e10600', tip: '#ffc906', wing: '#254087' }],
  ['mercedes', { base: '#c9ced3', low: '#16181d', lowCut: 0.48, accent: '#00d7b6', wing: '#16181d' }],
  ['aston', { base: '#0b5e47', low: '#073b2d', accent: '#cedc00', wing: '#0b5e47' }],
  ['alpine', { base: '#0a3d8f', low: '#0b1b3a', accent: '#ff66c4', tip: '#ff66c4', wing: '#0a3d8f' }],
  ['williams', { base: '#0a1e5a', low: '#08143c', accent: '#00a3e0', wing: '#0a1e5a' }],
  ['racing bulls', { base: '#f4f5f7', low: '#1534cc', lowCut: 0.42, accent: '#d9001b', wing: '#1534cc' }],
  ['audi', { base: '#9aa0a6', low: '#16181d', lowCut: 0.42, accent: '#f50537', tip: '#f50537', wing: '#16181d' }],
  ['haas', { base: '#f4f5f7', low: '#16181d', lowCut: 0.45, accent: '#d9001b', wing: '#16181d' }],
  ['cadillac', { base: '#16181d', low: '#0b0c10', accent: '#d8dce0', tip: '#d8dce0', wing: '#16181d' }]
];
function liveryFor(car) {
  const name = (car.isPlayer ? state.playerTeam.name : car.team || '').toLowerCase();
  const hit = TEAM_LIVERY.find(([k]) => name.includes(k) || k.includes(name.split(' ')[0] || '#'));
  if (hit) return { key: hit[0], ...hit[1] };
  const c = new THREE.Color(car.color);
  return { key: car.color, base: '#' + c.getHexString(), low: '#' + c.clone().multiplyScalar(0.55).getHexString(), accent: '#f8fafc', wing: '#' + c.getHexString() };
}
// Livery canvas: x runs along the car (LIV_Z0 rear to LIV_Z1 nose), y is the height within each body section
const LIV_Z0 = -2.15, LIV_Z1 = 2.9;
const liveryTexCache = new Map();
function liveryTexture(L) {
  if (liveryTexCache.has(L.key)) return liveryTexCache.get(L.key);
  const W = 512, H = 128;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  const zx = (z) => (z - LIV_Z0) / (LIV_Z1 - LIV_Z0) * W;
  const yy = (yN) => (1 - yN) * H;
  x.fillStyle = L.base; x.fillRect(0, 0, W, H);
  x.fillStyle = L.low; x.fillRect(0, yy(L.lowCut ?? 0.3), W, H);
  // Accent swoosh rising from the sidepod towards the nose
  x.fillStyle = L.accent;
  x.beginPath();
  x.moveTo(zx(-1.7), yy(0.44)); x.lineTo(zx(2.5), yy(0.6)); x.lineTo(zx(2.5), yy(0.66)); x.lineTo(zx(-1.7), yy(0.49));
  x.closePath(); x.fill();
  if (L.tip) { x.fillStyle = L.tip; x.fillRect(zx(2.42), 0, W, H); }
  // Thin sealer line along the floor edge
  x.fillStyle = 'rgba(0,0,0,0.35)'; x.fillRect(0, yy(0.04), W, H);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  liveryTexCache.set(L.key, t);
  return t;
}
const lerpN = (a, b, t) => a + (b - a) * t;
// Smooth body shell lofted through cross-sections {z, cx, w, b, t, tw}: rounded-box rings
// (superellipse), narrower at the top by tw. UVs map to the livery canvas (z, height).
function loftGeo(secs, ringN = 22, sub = 3, n = 2.6) {
  const keys = ['z', 'cx', 'w', 'b', 't', 'tw'];
  const S = secs.map((s) => ({ cx: 0, tw: 1, ...s }));
  const rings = [];
  for (let i = 0; i < S.length - 1; i++) {
    const p0 = S[Math.max(0, i - 1)], p1 = S[i], p2 = S[i + 1], p3 = S[Math.min(S.length - 1, i + 2)];
    for (let k = 0; k < sub; k++) {
      const t = k / sub, r = {};
      for (const key of keys) r[key] = key === 'z' ? lerpN(p1.z, p2.z, t) : catmull(p0[key], p1[key], p2[key], p3[key], t);
      r.w = Math.max(0.004, r.w);
      rings.push(r);
    }
  }
  rings.push(S[S.length - 1]);
  const pos = [], uv = [], idx = [];
  const e = 2 / n;
  const pt = (r, th) => {
    const c = Math.cos(th), s = Math.sin(th);
    const sx = Math.sign(c) * Math.abs(c) ** e, sy = Math.sign(s) * Math.abs(s) ** e;
    const mid = (r.b + r.t) / 2, hh = (r.t - r.b) / 2;
    const wk = sy > 0 ? lerpN(1, r.tw, sy) : 1;
    return [r.cx + r.w * sx * wk, mid + hh * sy, r.z, (sy + 1) / 2];
  };
  for (const r of rings) {
    for (let j = 0; j <= ringN; j++) {
      const [px, py, pz, yN] = pt(r, (j / ringN) * Math.PI * 2 - Math.PI / 2);
      pos.push(px, py, pz);
      uv.push((pz - LIV_Z0) / (LIV_Z1 - LIV_Z0), yN);
    }
  }
  const R = ringN + 1;
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < ringN; j++) {
      const a = i * R + j, b = a + 1, c = a + R, d = c + 1;
      if (rings[i + 1].z > rings[i].z) idx.push(a, b, c, b, d, c);
      else idx.push(a, c, b, b, c, d);
    }
  }
  // Close both ends with a fan
  for (const [ri, flip] of [[0, true], [rings.length - 1, false]]) {
    const r = rings[ri];
    const ci = pos.length / 3;
    pos.push(r.cx, (r.b + r.t) / 2, r.z);
    uv.push((r.z - LIV_Z0) / (LIV_Z1 - LIV_Z0), 0.5);
    const asc = rings[rings.length - 1].z > rings[0].z;
    for (let j = 0; j < ringN; j++) {
      const a = ri * R + j, b = a + 1;
      if (flip === asc) idx.push(ci, b, a); else idx.push(ci, a, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
// Wing element: cambered airfoil (inverted, for downforce) extruded across the span, centred, leading edge towards +z
const airfoilCache = new Map();
function airfoilGeo(span, chord, thick = 0.1, camber = 0.05) {
  const key = [span, chord, thick, camber].join();
  if (airfoilCache.has(key)) return airfoilCache.get(key);
  const N = 10, top = [], bot = [];
  for (let i = 0; i <= N; i++) {
    const t = (1 - Math.cos((i / N) * Math.PI)) / 2;
    const yt = 5 * thick * chord * (0.2969 * Math.sqrt(t) - 0.126 * t - 0.3516 * t * t + 0.2843 * t ** 3 - 0.1036 * t ** 4);
    const yc = -camber * chord * 4 * t * (1 - t);
    const z = chord / 2 - t * chord;
    top.push([z, yc + yt]);
    bot.push([z, yc - yt]);
  }
  const sh = new THREE.Shape();
  sh.moveTo(top[0][0], top[0][1]);
  for (let i = 1; i <= N; i++) sh.lineTo(top[i][0], top[i][1]);
  for (let i = N; i >= 0; i--) sh.lineTo(bot[i][0], bot[i][1]);
  const g = new THREE.ExtrudeGeometry(sh, { depth: span, bevelEnabled: false, curveSegments: 1 }).rotateY(-Math.PI / 2);
  g.translate(span / 2, 0, 0);
  g.computeVertexNormals();
  airfoilCache.set(key, g);
  return g;
}
// Flat cross-section outline of one loft section (for intakes)
function sectionShapeGeo(sec, k = 0.82, ringN = 22, n = 2.6) {
  const s = { cx: 0, tw: 1, ...sec };
  const mid = (s.b + s.t) / 2, hh = (s.t - s.b) / 2 * k, e = 2 / n;
  const sh = new THREE.Shape();
  for (let j = 0; j < ringN; j++) {
    const th = (j / ringN) * Math.PI * 2;
    const c = Math.cos(th), si = Math.sin(th);
    const sx = Math.sign(c) * Math.abs(c) ** e, sy = Math.sign(si) * Math.abs(si) ** e;
    const wk = sy > 0 ? lerpN(1, s.tw, sy) : 1;
    const px = s.cx + s.w * k * sx * wk, py = mid + hh * sy;
    if (j === 0) sh.moveTo(px, py); else sh.lineTo(px, py);
  }
  return new THREE.ShapeGeometry(sh);
}
// Tyre with rounded shoulders (lathe profile), axis along X
const tyreLatheCache = {};
function tyreLatheGeo(w, R = 0.36, rIn = 0.235) {
  if (tyreLatheCache[w]) return tyreLatheCache[w];
  const h = w / 2, sh = 0.06;
  const pts = [
    [rIn, -h], [R - sh, -h], [R - sh * 0.3, -h + sh * 0.25], [R, -h + sh], [R, h - sh], [R - sh * 0.3, h - sh * 0.25], [R - sh, h], [rIn, h]
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const g = new THREE.LatheGeometry(pts, 26).rotateZ(Math.PI / 2);
  g.computeVertexNormals();
  return (tyreLatheCache[w] = g);
}

const carNumberTexCache = new Map();
function makeCarNumberTexture(num, fg) {
  const key = num + fg;
  if (carNumberTexCache.has(key)) return carNumberTexCache.get(key);
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const x = c.getContext('2d');
  x.clearRect(0, 0, 128, 64);
  x.fillStyle = fg;
  x.font = 'italic 800 50px "Chakra Petch", "Arial Black", sans-serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText(num, 64, 34);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  carNumberTexCache.set(key, t);
  return t;
}

const teamModels = new Map();
const teamKeys = {
  McLaren: 'mclaren', Ferrari: 'ferrari', Mercedes: 'mercedes', 'Red Bull Racing': 'redbull',
  'Red Bull': 'redbull', 'Aston Martin': 'aston', Williams: 'williams', 'Haas F1 Team': 'haas',
  Audi: 'audi', Cadillac: 'cadillac'
};
const carLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

function loadTeamCar(key) {
  if (!teamModels.has(key)) {
    const model = MeshoptDecoder.ready.then(() => carLoader.loadAsync(`./assets/models/${key}.glb`))
      .then(gltf => normalizeF1Glb(gltf.scene))
      .catch(err => {
        console.warn(`Using built-in ${key} car`, err);
        return null;
      });
    teamModels.set(key, model);
  }
  return teamModels.get(key);
}

const boundsCenter = node => new THREE.Box3().setFromObject(node, true).getCenter(new THREE.Vector3());
const movingParts = ['FL_Wheel', 'FR_Wheel', 'RL_Wheel', 'RR_Wheel', 'Front_Wing', 'Rear_Wing'];

function normalizeF1Glb(rawScene) {
  for (const name of movingParts) {
    if (!rawScene.getObjectByName(name)) throw new Error(`Missing car part: ${name}`);
  }
  const root = new THREE.Group();
  root.add(rawScene);
  rawScene.updateMatrixWorld(true);

  // Align the axle midpoints, not the left tyres (rear track is narrower).
  const axle = end => boundsCenter(rawScene.getObjectByName(`${end}L_Wheel`))
    .lerp(boundsCenter(rawScene.getObjectByName(`${end}R_Wheel`)), .5);
  const dv = axle('F').sub(axle('R'));
  rawScene.rotation.y = -Math.atan2(dv.x, dv.z);
  rawScene.updateMatrixWorld(true);

  // Scale uniformly to real 1:1 F1 length (5.55 m) and ground tyres cleanly at y = 0
  const box = new THREE.Box3().setFromObject(rawScene, true);
  const sz = box.getSize(new THREE.Vector3());
  if (!Number.isFinite(sz.length()) || sz.z < .001 || sz.z < sz.x || dv.lengthSq() < 1e-8) {
    throw new Error('Invalid car dimensions or axle alignment');
  }
  const scale = 5.55 / sz.z;
  rawScene.scale.multiplyScalar(scale);
  rawScene.updateMatrixWorld(true);

  const box2 = new THREE.Box3().setFromObject(rawScene, true);
  const cen = box2.getCenter(new THREE.Vector3());
  rawScene.position.x -= cen.x;
  rawScene.position.z -= cen.z;
  rawScene.position.y -= box2.min.y;
  rawScene.updateMatrixWorld(true);
  rawScene.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = o.receiveShadow = true;
    if (o.material.map) o.material.map.anisotropy = 4;
    if (/decal|number/i.test(o.material.name)) {
      o.material.polygonOffset = true;
      o.material.polygonOffsetFactor = -2;
      o.material.polygonOffsetUnits = -3;
    }
    o.material.envMapIntensity = 1.15;
  });
  // Pivot each part in car coordinates once, before sharing the template.
  for (const name of movingParts) {
    const part = rawScene.getObjectByName(name);
    const pivot = new THREE.Group();
    pivot.name = name + '_pivot';
    pivot.position.copy(boundsCenter(part));
    root.add(pivot);
    pivot.attach(part);
  }
  // The dashboard is exported as separate meshes, down to individual LEDs.
  const controls = [];
  rawScene.traverse(o => {
    if (!o.isMesh) return;
    const box = new THREE.Box3().setFromObject(o, true);
    if (box.min.x > -.17 && box.max.x < .17 && box.min.z > .28 && box.max.z < .64 &&
        box.min.y > .49 && box.max.y < .80 && !/number|glass/i.test(o.material.name)) controls.push(o);
  });
  const lcd = controls.find(o => /lcd/i.test(o.material.name));
  if (lcd) {
    const dash = new THREE.Group();
    dash.name = 'Dashboard';
    dash.position.copy(boundsCenter(lcd));
    dash.position.y -= .03;
    root.add(dash);
    for (const mesh of controls) dash.attach(mesh);
  }
  return root;
}

let contactPatch;
function chassisShadow() {
  if (!contactPatch) {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 256;
    const x = c.getContext('2d');
    x.filter = 'blur(9px)';
    x.fillRect(33, 28, 62, 185);
    x.filter = 'blur(3px)';
    for (const u of [30, 98]) for (const v of [61, 198]) {
      x.beginPath(); x.ellipse(u, v, 11, 9, 0, 0, Math.PI * 2); x.fill();
    }
    contactPatch = new THREE.Mesh(new THREE.PlaneGeometry(3, 6.4).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true,
        opacity: .73, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    contactPatch.renderOrder = 3;
  }
  return contactPatch.clone();
}

async function ensureRealCarGlb(entry, car) {
  if (!REAL || car.id === 'GHOST') return;
  if (car.isPlayer) window.__glbCarLoaded = false;
  entry.shadow = chassisShadow();
  entry.group.add(entry.shadow);
  const key = teamKeys[car.isPlayer ? state.playerTeam.name : car.team];
  if (!key || (LOOK === 'lite' && !car.isPlayer)) return;
  const template = await loadTeamCar(key);
  if (!template || carMeshes.get(car.id) !== entry) return;
  const clone = template.clone();
  const wheelsOn = entry.wheels[0].visible;
  for (const child of entry.group.children) child.visible = child === entry.shadow;
  entry.group.add(clone);
  entry.glbRoot = clone;
  entry.glbWheels = ['FL','FR','RL','RR'].map(end => clone.getObjectByName(`${end}_Wheel_pivot`));
  entry.glbWheels.forEach(w => {
    w.rotation.order = 'YXZ';
    w.visible = wheelsOn;
    w.userData.restY = w.position.y;
  });
  entry.glbFront = clone.getObjectByName('Front_Wing_pivot');
  entry.glbRear = clone.getObjectByName('Rear_Wing_pivot');
  entry.dash = clone.getObjectByName('Dashboard');
  if (entry.dash) {
    entry.dash.visible = false;
    if (car.isPlayer) {
      entry.cockpitHide.push(entry.dash);
      entry.dash.visible = !entry.cockpitHidden;
    }
  }
  clone.add(entry.helmetGrp);
  entry.helmetGrp.position.set(0, .863, entry.dash ? entry.dash.position.z - .39 : -.06);
  entry.helmetGrp.scale.setScalar(.75);
  clone.traverse(o => {
    if (o.isMesh && /sidewall|tread_medium|t[yi]re_sides/i.test(o.material.name)) {
      entry.tyreMaterials ??= new Map();
      if (!entry.tyreMaterials.has(o.material)) {
        const rubber = o.material.clone();
        rubber.roughness = .72;
        rubber.onBeforeCompile = shader => {
          shader.uniforms.compound = { value: entry.ringMat.color };
          shader.fragmentShader = 'uniform vec3 compound;\n' + shader.fragmentShader.replace(
            '#include <map_fragment>', `#include <map_fragment>
            float ink = smoothstep(.065, .22, diffuseColor.r - diffuseColor.b);
            diffuseColor.rgb = mix(diffuseColor.rgb, compound * diffuseColor.r, ink);`);
        };
        entry.tyreMaterials.set(o.material, rubber);
      }
      o.material = entry.tyreMaterials.get(o.material);
    }
    if (o.isMesh && /rear_light/i.test(o.material.name)) {
      o.material = o.material.clone();
      (entry.lamps ??= []).push(o.material);
      o.material.emissive = entry.brakeMat.color;
      o.material.emissiveIntensity = 3;
    }
    if (car.isPlayer && o.isMesh && /mirror(?!light)/i.test(o.material.name)) {
      (entry.mirrorGlass ??= []).push({ mesh: o, original: o.material });
    }
  });
  if (car.isPlayer) window.__glbCarLoaded = true;
}

function createF1CarMesh(car) {
  const group = new THREE.Group();
  group.rotation.order = 'YXZ';
  const L = liveryFor(car);
  const teamCol = new THREE.Color(L.wing);
  const compCol = new THREE.Color(COMPOUND_COLOR[car.compound] || '#EAB308');
  const accentHex = new THREE.Color(L.accent).getHex();
  const toonNow = isToonTheme();

  const bodyMatNight = new THREE.MeshStandardMaterial({ color: teamCol, roughness: 0.28, metalness: 0.5 });
  const bodyMatToon = new THREE.MeshToonMaterial({ color: teamCol, gradientMap: toonGradientMap });
  const carbonMatNight = new THREE.MeshStandardMaterial({ color: 0x11131a, roughness: 0.6 });
  const carbonMatToon = new THREE.MeshToonMaterial({ color: 0x1e293b, gradientMap: toonGradientMap });
  const accentMat = new THREE.MeshToonMaterial({ color: accentHex, gradientMap: toonGradientMap });
  const blackMat = new THREE.MeshBasicMaterial({ color: 0x05060a });

  const bodyParts = [];
  const carbonParts = [];
  // Bodywork is authored chunky, then fitted to real 2024 dimensions: 5.6 m long, 2.0 m wide,
  // 0.95 m tall, 3.6 m wheelbase on 720 mm wheels
  const body = new THREE.Group();
  body.scale.set(0.88, 0.76, 0.98);
  group.add(body);

  function addPart(geo, pos, rot, isCarbon = false, outlineScale = 1.11, shadow = true) {
    const m = new THREE.Mesh(geo, toonNow ? (isCarbon ? carbonMatToon : bodyMatToon) : (isCarbon ? carbonMatNight : bodyMatNight));
    if (pos) m.position.set(pos[0], pos[1], pos[2]);
    if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
    m.castShadow = shadow;
    if (outlineScale) addOutlineShell(m, outlineScale);
    if (isCarbon) carbonParts.push(m);
    else bodyParts.push(m);
    body.add(m);
    return m;
  }
  function addFixed(geo, mat, pos, rot) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(pos[0], pos[1], pos[2]);
    if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
    body.add(m);
    return m;
  }

  // ---- 2026 bodywork, authored in real metres (unscaled) ----
  const livTex = liveryTexture(L);
  const liveryMatToon = new THREE.MeshToonMaterial({ color: 0xffffff, map: livTex, gradientMap: toonGradientMap });
  const liveryMatNight = new THREE.MeshStandardMaterial({ color: 0xffffff, map: livTex, roughness: 0.3, metalness: 0.35 });
  const liveryParts = [];
  const addLoft = (geo, outline = 1.04) => {
    const m = new THREE.Mesh(geo, toonNow ? liveryMatToon : liveryMatNight);
    m.castShadow = true;
    if (outline && !REAL) addOutlineShell(m, outline);
    liveryParts.push(m);
    group.add(m);
    return m;
  };
  // Survival cell from gearbox to nose tip: engine cover, headrest, cockpit, tapering nose
  addLoft(loftGeo([
    { z: -2.06, w: 0.07, b: 0.24, t: 0.36, tw: 0.8 },
    { z: -1.85, w: 0.13, b: 0.2, t: 0.46, tw: 0.7 },
    { z: -1.4, w: 0.23, b: 0.15, t: 0.62, tw: 0.55 },
    { z: -0.9, w: 0.32, b: 0.12, t: 0.76, tw: 0.42 },
    { z: -0.4, w: 0.36, b: 0.12, t: 0.8, tw: 0.45 },
    { z: -0.12, w: 0.37, b: 0.12, t: 0.64, tw: 0.8 },
    { z: 0.65, w: 0.35, b: 0.12, t: 0.62, tw: 0.82 },
    { z: 1.2, w: 0.28, b: 0.14, t: 0.57, tw: 0.72 },
    { z: 1.7, w: 0.2, b: 0.17, t: 0.49, tw: 0.7 },
    { z: 2.2, w: 0.13, b: 0.19, t: 0.38, tw: 0.7 },
    { z: 2.65, w: 0.075, b: 0.2, t: 0.29, tw: 0.75 },
    { z: 2.86, w: 0.03, b: 0.215, t: 0.25, tw: 0.8 }
  ], 24, 4));
  // Roll hoop / airbox above and behind the driver's head, with a dark intake
  const airFront = { z: -0.22, w: 0.12, b: 0.7, t: 0.96, tw: 0.75 };
  addLoft(loftGeo([
    { z: -1.35, w: 0.03, b: 0.6, t: 0.66, tw: 0.8 },
    { z: -0.9, w: 0.09, b: 0.66, t: 0.88, tw: 0.7 },
    { z: -0.5, w: 0.14, b: 0.68, t: 0.99, tw: 0.7 },
    airFront
  ], 18, 3));
  const intake = new THREE.Mesh(sectionShapeGeo(airFront, 0.72), blackMat);
  intake.position.z = airFront.z + 0.004;
  group.add(intake);
  // Down-washing sidepods with dark radiator inlets
  for (const sx of [-1, 1]) {
    const pod = [
      { z: -1.58, cx: 0.27 * sx, w: 0.05, b: 0.15, t: 0.21, tw: 0.7 },
      { z: -1.2, cx: 0.36 * sx, w: 0.12, b: 0.13, t: 0.29, tw: 0.6 },
      { z: -0.7, cx: 0.5 * sx, w: 0.18, b: 0.12, t: 0.38, tw: 0.6 },
      { z: -0.1, cx: 0.59 * sx, w: 0.22, b: 0.12, t: 0.47, tw: 0.7 },
      { z: 0.4, cx: 0.61 * sx, w: 0.22, b: 0.13, t: 0.5, tw: 0.8 },
      { z: 0.62, cx: 0.6 * sx, w: 0.2, b: 0.15, t: 0.46, tw: 0.85 }
    ];
    addLoft(loftGeo(pod, 20, 3));
    const inlet = new THREE.Mesh(sectionShapeGeo(pod[pod.length - 1], 0.8), blackMat);
    inlet.position.z = 0.624;
    group.add(inlet);
  }
  // Floor: wide carbon plate with a tapered leading edge and rear diffuser
  const floorShape = new THREE.Shape();
  [[0.3, 1.25], [0.62, 0.95], [0.86, 0.55], [0.88, -1.2], [0.6, -1.45], [0.56, -2.05]].forEach(([fx, fz], k) => (k ? floorShape.lineTo(fx, fz) : floorShape.moveTo(fx, fz)));
  [[-0.56, -2.05], [-0.6, -1.45], [-0.88, -1.2], [-0.86, 0.55], [-0.62, 0.95], [-0.3, 1.25]].forEach(([fx, fz]) => floorShape.lineTo(fx, fz));
  const floorGeo = new THREE.ExtrudeGeometry(floorShape, { depth: 0.05, bevelEnabled: false }).rotateX(Math.PI / 2);
  const floor = new THREE.Mesh(floorGeo, toonNow ? carbonMatToon : carbonMatNight);
  floor.position.y = 0.12;
  floor.castShadow = true;
  carbonParts.push(floor);
  group.add(floor);
  const diffuser = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.04, 0.42), toonNow ? carbonMatToon : carbonMatNight);
  diffuser.position.set(0, 0.16, -2.0);
  diffuser.rotation.x = -0.28;
  carbonParts.push(diffuser);
  group.add(diffuser);
  // Engine-cover fin
  const finShape = new THREE.Shape();
  finShape.moveTo(-0.85, 0.86); finShape.lineTo(-1.98, 0.74); finShape.lineTo(-1.98, 0.42); finShape.lineTo(-1.4, 0.6); finShape.lineTo(-0.9, 0.72);
  const finGeo = new THREE.ExtrudeGeometry(finShape, { depth: 0.014, bevelEnabled: false }).rotateY(-Math.PI / 2);
  finGeo.translate(0.007, 0, 0);
  const fin = new THREE.Mesh(finGeo, toonNow ? bodyMatToon : bodyMatNight);
  fin.castShadow = true;
  bodyParts.push(fin);
  group.add(fin);
  // Cockpit opening
  const cockpitRim = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.82), blackMat);
  cockpitRim.position.set(0, 0.6, 0.25);
  group.add(cockpitRim);

  // Car number on top of the nose
  const numTxt = car.isPlayer ? '1' : String(car.id).replace('AI_', '');
  const numLum = new THREE.Color(L.base);
  const numDark = numLum.r * 0.3 + numLum.g * 0.59 + numLum.b * 0.11 > 0.55;
  const numMat = new THREE.MeshBasicMaterial({ map: makeCarNumberTexture(numTxt, numDark ? '#0b0f19' : '#ffffff'), transparent: true, depthWrite: false });
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.1), numMat);
  plate.position.set(0, 0.446, 1.95);
  plate.rotation.set(-Math.PI / 2 + 0.2, 0, Math.PI);
  plate.renderOrder = 3;
  group.add(plate);

  // Front wing group (supports crash damage tilt/droop and pit-stop nose swap)
  const frontWingGrp = new THREE.Group();
  const addWing = (geo, pos, rotX, isCarbon) => {
    const m = new THREE.Mesh(geo, toonNow ? (isCarbon ? carbonMatToon : bodyMatToon) : (isCarbon ? carbonMatNight : bodyMatNight));
    m.position.set(pos[0], pos[1], pos[2]);
    m.rotation.x = rotX;
    m.castShadow = true;
    (isCarbon ? carbonParts : bodyParts).push(m);
    frontWingGrp.add(m);
    return m;
  };
  addWing(airfoilGeo(1.9, 0.36, 0.09, 0.04), [0, 0.165, 2.68], 0.06, true);
  addWing(airfoilGeo(1.86, 0.22, 0.1, 0.06), [0, 0.225, 2.52], 0.38, false);
  addWing(airfoilGeo(1.8, 0.17, 0.1, 0.06), [0, 0.29, 2.42], 0.62, false);
  // Sculpted curved 2026 front-wing endplates
  const fwEp = new THREE.Shape();
  fwEp.moveTo(-0.26, 0); fwEp.lineTo(0.24, 0); fwEp.quadraticCurveTo(0.28, 0.12, 0.14, 0.26);
  fwEp.lineTo(-0.24, 0.22); fwEp.closePath();
  const fwEpGeo = new THREE.ExtrudeGeometry(fwEp, { depth: 0.024, bevelEnabled: false }).rotateY(Math.PI / 2);
  fwEpGeo.translate(-0.012, -0.12, 0);
  for (const sx of [-1, 1]) addWing(fwEpGeo, [sx * 0.955, 0.24, 2.56], 0, true);
  group.add(frontWingGrp);

  // Cockpit opening, turning glossy helmet, halo & T-cam
  const helmetGrp = new THREE.Group();
  helmetGrp.position.set(0, 0.92, 0.12);
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.22, 24, 16), new THREE.MeshStandardMaterial({ color: car.isPlayer ? 0xfef08a : 0xf8fafc, roughness: 0.2, metalness: 0.3 }));
  const visor = new THREE.Mesh(new THREE.SphereGeometry(.226, 24, 6, .28, Math.PI - .56, 1.2, .5), new THREE.MeshStandardMaterial({ color: 0x233045, roughness: 0.1, metalness: 0.9 }));
  helmetGrp.add(helmet, visor);
  if (REAL) {
    const stripe = new THREE.Mesh(new THREE.SphereGeometry(.223, 24, 4, 0, 2 * Math.PI, .84, .35),
      new THREE.MeshStandardMaterial({ color: teamCol, roughness: .23, metalness: .25 }));
    helmetGrp.add(stripe);
  }
  body.add(helmetGrp);
  const haloHoop = addPart(new THREE.TorusGeometry(0.32, 0.045, 6, 16, Math.PI), [0, 0.94, 0.3], [Math.PI / 2 - 0.22, 0, 0], true, 1.15, false);
  const haloPillar = addPart(new THREE.BoxGeometry(0.06, 0.24, 0.06), [0, 0.87, 0.6], [-0.35, 0, 0], true, 0, false);
  const cockpitHide = [helmetGrp, haloHoop, haloPillar];
  addPart(new THREE.BoxGeometry(0.4, 0.06, 0.12), [0, 1.27, -0.3], null, true, 0, false);

  // Mirrors on stalks
  for (const sx of [-1, 1]) {
    cockpitHide.push(addPart(new THREE.BoxGeometry(0.2, 0.1, 0.06), [sx * 0.5, 0.88, 0.78], null, false, 0, false));
    cockpitHide.push(addPart(new THREE.BoxGeometry(0.18, 0.03, 0.03), [sx * 0.38, 0.84, 0.78], null, true, 0, false));
  }

  // Rear wing: sculpted swept 2026 endplates, main plane, DRS flap + actuator pod, swan-neck pylon & beam wing
  const rwEp = new THREE.Shape();
  rwEp.moveTo(-0.34, -0.38); rwEp.lineTo(0.16, -0.38); rwEp.quadraticCurveTo(0.34, -0.1, 0.32, 0.42);
  rwEp.lineTo(-0.24, 0.44); rwEp.quadraticCurveTo(-0.36, 0.2, -0.34, -0.38);
  const rwEpGeo = new THREE.ExtrudeGeometry(rwEp, { depth: 0.032, bevelEnabled: false }).rotateY(Math.PI / 2);
  rwEpGeo.translate(-0.016, 0, 0);
  for (const sx of [-1, 1]) addPart(rwEpGeo, [sx * 0.77, 0.84, -2.1], null, true, 0);
  addPart(airfoilGeo(1.5, 0.4, 0.11, 0.06), [0, 0.98, -2.02], [0.2, 0, 0], false, 0);
  addPart(new THREE.BoxGeometry(0.06, 0.55, 0.12), [0, 0.72, -2.0], null, true, 0);
  addPart(new THREE.BoxGeometry(0.08, 0.18, 0.26), [0, 1.18, -2.02], null, true, 0); // DRS actuator pod
  addPart(new THREE.BoxGeometry(1.2, 0.05, 0.22), [0, 0.52, -2.2], null, true, 0);
  const drsMat = new THREE.MeshStandardMaterial({ color: teamCol, emissive: new THREE.Color(0x000000), roughness: 0.35 });
  // DRS flap pivots at its leading edge; inner mesh is the airfoil hanging back from the pivot
  const drsFlap = new THREE.Group();
  drsFlap.position.set(0, 1.13, -2.12);
  const drsBlade = new THREE.Mesh(airfoilGeo(1.5, 0.3, 0.1, 0.05), drsMat);
  drsBlade.position.z = -0.15;
  drsBlade.rotation.x = 0.55;
  drsBlade.position.y = 0.08;
  drsBlade.castShadow = true;
  drsFlap.add(drsBlade);
  body.add(drsFlap);

  // Rain light, exhaust & glow
  const brakeMat = new THREE.MeshBasicMaterial({ color: 0x3a0606 });
  addFixed(new THREE.BoxGeometry(0.22, 0.18, 0.06), brakeMat, [0, 0.62, -2.36]);
  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.3, 8), carbonMatNight);
  exhaust.rotation.x = Math.PI / 2;
  exhaust.position.set(0, 0.72, -2.15);
  body.add(exhaust);
  const exhaustMat = new THREE.MeshBasicMaterial({ color: 0xff7a1a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
  addFixed(new THREE.SphereGeometry(0.12, 8, 6), exhaustMat, [0, 0.72, -2.32]);

  // Suspension arms (static) to each corner
  const armMat = toonNow ? carbonMatToon : carbonMatNight;
  const armGeo = new THREE.CylinderGeometry(0.025, 0.025, 1, 4);
  const addArm = (x0, y0, z0, x1, y1, z1) => {
    const a = new THREE.Vector3(x0, y0, z0), b2 = new THREE.Vector3(x1, y1, z1);
    const m = new THREE.Mesh(armGeo, armMat);
    m.position.copy(a).add(b2).multiplyScalar(0.5);
    m.scale.y = a.distanceTo(b2);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b2.clone().sub(a).normalize());
    carbonParts.push(m);
    group.add(m);
  };
  for (const sx of [-1, 1]) {
    // Front double-wishbone + pushrod
    addArm(sx * 0.22, 0.52, 1.66, sx * 0.68, 0.5, 1.92);
    addArm(sx * 0.18, 0.52, 2.1, sx * 0.68, 0.5, 1.92);
    addArm(sx * 0.22, 0.3, 1.98, sx * 0.68, 0.26, 1.92);
    addArm(sx * 0.2, 0.55, 1.82, sx * 0.66, 0.28, 1.92); // pushrod
    // Rear double-wishbone + pullrod
    addArm(sx * 0.26, 0.5, -1.42, sx * 0.62, 0.5, -1.68);
    addArm(sx * 0.22, 0.5, -1.86, sx * 0.62, 0.5, -1.68);
    addArm(sx * 0.26, 0.28, -1.9, sx * 0.62, 0.26, -1.68);
  }

  // Tyres with rims, compound sidewall rings & glowing brake discs
  const wheels = [];
  const frontPivots = [];
  // [x, y, z, front, tyre width]: 305 mm fronts, 405 mm rears
  const wheelSpec = [
    [-0.8, 0.36, 1.92, true, 0.31],
    [0.8, 0.36, 1.92, true, 0.31],
    [-0.79, 0.36, -1.68, false, 0.4],
    [0.79, 0.36, -1.68, false, 0.4]
  ];
  const rimGeo = new THREE.CylinderGeometry(0.23, 0.23, 0.42, 10);
  rimGeo.rotateZ(Math.PI / 2);
  const ringGeo = new THREE.TorusGeometry(0.28, 0.035, 6, 18);
  ringGeo.rotateY(Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({ color: compCol });
  const rimMat = new THREE.MeshToonMaterial({ color: 0x334155, gradientMap: toonGradientMap });
  const discMat = new THREE.MeshBasicMaterial({ color: 0x1a0b05 });
  const discGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.3, 10);
  discGeo.rotateZ(Math.PI / 2);

  for (const [wx, wy, wz, isFront, tw] of wheelSpec) {
    const pivot = new THREE.Group();
    pivot.position.set(wx, wy, wz);
    const spinGrp = new THREE.Group();
    const tyre = new THREE.Mesh(tyreLatheGeo(tw), toonNow ? carbonMatToon : carbonMatNight);
    tyre.castShadow = true;
    addOutlineShell(tyre, 1.1);
    carbonParts.push(tyre);
    const rim = new THREE.Mesh(rimGeo, rimMat);
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.x = (wx > 0 ? 1 : -1) * (tw / 2 + 0.005);
    rim.scale.x = (tw + 0.02) / 0.42;
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(tw + 0.04, 0.05, 0.38), rimMat);
    spinGrp.add(tyre, rim, ring, spoke);
    const disc = new THREE.Mesh(discGeo, discMat);
    pivot.add(spinGrp, disc);
    group.add(pivot);
    wheels.push(spinGrp);
    if (isFront) frontPivots.push(pivot);
  }

  scene.add(group);
  const entry = {
    group, bodyParts, carbonParts, bodyMatNight, bodyMatToon, carbonMatNight, carbonMatToon,
    drsFlap, drsMat, brakeMat, wheels, frontPivots, discMat, exhaustMat, brakeHeat: 0, cockpitHide, ringMat,
    liveryParts, liveryMatToon, liveryMatNight, frontWingGrp, helmetGrp
  };
  carMeshes.set(car.id, entry);
  ensureRealCarGlb(entry, car);
}

/* ===================== 4B. CAR FX: TYRE SMOKE, FLOOR SPARKS ===================== */
let smokePool = [], smokeCursor = 0;
function mistTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(32, 32, 2, 32, 32, 31);
  g.addColorStop(0, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.4)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
function buildSmoke() {
  const tex = mistTexture();
  for (let i = 0; i < 110; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: 0xe5e7eb, transparent: true, opacity: 0, depthWrite: false }));
    sp.visible = false;
    sp.userData = { life: 0, max: 1, vx: 0, vy: 0, vz: 0, s0: 1 };
    scene.add(sp);
    smokePool.push(sp);
  }
}
function emitSmoke(x, y, z, vx, vz, strength = 1) {
  const sp = smokePool[smokeCursor++ % smokePool.length];
  sp.visible = true;
  sp.position.set(x + (Math.random() - 0.5) * 0.5, y + 0.35, z + (Math.random() - 0.5) * 0.5);
  sp.userData = { life: 0, max: 0.9 + Math.random() * 0.8, vx: vx * 0.25 + (Math.random() - 0.5) * 1.5, vy: 0.9 + Math.random() * 0.8, vz: vz * 0.25 + (Math.random() - 0.5) * 1.5, s0: 0.9 + strength * 0.6 };
  sp.material.opacity = 0.5 * strength;
}
function updateSmoke(dt) {
  const night = state.theme === 'night';
  for (const sp of smokePool) {
    if (!sp.visible) continue;
    const u = sp.userData;
    u.life += dt;
    const k = u.life / u.max;
    if (k >= 1) { sp.visible = false; continue; }
    sp.position.x += u.vx * dt;
    u.y = (u.y ?? sp.position.y) + u.vy * dt;
    sp.position.z += u.vz * dt;
    u.vx *= 0.96; u.vz *= 0.96;
    const sc = u.s0 * (1 + k * 1.8);
    sp.scale.set(sc, sc, sc);
    sp.position.y = u.y + sc * 0.3; // keep the puff above the asphalt so it never cuts a hard edge on the ground
    sp.material.opacity = (1 - k) * (1 - k) * 0.32;
    sp.material.color.setHex(night ? 0x94a3b8 : 0xe5e7eb);
  }
}
// Rubber left on the asphalt by locked or sliding tyres (ring buffer of instanced strips)
const SKID_N = 700;
let skidMesh = null, skidIdx = 0, skidLast = null;
const _skM = new THREE.Matrix4(), _skQ = new THREE.Quaternion(), _skS = new THREE.Vector3(), _skP = new THREE.Vector3(), _skE = new THREE.Euler();
function laySkid(c, front) {
  if (!skidMesh) {
    const geo = new THREE.PlaneGeometry(0.32, 1).rotateX(-Math.PI / 2);
    skidMesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0x111111, transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), SKID_N);
    skidMesh.frustumCulled = false;
    _skM.makeScale(0, 0, 0);
    for (let i = 0; i < SKID_N; i++) skidMesh.setMatrixAt(i, _skM);
    scene.add(skidMesh);
  }
  if (skidMesh.parent !== scene) scene.add(skidMesh);
  if (skidLast && Math.hypot(c.wx - skidLast.x, c.wz - skidLast.z) < 0.7) return;
  const fx = Math.sin(c.heading), fz = Math.cos(c.heading), rx = Math.cos(c.heading), rz = -Math.sin(c.heading);
  const len = skidLast ? Math.min(3, Math.hypot(c.wx - skidLast.x, c.wz - skidLast.z)) : 1;
  const ang = skidLast ? Math.atan2(c.wx - skidLast.x, c.wz - skidLast.z) : c.heading;
  skidLast = { x: c.wx, z: c.wz };
  const zOff = front ? 1.92 : -1.68;
  for (const sx of [-0.8, 0.8]) {
    _skP.set(c.wx + fx * zOff + rx * sx - Math.sin(ang) * len * 0.5, (c.y || 0) + 0.035, c.wz + fz * zOff + rz * sx - Math.cos(ang) * len * 0.5);
    _skQ.setFromEuler(_skE.set(0, ang, 0));
    _skS.set(1, 1, len);
    _skM.compose(_skP, _skQ, _skS);
    skidMesh.setMatrixAt(skidIdx, _skM);
    skidIdx = (skidIdx + 1) % SKID_N;
  }
  skidMesh.instanceMatrix.needsUpdate = true;
}
function clearSkids() {
  skidLast = null;
  if (!skidMesh) return;
  _skM.makeScale(0, 0, 0);
  for (let i = 0; i < SKID_N; i++) skidMesh.setMatrixAt(i, _skM);
  skidMesh.instanceMatrix.needsUpdate = true;
}

function emitCarFx(c, entry, braking, dt) {
  if (!smokePool.length) return;
  const fx = Math.sin(c.heading), fz = Math.cos(c.heading);
  const rx = Math.cos(c.heading), rz = -Math.sin(c.heading);
  const y = c.y || 0;
  const wet = state.theme === 'storm';
  const lockup = c.isPlayer ? !!c.lockup && c.speed > 8 : braking && c.speed > 55 && c.brake > 0.9;
  const slide = c.isPlayer && ((c.slide || 0) > 0.35 || (c.wheelspin || 0) > 0.2) && c.speed > 6;
  if (c.isPlayer) { if ((lockup || slide) && !wet) laySkid(c, lockup); else skidLast = null; }
  // A real F1 launch leaves only a light puff of rubber smoke for the first few metres
  const launch = c.speed > 1 && c.speed < 14 && (c.isPlayer ? input.gas : true) && state.raceTime < 4;
  if (!wet && (lockup || slide || launch)) {
    const rate = launch ? 4 : lockup ? 16 : 9;
    if (Math.random() < rate * dt) {
      const front = lockup && !launch;
      const zOff = front ? 1.92 : -1.68;
      for (const sx of [-1, 1]) {
        emitSmoke(c.wx + fx * zOff + rx * sx * 0.8, y, c.wz + fz * zOff + rz * sx * 1.0, -fx * c.speed * 0.2, -fz * c.speed * 0.2, launch ? 0.6 : 0.9);
      }
    }
  }
  // Titanium skid-block sparks bottoming out at very high speed
  if (!wet && c.speed > 82 && Math.random() < dt * (state.theme === 'night' ? 9 : 4)) {
    emitTrailSparks(c.wx - fx * 1.2, y, c.wz - fz * 1.2, fx, fz);
  }
}

function buildSparks() {
  const count = 160;
  sparkPosArr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    sparkPosArr[i * 3 + 1] = -99;
    sparkVel.push({ vx: 0, vy: 0, vz: 0, life: 0 });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(sparkPosArr, 3));
  const mat = new THREE.PointsMaterial({ color: 0xffab42, map: mistTexture(), size: .068,
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false });
  sparkPoints = new THREE.Points(geo, mat);
  sparkPoints.frustumCulled = false;
  scene.add(sparkPoints);
}

let sparkCursor = 0;
function emitTrailSparks(wx, wy, wz, fx, fz) {
  for (let k = 0; k < 5; k++) {
    const i = sparkCursor % sparkVel.length;
    sparkCursor++;
    sparkPosArr[i * 3] = wx + (Math.random() - 0.5) * 0.6;
    sparkPosArr[i * 3 + 1] = wy + 0.15;
    sparkPosArr[i * 3 + 2] = wz + (Math.random() - 0.5) * 0.6;
    sparkVel[i] = {
      vx: -fx * (14 + Math.random() * 10) + (Math.random() - 0.5) * 4,
      vy: 0.8 + Math.random() * 2.2,
      vz: -fz * (14 + Math.random() * 10) + (Math.random() - 0.5) * 4,
      life: 0.18 + Math.random() * 0.2,
      floor: wy + 0.06
    };
  }
}
function emitSparks(wx, wz, count = 8) {
  const floor = (state.player.y || 0) + .06;
  for (let k = 0; k < count; k++) {
    const i = sparkCursor % sparkVel.length;
    sparkCursor++;
    sparkPosArr[i * 3] = wx + (Math.random() - 0.5) * 1.2;
    sparkPosArr[i * 3 + 1] = floor + .18;
    sparkPosArr[i * 3 + 2] = wz + (Math.random() - 0.5) * 1.2;
    sparkVel[i] = {
      vx: (Math.random() - 0.5) * 18,
      vy: 1 + Math.random() * 3,
      vz: (Math.random() - 0.5) * 18,
      life: .16 + Math.random() * .16, floor
    };
  }
}

/* ===================== 5. LIVE 4-MODE WEATHER & TIME SWITCHER ===================== */
function applyTheme(theme) {
  if (theme === 'toon') theme = 'day';
  state.theme = theme;
  document.body.dataset.theme = theme;
  const isToonLook = theme === 'day' || theme === 'sunset';
  const isSunset = theme === 'sunset';
  const isNight = theme === 'night';
  const isStorm = theme === 'storm';

  if (theme === 'day') {
    scene.background = new THREE.Color(0x38bdf8);
    scene.fog = new THREE.Fog(0x7dd3fc, 500, 1900);
    sunLight.position.set(160, 210, 120);
    sunLight.color.setHex(0xffffff);
    sunLight.intensity = 2.1;
    hemiLight.intensity = 1.15;
    hemiLight.color.setHex(0xe0f2fe);
    hemiLight.groundColor.setHex(0xd9a066);
    rimLight.intensity = 0.25;
  } else if (isSunset) {
    scene.background = new THREE.Color(0xf97316);
    scene.fog = new THREE.Fog(0xfdba74, 380, 1600);
    sunLight.position.set(240, 62, -160);
    sunLight.color.setHex(0xffedd5);
    sunLight.intensity = 2.4;
    hemiLight.intensity = 0.95;
    hemiLight.color.setHex(0xfed7aa);
    hemiLight.groundColor.setHex(0x9a3412);
    rimLight.intensity = 0.55;
  } else if (isNight) {
    scene.background = new THREE.Color(0x030408);
    scene.fog = new THREE.FogExp2(0x030408, 0.0011);
    sunLight.position.set(160, 210, 120);
    sunLight.color.setHex(0xdbeafe);
    sunLight.intensity = 1.75;
    hemiLight.intensity = 0.72;
    hemiLight.color.setHex(0x88b0ff);
    hemiLight.groundColor.setHex(0x0b0e18);
    rimLight.intensity = 0.75;
  } else {
    // STORM (Monsoon Rain)
    scene.background = new THREE.Color(0x1e293b);
    scene.fog = new THREE.FogExp2(0x1e293b, 0.0032);
    sunLight.position.set(120, 190, 90);
    sunLight.color.setHex(0x94a3b8);
    sunLight.intensity = 1.35;
    hemiLight.intensity = 0.9;
    hemiLight.color.setHex(0x94a3b8);
    hemiLight.groundColor.setHex(0x0f172a);
    rimLight.intensity = 0.85;
  }

  nightGroup.visible = isNight || isStorm;
  toonGroup.visible = REAL || isToonLook;
  if (circuitToonGroup) circuitToonGroup.visible = isToonLook;
  if (circuitNightGroup) circuitNightGroup.visible = isNight || isStorm;
  if (starPoints) starPoints.visible = isNight;
  worldGroundNight.visible = !REAL && (isNight || isStorm) && CIRCUITS[state.circuit].biome !== 'harbor';
  const glow = isNight ? 0.85 : isStorm ? 0.5 : isSunset ? 0.25 : 0;
  for (const m of nightEmissiveMats) m.emissiveIntensity = glow;
  updateHorizonColors();
  state.sunBase = sunLight.intensity;
  state.hemiBase = hemiLight.intensity;
  const dimCol = REAL ? (isNight ? 0x6c7794 : isStorm ? 0xb4bcc8 : 0xffffff) : (isNight ? 0x2a2f45 : isStorm ? 0x9aa3b5 : 0xffffff);
  for (const m of nightDimMats) m.color.set(dimCol);
  gridHelper.visible = isNight && !REAL;
  if (rainLines) rainLines.visible = isStorm;
  if (sprayPoints) sprayPoints.visible = isStorm;

  // Update Sky Dome, Sun/Moon Disc, Clouds, & Marshal LEDs
  if (skyDomeMesh && skyTextures[theme]) {
    skyDomeMesh.material.map = skyTextures[theme];
    skyDomeMesh.material.needsUpdate = true;
  }
  if (sunDiscMesh) {
    sunDiscMesh.visible = !isStorm;
    if (isSunset) {
      sunDiscMesh.position.set(520, 72, -320);
      sunDiscMesh.scale.setScalar(1.7);
      sunDiscMesh.material.color.setHex(0xfef08a);
    } else if (isNight) {
      sunDiscMesh.position.set(-420, 290, -340);
      sunDiscMesh.scale.setScalar(0.65);
      sunDiscMesh.material.color.setHex(0xe2e8f0);
    } else {
      sunDiscMesh.position.set(420, 280, -320);
      sunDiscMesh.scale.setScalar(1.0);
      sunDiscMesh.material.color.setHex(0xfffbeb);
    }
    sunDiscMesh.lookAt(skyDomeMesh.position);
  }
  state.sunOffset = sunLight.position.clone();
  if (cloudGroup) {
    cloudGroup.visible = !isNight;
    const cCol = isSunset ? 0xfed7aa : isStorm ? 0x334155 : 0xffffff;
    cloudGroup.traverse((o) => { if (o.isMesh) o.material.color.setHex(cCol); });
  }
  for (const ml of marshalLedMats) ml.color.setHex(MARSHAL_OFF);

  asphaltMesh.material = isStorm ? asphaltMatStorm : isToonLook ? asphaltMatToon : asphaltMatNight;
  runoffMesh.material = isToonLook ? runoffMatToon : runoffMatNight;
  for (const km of kerbMeshes) km.material = isToonLook ? kerbMatToon : kerbMatNight;

  for (const shell of outlineMeshes) shell.visible = isToonLook;
  for (const entry of carMeshes.values()) {
    for (const bp of entry.bodyParts) bp.material = isToonLook ? entry.bodyMatToon : entry.bodyMatNight;
    for (const cp of entry.carbonParts) cp.material = isToonLook ? entry.carbonMatToon : entry.carbonMatNight;
    for (const lp of entry.liveryParts) lp.material = isToonLook ? entry.liveryMatToon : entry.liveryMatNight;
  }

  $('themeGroup').querySelectorAll('.p-btn').forEach((b) => b.classList.toggle('active', b.dataset.theme === theme));
  $('modalThemeRow').querySelectorAll('.mode-opt').forEach((b) => b.classList.toggle('active', b.dataset.theme === theme));
  applyRealTheme(theme);
}

/* ===================== 6. SETUP GRID & START 5-LIGHT SEQUENCE ===================== */
function setupRaceGrid() {
  // Clean previous car meshes
  for (const entry of carMeshes.values()) {
    scene.remove(entry.group);
    // Keep shared team templates and the contact texture for the next grid.
    if (entry.shadow) entry.group.remove(entry.shadow);
    if (entry.glbRoot) {
      entry.group.remove(entry.glbRoot);
      entry.group.add(entry.helmetGrp);
      for (const m of entry.tyreMaterials?.values() || []) m.dispose();
      for (const m of entry.lamps || []) m.dispose();
      for (const face of entry.mirrorGlass || []) face.geometry?.dispose();
    }
    disposeObject(entry.group);
    for (const mat of [entry.bodyMatToon, entry.carbonMatToon, entry.liveryMatToon]) realMatCache.get(mat)?.dispose();
  }
  carMeshes.clear();
  outlineMeshes = outlineMeshes.filter((m) => {
    let o = m;
    while (o.parent) o = o.parent;
    return o === scene;
  });

  const aiOrder = [1, 81, 3, 16, 44, 63, 12, 55, 14, 23, 10, 6, 30, 87, 51, 18, 27, 5, 43, 41, 11, 77];
  const byNum = new Map(state.driversData.map((d) => [d.driver_number, d]));
  const team = playerTeamName();
  const aiDrivers = aiOrder.map(n => byNum.get(n)).filter(Boolean);
  for (const d of state.driversData) if (!aiDrivers.includes(d)) aiDrivers.push(d);
  const seat = aiDrivers.findLastIndex(d => d.team_name === team);
  if (seat >= 0) aiDrivers.splice(seat, 1);

  const gridSlots = Array.from({ length: 22 }, (_, i) => gridSlot(i));

  state.cars = [];
  let aiIdx = 0;
  const playerSlot = state.quali ? 0 : Math.max(0, Math.min(21, state.gridSlot ?? 11));
  const totalCars = state.quali ? 1 : 22;
  for (let slot = 0; slot < totalCars; slot++) {
    const g = gridSlots[slot];
    if (slot === playerSlot) {
      const player = {
        id: 'PLAYER',
        isPlayer: true,
        code: 'YOU',
        color: state.playerTeam.color,
        compound: state.theme === 'storm' ? 'I' : 'S',
        wx: g.wx,
        wz: g.wz,
        heading: g.heading,
        speed: 0,       // metres/sec (89 m/s = 320 km/h)
        steerAngle: 0,
        rpm: 5000,
        gear: 1,
        drs: false,
        ers: 100,
        tyre: 100,
        lat: 0,
        slipstream: false,
        u: g.u,
        lastU: g.u,
        hintIdx: Math.floor(g.u * state.trackPts.length),
        lap: 1,
        totalProgress: g.u - 1.0, // behind start line initially
        pos: slot + 1
      };
      state.player = player;
      state.cars.push(player);
      createF1CarMesh(player);
    } else {
      const d = aiDrivers[aiIdx++];
      const ai = {
        id: `AI_${d.driver_number}`,
        isPlayer: false,
        code: d.name_acronym,
        color: '#' + (d.team_colour || '888888'),
        compound: state.theme === 'storm' ? 'I' : slot % 3 === 0 ? 'S' : slot % 3 === 1 ? 'M' : 'H',
        persona: PERSONAS[d.name_acronym] || DEFAULT_PERSONA,
        team: d.team_name,
        pitPlan: Math.random() < 0.22,
        tyre: 100,
        mistakeT: 0,
        wx: g.wx,
        wz: g.wz,
        heading: g.heading,
        speed: 0,
        targetPace: 0.95 + (21 - slot) * 0.0022 + (Math.random() - 0.5) * 0.008,
        laneOffset: g.lane,
        laneTarget: g.lane,
        laneTimer: 1 + Math.random() * 3,
        u: g.u,
        lastU: g.u,
        lap: 1,
        totalProgress: g.u - 1.0,
        drs: false,
        brake: 0,
        pos: slot + 1
      };
      state.cars.push(ai);
      createF1CarMesh(ai);
    }
  }

  if (PITL.ok) PITL.teams.forEach((t) => { t.busy = null; t.stop = null; });
  state.raceTime = 0;
  state.lapStartTime = 0;
  state.bestLap = null;
  state.topSpeed = 0;
  $('hudBest').textContent = '--:--.---';
  state.gridPos = state.player.pos;
  resetRaceEngineer();
  state.camYaw = null;
  clearSkids();
  ghostReset();
  setStrategy('balanced', true);
  syncAllMeshes(0.016);
}

let countdownTimers = [];
function startCountdown(season = false) {
  if (season !== true) state.seasonRace = false;
  $('finishRewards').classList.add('hidden');
  countdownTimers.forEach(clearTimeout);
  countdownTimers = [];
  if (state.camMode === 'photo') setCamMode(state.prevCam || 'chase');
  initAudio();
  setupRaceGrid();

  $('startModal').classList.add('hidden');
  $('finishModal').classList.add('hidden');
  $('startLights').classList.remove('hidden');
  $('lightsMsg').textContent = 'ENGINES READY';
  for (let i = 0; i < 5; i++) $('fl' + i).className = 'fia-light';
  for (const m of gantryLights) m.color.setHex(0xef4444);

  state.phase = 'countdown';
  document.body.classList.add('show-hints');
  clearTimeout(state.hintTimer);
  state.hintTimer = setTimeout(() => document.body.classList.remove('show-hints'), 11000);

  for (let i = 0; i < 5; i++) {
    countdownTimers.push(setTimeout(() => {
      $('fl' + i).classList.add('on');
      $('lightsMsg').textContent = i === 4 ? 'HOLD IT...' : `LIGHT ${i + 1}`;
      playBeep(480, 0.14, 0.13);
    }, 550 + i * 620));
  }

  countdownTimers.push(setTimeout(() => {
    for (let i = 0; i < 5; i++) $('fl' + i).className = 'fia-light go';
    for (const m of gantryLights) m.color.setHex(0x22c55e);
    $('lightsMsg').textContent = 'LIGHTS OUT — GO!';
    playBeep(880, 0.32, 0.18);
    state.phase = 'racing';
    state.raceTime = 0;
    state.lapStartTime = 0;

    countdownTimers.push(setTimeout(() => {
      $('startLights').classList.add('hidden');
    }, 1100));
  }, 550 + 5 * 620 + 380));
}

function showBanner(text, ms = 1400) {
  $('raceBanner').textContent = text;
  $('raceBanner').classList.remove('hidden');
  state.bannerTimer = ms / 1000;
}

/* ===================== 7. GAME PHYSICS (PLAYER + 21 AI RIVALS) ===================== */
/* ===================== 6B. M4: RIVAL PERSONALITIES, RACE ENGINEER, TYRES & STRATEGY ===================== */
// Driving traits per driver. corner/straight scale AI speed, defend/attack drive lane choice vs the player,
// wear scales tyre degradation, early = extra pace on lap 1 fading out, mistake = chance per lap of running wide.
const PERSONAS = {
  VER: { tag: 'THE RELENTLESS', corner: 1.015, straight: 1.0, defend: 0.9, attack: 0.9, wear: 1.0, early: 0, mistake: 0.03 },
  NOR: { tag: 'LATE BRAKER', corner: 1.012, straight: 1.0, defend: 0.5, attack: 0.75, wear: 1.05, early: 0.004, mistake: 0.08 },
  PIA: { tag: 'ICE COOL', corner: 1.008, straight: 1.0, defend: 0.6, attack: 0.6, wear: 0.9, early: 0, mistake: 0.02 },
  LEC: { tag: 'QUALI KING', corner: 1.01, straight: 1.0, defend: 0.55, attack: 0.7, wear: 1.2, early: 0.012, mistake: 0.07 },
  HAM: { tag: 'TYRE WHISPERER', corner: 1.005, straight: 1.0, defend: 0.6, attack: 0.7, wear: 0.7, early: -0.004, mistake: 0.03 },
  RUS: { tag: 'MR SATURDAY', corner: 1.006, straight: 1.0, defend: 0.5, attack: 0.6, wear: 1.1, early: 0.01, mistake: 0.05 },
  ALO: { tag: 'THE FOX', corner: 1.0, straight: 1.004, defend: 1.0, attack: 0.85, wear: 0.85, early: 0, mistake: 0.02 },
  ANT: { tag: 'ROOKIE ROCKET', corner: 1.012, straight: 1.0, defend: 0.4, attack: 0.9, wear: 1.15, early: 0.006, mistake: 0.18 },
  SAI: { tag: 'SMOOTH OPERATOR', corner: 1.0, straight: 1.0, defend: 0.7, attack: 0.55, wear: 0.8, early: 0, mistake: 0.03 },
  HAD: { tag: 'HOT HEAD', corner: 1.008, straight: 1.0, defend: 0.6, attack: 0.95, wear: 1.15, early: 0.004, mistake: 0.14 },
  GAS: { tag: 'STREET FIGHTER', corner: 1.0, straight: 1.0, defend: 0.75, attack: 0.7, wear: 1.0, early: 0, mistake: 0.06 },
  ALB: { tag: 'MR CONSISTENT', corner: 1.0, straight: 1.003, defend: 0.7, attack: 0.5, wear: 0.85, early: 0, mistake: 0.03 },
  BEA: { tag: 'NO FEAR', corner: 1.006, straight: 1.0, defend: 0.5, attack: 0.9, wear: 1.1, early: 0, mistake: 0.13 },
  HUL: { tag: 'THE HULK', corner: 1.0, straight: 1.0, defend: 0.8, attack: 0.55, wear: 0.95, early: 0, mistake: 0.04 },
  PER: { tag: 'TYRE SAVER', corner: 0.996, straight: 1.0, defend: 0.85, attack: 0.5, wear: 0.75, early: 0, mistake: 0.05 },
  BOT: { tag: 'STEADY EDDIE', corner: 1.0, straight: 1.002, defend: 0.55, attack: 0.5, wear: 0.9, early: 0, mistake: 0.03 },
  STR: { tag: 'WILDCARD', corner: 0.996, straight: 1.0, defend: 0.5, attack: 0.6, wear: 1.05, early: 0, mistake: 0.12 },
  LAW: { tag: 'BLOCKER', corner: 1.0, straight: 1.0, defend: 1.0, attack: 0.8, wear: 1.0, early: 0, mistake: 0.08 },
  COL: { tag: 'SLIPSTREAM HUNTER', corner: 0.998, straight: 1.006, defend: 0.5, attack: 0.85, wear: 1.0, early: 0, mistake: 0.1 },
  BOR: { tag: 'CALM ROOKIE', corner: 1.0, straight: 1.0, defend: 0.55, attack: 0.55, wear: 0.9, early: 0, mistake: 0.06 },
  LIN: { tag: 'ROOKIE', corner: 1.002, straight: 1.0, defend: 0.45, attack: 0.75, wear: 1.05, early: 0, mistake: 0.15 },
  CAM: { tag: 'ROOKIE', corner: 1.0, straight: 1.0, defend: 0.45, attack: 0.7, wear: 1.05, early: 0, mistake: 0.15 }
};
const DEFAULT_PERSONA = { tag: 'RACER', corner: 1.0, straight: 1.0, defend: 0.6, attack: 0.6, wear: 1.0, early: 0, mistake: 0.06 };

// Things rivals say on the radio after the player passes them / at the flag
const RIVAL_LINES = {
  passed: {
    VER: ['He just divebombed me. Unbelievable.', 'Give me the pace, I\'ll get him back.'],
    NOR: ['I braked too late, my mistake.', 'He was quick there. Mega.'],
    PIA: ['No dramas. We\'ll get him back.', 'Fine. Let\'s focus on our race.'],
    LEC: ['Nooo! The tyres are gone, I have no grip!', 'What are we doing? I need more pace!'],
    HAM: ['Tyres are fine, let him go. We\'ll be stronger at the end.', 'Copy. Keep me updated on the gap.'],
    RUS: ['That was pretty marginal there.', 'Can I have more battery?'],
    ALO: ['GP2 engine! GP2!', 'Ok. I will be back, don\'t worry.'],
    ANT: ['Sorry guys, I made a mistake.', 'He was so fast in the braking!'],
    SAI: ['Smooth operator... not today.', 'Can we try something different?'],
    HAD: ['Is this guy blind?!', 'He pushed me wide!'],
    BEA: ['He was very late there.', 'Ok, I\'m pushing to get him back.'],
    _: ['He got me there.', 'Tyres are dropping, I couldn\'t hold him.', 'Copy, I\'ll try to stay with him.']
  },
  finishWin: ['Great race. He was just faster today.', 'Congratulations to him, we\'ll be back.', 'He drove a fantastic race.'],
  finishLose: ['We had the pace. Strong points today.', 'Good fight with the new guy. He\'s quick.', 'Happy with that. Great race car.']
};

const TYRE_LIFE = { S: 1.25, M: 0.9, H: 0.65, I: 0.95 };
const STRAT = {
  push: { label: 'PUSH', wear: 1.7, pace: 1.012, accel: 1.04 },
  balanced: { label: 'BALANCED', wear: 1.0, pace: 1.0, accel: 1.0 },
  conserve: { label: 'CONSERVE', wear: 0.55, pace: 0.982, accel: 0.95 }
};
const PIT_SPEED = 22.2; // 80 km/h pit limiter
const PIT_LANE_M = 320;
const PIT_STOP_AT = 140;
const PIT_STOP_S = 2.4;

const radio = { queue: [], cur: null, t: 0, gap: 0, flags: {}, choice: null, cool: {} };

function resetRaceEngineer() {
  radio.queue = [];
  radio.cur = null;
  radio.t = 0;
  radio.gap = 0;
  radio.flags = {};
  radio.choice = null;
  radio.cool = {};
  state.passLog = [];
  state.passedBy = [];
  state.strategy = 'balanced';
  state.pit = null;
  state.vsc = null;
  state.vscDone = false;
  state.limiter = false;
  state.penaltySec = 0;
  state.fastestLap = null;
  state.aiBestLap = null;
  state.pendingPass = [];
  state.cars.forEach((c) => { c.lapStart = null; });
  if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
  $('radioCard').classList.add('hidden');
  $('radioChoices').classList.add('hidden');
}

// Approximate lap time from the AI speed profile, used to turn progress gaps into seconds
function estimateRefLap() {
  const prof = state.speedProfile;
  if (!prof || !prof.length) return 80;
  let t = 0;
  for (const v of prof) t += TRACK_STEP / Math.max(8, v * 0.96);
  return t;
}

function gapSeconds(a, b) {
  return Math.max(0, (a.totalProgress - b.totalProgress) * (state.refLap || 80));
}

/* --- radio queue --- */
function sayRadio(msg, opts = {}) {
  const key = opts.key;
  if (key) {
    if (radio.cool[key] && state.raceTime < radio.cool[key]) return;
    radio.cool[key] = state.raceTime + (opts.cooldown ?? 25);
  }
  const item = { who: opts.who || 'RACE ENGINEER', tag: opts.tag || 'TEAM RADIO', color: opts.color || state.playerTeam.color, text: msg, dur: opts.dur || 4.6, choice: opts.choice || null, prio: opts.prio || 0 };
  if (item.prio >= 2) radio.queue.unshift(item);
  else if (item.prio === 0 && radio.queue.length >= 2) return;
  else radio.queue.push(item);
  if (radio.queue.length > 4) radio.queue.length = 4;
}

function showRadio(item) {
  radio.cur = item;
  radio.t = item.dur;
  $('radioWho').textContent = item.who;
  $('radioTag').textContent = item.tag;
  $('radioBar').style.background = item.color;
  $('radioText').textContent = `“${item.text}”`;
  const ch = $('radioChoices');
  if (item.choice) {
    radio.choice = item.choice;
    $('radioOpt1').textContent = `1 · ${item.choice.a.label}`;
    $('radioOpt2').textContent = `2 · ${item.choice.b.label}`;
    ch.classList.remove('hidden');
  } else {
    ch.classList.add('hidden');
  }
  $('radioCard').classList.remove('hidden');
  // Radio click: two short pips, then an optional synthesized voice for the engineer
  playBeep(1250, 0.05, 0.05);
  setTimeout(() => playBeep(1650, 0.05, 0.05), 70);
  if (state.audioOn && item.who === 'RACE ENGINEER' && typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined') {
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(item.text);
      u.rate = 1.08;
      u.pitch = 0.92;
      u.volume = 0.85;
      speechSynthesis.speak(u);
    } catch (e) { /* speech is optional */ }
  }
}

function resolveChoice(n) {
  const c = radio.choice;
  if (!c) return;
  radio.choice = null;
  const opt = n === 1 ? c.a : c.b;
  $('radioChoices').classList.add('hidden');
  opt.run();
  radio.t = Math.min(radio.t, 0.6);
  playBeep(n === 1 ? 900 : 620, 0.08, 0.08);
}

function setStrategy(mode, silent) {
  state.strategy = mode;
  $('hudStrat').textContent = STRAT[mode].label;
  if (!silent) showBanner(`STRATEGY · ${STRAT[mode].label}`, 1300);
}

function tyreGrip(p) {
  // Fresh tyres = full grip, a worn-out set loses ~14%; slicks in the rain are treacherous
  const wet = state.theme === 'storm';
  const wetPenalty = wet && p.compound !== 'I' ? 0.9 : (!wet && p.compound === 'I' ? 0.94 : 1);
  return (0.86 + 0.14 * (p.tyre ?? 100) / 100) * wetPenalty;
}

function updateTyres(p, dt, lateral, braking) {
  const base = (0.18 + Math.min(1, Math.abs(p.speed) / 90) * 0.22) * (p.isPlayer ? 0.36 : 0.3);
  const stress = 1 + lateral * 1.6 + (braking ? 0.5 : 0);
  const strat = p.isPlayer ? STRAT[state.strategy].wear * upFx().wear : 1;
  const manage = !p.isPlayer && (p.tyre ?? 100) < 25 ? 0.4 : 1;
  p.tyre = Math.max(0, (p.tyre ?? 100) - manage * base * stress * strat * (TYRE_LIFE[p.compound] || 1) * (p.persona ? p.persona.wear : 1) * dt);
}

/* --- pit stop --- */
function startPitLane() {
  state.pit = { stage: 'lane', s: 0, stopT: 0 };
  showBanner('PIT LANE · LIMITER 80', 1600);
}

function updatePit(p, dt) {
  const pit = state.pit;
  if (!pit || pit.stage === 'called') return null;
  pit.s += Math.max(0, p.speed) * dt;
  if (pit.stage === 'lane' && pit.s >= PIT_STOP_AT) {
    pit.stage = 'stopped';
    pit.stopT = PIT_STOP_S;
    p.speed = 0;
    showBanner('PIT STOP', 1200);
    playBeep(520, 0.1, 0.1);
  } else if (pit.stage === 'stopped') {
    p.speed = 0;
    pit.stopT -= dt;
    if (pit.stopT <= 0) {
      p.compound = state.theme === 'storm' ? 'I' : (p.lap >= TOTAL_LAPS ? 'S' : 'M');
      p.tyre = 100;
      pit.stage = 'exit';
      showBanner(`${PIT_STOP_S.toFixed(1)}s STOP · ${({ S: 'SOFTS', M: 'MEDIUMS', I: 'INTERS' })[p.compound]}`, 1600);
      sayRadio(`Good stop. ${({ S: 'Softs', M: 'Mediums', I: 'Inters' })[p.compound]} fitted, release, release!`, { prio: 2, dur: 3.6 });
      playBeep(980, 0.12, 0.12);
    }
  } else if (pit.stage === 'exit' && pit.s >= PIT_LANE_M) {
    state.pit = null;
    showBanner('PIT EXIT · LIMITER OFF', 1200);
    return null;
  }
  return pit.stage;
}

/* --- AI pit calls: wrong tyres for the weather, worn tyres, or a planned stop --- */
function aiPitDecide(ai) {
  if (!PITL.ok || ai.pit || ai.pitDone || ai.lap >= TOTAL_LAPS || state.raceTime < 20) return;
  const wet = state.theme === 'storm';
  if (!ai.pitWant) ai.pitWant = (wet && ai.compound !== 'I') || (!wet && ai.compound === 'I') || (ai.lap >= 2 && ((ai.tyre ?? 100) < 28 || ai.pitPlan));
  if (!ai.pitWant) return;
  const s = pitTrackS(ai.u);
  if (s < PITL.sIn || s > PITL.sIn + 25) return;
  pitEnter(ai, s);
  const slow = Math.random() < 0.07;
  ai.pit.dur = slow ? 4.5 + Math.random() * 2 : 2.1 + Math.random() * 0.9;
  ai.pit.newCompound = wet ? 'I' : ai.lap >= TOTAL_LAPS - 1 ? 'S' : ai.compound === 'H' ? 'M' : 'H';
  const pl = state.player;
  if (pl && Math.abs(ai.pos - pl.pos) <= 4) {
    sayRadio(slow ? `${ai.code} is in the pits... and that's a slow stop for them.` : `${ai.code} has pitted. Push now, this is your window.`, { key: 'aipit', cooldown: 12 });
  }
}

/* --- per-AI behaviour: personality pace, tyre wear, mistakes, attack/defend lanes --- */
function updateAiBehaviour(ai, player, dt, desiredSpeed) {
  const per = ai.persona || DEFAULT_PERSONA;
  const L = state.trackLen;
  // Corner/straight skill
  let v = desiredSpeed * (desiredSpeed < 62 ? per.corner : per.straight);
  // Quali-style early pace that fades; tyre wear fades everyone
  v *= 1 + per.early * Math.max(0, 1.4 - (ai.lap - 1 + ai.u));
  v *= 0.965 + 0.035 * (ai.tyre ?? 100) / 100;
  // Mistakes: running wide, a lock-up into a corner
  if (ai.mistakeU == null && Math.random() < dt * per.mistake * 0.012) {
    ai.mistakeU = (ai.u + 0.05 + Math.random() * 0.2) % 1;
  }
  if (ai.mistakeU != null && Math.abs(ai.u - ai.mistakeU) < 0.004 && desiredSpeed < 70) {
    ai.mistakeU = null;
    ai.mistakeT = 1.6;
    ai.laneTarget = Math.sign(ai.laneOffset || 1) * TRACK_HALF_W * 0.95;
    const dS = (ai.totalProgress - player.totalProgress) * L;
    if (dS > 0 && dS < 260) sayRadio(`${ai.code} has run wide ahead! Chance here.`, { key: 'mistake', cooldown: 20 });
  }
  if (ai.mistakeT > 0) {
    ai.mistakeT -= dt;
    v *= 0.62;
  }
  // Racecraft vs the player
  const dS = (ai.totalProgress - player.totalProgress) * L;
  const pLat = player.lat || 0;
  if (dS > 0 && dS < 32 && player.speed > 25 && !state.pit) {
    // Player is right behind: defend by covering the inside / the player's line
    if (Math.random() < per.defend * dt * 2.2) {
      ai.laneTarget = Math.max(-TRACK_HALF_W * 0.6, Math.min(TRACK_HALF_W * 0.6, pLat));
      ai.laneTimer = 1.2;
    }
  } else if (dS < 0 && dS > -28 && !state.pit) {
    // AI right behind the player: pull out of the tow and attack the other side
    v *= 1 + per.attack * 0.018;
    if (Math.abs(ai.laneOffset - pLat) < 2.6) {
      ai.laneTarget = (pLat >= 0 ? -1 : 1) * TRACK_HALF_W * 0.55;
      ai.laneTimer = 1.5;
    }
  }
  // Give a pitting player room
  if (state.pit && Math.abs(dS) < 70) {
    ai.laneTarget = (pLat >= 0 ? -1 : 1) * TRACK_HALF_W * 0.58;
    ai.laneTimer = 1;
  }
  updateTyres(ai, dt, Math.min(1, (ai.speed * ai.speed * (sampleTrack(ai.u).curv || 0)) / 280), ai.brake > 0.5);
  return v;
}

// Use the same start-of-step positions for every rival, even across the timing line.
function trafficSpeed(ai, desired, dt) {
  let cap = desired;
  ai.clearSpeed = Infinity;
  ai.laneMin = -Infinity;
  ai.laneMax = Infinity;
  for (const other of state.cars) {
    if (other === ai || (other.pit && Math.abs(other.trafficLane) > TRACK_HALF_W + 1)) continue;
    let gap = other.trafficS - ai.trafficS;
    if (gap < -state.trackLen / 2) gap += state.trackLen;
    if (gap > state.trackLen / 2) gap -= state.trackLen;
    if (gap < -11 || gap > 38) continue;
    const lateral = other.trafficLane - ai.trafficLane;
    // Leave a margin below the lane clamp so rounding can't turn a side-by-side
    // pass into an emergency stop.
    if (Math.abs(lateral) >= 2.15) {
      if (Math.abs(gap) < 11) {
        if (lateral > 0) ai.laneMax = Math.min(ai.laneMax, other.trafficLane - 2.25);
        else ai.laneMin = Math.max(ai.laneMin, other.trafficLane + 2.25);
      }
      continue;
    }
    if (gap <= 0) continue;
    const closing = Math.max(0, ai.speed - other.trafficSpeed);
    if (gap < 16 + .4 * closing && desired > other.trafficSpeed + .5) {
      const side = other.trafficLane > 0 ? -1 : 1;
      ai.laneTarget = other.trafficLane + side * 2.9;
      ai.laneTimer = 1.6;
    }
    cap = Math.min(cap, other.trafficSpeed + (gap - 6.6) * 1.5);
    if (!other.isPlayer) {
      const advance = Math.max(0, other.trafficSpeed - 46 * dt) * dt;
      ai.clearSpeed = Math.min(ai.clearSpeed, Math.max(0, gap + advance - 5.8) / Math.max(dt, .0001));
    }
  }
  return Math.max(0, cap);
}

// Separate on the shallowest axis of the two oriented car footprints.
function resolveContact(player, ai) {
  const dx = player.wx - ai.wx, dz = player.wz - ai.wz;
  if (dx * dx + dz * dz > 36 || Math.abs(sampleTrack(player.u).y - sampleTrack(ai.u).y) > 2.5) return;
  const angle = player.heading - ai.heading;
  const aligned = 1 + Math.abs(Math.cos(angle)), cross = Math.abs(Math.sin(angle));
  const length = 2.75 * aligned + cross, width = aligned + 2.75 * cross;
  let depth = Infinity, x, z;
  for (const car of [player, ai]) {
    const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
    const along = dx * fx + dz * fz, side = dx * fz - dz * fx;
    const endPen = length - Math.abs(along), sidePen = width - Math.abs(side);
    if (endPen <= 0 || sidePen <= 0) return;
    if (endPen < depth) {
      depth = endPen;
      x = fx * (Math.sign(along) || 1); z = fz * (Math.sign(along) || 1);
    }
    if (sidePen < depth) {
      depth = sidePen;
      x = fz * (Math.sign(side) || 1); z = -fx * (Math.sign(side) || 1);
    }
  }
  player.wx += x * depth;
  player.wz += z * depth;
  if (depth > .04) {
    player.speed *= .96;
    state.cameraShake = .2;
    emitSparks((player.wx + ai.wx) / 2, (player.wz + ai.wz) / 2, 8);
  }
}

/* --- engineer logic: called each racing frame --- */
function updateRaceEngineer(dt) {
  const p = state.player;
  const f = radio.flags;
  const sorted = [...state.cars].sort((a, b) => a.pos - b.pos);
  const ahead = sorted[p.pos - 2];
  const behind = sorted[p.pos];

  if (!f.start && state.raceTime > 5) {
    f.start = true;
    const gained = state.gridPos - p.pos;
    if (gained > 0) sayRadio(`Great launch! Up ${gained} place${gained > 1 ? 's' : ''}, P${p.pos}.`);
    else if (gained < 0) sayRadio(`Lost ${-gained} at the start, P${p.pos}. Long way to go, stay calm.`);
    else sayRadio(`Clean start, holding P${p.pos}. Tyres need a lap to come in.`);
    if (state.theme === 'storm') sayRadio('Track is soaking. Careful on the white lines and kerbs.', { dur: 4 });
  }
  if (!f.planAsked && state.raceTime > 22 && p.lap === 1) {
    f.planAsked = true;
    sayRadio('How do you want to run this stint?', {
      prio: 1, dur: 8,
      choice: {
        a: { label: 'PUSH', run: () => { setStrategy('push'); sayRadio('Copy, push mode. Watch those rears.', { dur: 3 }); } },
        b: { label: 'CONSERVE', run: () => { setStrategy('conserve'); sayRadio('Copy, saving tyres. We\'ll attack at the end.', { dur: 3 }); } }
      }
    });
  }
  if (ahead && state.raceTime > 9) {
    const g = gapSeconds(ahead, p);
    if (g < 0.9 && g > 0.25 && !radio.cool['drsc_' + ahead.code]) {
      radio.cool['drsc_' + ahead.code] = 1;
      const tag = (ahead.persona || DEFAULT_PERSONA).tag.toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase());
      sayRadio(`${ahead.code} is within a second, DRS is yours. They call him '${tag}', expect a fight.`, { key: 'drs', cooldown: 30 });
    }
  }
  if (behind) {
    const g = gapSeconds(p, behind);
    if (g < 0.5 && g > 0.12 && state.raceTime > 15) sayRadio(`${behind.code} is right behind, ${g.toFixed(1)}s. Defend into the next braking zone.`, { key: 'def', cooldown: 35 });
  }
  const t = p.tyre ?? 100;
  if (!f.tyre60 && t < 60) { f.tyre60 = true; sayRadio(`Tyres at ${Math.round(t)}%. Look after the fronts.`); }
  if (!f.tyre40 && t < 45 && p.lap < TOTAL_LAPS && !state.pit) {
    f.tyre40 = true;
    sayRadio('Tyres are going off. Box this lap?', {
      prio: 2, dur: 9,
      choice: {
        a: { label: 'BOX BOX', run: () => { state.pit = { stage: 'called' }; showBanner('BOX THIS LAP', 1500); sayRadio('Box, box. Confirm pit entry on the main straight.', { dur: 3 }); } },
        b: { label: 'STAY OUT', run: () => { setStrategy('conserve'); sayRadio('Stay out, understood. Manage the tyres.', { dur: 3 }); } }
      }
    });
  }
  if (!f.tyreLast && t < 35 && p.lap === TOTAL_LAPS) { f.tyreLast = true; sayRadio('Tyres are finished, just bring it home. Smooth on the throttle.'); }
  if (state.theme === 'storm' && p.compound !== 'I' && !f.wetAsk && state.raceTime > 35 && !state.pit && p.lap < TOTAL_LAPS) {
    f.wetAsk = true;
    sayRadio('Rain is getting heavier. Box for inters?', {
      prio: 2, dur: 9,
      choice: {
        a: { label: 'BOX · INTERS', run: () => { state.pit = { stage: 'called' }; showBanner('BOX THIS LAP', 1500); } },
        b: { label: 'STAY ON SLICKS', run: () => sayRadio('Copy. It\'s your call, be careful.', { dur: 3 }) }
      }
    });
  }

  confirmPasses();
  // Queue playback
  if (radio.cur) {
    radio.t -= dt;
    if (radio.t <= 0) {
      if (radio.choice) resolveChoice(2);
      radio.cur = null;
      radio.gap = 2.5;
      $('radioCard').classList.add('hidden');
    }
  } else if (radio.gap > 0) {
    radio.gap -= dt;
  } else if (radio.queue.length) {
    showRadio(radio.queue.shift());
  }
}

// Hooks fired by the race loop
function onPlayerOvertake(passed) {
  if (!passed || passed.isPlayer) return;
  state.pendingPass = state.pendingPass.filter((x) => x.car !== passed);
  state.pendingPass.push({ car: passed, gain: true, t: state.raceTime });
}
function onPlayerPassed(by) {
  if (!by || by.isPlayer) return;
  state.pendingPass = state.pendingPass.filter((x) => x.car !== by);
  state.pendingPass.push({ car: by, gain: false, t: state.raceTime });
}
// Only talk about a position change once it has stuck for a few seconds (no radio spam in side-by-side fights)
function confirmPasses() {
  const p = state.player;
  const keep = [];
  for (const x of state.pendingPass) {
    if (state.raceTime - x.t < 2.6) { keep.push(x); continue; }
    const ahead = p.totalProgress > x.car.totalProgress;
    if (x.gain && ahead) confirmedOvertake(x.car);
    else if (!x.gain && !ahead) confirmedLoss(x.car);
  }
  state.pendingPass = keep;
}
function confirmedOvertake(passed) {
  if (radio.cool['pc_' + passed.code] && state.raceTime < radio.cool['pc_' + passed.code]) return;
  radio.cool['pc_' + passed.code] = state.raceTime + 40;
  state.passLog.push(passed.code);
  const per = passed.persona || DEFAULT_PERSONA;
  sayRadio(`Great move on ${passed.code}! P${state.player.pos}.${per.defend > 0.8 ? ' He\'ll fight back.' : ''}`, { key: 'pass', cooldown: 14 });
  const lines = RIVAL_LINES.passed[passed.code] || RIVAL_LINES.passed._;
  if (Math.random() < 0.6) {
    sayRadio(lines[Math.floor(Math.random() * lines.length)], { who: passed.code, tag: 'RIVAL RADIO', color: passed.color, key: 'rival_' + passed.code, cooldown: 40, dur: 3.8 });
  }
}

function confirmedLoss(by) {
  if (radio.cool['pl_' + by.code] && state.raceTime < radio.cool['pl_' + by.code]) return;
  radio.cool['pl_' + by.code] = state.raceTime + 40;
  state.passedBy.push(by.code);
  sayRadio(`${by.code} got by. Stay close, use the tow.`, { key: 'lost', cooldown: 20 });
}

function onPlayerLap(lapTime, newLap) {
  const pb = state.fastestLap == null || lapTime < state.fastestLap;
  if (pb) state.fastestLap = lapTime;
  if (state.aiBestLap != null && lapTime < state.aiBestLap) sayRadio(`Purple lap! ${formatTime(lapTime)}, fastest of the race.`, { key: 'fl', cooldown: 30 });
  else if (pb && newLap > 2) sayRadio(`Personal best, ${formatTime(lapTime)}. Leader's best is ${formatTime(state.aiBestLap)}.`, { key: 'fl', cooldown: 30 });
  if (newLap === TOTAL_LAPS) sayRadio('Final lap! Everything you\'ve got.', { prio: 2, dur: 3.6 });
}

function buildFinishBanter() {
  const p = state.player;
  const sorted = [...state.cars].sort((a, b) => a.pos - b.pos);
  const items = [];
  const eng = p.pos === 1 ? 'P1! Get in there! What a drive!' : p.pos <= 3 ? `P${p.pos}, podium! Fantastic job.` : p.pos <= 10 ? `P${p.pos}, good points today. Well driven.` : `P${p.pos}. Tough one, we'll learn from it.`;
  items.push({ who: 'RACE ENGINEER', tag: 'TEAM RADIO', color: state.playerTeam.color, q: eng });
  const winner = sorted[0];
  if (winner && !winner.isPlayer) {
    const arr = RIVAL_LINES.finishLose;
    items.push({ who: winner.code, tag: `P1 · ${(winner.persona || DEFAULT_PERSONA).tag}`, color: winner.color, q: arr[Math.floor(Math.random() * arr.length)] });
  }
  const victim = state.passLog.length ? state.cars.find((c) => c.code === state.passLog[state.passLog.length - 1]) : sorted[p.pos];
  if (victim && !victim.isPlayer && victim !== winner) {
    const arr = RIVAL_LINES.finishWin;
    items.push({ who: victim.code, tag: `P${victim.pos} · ${(victim.persona || DEFAULT_PERSONA).tag}`, color: victim.color, q: arr[Math.floor(Math.random() * arr.length)] });
  }
  $('finishBanter').innerHTML = items.map((it) => `<div class="banter-item" style="border-left-color:${it.color}"><div class="banter-who">${it.who}<span>${it.tag}</span></div><div class="banter-quote">“${it.q}”</div></div>`).join('');
}


/* ===================== VEHICLE DYNAMICS ===================== */
// Planar bicycle model with Pacejka-style tyres, load transfer, downforce, drag and an 8-speed box.
const CAR = {
  m: 798, Iz: 1050, a: 1.95, b: 1.65, h: 0.3, g: 9.81,
  mu: 2.0, aeroK: 4.0e-4, loadSens: 0.75, aeroFront: 0.44, cd: 0.84,
  pMax: 640000, pErs: 60000, rw: 0.36,
  alphaPeak: 0.085, pacC: 1.4,
  brakeMax: 52000, brakeFront: 0.58,
  gears: [22, 33, 43.5, 53.5, 62.5, 71.5, 81.5, 93], // m/s at 12,000 rpm
  redline: 12000, idle: 4200, limiter: 12150
};
CAR.L = CAR.a + CAR.b;
const PAC_B = Math.tan(Math.PI / 2 / CAR.pacC) / CAR.alphaPeak;
const assists = { abs: true, tc: true, steer: true, brake: false, autoGear: true };

function pacejka(alpha, D, bScale = 1) {
  return D * Math.sin(CAR.pacC * Math.atan(PAC_B * bScale * alpha));
}
// Total lateral acceleration available at speed v (m/s^2): mechanical grip plus downforce
// Tyres lose a little grip per kilo as load rises (load sensitivity), so downforce helps less than linearly
function gripAccel(v, mu = CAR.mu) {
  return mu * CAR.g * Math.pow(1 + CAR.aeroK * v * v, CAR.loadSens);
}
function enginePower(rpm) {
  const x = Math.max(0, Math.min(1, (rpm - 4000) / 7000));
  return CAR.pMax * (0.42 + 0.58 * Math.sin(x * Math.PI / 2));
}
function rpmFor(v, gear) {
  return Math.max(CAR.idle, (Math.abs(v) / CAR.gears[gear - 1]) * CAR.redline);
}

function stepCarPhysics(p, dt, c) {
  const st = p.phys || (p.phys = { v: 0, r: 0, ax: 0, ay: 0, gear: 1, shiftT: 0, thr: 0, brk: 0, slipR: 0, slipF: 0, lockF: 0, spin: 0, limiter: false });
  // Pedals: keyboard is digital, so ramp it like a foot on a pedal
  const thrT = c.throttle, brkT = c.brake;
  st.thr += Math.max(-dt * 10, Math.min(dt * 7, thrT - st.thr));
  st.brk += Math.max(-dt * 12, Math.min(dt * 9, brkT - st.brk));

  const steps = Math.max(1, Math.ceil(dt / (1 / 240)));
  const h = dt / steps;
  st.slipR = 0; st.slipF = 0; st.lockF = 0; st.spin = 0;
  for (let k = 0; k < steps; k++) {
    let u = p.speed, v = st.v, r = st.r;
    const au = Math.abs(u);
    const mu = CAR.mu * c.grip * c.surface;
    const down = CAR.m * CAR.g * CAR.aeroK * u * u * c.aero;
    // Static + aero + longitudinal load transfer per axle
    const dFz = (CAR.m * st.ax * CAR.h) / CAR.L;
    const Fzf0 = (CAR.m * CAR.g * CAR.b) / CAR.L, Fzr0 = (CAR.m * CAR.g * CAR.a) / CAR.L;
    const Fzf = Fzf0 * Math.pow(Math.max(0.1, (Fzf0 + down * CAR.aeroFront - dFz) / Fzf0), CAR.loadSens);
    const Fzr = Fzr0 * Math.pow(Math.max(0.1, (Fzr0 + down * (1 - CAR.aeroFront) + dFz) / Fzr0), CAR.loadSens);

    // Steering lock: with assist, full lock sits right at the grip limit for this speed
    const gl = gripAccel(au, CAR.mu * c.grip * c.surface) * c.aeroLat;
    let maxLock = 0.56 / (1 + Math.pow(au / 26, 1.5));
    if (assists.steer && au > 6) {
      // Lock follows the front tyres' flow angle, so full lock holds them at peak slip instead of scrubbing
      const sd = Math.sign(c.steer) || 1;
      const flow = Math.atan2(v + CAR.a * r, au);
      const kin = Math.atan((CAR.L * gl) / (au * au)) + (CAR.alphaPeak / 0.82) * 0.95;
      const floorK = 0.6 + 0.4 * Math.max(0, Math.min(1, (au - 14) / 14));
      maxLock = Math.min(0.56, Math.max(kin * floorK, flow * sd + (CAR.alphaPeak / 0.82) * 0.95));
    }
    let delta = c.steer * maxLock;
    if (assists.steer && au > 12) {
      // Gentle counter-steer when the rear steps out, like the stability assist in console racers
      const beta = Math.atan2(v, au);
      delta += Math.max(-0.08, Math.min(0.08, beta * 0.6));
    }

    // Longitudinal: engine through the rear axle, brakes split front/rear
    let Fx = 0;
    const gear = st.gear;
    const rpm = rpmFor(u, gear);
    st.limiter = rpm >= CAR.limiter;
    if (st.shiftT > 0) st.shiftT -= h;
    if (u >= -0.5 && st.thr > 0 && !st.limiter && st.shiftT <= 0) {
      const P = enginePower(rpm) + (c.ers ? CAR.pErs : 0);
      const fGear = (CAR.pMax * 1.05) / CAR.gears[gear - 1];
      Fx = st.thr * Math.min(fGear * 1.25, P / Math.max(au, 4)) * c.power;
      // Steering assist trims power while the front tyres are past their peak (power understeer)
      if ((assists.steer || c.forceAssist) && (st.fsat || 0) > 0.95) Fx *= Math.max(0.3, 1 - ((st.fsat || 0) - 0.95) * 3);
    } else if (c.reverse) {
      Fx = -2600;
    } else if (u > 1) {
      Fx = -(900 + 260 * (8 - gear)); // engine braking, stronger in low gears
    }
    const brakeF = st.brk * CAR.brakeMax * (c.brakeMul || 1);
    const rearCap = mu * Fzr * 1.04;
    const frontCap = mu * Fzf;
    // Grip left for braking/traction once this axle's cornering load is served (friction circle)
    const leftF = Math.sqrt(Math.max(0, frontCap * frontCap - (st.fyf || 0) ** 2));
    const leftR = Math.sqrt(Math.max(0, rearCap * rearCap - (st.fyr || 0) ** 2));
    let FbF = brakeF * CAR.brakeFront, FbR = brakeF * (1 - CAR.brakeFront);
    if (assists.abs || c.forceAssist) {
      FbF = Math.min(FbF, Math.max(frontCap * 0.25, leftF * 0.97));
      FbR = Math.min(FbR, Math.max(rearCap * 0.2, leftR * 0.9));
    }
    if (FbF > frontCap) { st.lockF = 1; FbF = frontCap * 0.82; }
    if (FbR > rearCap) { st.spin = Math.max(st.spin, 0.6); FbR = rearCap * 0.82; }
    if (au < 0.4) { FbF = 0; FbR = 0; }
    const dir = Math.sign(u) || 1;
    let FxR = Fx - FbR * dir;
    // Traction: rear tyres can only take so much before they spin; TC keeps some grip for cornering
    if (assists.tc || c.forceAssist) {
      const lim = Math.max(rearCap * 0.3, leftR * 0.95);
      if (FxR > lim) FxR = lim;
    } else if (FxR > rearCap) {
      st.spin = Math.min(1, (FxR - rearCap) / rearCap + 0.3);
      FxR = rearCap * 0.85;
    }
    // Lateral capacity left after longitudinal use (friction ellipse)
    const DyR = Math.sqrt(Math.max(0, rearCap * rearCap - FxR * FxR)) * (st.spin > 0 ? 0.55 : 1);
    const DyF = Math.sqrt(Math.max(0, frontCap * frontCap - FbF * FbF)) * (st.lockF ? 0.35 : 1);

    let Fyf = 0, Fyr = 0;
    if (au > 2.5) {
      const af = Math.atan2(v + CAR.a * r, au) - delta * dir;
      const ar = Math.atan2(v - CAR.b * r, au);
      // Slightly softer front tyre gives a stable, gently understeering balance (front-wing damage adds understeer)
      const fwMul = 1 - ((state.player && state.player.wingDmg) || 0) * 0.3;
      Fyf = -pacejka(af, DyF * c.aeroLat * fwMul, 0.82);
      Fyr = -pacejka(ar, DyR * c.aeroLat);
      st.fyf = Fyf; st.fyr = Fyr;
      st.fsat = Math.abs(af) / (CAR.alphaPeak / 0.82);
      st.slipF = Math.max(st.slipF, st.fsat);
      st.slipR = Math.max(st.slipR, Math.abs(ar) / CAR.alphaPeak);
    }
    const drag = CAR.cd * c.drag * u * Math.abs(u) + c.roll * u;
    const FxTot = FxR - FbF * dir - Fyf * Math.sin(delta) - drag;
    const du = FxTot / CAR.m + v * r;
    let dv = (Fyf * Math.cos(delta) + Fyr) / CAR.m - u * r;
    let dr = (CAR.a * Fyf * Math.cos(delta) - CAR.b * Fyr) / CAR.Iz;
    u += du * h;
    if (au > 2.5) {
      v += dv * h;
      r += dr * h;
      if (assists.steer || c.forceAssist) {
        // Stability assist (like ESC): rein in yaw beyond what the grip can sustain, and cap the drift angle
        const rMax = (gl * 1.12) / Math.max(au, 6);
        if (Math.abs(r) > rMax) r -= (Math.abs(r) - rMax) * Math.sign(r) * Math.min(1, h * 14);
        const vMax = au * 0.16;
        if (Math.abs(v) > vMax) v -= (Math.abs(v) - vMax) * Math.sign(v) * Math.min(1, h * 10);
      }
    } else {
      // Parking-speed kinematics: the car simply follows its front wheels
      const rk = (u * Math.tan(delta)) / CAR.L;
      r += (rk - r) * Math.min(1, h * 20);
      v *= Math.max(0, 1 - h * 8);
    }
    if (Math.abs(u) < 0.05 && st.thr < 0.05 && !c.reverse) u = 0;
    if (c.cap != null && u > c.cap) u += (c.cap - u) * Math.min(1, h * 6);
    st.ax += ((FxTot / CAR.m) - st.ax) * Math.min(1, h * 12);
    st.ay = u * r + dv;
    p.speed = u; st.v = v; st.r = r;
    p.heading += r * h;
    const fx = Math.sin(p.heading), fz = Math.cos(p.heading);
    p.wx += (fx * u + fz * v) * h;
    p.wz += (fz * u - fx * v) * h;
  }

  // Gearbox
  if (assists.autoGear || c.forceAssist) {
    const rpm = rpmFor(p.speed, st.gear);
    if (rpm > 11750 && st.gear < 8 && st.shiftT <= 0) { st.gear++; st.shiftT = 0.045; c.onShift && c.onShift(st.gear, true); }
    else if (st.gear > 1 && rpmFor(p.speed, st.gear - 1) < 10600 && rpm < 7600) { st.gear--; c.onShift && c.onShift(st.gear, false); }
  }
  if (p.speed < 1 && st.gear > 2 && (assists.autoGear || c.forceAssist)) st.gear = 1;
  p.gear = p.speed < -0.5 ? 'R' : st.gear;
  p.rpm = Math.round(Math.min(CAR.limiter + 80, rpmFor(p.speed, st.gear)) + (st.spin ? 1500 * st.spin : 0) + (st.limiter ? Math.sin(performance.now() * 0.09) * 180 : 0));
  p.steerAngle = c.steer * 0.42;
}

const ASSIST_LABEL = { abs: 'ABS', tc: 'TRACTION CONTROL', steer: 'STEERING ASSIST', brake: 'BRAKING ASSIST', autoGear: 'AUTO GEARS' };
function setAssist(k, on, banner = false) {
  if (!(k in assists)) return;
  assists[k] = on;
  try { localStorage.setItem('apexAssists', JSON.stringify(assists)); } catch (err) { /* ignore */ }
  syncAssistUi();
  if (banner && state.phase === 'racing') showBanner(`${ASSIST_LABEL[k]} ${on ? 'ON' : 'OFF'}`, 900);
}
function syncAssistUi() {
  document.querySelectorAll('.assist-opt').forEach((b) => b.classList.toggle('active', !!assists[b.dataset.assist]));
  const gm = document.getElementById('hudGearMode');
  if (gm) gm.textContent = assists.autoGear ? 'AUTO' : 'MAN';
}

// Gamepad: analog steer/throttle/brake, paddles on the bumpers (standard mapping)
const pad = { prev: {} };
function pollGamepad() {
  const gps = navigator.getGamepads ? navigator.getGamepads() : [];
  let g = null;
  for (const x of gps) if (x && x.connected) { g = x; break; }
  if (!g) { if (pad.active) { input.steerAxis = input.gasAxis = input.brakeAxis = null; pad.active = false; } return; }
  const ax = g.axes[0] || 0;
  const dz = 0.08;
  const steer = Math.abs(ax) < dz ? 0 : Math.sign(ax) * ((Math.abs(ax) - dz) / (1 - dz)) ** 1.6;
  const rt = g.buttons[7] ? g.buttons[7].value : 0, lt = g.buttons[6] ? g.buttons[6].value : 0;
  const used = Math.abs(steer) > 0 || rt > 0.05 || lt > 0.05;
  if (used) pad.active = true;
  if (!pad.active) return;
  input.steerAxis = -steer;
  input.gasAxis = rt;
  input.brakeAxis = lt;
  const btn = (i) => !!(g.buttons[i] && g.buttons[i].pressed);
  const edge = (i) => { const now = btn(i), was = pad.prev[i]; pad.prev[i] = now; return now && !was; };
  input.boost = btn(0) || btn(2);
  if (edge(5)) { if (assists.autoGear) setAssist('autoGear', false, true); shiftGear(1); }
  if (edge(4)) { if (assists.autoGear) setAssist('autoGear', false, true); shiftGear(-1); }
  if (edge(3)) { const seq = ['chase', 'cockpit', 'onboard', 'wing', 'tv', 'heli']; setCamMode(seq[(seq.indexOf(state.camMode) + 1) % seq.length]); }
  if (edge(9) && state.phase === 'menu') startCountdown();
  state.lookBack = btn(1);
}

function shiftGear(dirn) {
  const p = state.player;
  if (!p || !p.phys || state.phase !== 'racing') return;
  const st = p.phys;
  const g = st.gear + dirn;
  if (g < 1 || g > 8) return;
  // Over-rev protection, like a real ECU refusing a money-shift
  if (dirn < 0 && rpmFor(p.speed, g) > CAR.limiter + 300) { playBeep(220, 0.05, 0.05); return; }
  st.gear = g;
  st.shiftT = dirn > 0 ? 0.045 : 0;
  playBeep(140 + g * 18, 0.045, 0.045);
}

function stepGame(dt) {
  if (state.bannerTimer > 0) {
    state.bannerTimer -= dt;
    if (state.bannerTimer <= 0) $('raceBanner').classList.add('hidden');
  }

  // Attract orbit on Start Menu
  if (state.phase === 'menu') {
    const t = performance.now() * 0.00022;
    const mb = state.minimapBounds;
    const mcx = (mb.bx0 + mb.bx1) / 2, mcz = (mb.bz0 + mb.bz1) / 2;
    const orbitR = Math.max(mb.bx1 - mb.bx0, mb.bz1 - mb.bz0) * 0.62;
    camera.position.set(mcx + Math.cos(t) * orbitR, orbitR * 0.48, mcz + Math.sin(t) * orbitR);
    camera.lookAt(mcx, 4, mcz);
    if (skyDomeMesh) skyDomeMesh.position.copy(camera.position);
  if (horizonGroup) horizonGroup.position.set(camera.position.x, 0, camera.position.z);
    return;
  }

  if (state.phase === 'countdown') {
    const p = state.player;
    p.rpm = input.gas ? 10500 + Math.sin(performance.now() * 0.04) * 350 : 5200;
    updateEngineAudio(p);
    updateCamera(dt);
    return;
  }

  if (state.phase !== 'racing') {
    updateEngineAudio(state.player);
    updateCamera(dt);
    return;
  }

  state.raceTime += dt;
  const player = state.player;
  const upg = upFx();

  // --- PLAYER DRIVING PHYSICS ---
  const nearest = findNearestTrackPoint(player.wx, player.wz, player.hintIdx);
  player.hintIdx = nearest.idx;
  const absLat = Math.abs(nearest.latDist);
  const kerbHere = nearest.latDist > 0 ? nearest.pt.kerbR : nearest.pt.kerbL;
  const onKerb = kerbHere && absLat > TRACK_HALF_W && absLat <= TRACK_HALF_W + 1.25;
  const offTrack = absLat > TRACK_HALF_W + 1.8;
  player.onKerb = onKerb;

  // Slipstream detection
  let inSlipstream = false;
  const pfx = Math.sin(player.heading);
  const pfz = Math.cos(player.heading);
  for (const c of state.cars) {
    if (c.isPlayer) continue;
    const dx = c.wx - player.wx;
    const dz = c.wz - player.wz;
    const fwd = dx * pfx + dz * pfz;
    const lat = Math.abs(-dx * pfz + dz * pfx);
    if (fwd > 5 && fwd < 45 && lat < 2.6 && player.speed > 40 && Math.abs(c.u - player.u) < 0.02) {
      inSlipstream = true;
      break;
    }
  }
  player.slipstream = inSlipstream;

  // ERS / DRS Boost
  const boosting = input.boost && player.ers > 2 && (input.gas || (input.gasAxis || 0) > 0.5 || state.autopilot) && player.speed > 25;
  player.drs = boosting;
  if (boosting) player.ers = Math.max(0, player.ers - dt * 28);
  else player.ers = Math.min(100, player.ers + dt * (input.brake ? 16 : 6.5) * upg.ers);

  const isWet = state.theme === 'storm';
  const wetGrip = (isWet ? 0.84 : 1.0) * tyreGrip(player);
  const strat = STRAT[state.strategy] || STRAT.balanced;
  // Real pit lane: once boxed, the car is driven through the lane on the limiter
  if (PITL.ok && state.pit && state.pit.stage === 'called' && !player.pit) {
    const sNow = pitTrackS(player.u);
    if (sNow >= PITL.sIn && sNow < PITL.sIn + 30 && player.speed > 3) {
      pitEnter(player, sNow);
      player.pit.newCompound = isWet ? 'I' : (player.lap >= TOTAL_LAPS ? 'S' : 'M');
      state.pit = player.pit;
      showBanner('PIT LANE · LIMITER 80', 1600);
    }
  }
  const inPitLane = !!player.pit;
  const pitStage = inPitLane || PITL.ok ? null : updatePit(player, dt);
  // metres per second: 89 m/s = 320 km/h, DRS/ERS and a tow add the last few km/h like the real cars

  let autoBrake = false;
  if (state.autopilot || assists.brake) {
    // Braking assist / autopilot: follow the reference speed trace just ahead of the car
    const ref = Math.min(profileSpeed(player.u), profileSpeed(player.u + (6 + player.speed * 0.25) / state.trackLen));
    // Leave a margin in slow corners, where the car is steering-lock and front-grip limited
    const want = ref * (isWet ? 0.85 : 0.97) * (0.86 + 0.14 * Math.min(1, ref / 40));
    autoBrake = player.speed > want + 1.5;
  }

  // Steering: keyboard/touch ramps like turning a wheel, gamepad/tilt is analog
  let steerInput = input.steerAxis != null ? input.steerAxis : (input.left ? input.touchSteerL ?? 1 : 0) - (input.right ? input.touchSteerR ?? 1 : 0);
  if (state.autopilot) {
    const ahead = sampleTrack(nearest.u + (10 + player.speed * 0.35) / state.trackLen);
    const want = Math.atan2(ahead.x - player.wx, ahead.z - player.wz);
    let diff = want - player.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    steerInput = Math.max(-1, Math.min(1, diff * 3));
  }
  const sIn = player.steerIn || 0;
  const sRate = (Math.abs(steerInput) < Math.abs(sIn) || steerInput * sIn < 0 ? 7 : 4.2) * dt;
  player.steerIn = state.autopilot || input.steerAxis != null ? steerInput : sIn + Math.max(-sRate, Math.min(sRate, steerInput - sIn));

  const gas = state.autopilot ? (input.gas || pitStage ? 1 : 0) : (input.gasAxis != null ? input.gasAxis : input.gas ? input.touchGas ?? 1 : 0);
  const brk = input.brakeAxis != null ? input.brakeAxis : input.brake ? input.touchBrake ?? 1 : 0;
  const brakeCmd = autoBrake ? 1 : brk;
  if (inPitLane) {
    if (pitStep(player, dt)) state.pit = null;
    const ph0 = player.phys || (player.phys = { v: 0, r: 0, ax: 0, ay: 0, gear: 1, shiftT: 0, thr: 0, brk: 0, slipR: 0, slipF: 0, lockF: 0, spin: 0, limiter: false });
    Object.assign(ph0, { v: 0, r: 0, ax: 0, ay: 0, spin: 0, lockF: 0, slipR: 0, slipF: 0, gear: player.speed < 14 ? 1 : 2 });
    player.gear = ph0.gear;
    player.rpm = Math.max(CAR.idle, Math.round(rpmFor(player.speed, ph0.gear)));
    player.steerAngle = 0;
    player.steerIn = 0;
  } else stepCarPhysics(player, dt, {
    throttle: pitStage === 'stopped' ? 0 : (autoBrake ? 0 : gas),
    brake: pitStage === 'stopped' ? 1 : brakeCmd,
    reverse: brk > 0.5 && player.speed < 0.6 && gas < 0.1 && !autoBrake,
    steer: player.steerIn,
    ers: boosting,
    grip: wetGrip * upg.grip,
    brakeMul: upg.brake,
    surface: offTrack ? 0.55 : onKerb ? 0.92 : 1,
    // Dirty air: following closely costs front downforce; the tow cuts drag
    aero: (inSlipstream ? 0.82 : 1) * upg.aero,
    aeroLat: inSlipstream ? 0.93 : 1,
    drag: (inSlipstream ? 0.78 : 1) * (boosting ? 0.88 : 1),
    roll: offTrack ? 260 : 18,
    power: strat.accel * (isWet ? 0.92 : 1) * upg.power,
    cap: pitStage ? PIT_SPEED : (player.speed > 0 ? 88 * strat.pace + 8 : null),
    forceAssist: state.autopilot,
    onShift: (g, up) => { if (up && player.speed > 25) playBeep(140 + g * 18, 0.045, 0.045); }
  });
  if (pitStage === 'stopped') { player.speed = 0; player.phys.v = 0; player.phys.r = 0; }
  const ph = player.phys;
  player.latG = ph.ay / 9.81;
  player.lonG = ph.ax / 9.81;
  player.wheelspin = ph.spin;
  player.lockup = ph.lockF;
  player.slide = Math.max(0, Math.min(1, (Math.max(ph.slipR, ph.slipF) - 1.1) / 1.2));
  updateTyres(player, dt, Math.min(1, Math.abs(player.latG) / 4.5 + player.slide * 0.6), brk > 0.3 || autoBrake);

  // Soft outer safety barrier so player never gets lost
  const after = findNearestTrackPoint(player.wx, player.wz, player.hintIdx);
  player.lat = after.latDist;
  const sign = Math.sign(after.latDist) || 1;
  // Walls on the inside of tight corners are pulled in by safeOffset, so collide with those too
  const maxAllowedLat = Math.min(TRACK_HALF_W + 5.4, Math.abs(safeOffset(after.pt, sign * (TRACK_HALF_W + 5.7))) - 0.6);
  if (!inPitLane && Math.abs(after.latDist) > maxAllowedLat) {
    const sp = sampleTrack(after.u);
    player.wx = sp.x + sp.nx * sign * (maxAllowedLat - 0.25);
    player.wz = sp.z + sp.nz * sign * (maxAllowedLat - 0.25);
    // Scrub speed and kill the sideways slide; yaw the car towards the wall line
    const hitAng = Math.abs(Math.atan2(player.phys ? player.phys.v : 0, Math.max(1, player.speed)));
    player.speed *= 0.86 - Math.min(0.25, hitAng * 0.5);
    if (player.phys) { player.phys.v *= 0.2; player.phys.r *= 0.4; }
    state.wallHits = (state.wallHits || 0) + 1;
    let dh = Math.atan2(sp.tx, sp.tz) - player.heading;
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    // Glancing hits slide the car along the wall instead of pinning it
    if (Math.abs(dh) < 1.2) player.heading += dh * (hitAng < 0.5 ? 0.6 : 0.3);
    state.cameraShake = 0.28;
    emitSparks(player.wx, player.wz, 6);
    if (player.speed > 26 && hitAng > 0.14) {
      const prevDmg = player.wingDmg || 0;
      player.wingDmg = Math.min(1, prevDmg + Math.min(0.45, (player.speed - 22) * 0.012));
      emitSparks(player.wx + Math.sin(player.heading) * 2.4, player.wz + Math.cos(player.heading) * 2.4, 10);
      if (prevDmg < 0.2 && player.wingDmg >= 0.2 && !state.autopilot) {
        sayRadio('Front wing damage! Box this lap for a new nose.', { prio: 2, dur: 4.5, cooldown: 20 });
      }
    }
  }

  if (onKerb && player.speed > 30) {
    state.cameraShake = Math.max(state.cameraShake, 0.12);
  }
  // Manual 80 km/h pit speed limiter cap on track
  if (state.limiter && !inPitLane && player.speed > PIT_SPEED) {
    player.speed = Math.max(PIT_SPEED, player.speed - 28 * dt);
    if (player.phys) player.phys.u = Math.min(player.phys.u, player.speed);
  }
  // Virtual Safety Car (VSC) deployment on Lap 2 for race strategy + delta discipline
  if (!state.quali && !state.vscDone && !state.autopilot && !CINE.on && player.lap === 2 && player.u > 0.28 && player.u < 0.45) {
    state.vscDone = true;
    state.vsc = { active: true, timer: 14, limit: 48.6, overT: 0, warned: false };
    showBanner('VIRTUAL SAFETY CAR · STAY UNDER 175 KM/H', 3600);
    sayRadio('Virtual Safety Car deployed! Stay under 175 km/h — cheap pit window is open if you want fresh tyres.', { prio: 2, dur: 5 });
    playBeep(740, 0.14, 0.14);
  }
  if (state.vsc && state.vsc.active) {
    state.vsc.timer -= dt;
    if (!inPitLane && player.speed > 51.4) {
      state.vsc.overT += dt;
      if (state.vsc.overT > 1.8 && !state.vsc.warned) {
        state.vsc.warned = true;
        state.penaltySec = (state.penaltySec || 0) + 5;
        showBanner('+5s PENALTY · VSC SPEEDING', 2200);
        sayRadio('5-second penalty for exceeding the VSC delta! Slow down below 175 km/h.', { prio: 2, dur: 4 });
      }
    } else state.vsc.overT = Math.max(0, state.vsc.overT - dt);
    if (state.vsc.timer <= 0) {
      state.vsc.active = false;
      showBanner('VSC ENDING — GREEN FLAG!', 2000);
      sayRadio('Green flag! VSC ending, push now!', { prio: 2, dur: 3 });
      playBeep(920, 0.14, 0.14);
    }
  }

  // Track lap crossing for player
  const prevU = player.u;
  player.u = after.u;
  if (prevU > 0.85 && player.u < 0.15) {
    if (player.totalProgress >= 0) {
      const lapTime = state.raceTime - state.lapStartTime;
      if (lapTime > 12) {
        ghostLapDone(lapTime);
        if (!state.bestLap || lapTime < state.bestLap) {
          state.bestLap = lapTime;
          $('hudBest').textContent = formatTime(state.bestLap);
        }
        state.lapStartTime = state.raceTime;
        player.lap++;
        if (state.quali) {
          finishQualifying(lapTime);
        } else if (player.lap > TOTAL_LAPS) {
          finishRace();
        } else {
          onPlayerLap(lapTime, player.lap);
          if (!PITL.ok && state.pit && state.pit.stage === 'called') startPitLane();
          showBanner(`LAP ${player.lap} / ${TOTAL_LAPS}`, 1800);
          playBeep(660, 0.18, 0.14);
        }
      }
    }
  }
  const lapBase = player.totalProgress < 0 && player.u > 0.7 ? -1 : (player.lap - 1);
  player.totalProgress = lapBase + player.u;

  const kmh = Math.round(Math.abs(player.speed) * 3.6);
  if (kmh > state.topSpeed) state.topSpeed = kmh;

  // --- 21 AI RIVALS ---
  for (const car of state.cars) {
    car.trafficS = car.u * state.trackLen;
    car.trafficSpeed = car.speed;
    car.trafficLane = car.isPlayer ? player.lat : car.laneOffset;
  }
  for (const ai of state.cars) {
    if (ai.isPlayer) continue;
    aiPitDecide(ai);
    const pitNow = !!ai.pit;
    const oldU = ai.u;
    if (pitNow) {
      pitStep(ai, dt);
      ai.u = (((ai.pitS / state.trackLen) % 1) + 1) % 1;
      ai.laneOffset = ai.pitLat;
      ai.laneTarget = Math.max(-TRACK_HALF_W * 0.6, Math.min(TRACK_HALF_W * 0.6, ai.pitLat));
      ai.brake = ai.pit && ai.pit.v < 21 && ai.pit.stage === 'lane' ? 1 : 0;
      ai.drs = false;
    } else {
      const pt = sampleTrack(ai.u);
      const vscLim = state.vsc && state.vsc.active ? state.vsc.limit : 1e9;
      const pace = profileSpeed(ai.u + 4 / state.trackLen) * ai.targetPace * (state.theme === 'storm' ? 0.86 : 1);
      const desiredSpeed = Math.min(vscLim, trafficSpeed(ai, updateAiBehaviour(ai, player, dt, pace), dt));
      if (desiredSpeed > ai.speed) ai.speed += Math.min(desiredSpeed - ai.speed, 13 * Math.max(0.1, 1 - (ai.speed / 92) ** 2) * dt);
      else ai.speed = Math.max(desiredSpeed, ai.speed - 46 * dt);
      ai.speed = Math.min(ai.speed, ai.clearSpeed);
      ai.brake = desiredSpeed < ai.speed - 1.5 ? 1 : 0;
      ai.drs = pt.curv < 0.08 && ai.speed > 72;
      ai.u = (ai.u + (ai.speed * dt) / state.trackLen) % 1;
    }
    if (oldU > 0.85 && ai.u < 0.15) {
      if (ai.totalProgress >= 0) {
        if (ai.lapStart != null) {
          const lt = state.raceTime - ai.lapStart;
          if (lt > 12 && (state.aiBestLap == null || lt < state.aiBestLap)) state.aiBestLap = lt;
        }
        ai.lapStart = state.raceTime;
        ai.lap++;
      }
    }
    const aiBase = ai.totalProgress < 0 && ai.u > 0.7 ? -1 : (ai.lap - 1);
    ai.totalProgress = aiBase + ai.u;

    if (pitNow) continue;
    ai.laneTimer -= dt;
    if (ai.laneTimer <= 0) {
      ai.laneTimer = 4 + Math.random() * 5;
      ai.laneTarget = (Math.random() - 0.5) * (TRACK_HALF_W * 1.1);
    }
    // Rate-limited lateral move (max ~1.6 m/s), and the car yaws in the direction it is drifting
    const prevLane = ai.laneOffset;
    const want = (ai.laneTarget - ai.laneOffset) * Math.min(1, dt * 1.2);
    const maxStep = 1.6 * dt;
    ai.laneOffset = THREE.MathUtils.clamp(prevLane + THREE.MathUtils.clamp(want, -maxStep, maxStep), ai.laneMin, ai.laneMax);
    const latV = (ai.laneOffset - prevLane) / Math.max(1e-4, dt);

    const np = sampleTrack(ai.u);
    ai.wx = np.x + np.nx * ai.laneOffset;
    ai.wz = np.z + np.nz * ai.laneOffset;
    const yawOff = Math.atan2(latV, Math.max(8, ai.speed));
    const nextHeading = Math.atan2(np.tx, np.tz) - yawOff;
    const yawRate = Math.sin(nextHeading - ai.heading) / Math.max(dt, .001);
    const steer = Math.atan2(3.5 * yawRate, Math.max(8, ai.speed));
    ai.steerAngle = THREE.MathUtils.lerp(ai.steerAngle || 0, THREE.MathUtils.clamp(steer, -.42, .42), Math.min(1, dt * 10));
    ai.heading = nextHeading;

    if (!player.pit && (!state.pit || state.pit.stage === 'called')) resolveContact(player, ai);
  }

  // Sort live race positions & trigger Overtake Banner on position gain!
  const prevPlayerPos = player.pos;
  const sorted = [...state.cars].sort((a, b) => b.totalProgress - a.totalProgress);
  sorted.forEach((c, idx) => { c.pos = idx + 1; });
  if (player.pos < prevPlayerPos && state.raceTime > 2.5) {
    const passed = sorted[player.pos];
    if (!state.autopilot) playBeep(740, 0.11, 0.09);
    if (state.raceTime > 6) onPlayerOvertake(passed);
  } else if (player.pos > prevPlayerPos && state.raceTime > 6 && !state.pit) {
    onPlayerPassed(sorted[player.pos - 2]);
  }
  updateRaceEngineer(dt);

  // Update sparks
  for (let i = 0; i < sparkVel.length; i++) {
    const sv = sparkVel[i];
    if (sv.life > 0) {
      sv.life -= dt;
      sv.vy -= 18 * dt;
      sparkPosArr[i * 3] += sv.vx * dt;
      sparkPosArr[i * 3 + 1] = Math.max(sv.floor ?? 0.06, sparkPosArr[i * 3 + 1] + sv.vy * dt);
      sparkPosArr[i * 3 + 2] += sv.vz * dt;
      if (sv.life <= 0) sparkPosArr[i * 3 + 1] = -99;
    }
  }
  sparkPoints.geometry.attributes.position.needsUpdate = true;

  // Update Slanted 3D Rain Streaks + Rooster-Tail Water Spray in STORM mode
  if (state.theme === 'storm' && rainLines) {
    const cx = camera.position.x, cz = camera.position.z;
    for (let i = 0; i < rainPosArr.length; i += 6) {
      rainPosArr[i] -= 7 * dt;
      rainPosArr[i + 1] -= 58 * dt;
      rainPosArr[i + 3] = rainPosArr[i] - 0.28;
      rainPosArr[i + 4] = rainPosArr[i + 1] - 2.1;
      rainPosArr[i + 5] = rainPosArr[i + 2];
      if (rainPosArr[i + 1] < 0) {
        const rx = cx + (Math.random() - 0.5) * 110;
        const ry = 30 + Math.random() * 18;
        const rz = cz + (Math.random() - 0.5) * 110;
        rainPosArr[i] = rx;
        rainPosArr[i + 1] = ry;
        rainPosArr[i + 2] = rz;
        rainPosArr[i + 3] = rx - 0.28;
        rainPosArr[i + 4] = ry - 2.1;
        rainPosArr[i + 5] = rz;
      }
    }
    rainLines.geometry.attributes.position.needsUpdate = true;

    // Emit water spray behind fast-moving cars near the player
    for (const c of state.cars) {
      if (c.speed > 28 && Math.hypot(c.wx - player.wx, c.wz - player.wz) < 85) {
        if (Math.random() < 0.55) emitSpray(c.wx, c.wz, Math.sin(c.heading), Math.cos(c.heading), 1, c.y || 0);
      }
    }
    for (let i = 0; i < sprayVel.length; i++) {
      const sv = sprayVel[i];
      if (sv.life > 0) {
        sv.life -= dt;
        sprayPosArr[i * 3] += sv.vx * dt;
        sprayPosArr[i * 3 + 1] += sv.vy * dt;
        sprayPosArr[i * 3 + 2] += sv.vz * dt;
        if (sv.life <= 0) sprayPosArr[i * 3 + 1] = -99;
      }
    }
    sprayPoints.geometry.attributes.position.needsUpdate = true;

    // Subtle occasional distant lightning flash
    if (state.lightningFlash > 0) {
      state.lightningFlash = Math.max(0, state.lightningFlash - dt * 4);
      sunLight.intensity = 1.35 + state.lightningFlash * 3.0;
    } else if (Math.random() < dt * 0.14) {
      state.lightningFlash = 1.0;
    }
  }

  ghostRecord(player);
  ghostUpdate();
  updatePitCrew(dt);
  syncAllMeshes(dt);
  updateCamera(dt);
  updateEngineAudio(player);
}

function syncAllMeshes(dt) {
  for (const c of state.cars) {
    const entry = carMeshes.get(c.id);
    if (!entry) continue;
    const yNow = sampleTrack(c.u).y;
    c.y = c.y == null ? yNow : c.y + (yNow - c.y) * Math.min(1, dt * 20);
    const dU = 2.5 / state.trackLen;
    const slope = Math.atan2(sampleTrack(c.u + dU).y - sampleTrack(c.u - dU).y, 5);
    entry.group.position.set(c.wx, (REAL ? yNow : c.y) + 0.04 + (c.jack || 0), c.wz);
    entry.group.rotation.y = c.heading;
    // Suspension: roll into turns, nose-dive under braking, plus the road's own slope
    const targetRoll = c.isPlayer ? -(c.latG || 0) * 0.016 : 0;
    const braking0 = c.isPlayer ? input.brake : c.brake > 0.2;
    const targetPitch = -slope + (c.isPlayer ? -(c.lonG || 0) * 0.008 : (braking0 && c.speed > 20 ? 0.03 : 0));
    const k = Math.min(1, dt * 8);
    entry.group.rotation.z += (targetRoll - entry.group.rotation.z) * k;
    entry.group.rotation.x += (targetPitch - entry.group.rotation.x) * k;

    // Real wheel speed is v / r (0.36 m); capped so the spokes don't strobe at race pace
    const spin = Math.min(c.speed / 0.36, 32) * dt;
    for (const w of entry.wheels) w.rotation.x += spin;
    if (entry.shadow) {
      entry.shadow.position.y = .012 - (c.jack || 0);
      entry.shadow.rotation.set(-entry.group.rotation.x - slope, 0, -entry.group.rotation.z);
    }
    if (entry.glbRoot) {
      if (entry.dash) entry.dash.rotation.z = (c.steerAngle || 0) * 2.4;
      entry.glbWheels.forEach((w, i) => {
        w.rotation.x = entry.wheels[i].rotation.x;
        if (i < 2) w.rotation.y = c.steerAngle || 0;
        w.position.y = w.userData.restY - w.position.x * entry.group.rotation.z +
          w.position.z * (entry.group.rotation.x + slope);
      });
      entry.glbFront.rotation.z = (c.wingDmg || 0) * .15;
      entry.glbRear.rotation.x = entry.drsFlap.rotation.x * .34;
    }
    for (const fp of entry.frontPivots) fp.rotation.y = c.steerAngle || 0;
    const drsTarget = c.drs ? -0.42 : 0;
    entry.drsFlap.rotation.x += (drsTarget - entry.drsFlap.rotation.x) * Math.min(1, dt * 14);
    entry.drsMat.emissive.setHex(c.drs && !REAL ? 0x22c55e : 0x000000);
    entry.drsMat.emissiveIntensity = c.drs && !REAL ? 0.9 : 0;

    const braking = c.isPlayer ? input.brake : c.brake > 0.2;
    const wet = state.theme === 'storm';
    const blink = wet && Math.floor(performance.now() / 160) % 2 === 0;
    entry.brakeMat.color.setHex(braking || blink ? 0xff1e1e : 0x3a0606);

    // Brake discs glow under heavy braking from speed, then cool down
    const heatIn = braking && c.speed > 40 ? dt * 2.4 : 0;
    entry.brakeHeat = Math.min(1, Math.max(0, entry.brakeHeat + heatIn - dt * 0.7));
    entry.discMat.color.setRGB(0.1 + entry.brakeHeat * 0.9, 0.04 + entry.brakeHeat * 0.32, 0.02);

    // Turning driver helmet & front-wing crash damage droop
    if (entry.helmetGrp) {
      const steerAng = c.isPlayer ? (input.steerVal || 0) : (c.steerVis || 0);
      entry.helmetGrp.rotation.y = THREE.MathUtils.lerp(entry.helmetGrp.rotation.y, -steerAng * 0.55, Math.min(1, dt * 10));
    }
    if (entry.frontWingGrp) {
      const dmg = c.wingDmg || 0;
      entry.frontWingGrp.rotation.z = dmg * 0.22;
      entry.frontWingGrp.position.y = -dmg * 0.07;
      entry.frontWingGrp.rotation.y = dmg * 0.08;
    }

    // Exhaust glow on throttle (strongest at night)
    const onGas = c.isPlayer ? input.gas : !braking;
    const night = state.theme === 'night' || wet;
    entry.exhaustMat.opacity = onGas ? (night ? 0.75 : 0.25) * (0.7 + Math.random() * 0.3) : 0;

    if (c.isPlayer || Math.hypot(c.wx - state.player.wx, c.wz - state.player.wz) < 70) emitCarFx(c, entry, braking, dt);
  }
  updateSmoke(dt);
}

/* ===================== 5B. ONBOARD CAMERAS, COCKPIT, TV STATIONS ===================== */
// Car-local mounts (+z is forward, the camera looks down its own -z so yaw PI faces forward)
const CAR_MOUNTS = {
  cockpit: { pos: [0, 0.76, 0.1], pitch: -0.05, yaw: Math.PI },
  onboard: { pos: [0, 1.28, -0.45], pitch: -0.1, yaw: Math.PI },
  wing: { pos: [0, 0.56, 2.12], pitch: -0.04, yaw: Math.PI },
  rear: { pos: [0, 1.12, -0.12], pitch: -0.08, yaw: 0 }
};
const _camV = new THREE.Vector3(), _camQ = new THREE.Quaternion(), _camE = new THREE.Euler();
let photoControls = null;
let tvStations = [];
let rig = null;

function setCockpitHidden(hide) {
  const entry = state.player && carMeshes.get(state.player.id);
  if (!entry || entry.cockpitHidden === hide) return;
  entry.cockpitHidden = hide;
  for (const m of entry.cockpitHide) m.visible = !hide;
  if (entry.mirrorGlass && !hide) {
    for (const { mesh, original, baseGeometry } of entry.mirrorGlass) {
      mesh.material = original;
      if (baseGeometry) mesh.geometry = baseGeometry;
    }
  }
}

// Trackside broadcast cameras on scaffold towers, on the outside of corners where possible
function buildTvStations() {
  tvStations = [];
  const L = state.trackLen;
  const spacing = 230;
  const rnd = seededRand(0.913);
  for (let s = 60; s < L - 40; s += spacing * (0.8 + rnd() * 0.4)) {
    const p = sampleTrack(s / L);
    const outside = -(Math.sign(p.kWide || p.kc || 1) || 1);
    for (const side of [outside, -outside]) {
      const off = TRACK_HALF_W + 9.5 + rnd() * 3.5;
      const x = p.x + p.nx * side * off, z = p.z + p.nz * side * off;
      if (!isClearOfTrack(x, z, TRACK_HALF_W + 7.5) || isInsideBuilding(x, z, 3) || inPitZone(x, z)) continue;
      tvStations.push({ s, x, z, h: 7.5 + rnd() * 4, ground: p.y || 0 });
      break;
    }
  }
  tvStations.forEach((t) => { t.y = t.ground + t.h + 1.85; });
  const scaffMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.45, metalness: 0.65 });
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.72, metalness: 0.35 });
  const camMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.4, metalness: 0.5 });
  const lensMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.2, metalness: 0.8 });
  const vestMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.82 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xe0ac69, roughness: 0.7 });
  const legGeo = new THREE.CylinderGeometry(0.06, 0.06, 1, 5);
  const deckGeo = new THREE.BoxGeometry(2.4, 0.16, 2.4);
  const railGeo = new THREE.BoxGeometry(2.4, 0.06, 0.06);
  const postGeo = new THREE.CylinderGeometry(0.035, 0.035, 1.05, 5);
  const camBodyGeo = new THREE.BoxGeometry(0.32, 0.32, 0.62);
  const lensGeo = new THREE.CylinderGeometry(0.09, 0.11, 0.56, 8);
  lensGeo.rotateX(Math.PI / 2);
  const tripodGeo = new THREE.CylinderGeometry(0.045, 0.24, 1.32, 6);
  const opLegGeo = new THREE.CylinderGeometry(0.08, 0.07, 0.78, 5);
  const opTorsoGeo = new THREE.BoxGeometry(0.4, 0.52, 0.22);
  const opHeadGeo = new THREE.SphereGeometry(0.125, 7, 6);
  const tvRigs = [];
  tvStations.forEach((t, idx) => {
    const g = new THREE.Group();
    g.position.set(t.x, t.ground, t.z);
    // Open-frame 4-leg steel scaffold tower
    for (const sx of [-0.95, 0.95]) for (const sz of [-0.95, 0.95]) {
      const leg = new THREE.Mesh(legGeo, scaffMat);
      leg.scale.set(1, t.h, 1);
      leg.position.set(sx, t.h * 0.5, sz);
      g.add(leg);
      const rp = new THREE.Mesh(postGeo, scaffMat);
      rp.position.set(sx * 1.15, t.h + 0.6, sz * 1.15);
      g.add(rp);
    }
    // Mid-height scaffold braces + deck + safety handrail
    const brace = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.07, 1.95), scaffMat);
    brace.position.y = t.h * 0.5;
    const deck = new THREE.Mesh(deckGeo, deckMat);
    deck.position.y = t.h + 0.08;
    deck.castShadow = true;
    deck.receiveShadow = true;
    g.add(brace, deck);
    for (const s of [-1.12, 1.12]) {
      const r1 = new THREE.Mesh(railGeo, scaffMat); r1.position.set(0, t.h + 1.1, s);
      const r2 = new THREE.Mesh(railGeo, scaffMat); r2.rotation.y = Math.PI / 2; r2.position.set(s, t.h + 1.1, 0);
      g.add(r1, r2);
    }
    // Panning camera + human operator pivot
    const piv = new THREE.Group();
    piv.position.set(0, t.h + 0.16, 0);
    const tripod = new THREE.Mesh(tripodGeo, deckMat);
    tripod.position.set(0, 0.66, 0.18);
    const camHead = new THREE.Group();
    camHead.position.set(0, 1.42, 0.18);
    const camBody = new THREE.Mesh(camBodyGeo, camMat);
    const lens = new THREE.Mesh(lensGeo, lensMat);
    lens.position.set(0, 0, 0.52);
    const tallyMat = new THREE.MeshBasicMaterial({ color: 0x3f0a0a });
    const tally = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.06), tallyMat);
    tally.position.set(0, 0.2, 0.18);
    camHead.add(camBody, lens, tally);
    // Human camera operator behind the camera
    const opL = new THREE.Mesh(opLegGeo, pantsMat); opL.position.set(-0.11, 0.39, -0.45);
    const opR = new THREE.Mesh(opLegGeo, pantsMat); opR.position.set(0.11, 0.39, -0.45);
    const opT = new THREE.Mesh(opTorsoGeo, vestMat); opT.position.set(0, 1.04, -0.45);
    const opH = new THREE.Mesh(opHeadGeo, skinMat); opH.position.set(0, 1.44, -0.42);
    const headset = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.08, 0.08), camMat);
    headset.position.set(0, 1.45, -0.42);
    piv.add(tripod, camHead, opL, opR, opT, opH, headset);
    g.add(piv);
    worldGroup.add(g);
    tvRigs.push({ t, idx, piv, camHead, tallyMat });
  });
  if (tvRigs.length) {
    animatedProps.push(() => {
      const pc = state.player;
      if (!pc || pc.wx == null) return;
      for (let i = 0; i < tvRigs.length; i++) {
        const r = tvRigs[i];
        const dx = pc.wx - r.t.x, dz = pc.wz - r.t.z;
        const d2 = dx * dx + dz * dz;
        const active = state.camMode === 'tv' && state.tvIdx === r.idx;
        r.camHead.visible = !active;
        r.tallyMat.color.setHex(active ? 0xef4444 : 0x3f0a0a);
        if (d2 < 320 * 320 || active) {
          r.piv.rotation.y = Math.atan2(dx, dz);
          const dist = Math.max(4, Math.sqrt(d2));
          r.camHead.rotation.x = Math.atan2((r.t.y) - (pc.y || 0) - 0.5, dist);
        }
      }
    });
  }
}

function pickTvStation(p) {
  if (!tvStations.length) return null;
  const L = state.trackLen, s = p.u * L;
  const rel = (t) => { let d = t.s - s; if (d > L / 2) d -= L; if (d < -L / 2) d += L; return d; };
  const cur = tvStations[state.tvIdx];
  if (!cur || rel(cur) < -70 || rel(cur) > 420) {
    let best = -1, bd = Infinity;
    tvStations.forEach((t, i) => { const d = rel(t); if (d > -10 && d < bd) { bd = d; best = i; } });
    if (best < 0) best = 0;
    if (best !== state.tvIdx) state.tvCut = true;
    state.tvIdx = best;
  }
  return tvStations[state.tvIdx];
}

// Driver's-eye cockpit: wheel with live display & shift lights, gloves, halo, mirrors
function buildCockpitRig() {
  const sceneR = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(74, 16 / 9, 0.01, 10);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x334155, 1.5);
  const key = new THREE.DirectionalLight(0xffffff, 1.4);
  key.position.set(0.4, 1, 0.3);
  sceneR.add(hemi, key, cam);
  const G = toonGradientMap;
  const team = new THREE.Color(PLAYER_TEAM_COLOR());
  const teamMat = new THREE.MeshToonMaterial({ color: team, gradientMap: G });
  const carbon = new THREE.MeshToonMaterial({ color: 0x1e293b, gradientMap: G });
  const rubber = new THREE.MeshToonMaterial({ color: 0x0b0d12, gradientMap: G });
  const pad = new THREE.MeshToonMaterial({ color: 0x111827, gradientMap: G });
  const root = new THREE.Group();
  cam.add(root);
  const add = (geo, mat, pos, rot, parent = root, outline = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(...pos);
    if (rot) m.rotation.set(...rot);
    parent.add(m);
    if (outline && !REAL) addOutlineShell(m, outline);
    return m;
  };
  const shell = new THREE.Group();
  root.add(shell);
  // Cockpit rim and chassis shoulders
  for (const sx of [-1, 1]) {
    add(new THREE.BoxGeometry(0.2, 0.16, 1.1), teamMat, [sx * 0.4, -0.38, -0.45], [0, sx * -0.12, sx * 0.18], shell, 1.03);
    add(new THREE.BoxGeometry(0.08, 0.1, 0.7), pad, [sx * 0.27, -0.27, -0.2], [0, 0, sx * 0.3], shell);
  }
  add(new THREE.BoxGeometry(0.62, 0.1, 0.2), teamMat, [0, -0.45, -0.78], [0.2, 0, 0], shell, 1.03);
  // Halo: centre pillar up the middle and the hoop over the driver's head
  const pillarBase = new THREE.Vector3(0, -0.3, -0.95), pillarTop = new THREE.Vector3(0, 0.25, -0.43);
  const pillar = add(new THREE.CylinderGeometry(0.022, 0.03, pillarBase.distanceTo(pillarTop), 8), carbon, [0, 0, 0], null, shell);
  pillar.position.copy(pillarBase).add(pillarTop).multiplyScalar(0.5);
  pillar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pillarTop.clone().sub(pillarBase).normalize());
  if (!REAL) addOutlineShell(pillar, 1.25);
  const hoop = add(new THREE.TorusGeometry(0.43, 0.026, 8, 28, Math.PI), carbon, [0, 0.27, 0], [-Math.PI / 2 + 0.06, 0, 0], shell);
  if (!REAL) addOutlineShell(hoop, 1.06);
  // Mirrors (live rear view)
  const mirrorRT = new THREE.WebGLRenderTarget(320, 120);
  mirrorRT.texture.colorSpace = THREE.SRGBColorSpace;
  const mirrorCam = new THREE.PerspectiveCamera(30, 320 / 120, 0.5, 900);
  const mirrorMats = [];
  const mirrors = new THREE.Group();
  root.add(mirrors);
  for (const sx of [-1, 1]) {
    add(new THREE.BoxGeometry(0.2, 0.085, 0.05), teamMat, [sx * 0.52, -0.12, -0.86], [0, sx * 0.25, 0], mirrors, 1.05);
    add(new THREE.BoxGeometry(0.16, 0.02, 0.02), carbon, [sx * 0.42, -0.16, -0.86], [0, 0, sx * -0.3], mirrors);
    const g = new THREE.PlaneGeometry(0.18, 0.066);
    const uv = g.attributes.uv;
    // Mirror image: left mirror shows the flipped left half of the rear camera view
    for (let i = 0; i < uv.count; i++) uv.setX(i, sx < 0 ? 1 - uv.getX(i) * 0.5 : 0.5 - uv.getX(i) * 0.5);
    const mm = new THREE.MeshBasicMaterial({ map: mirrorRT.texture });
    mirrorMats.push(mm);
    add(g, mm, [sx * 0.52, -0.12, -0.828], [0, sx * 0.25, 0], mirrors);
  }
  // Steering wheel: tilt -> spin -> parts
  const tilt = new THREE.Group();
  tilt.position.set(0, REAL ? -0.216 : -0.225, -0.42);
  tilt.rotation.x = -0.38;
  root.add(tilt);
  const spin = new THREE.Group();
  tilt.add(spin);
  const wheelShell = new THREE.Group();
  spin.add(wheelShell);
  add(new THREE.BoxGeometry(0.25, 0.12, 0.03), carbon, [0, 0, 0], null, spin, 1.04);
  add(new THREE.BoxGeometry(0.16, 0.03, 0.032), carbon, [0, 0.07, 0], null, spin);
  for (const sx of [-1, 1]) {
    add(new THREE.CapsuleGeometry(0.024, 0.11, 4, 8), rubber, [sx * 0.135, -0.005, 0], [0, 0, sx * -0.12], spin, 1.06);
    add(new THREE.BoxGeometry(0.05, 0.09, 0.006), carbon, [sx * 0.085, 0.0, -0.03], null, spin); // shift paddles
  }
  const dispCanvas = document.createElement('canvas');
  dispCanvas.width = 256; dispCanvas.height = 144;
  const dispTex = new THREE.CanvasTexture(dispCanvas);
  dispTex.colorSpace = THREE.SRGBColorSpace;
  const display = add(new THREE.PlaneGeometry(0.1, 0.056), new THREE.MeshBasicMaterial({ map: dispTex, toneMapped: false }), [0, 0.004, 0.0165], null, spin);
  const btnCols = [0xef4444, 0x22c55e, 0x3b82f6, 0xfacc15, 0xf8fafc, 0xa855f7];
  [[-0.072, 0.03], [-0.072, -0.012], [0.072, 0.03], [0.072, -0.012], [-0.06, -0.045], [0.06, -0.045]].forEach(([x, y], i) => {
    add(new THREE.CylinderGeometry(0.008, 0.008, 0.008, 10), new THREE.MeshToonMaterial({ color: btnCols[i], gradientMap: G }), [x, y, 0.018], [Math.PI / 2, 0, 0], spin);
  });
  for (const sx of [-1, 1]) add(new THREE.CylinderGeometry(0.012, 0.012, 0.012, 12), new THREE.MeshToonMaterial({ color: 0x94a3b8, gradientMap: G }), [sx * 0.03, -0.045, 0.018], [Math.PI / 2, 0, 0], spin);
  for (const child of [...spin.children]) {
    if (child !== wheelShell && child !== display) wheelShell.add(child);
  }
  const leds = [];
  for (let i = 0; i < 15; i++) {
    const m = add(new THREE.BoxGeometry(0.0075, 0.006, 0.004), new THREE.MeshBasicMaterial({ color: 0x1f2937 }), [(i - 7) * 0.0095, 0.077, 0.017], null, spin);
    leds.push(m);
  }
  // Gloves on the grips (spin with the wheel), forearms follow them
  const gloveMat = new THREE.MeshToonMaterial({ color: team, gradientMap: G });
  const suitMat = new THREE.MeshToonMaterial({ color: team.clone().multiplyScalar(0.75), gradientMap: G });
  const gloves = [];
  for (const sx of [-1, 1]) {
    const gl = add(new THREE.SphereGeometry(0.042, 10, 8), gloveMat, [sx * 0.14, 0.005, 0.012], null, spin, 1.06);
    gl.scale.set(0.95, 1.35, 0.85);
    add(new THREE.BoxGeometry(0.03, 0.012, 0.03), new THREE.MeshToonMaterial({ color: 0xf8fafc, gradientMap: G }), [sx * 0.012, 0.012, 0.03], null, gl);
    add(new THREE.CapsuleGeometry(0.012, 0.03, 3, 6), gloveMat, [-sx * 0.03, 0.02, 0.025], [0, 0, sx * 1.1], gl);
    const arm = add(new THREE.CylinderGeometry(0.038, 0.05, 1, 8), suitMat, [0, 0, 0], null, root, 1.05);
    gloves.push({ gl, arm, shoulder: new THREE.Vector3(sx * 0.3, -0.62, 0.1) });
  }
  if (REAL) {
    const weave = document.createElement('canvas');
    weave.width = weave.height = 64;
    const x = weave.getContext('2d');
    for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
      x.fillStyle = (i + j) % 4 < 2 ? '#696d73' : '#bbbfc4';
      x.fillRect(i * 8, j * 8, 8, 8);
    }
    carbon.map = new THREE.CanvasTexture(weave);
    carbon.map.wrapS = carbon.map.wrapT = THREE.RepeatWrapping;
    carbon.map.repeat.set(8, 4);
    carbon.userData.pbr = { metalness: .36, roughness: .34 };
    for (const { gl } of gloves) {
      for (let i = -1; i <= 1; i++) {
        add(new THREE.CapsuleGeometry(.004, .026, 3, 6), pad, [0, i * .012, .034], [0, 0, 1.57], gl);
      }
    }
    realConvert(sceneR);
  }
  rig = { scene: sceneR, cam, root, shell, mirrors, spin, wheelShell, display, leds, dispCanvas, dispTex, gloves, mirrorRT, mirrorCam, mirrorMats, hemi, key, teamMat, gloveMat, suitMat, frame: 0, dispT: 0 };
}

function fitDriverControls(entry) {
  rig.shell.visible = rig.mirrors.visible = !entry.glbRoot;
  rig.wheelShell.visible = !entry.dash;
  if (rig.dash) rig.spin.remove(rig.dash);
  rig.display.position.set(0, entry.dash ? .03 : .004, entry.dash ? .009 : .0165);
  for (const led of rig.leds) led.position.y = entry.dash ? .066 : .077;
  if (entry.dash) {
    rig.dash = entry.dash.clone();
    rig.dash.position.set(0, 0, 0);
    rig.dash.rotation.set(0, Math.PI, 0);
    rig.dash.visible = true;
    rig.spin.add(rig.dash);
  }
  // The two mirror faces may share a single primitive. Map each half
  // of the rear feed by car-local position, independent of the paint UVs.
  if (entry.mirrorGlass) {
    entry.group.updateMatrixWorld(true);
    const toCar = entry.group.matrixWorld.clone().invert();
    for (const face of entry.mirrorGlass) {
      const g = face.mesh.geometry;
      const pos = g.attributes.position;
      const local = toCar.clone().multiply(face.mesh.matrixWorld);
      const uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
      const v = new THREE.Vector3();
      const box = new THREE.Box3().setFromBufferAttribute(pos).applyMatrix4(local);
      const outer = Math.max(Math.abs(box.min.x), Math.abs(box.max.x));
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(local);
        const u = THREE.MathUtils.clamp((outer - Math.abs(v.x)) / .2, 0, 1);
        uv.setXY(i, v.x > 0 ? 1 - u * .5 : u * .5, (v.y - box.min.y) / (box.max.y - box.min.y || 1));
      }
      face.geometry = g.clone();
      face.geometry.setAttribute('uv', uv);
      face.baseGeometry = g;
    }
  }
  rig.entry = entry;
}

function PLAYER_TEAM_COLOR() {
  return (state.player && state.player.color) || '#FF8000';
}

const _rigA = new THREE.Vector3(), _rigB = new THREE.Vector3();
function updateCockpitRig(dt) {
  const on = state.camMode === 'cockpit' && !state.lookBack && state.player;
  if (!on) return;
  if (!rig) buildCockpitRig();
  const p = state.player;
  const col = new THREE.Color(PLAYER_TEAM_COLOR());
  rig.teamMat.color.copy(col); rig.gloveMat.color.copy(col); rig.suitMat.color.copy(col).multiplyScalar(0.75);
  const entry = carMeshes.get(p.id);
  if (rig.entry !== entry || rig.shell.visible === !!entry.glbRoot) fitDriverControls(entry);
  for (const face of entry.mirrorGlass || []) {
    face.mesh.geometry = face.geometry;
    face.mesh.material = rig.mirrorMats[0];
  }
  if (REAL) {
    rig.scene.environment = scene.environment;
    rig.scene.environmentIntensity = scene.environmentIntensity;
    rig.gloveMat.color.lerp(new THREE.Color(0x10131b), .80);
    rig.suitMat.color.setHex(0x171a21);
    rig.key.color.copy(sunLight.color);
  }
  rig.cam.fov = camera.fov; rig.cam.aspect = camera.aspect; rig.cam.updateProjectionMatrix();
  rig.cam.position.set(0, 0, 0); rig.cam.quaternion.identity();
  const lightK = { day: 1, sunset: 0.8, night: 0.42, storm: 0.55 }[state.theme] ?? 1;
  rig.hemi.intensity = 1.5 * lightK * (1 - 0.45 * dynLight.tunnel) + dynLight.flood * 0.4;
  rig.key.intensity = 1.4 * lightK * (1 - 0.7 * dynLight.tunnel);
  // Wheel turns ~2.4x the road-wheel angle, with a little column vibration at speed
  const target = -(p.steerAngle || 0) * 2.4;
  rig.spin.rotation.z += (target - rig.spin.rotation.z) * Math.min(1, dt * 18);
  rig.root.position.y = Math.sin(performance.now() * 0.09) * 0.0012 * Math.min(1, p.speed / 60);
  for (const g of rig.gloves) {
    g.gl.getWorldPosition(_rigA);
    rig.cam.worldToLocal(_rigA);
    _rigB.copy(g.shoulder);
    const len = _rigA.distanceTo(_rigB);
    g.arm.scale.set(1, len, 1);
    g.arm.position.copy(_rigA).add(_rigB).multiplyScalar(0.5);
    g.arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), _rigA.clone().sub(_rigB).normalize());
  }
  // Shift lights: 5 green, 5 red, 5 blue
  const lit = Math.round(Math.max(0, Math.min(15, ((p.rpm - 8600) / 3300) * 15)));
  const flash = lit >= 15 && Math.floor(performance.now() / 70) % 2 === 0;
  rig.leds.forEach((m, i) => {
    const c = i < 5 ? 0x22c55e : i < 10 ? 0xef4444 : 0x3b82f6;
    m.material.color.setHex(flash ? 0x3b82f6 : i < lit ? c : 0x1f2937);
  });
  rig.dispT -= dt;
  if (rig.dispT <= 0) {
    rig.dispT = 0.1;
    const x = rig.dispCanvas.getContext('2d');
    x.fillStyle = '#05070b'; x.fillRect(0, 0, 256, 144);
    x.fillStyle = p.drs ? '#22c55e' : '#1f2937'; x.fillRect(8, 8, 60, 22);
    x.fillStyle = p.drs ? '#05070b' : '#64748b'; x.font = '700 16px "Chakra Petch", sans-serif'; x.textAlign = 'center'; x.fillText('DRS', 38, 25);
    x.fillStyle = '#f8fafc'; x.font = '800 78px "Chakra Petch", sans-serif'; x.fillText(String(p.gear || 'N'), 128, 98);
    x.font = '700 30px "Chakra Petch", sans-serif'; x.textAlign = 'left';
    x.fillText(String(Math.round(Math.abs(p.speed) * 3.6)), 10, 80);
    x.font = '600 13px "Chakra Petch", sans-serif'; x.fillStyle = '#94a3b8'; x.fillText('KM/H', 12, 98);
    x.textAlign = 'right'; x.fillStyle = '#facc15'; x.font = '700 22px "Chakra Petch", sans-serif';
    x.fillText(`P${p.pos || '-'}`, 246, 80);
    x.font = '600 13px "Chakra Petch", sans-serif'; x.fillStyle = '#94a3b8'; x.fillText(`LAP ${p.lap || 1}`, 246, 98);
    const ers = Math.max(0, Math.min(1, (p.ers ?? 100) / 100));
    x.fillStyle = '#1f2937'; x.fillRect(10, 118, 236, 14);
    x.fillStyle = '#facc15'; x.fillRect(10, 118, 236 * ers, 14);
    rig.dispTex.needsUpdate = true;
  }
  // Live mirrors: render the rear view every other frame
  rig.frame++;
  if (rig.frame % 2 === 1) {
    _camV.set(0, .95, -2.6);
    entry.group.localToWorld(_camV);
    rig.mirrorCam.position.copy(_camV);
    rig.mirrorCam.quaternion.copy(entry.group.quaternion);
    _camQ.setFromEuler(_camE.set(-0.07, 0, 0, 'YXZ'));
    rig.mirrorCam.quaternion.multiply(_camQ);
    renderer.setRenderTarget(rig.mirrorRT);
    entry.group.visible = false;
    renderer.render(scene, rig.mirrorCam);
    entry.group.visible = true;
    renderer.setRenderTarget(null);
  }
}

function renderCockpitRig() {
  if (!rig || state.camMode !== 'cockpit' || state.lookBack) return;
  renderer.autoClear = false;
  renderer.clearDepth();
  renderer.render(rig.scene, rig.cam);
  renderer.autoClear = true;
}

function updateCamera(dt) {
  const p = state.player;
  if (!p) return;
  const py = p.y || 0;
  const fx = Math.sin(p.heading);
  const fz = Math.cos(p.heading);

  if (dbgCam) {
    // Debug-only fixed camera in the player car's frame: [right, up, forward]
    const rx = Math.cos(p.heading), rz = -Math.sin(p.heading);
    const at = (v) => dbgCam.abs ? new THREE.Vector3(v[0], v[1], v[2]) : new THREE.Vector3(p.wx + rx * v[0] + fx * v[2], py + v[1], p.wz + rz * v[0] + fz * v[2]);
    camera.position.copy(at(dbgCam.pos));
    camera.lookAt(at(dbgCam.look));
    return;
  }
  state.cameraShake = Math.max(0, state.cameraShake - dt * 1.4);
  const tS = performance.now() / 1000;
  const sx = (Math.sin(tS * 37) + Math.sin(tS * 23.7)) * 0.25 * state.cameraShake * 1.1;
  const sy = (Math.sin(tS * 41.3) + Math.sin(tS * 29.1)) * 0.25 * state.cameraShake * 0.7;

  // Dynamic speed FOV punch
  // Portrait phones see much less horizontally, so widen the vertical FOV to compensate
  const portrait = camera.aspect < 1 ? Math.min(1.45, 1 + (1 - camera.aspect) * 0.75) : 1;
  const mode = state.lookBack && state.camMode !== 'photo' ? 'rear' : state.camMode;
  camera.near = mode === 'cockpit' ? .045 : .3;
  const fixedFov = { onboard: 62, cockpit: 74, wing: 68, rear: 58 }[mode];
  let targetFov = (fixedFov || (48 + (p.speed / 105) * 9 + (p.drs ? 5 : 0))) * portrait;
  if (mode === 'tv') targetFov = state.tvFov || 30;
  camera.fov += (targetFov - camera.fov) * Math.min(1, dt * (mode === 'tv' ? 3 : 6));
  camera.updateProjectionMatrix();
  setCockpitHidden(mode === 'cockpit');

  if (mode === 'photo') {
    if (photoControls) photoControls.update();
    if (skyDomeMesh) skyDomeMesh.position.copy(camera.position);
    if (horizonGroup) horizonGroup.position.set(camera.position.x, 0, camera.position.z);
    return;
  }
  if (PITL.ok && p.pit && p.pit.stage === 'stopped' && mode !== 'cockpit' && mode !== 'heli' && mode !== 'photo') {
    // Broadcast pit-box camera while the crew works on the car
    const cp = pitWorld(p.pit.sb + 8.5, PITL.laneD - 1), lk = pitWorld(p.pit.sb - 0.4, PITL.boxD);
    camSmoothPos.lerp(_camV.set(cp.x, cp.y + 3.4, cp.z), Math.min(1, dt * 3));
    camSmoothLook.lerp(_camV.set(lk.x, lk.y + 0.5, lk.z), Math.min(1, dt * 4));
    camera.position.copy(camSmoothPos);
    camera.lookAt(camSmoothLook);
    if (skyDomeMesh) skyDomeMesh.position.copy(camera.position);
    if (horizonGroup) horizonGroup.position.set(camera.position.x, 0, camera.position.z);
    sunLight.target.position.set(p.wx, py, p.wz);
    sunLight.position.set(p.wx + state.sunOffset.x, py + state.sunOffset.y, p.wz + state.sunOffset.z);
    return;
  }
  if (CAR_MOUNTS[mode]) {
    // Rigidly mounted on the car, so the view pitches and rolls with the chassis like a real onboard
    const entry = carMeshes.get(p.id);
    entry.group.updateMatrixWorld();
    const m = entry.glbRoot && mode === 'cockpit'
      ? { pos: [0, .835, (entry.dash?.position.z || .4) - .31], pitch: -.055, yaw: Math.PI }
      : entry.glbRoot && mode === 'rear'
        ? { pos: [0, 1.38, -.62], pitch: -.085, yaw: 0 } : CAR_MOUNTS[mode];
    // Driver's head is pushed around by g-forces: sideways in corners, forwards under braking
    const gk = mode === 'cockpit' ? 1 : 0.4;
    state.headLat = (state.headLat || 0) + ((-(p.latG || 0) * 0.016 * gk) - (state.headLat || 0)) * Math.min(1, dt * 9);
    state.headLon = (state.headLon || 0) + (((p.lonG || 0) * -0.018 * gk) - (state.headLon || 0)) * Math.min(1, dt * 9);
    const buzz = Math.sin(performance.now() * 0.06) * 0.0035 * Math.max(0, (Math.abs(p.speed) - 50) / 40);
    _camV.set(m.pos[0] + state.headLat + sx * 0.04, m.pos[1] + sy * 0.04 + buzz, m.pos[2] - state.headLon);
    entry.group.localToWorld(_camV);
    camera.position.copy(_camV);
    camera.quaternion.copy(entry.group.quaternion);
    _camQ.setFromEuler(_camE.set(m.pitch + (state.headLon || 0) * 1.2, m.yaw + (mode === 'cockpit' ? (p.steerAngle || 0) * 0.12 : 0), (state.headLat || 0) * -1.5, 'YXZ'));
    camera.quaternion.multiply(_camQ);
    camSmoothPos.copy(camera.position);
    _camV.set(0, 0, -20).applyQuaternion(camera.quaternion).add(camera.position);
    camSmoothLook.copy(_camV);
    if (skyDomeMesh) skyDomeMesh.position.copy(camera.position);
    if (horizonGroup) horizonGroup.position.set(camera.position.x, 0, camera.position.z);
    sunLight.target.position.set(p.wx, py, p.wz);
    sunLight.position.set(p.wx + state.sunOffset.x, py + state.sunOffset.y, p.wz + state.sunOffset.z);
    return;
  }

  if (mode === 'tv') {
    const st = pickTvStation(p);
    if (st) {
      const d = Math.hypot(st.x - p.wx, st.y - py, st.z - p.wz);
      // Operator zooms to keep the car a constant size in frame
      state.tvFov = Math.max(9, Math.min(55, (2 * Math.atan(9 / Math.max(1, d)) * 180) / Math.PI));
      camSmoothPos.set(st.x, st.y, st.z);
      _camV.set(p.wx + fx * 3, py + 0.8, p.wz + fz * 3);
      if (state.tvCut) { camSmoothLook.copy(_camV); camera.fov = state.tvFov; state.tvCut = false; }
      else camSmoothLook.lerp(_camV, Math.min(1, dt * 9));
    }
  } else if (mode === 'chase') {
    // Camera yaw rides a spring towards the car's direction of travel, so slides and oversteer are visible
    const beta = p.phys && Math.abs(p.speed) > 4 ? Math.atan2(p.phys.v, Math.abs(p.speed)) : 0;
    const travel = p.heading - beta * 0.75;
    if (state.camYaw == null || state.camCut) { state.camYaw = travel; state.camYawV = 0; state.camCut = false; }
    let dy = travel - state.camYaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    state.camYawV += (dy * 70 - state.camYawV * 15) * dt;
    state.camYaw += state.camYawV * dt;
    const cfx = Math.sin(state.camYaw), cfz = Math.cos(state.camYaw);
    const lonG = p.lonG || 0, latG = p.latG || 0;
    const cd = (state.chaseDist || (REAL ? 7.45 : 14.5)) + Math.max(-0.5, Math.min(0.9, lonG * 0.24)) + Math.min(1.2, Math.abs(p.speed) / 90);
    const ch = (state.chaseHeight || (REAL ? 2.57 : 5.8)) + Math.max(-0.27, Math.min(0.33, -lonG * 0.10));
    const side = Math.max(-0.9, Math.min(0.9, latG * 0.18));
    const highSpeed = Math.max(0, (Math.abs(p.speed) - 60) / 35);
    const hum = Math.sin(performance.now() * 0.047) * 0.02 * highSpeed;
    const desiredPos = new THREE.Vector3(p.wx - cfx * cd + cfz * side + sx, py + ch + sy + hum, p.wz - cfz * cd - cfx * side);
    // Keep the chase cam inside the barriers through hairpins
    // (walls sit at halfW + 5.7, pulled in on the inside of tight corners by safeOffset)
    for (const frac of p.pit ? [] : [1, 0.5]) {
      const back = sampleTrack(p.u - (cd * frac) / state.trackLen);
      const lat = (desiredPos.x - back.x) * back.nx + (desiredPos.z - back.z) * back.nz;
      const wall = Math.abs(safeOffset(back, Math.sign(lat || 1) * (TRACK_HALF_W + 5.7)));
      const limit = Math.min(TRACK_HALF_W + 3.2, wall - 1.6);
      if (Math.abs(lat) > limit) {
        const fix = lat - Math.sign(lat) * limit;
        desiredPos.x -= back.nx * fix;
        desiredPos.z -= back.nz * fix;
        desiredPos.y += Math.min(3, Math.abs(fix) * 0.35);
      }
    }
    const reach = REAL ? 10 : 14;
    const desiredLook = new THREE.Vector3(p.wx + fx * reach, py + (REAL ? .85 : 1.3), p.wz + fz * reach);
    camSmoothPos.lerp(desiredPos, Math.min(1, dt * (REAL ? 22 : 14)));
    camSmoothLook.lerp(desiredLook, Math.min(1, dt * 16));
  } else {
    const hh = state.heliHeight || 54;
    const desiredPos = new THREE.Vector3(p.wx - fx * hh * 0.45, py + hh, p.wz - fz * hh * 0.45);
    const desiredLook = new THREE.Vector3(p.wx + fx * 10, py, p.wz + fz * 10);
    camSmoothPos.lerp(desiredPos, Math.min(1, dt * 6));
    camSmoothLook.lerp(desiredLook, Math.min(1, dt * 8));
  }
  camera.position.copy(camSmoothPos);
  camera.lookAt(camSmoothLook);
  if (skyDomeMesh) skyDomeMesh.position.copy(camera.position);
  if (horizonGroup) horizonGroup.position.set(camera.position.x, 0, camera.position.z);
  // Keep crisp shadows centred on the player wherever they are on the map
  sunLight.target.position.set(p.wx, py, p.wz);
  sunLight.position.set(p.wx + state.sunOffset.x, py + state.sunOffset.y, p.wz + state.sunOffset.z);
}

/* ===================== M5: CAREER, SEASON, UPGRADES & GHOSTS ===================== */
const SEASON_ROUNDS = ['suzuka', 'monaco', 'monza', 'lusail']; // real calendar order
const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
const UPGRADES = {
  aero: { name: 'AERO', what: 'More downforce in corners' },
  engine: { name: 'ENGINE & ERS', what: 'More power, faster ERS recharge' },
  brakes: { name: 'BRAKES', what: 'Stronger braking' },
  tyres: { name: 'TYRES', what: 'More grip, slower wear' }
};
const UPG_MAX = 5;
const upgCost = (lvl) => 120 + lvl * 90;
const CAREER_KEY = 'apexCareer';
const career = (() => {
  const base = { credits: 150, up: { aero: 0, engine: 0, brakes: 0, tyres: 0 }, season: null, ghost: true };
  try { return Object.assign(base, JSON.parse(localStorage.getItem(CAREER_KEY) || '{}')); } catch (e) { return base; }
})();
function saveCareer() {
  try { localStorage.setItem(CAREER_KEY, JSON.stringify(career)); } catch (e) { /* private mode */ }
}
// Physics multipliers from purchased upgrades (player car only)
function upFx() {
  const u = career.up;
  return {
    aero: 1 + 0.045 * u.aero,
    power: 1 + 0.02 * u.engine,
    ers: 1 + 0.12 * u.engine,
    brake: 1 + 0.06 * u.brakes,
    grip: 1 + 0.008 * u.tyres,
    wear: 1 - 0.09 * u.tyres
  };
}

function newSeason() {
  career.season = { round: 0, pts: {}, results: [] };
  saveCareer();
}
function seasonStandings() {
  const ss = career.season;
  const rows = new Map();
  const add = (code, color) => { if (!rows.has(code)) rows.set(code, { code, color, pts: (ss && ss.pts[code]) || 0 }); };
  add('YOU', state.playerTeam.color);
  for (const c of state.cars) add(c.code, c.color);
  if (ss) for (const code of Object.keys(ss.pts)) add(code, '#888888');
  return [...rows.values()].sort((a, b) => b.pts - a.pts || (a.code === 'YOU' ? -1 : b.code === 'YOU' ? 1 : 0));
}

function renderMenuCareer() {
  $('menuCredits').textContent = `${career.credits} CR`;
  // Season tab
  const ss = career.season;
  const rnd = ss ? ss.round : 0;
  const done = ss && rnd >= SEASON_ROUNDS.length;
  $('seasonStatus').textContent = !ss ? 'NO SEASON STARTED' : done ? 'SEASON COMPLETE' : `ROUND ${rnd + 1} / ${SEASON_ROUNDS.length} · ${CIRCUITS[SEASON_ROUNDS[rnd]].gp}`;
  $('seasonCal').innerHTML = SEASON_ROUNDS.map((slug, i) => {
    const r = ss && ss.results[i];
    const cls = r ? 'done' : (ss && i === rnd) || (!ss && i === 0) ? 'next' : '';
    return `<div class="cal-item ${cls}"><strong>R${i + 1} ${CIRCUITS[slug].name}</strong><span>${r ? `P${r.pos} · +${r.pts} PTS` : i === rnd ? 'NEXT' : '—'}</span></div>`;
  }).join('');
  $('standingsList').innerHTML = seasonStandings().map((r, i) =>
    `<div class="st-row ${r.code === 'YOU' ? 'you' : ''}"><span>${i + 1}</span><span class="st-bar" style="background:${r.color}"></span><span>${r.code === 'YOU' ? 'YOU · ' + state.playerTeam.name : r.code}</span><span class="st-pts">${r.pts}</span></div>`).join('');
  const btn = $('btnStartSeason');
  btn.textContent = !ss || done ? 'START SEASON' : `SEASON R${rnd + 1}`;
  // Garage tab
  $('garageGrid').innerHTML = Object.entries(UPGRADES).map(([k, u]) => {
    const lvl = career.up[k];
    const cost = upgCost(lvl);
    const maxed = lvl >= UPG_MAX;
    return `<div class="upg-card"><div class="upg-top"><strong>${u.name}</strong><span>LV ${lvl}/${UPG_MAX}</span></div>
      <div class="upg-pips">${Array.from({ length: UPG_MAX }, (_, i) => `<i class="${i < lvl ? 'on' : ''}"></i>`).join('')}</div>
      <span style="font-size:10px;color:var(--ink-2)">${u.what}</span>
      <button class="upg-btn" data-upg="${k}" ${maxed || career.credits < cost ? 'disabled' : ''}>${maxed ? 'MAXED' : `UPGRADE · ${cost} CR`}</button></div>`;
  }).join('');
  $('ghostList').innerHTML = Object.keys(CIRCUITS).map((slug) => {
    const g = loadGhost(slug);
    const share = g ? ` <button class="mode-opt ghost-share" data-share="${slug}" style="padding:2px 6px;font-size:10px;margin-left:4px">SHARE</button>` : '';
    return `<div class="ghost-item">${CIRCUITS[slug].name}<span>${g ? formatTime(g.t) : '--:--.---'}${share}</span></div>`;
  }).join('');
  $('btnGhostToggle').textContent = career.ghost ? 'GHOST ON' : 'GHOST OFF';
  $('btnGhostToggle').classList.toggle('active', career.ghost);
}

function buyUpgrade(k) {
  const lvl = career.up[k];
  const cost = upgCost(lvl);
  if (lvl >= UPG_MAX || career.credits < cost) return;
  career.credits -= cost;
  career.up[k] = lvl + 1;
  saveCareer();
  playBeep(990, 0.12, 0.12);
  renderMenuCareer();
}

async function startSeasonRound() {
  if (!career.season || career.season.round >= SEASON_ROUNDS.length) newSeason();
  const slug = SEASON_ROUNDS[career.season.round];
  state.seasonRace = true;
  if (state.circuit !== slug) await loadCircuit(slug);
  startCountdown(true);
}

// Award points, credits and season progress once the chequered flag falls
function settleRace() {
  const order = [...state.cars].sort((a, b) => a.pos - b.pos);
  const pos = state.player.pos;
  const pb = state.ghostNewPb;
  let pts = 0;
  const lines = [];
  if (state.seasonRace && career.season) {
    const ss = career.season;
    order.forEach((c, i) => { if (i < POINTS.length) ss.pts[c.code] = (ss.pts[c.code] || 0) + POINTS[i]; });
    pts = pos <= POINTS.length ? POINTS[pos - 1] : 0;
    ss.results[ss.round] = { pos, pts, circuit: state.circuit };
    ss.round++;
    lines.push(`<span>SEASON · <strong>+${pts} PTS</strong></span>`);
  }
  const credits = 40 + Math.max(0, 23 - pos) * 9 + pts * 4 + (pb ? 30 : 0) + Math.max(0, state.gridPos - pos) * 6;
  career.credits += credits;
  saveCareer();
  lines.push(`<span>EARNED · <strong>+${credits} CR</strong></span>`);
  if (pb) lines.push(`<span><strong>NEW PERSONAL BEST</strong></span>`);
  $('finishRewards').innerHTML = lines.join('');
  $('finishRewards').classList.remove('hidden');

  const ss = career.season;
  const inSeason = state.seasonRace && ss;
  $('btnNextRound').classList.toggle('hidden', !inSeason);
  $('btnPlayAgain').classList.toggle('hidden', !!inSeason);
  if (inSeason) {
    const done = ss.round >= SEASON_ROUNDS.length;
    const table = seasonStandings();
    const champPos = table.findIndex((r) => r.code === 'YOU') + 1;
    if (done) {
      $('btnNextRound').textContent = 'SEASON STANDINGS';
      $('finishRewards').insertAdjacentHTML('beforeend', `<span style="width:100%">${champPos === 1 ? '<strong>WORLD CHAMPION!</strong>' : `CHAMPIONSHIP · <strong>P${champPos}</strong>`} · ${table[0].code === 'YOU' ? '' : 'Champion: ' + table[0].code + ' · '}${table.find((r) => r.code === 'YOU').pts} PTS</span>`);
    } else {
      $('btnNextRound').textContent = `NEXT · ${CIRCUITS[SEASON_ROUNDS[ss.round]].name}`;
      $('finishRewards').insertAdjacentHTML('beforeend', `<span style="width:100%">CHAMPIONSHIP · <strong>P${champPos}</strong> · ${table.find((r) => r.code === 'YOU').pts} PTS · LEADER ${table[0].code} ${table[0].pts}</span>`);
    }
  }
}

/* Ghost laps: record the player every 0.1 s, keep the best lap per circuit, replay it as a translucent car */
const GHOST_DT = 0.1;
const ghost = { rec: [], nextT: 0, best: null, mesh: null, circuit: null };
function encodeGhostUrl(slug) {
  const g = loadGhost(slug);
  if (!g || !g.s || !g.s.length) return null;
  const step = Math.max(1, Math.floor(g.s.length / 40));
  const pts = [];
  for (let i = 0; i < g.s.length; i += step) {
    const r = g.s[i];
    pts.push([+r[0].toFixed(2), +r[1].toFixed(4), +r[2].toFixed(1), +r[3].toFixed(1), +r[4].toFixed(2)]);
  }
  const b64 = btoa(JSON.stringify({ c: slug, t: +g.t.toFixed(3), s: pts })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const u = new URL(location.href);
  u.searchParams.set('circuit', slug);
  u.searchParams.set('ghost', b64);
  return u.toString();
}
function loadSharedGhostFromUrl() {
  try {
    const raw = new URLSearchParams(location.search).get('ghost');
    if (!raw) return null;
    const b64 = raw.replace(/-/g, '+').replace(/_/g, '/');
    const obj = JSON.parse(atob(b64));
    if (obj && obj.c && obj.t && Array.isArray(obj.s) && obj.s.length > 2) return obj;
  } catch (e) {}
  return null;
}
const SHARED_GHOST = loadSharedGhostFromUrl();
function loadGhost(slug) {
  if (SHARED_GHOST && SHARED_GHOST.c === slug) return SHARED_GHOST;
  try { return JSON.parse(localStorage.getItem('apexGhost_' + slug) || 'null'); } catch (e) { return null; }
}
function ghostReset() {
  ghost.rec = [];
  ghost.nextT = 0;
  ghost.best = loadGhost(state.circuit);
  state.ghostNewPb = false;
  if (!ghost.mesh) {
    const g = { id: 'GHOST', color: '#7dd3fc', compound: 'S', isPlayer: false };
    createF1CarMesh(g);
    const entry = carMeshes.get('GHOST');
    carMeshes.delete('GHOST');
    const mat = new THREE.MeshBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.28, depthWrite: false });
    const hulls = new Set();
    entry.group.traverse((o) => { if (outlineMeshes.includes(o)) hulls.add(o); });
    outlineMeshes = outlineMeshes.filter((o) => !hulls.has(o));
    entry.group.traverse((o) => {
      if (hulls.has(o)) o.visible = false;
      else if (o.isMesh || o.isSprite) { o.material = mat; o.castShadow = false; o.receiveShadow = false; }
    });
    ghost.mesh = entry.group;
  }
  if (ghost.mesh.parent !== scene) scene.add(ghost.mesh);
  ghost.mesh.visible = false;
}
function lapProgress(p, lapT) {
  // Lap 1 starts behind the line, so the first metres read as a little below zero
  return p.u > 0.8 && lapT < 15 ? p.u - 1 : p.u;
}
function ghostRecord(p) {
  const lapT = state.raceTime - state.lapStartTime;
  if (lapT < ghost.nextT) return;
  ghost.nextT += GHOST_DT * Math.max(1, Math.ceil((lapT - ghost.nextT) / GHOST_DT + 1e-6));
  ghost.rec.push([+lapT.toFixed(2), +lapProgress(p, lapT).toFixed(5), +p.wx.toFixed(2), +(p.y || 0).toFixed(2), +p.wz.toFixed(2), +p.heading.toFixed(3)]);
}
function ghostLapDone(lapTime) {
  const best = ghost.best;
  if (ghost.rec.length > 20 && (!best || lapTime < best.t)) {
    ghost.best = { t: lapTime, s: ghost.rec };
    state.ghostNewPb = true;
    try { localStorage.setItem('apexGhost_' + state.circuit, JSON.stringify(ghost.best)); } catch (e) { /* quota */ }
    if (best) showBanner(`NEW PERSONAL BEST ${formatTime(lapTime)}`, 1800);
  }
  ghost.rec = [];
  ghost.nextT = 0;
}
function ghostUpdate() {
  const p = state.player;
  const g = ghost.best;
  const show = career.ghost && g && g.s && state.phase === 'racing' && !(state.pit && state.pit.stage);
  if (ghost.mesh) ghost.mesh.visible = false;
  $('hudDeltaBlock').classList.toggle('hidden', !show);
  if (!show) return;
  const s = g.s;
  const lapT = state.raceTime - state.lapStartTime;
  let k = 0, kh = s.length - 1;
  while (kh - k > 1) { const m = (k + kh) >> 1; if (s[m][0] <= lapT) k = m; else kh = m; }
  if (lapT <= s[s.length - 1][0] && ghost.mesh) {
    const a = s[k], b = s[Math.min(s.length - 1, k + 1)];
    const f = b[0] > a[0] ? Math.max(0, Math.min(1, (lapT - a[0]) / (b[0] - a[0]))) : 0;
    let dh = b[5] - a[5];
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    ghost.mesh.position.set(a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f + 0.04, a[4] + (b[4] - a[4]) * f);
    ghost.mesh.rotation.y = a[5] + dh * f;
    // Fade out when it overlaps your own car
    const dist = Math.hypot(ghost.mesh.position.x - p.wx, ghost.mesh.position.z - p.wz);
    ghost.mesh.visible = dist > 3.2;
  }
  // Live delta: time the ghost took to reach the same point on the lap
  const prog = lapProgress(p, lapT);
  let lo = 0, hi = s.length - 1;
  if (prog <= s[0][1]) { $('hudDelta').textContent = '+0.000'; return; }
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (s[m][1] < prog) lo = m; else hi = m; }
  const span = s[hi][1] - s[lo][1];
  const gt = s[lo][0] + (span > 0 ? (prog - s[lo][1]) / span : 0) * (s[hi][0] - s[lo][0]);
  const d = lapT - gt;
  const el = $('hudDelta');
  el.textContent = (d >= 0 ? '+' : '−') + Math.abs(d).toFixed(3);
  el.className = 'delta-val ' + (d < 0 ? 'ahead' : 'behind');
}

function finishQualifying(lapTime) {
  state.phase = 'finished';
  const poleMap = { monaco: 71.0, monza: 79.0, lusail: 82.0, suzuka: 87.5 };
  const pole = poleMap[state.circuit] || 82.0;
  const diff = lapTime - pole;
  const rank = Math.max(1, Math.min(22, Math.round(1 + Math.max(0, diff) * 1.45)));
  state.gridSlot = rank - 1;
  state.quali = false;
  showBanner(`QUALIFIED P${rank} · ${formatTime(lapTime)}`, 2800);
  sayRadio(`P${rank} on the grid with a ${formatTime(lapTime)}! Getting ready for the Grand Prix start.`, { prio: 2, dur: 4 });
  playBeep(880, 0.16, 0.14);
  setTimeout(() => { if (state.phase === 'finished') startCountdown(false); }, 2400);
}

function finishRace() {
  state.phase = 'finished';
  renderHud();
  const pen = state.penaltySec || 0;
  $('finPos').textContent = `P${state.player.pos}`;
  $('finTotal').textContent = formatTime(state.raceTime + pen) + (pen ? ` (+${pen}s)` : '');
  $('finBest').textContent = state.bestLap ? formatTime(state.bestLap) : formatTime(state.raceTime / TOTAL_LAPS);
  $('finTop').textContent = `${state.topSpeed} KM/H`;
  buildFinishBanter();
  settleRace();
  radio.queue = [];
  radio.cur = null;
  radio.choice = null;
  $('radioCard').classList.add('hidden');
  $('finishModal').classList.remove('hidden');
  playBeep(880, 0.25, 0.18);
}

/* ===================== 8. HUD, MINIMAP & PROJECTED RIVAL TAGS ===================== */
// Broadcast rule: nothing is drawn over the road (no floating tags, arrows or speed lines)
function drawOverlayLabels() {
  const w = overlayCanvas.clientWidth;
  const h = overlayCanvas.clientHeight;
  if (w && h) overlayCtx.clearRect(0, 0, w, h);
}

function drawMinimap() {
  const w = minimapCanvas.width;
  const h = minimapCanvas.height;
  minimapCtx.clearRect(0, 0, w, h);
  const b = state.minimapBounds;
  if (!b) return;

  const pad = 12;
  const scale = Math.min((w - pad * 2) / (b.bx1 - b.bx0), (h - pad * 2) / (b.bz1 - b.bz0));
  const ox = (w - (b.bx1 - b.bx0) * scale) / 2 - b.bx0 * scale;
  const oy = (h - (b.bz1 - b.bz0) * scale) / 2 - b.bz0 * scale;

  minimapCtx.beginPath();
  state.trackPts.forEach((p, idx) => {
    const x = p.x * scale + ox;
    const y = p.z * scale + oy;
    if (idx === 0) minimapCtx.moveTo(x, y);
    else minimapCtx.lineTo(x, y);
  });
  minimapCtx.closePath();
  minimapCtx.strokeStyle = (state.theme === 'day' || state.theme === 'sunset') ? 'rgba(11,15,25,0.25)' : 'rgba(255,255,255,0.25)';
  minimapCtx.lineWidth = 4;
  minimapCtx.stroke();

  for (const c of state.cars) {
    const x = c.wx * scale + ox;
    const y = c.wz * scale + oy;
    minimapCtx.fillStyle = c.isPlayer ? '#e10600' : c.color;
    minimapCtx.beginPath();
    minimapCtx.arc(x, y, c.isPlayer ? 4.5 : 2.2, 0, Math.PI * 2);
    minimapCtx.fill();
    if (c.isPlayer) {
      minimapCtx.strokeStyle = '#ffffff';
      minimapCtx.lineWidth = 1.5;
      minimapCtx.stroke();
    }
  }
}

function renderHud() {
  const p = state.player;
  if (!p) return;

  $('hudPos').textContent = `P${p.pos}`;
  $('hudLap').textContent = Math.min(TOTAL_LAPS, p.lap);
  $('hudTime').textContent = formatTime(state.raceTime);

  const kmh = Math.round(Math.abs(p.speed) * 3.6);
  $('hudSpeed').textContent = kmh;
  $('hudGear').textContent = p.gear;
  const gx = Math.max(-1, Math.min(1, (p.latG || 0) / 5)), gy = Math.max(-1, Math.min(1, -(p.lonG || 0) / 5));
  $('hudGDot').style.transform = `translate(${(gx * 17).toFixed(1)}px, ${(-gy * 17).toFixed(1)}px)`;
  $('hudG').textContent = Math.hypot(p.latG || 0, p.lonG || 0).toFixed(1) + 'G';

  // RPM shift LEDs
  const leds = $('rpmLeds').children;
  const lit = Math.round(Math.max(0, Math.min(12, ((p.rpm - 8600) / 3300) * 12)));
  for (let i = 0; i < 12; i++) {
    leds[i].className = i < lit ? (i < 5 ? 'g' : i < 9 ? 'r' : 'p') : '';
  }

  const ty = Math.round(p.tyre ?? 100);
  const tf = $('hudTyreFill');
  tf.style.width = `${ty}%`;
  tf.style.backgroundColor = ty > 60 ? '#22c55e' : ty > 35 ? '#facc15' : '#ef4444';
  $('hudTyrePct').textContent = `${ty}%`;
  const ring = $('hudTyreRing');
  ring.textContent = p.compound;
  ring.className = `tyre-ring ${({ S: 'soft', M: 'med', H: 'hard', I: 'inter' })[p.compound] || 'soft'}`;
  if (state.pit) $('hudStrat').textContent = state.pit.stage === 'called' ? 'BOX LAP' : 'PIT LANE';
  else $('hudStrat').textContent = STRAT[state.strategy].label;
  $('hudErsFill').style.width = `${Math.round(p.ers)}%`;
  $('hudErsPct').textContent = `${Math.round(p.ers)}%`;
  const drsEl = $('hudDrs');
  drsEl.classList.toggle('active', p.drs || p.slipstream);
  drsEl.textContent = p.drs ? 'DRS OPEN' : p.slipstream ? 'SLIPSTREAM' : (state.theme === 'storm' ? 'WET / ERS' : 'DRS / ERS');

  // Compact 5-car live leaderboard around player
  const sorted = [...state.cars].sort((a, b) => a.pos - b.pos);
  const start = Math.max(0, Math.min(sorted.length - 5, p.pos - 3));
  const slice = sorted.slice(start, start + 5);
  $('miniTower').innerHTML = slice.map((c) => {
    const gap = c.pos === 1 ? 'LDR' : `+${gapSeconds(sorted[0], c).toFixed(1)}s`;
    return `<div class="mt-row ${c.isPlayer ? 'is-player' : ''}">
      <span class="mt-pos">${c.pos}</span>
      <span class="mt-bar" style="background:${c.color}"></span>
      <span class="mt-code">${c.code}</span>
      <span class="mt-gap">${gap}</span>
    </div>`;
  }).join('');

  drawMinimap();
}

function formatTime(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60).toString().padStart(2, '0');
  const ms = Math.floor((sec % 1) * 1000).toString().padStart(3, '0');
  return `${m}:${s}.${ms}`;
}

/* ===================== 9. INPUT & EVENTS ===================== */
function resetCarToTrack() {
  const p = state.player;
  if (!p || state.phase !== 'racing') return;
  const n = findNearestTrackPoint(p.wx, p.wz, p.hintIdx);
  p.wx = n.pt.x;
  p.wz = n.pt.z;
  p.heading = Math.atan2(n.pt.tx, n.pt.tz);
  p.speed = 18;
  state.camYaw = null;
  if (p.phys) { p.phys.v = 0; p.phys.r = 0; p.phys.gear = 2; }
  showBanner('TRACK RESET', 900);
}

function bindEvents() {
  window.addEventListener('resize', resizeAll);

  const keyMap = {
    KeyW: 'gas', ArrowUp: 'gas',
    KeyS: 'brake', ArrowDown: 'brake',
    KeyA: 'left', ArrowLeft: 'left',
    KeyD: 'right', ArrowRight: 'right',
    Space: 'boost', ShiftLeft: 'boost', ShiftRight: 'boost'
  };

  window.addEventListener('keydown', (e) => {
    if (keyMap[e.code]) {
      input[keyMap[e.code]] = true;
      if (e.code === 'Space') e.preventDefault();
    }
    if (e.code === 'KeyC') {
      const seq = ['chase', 'cockpit', 'onboard', 'wing', 'tv', 'heli'];
      const next = seq[(seq.indexOf(state.camMode) + 1) % seq.length];
      setCamMode(next);
    }
    if (e.code === 'KeyT') {
      const seq = ['day', 'sunset', 'night', 'storm'];
      const next = seq[(seq.indexOf(state.theme) + 1) % seq.length];
      applyTheme(next);
      showBanner(`WEATHER: ${next.toUpperCase()}`, 1100);
    }
    if (e.code === 'KeyR') resetCarToTrack();
    if (e.code === 'KeyE' && !e.repeat) { if (assists.autoGear) setAssist('autoGear', false, true); shiftGear(1); }
    if (e.code === 'KeyQ' && !e.repeat) { if (assists.autoGear) setAssist('autoGear', false, true); shiftGear(-1); }
    if (e.code === 'KeyG' && !e.repeat) setAssist('autoGear', !assists.autoGear, true);
    if (e.code === 'KeyL' && !e.repeat && state.phase === 'racing') {
      state.limiter = !state.limiter;
      showBanner(state.limiter ? 'PIT LIMITER ON · 80 KM/H' : 'PIT LIMITER OFF', 1100);
      playBeep(state.limiter ? 440 : 620, 0.08, 0.1);
    }
    if (e.code === 'Digit1' || e.code === 'Numpad1') resolveChoice(1);
    if (e.code === 'Digit2' || e.code === 'Numpad2') resolveChoice(2);
    if (e.code === 'KeyB') state.lookBack = true;
    if (e.code === 'KeyP' && (state.phase === 'racing' || state.phase === 'countdown')) setCamMode(state.camMode === 'photo' ? (state.prevCam || 'chase') : 'photo');
    if (e.code === 'KeyM') toggleAudio();
    if (e.code === 'Enter' && state.phase === 'menu') startCountdown();
  });

  window.addEventListener('blur', () => {
    for (const k of Object.keys(input)) if (typeof input[k] === 'boolean') input[k] = false;
    state.lookBack = false;
  });
  window.addEventListener('keyup', (e) => {
    if (keyMap[e.code]) input[keyMap[e.code]] = false;
    if (e.code === 'KeyB') state.lookBack = false;
  });

  // Driving assists chips (start menu)
  document.querySelectorAll('.assist-opt').forEach((b) => {
    b.addEventListener('click', () => setAssist(b.dataset.assist, !assists[b.dataset.assist]));
  });
  try {
    const saved = JSON.parse(localStorage.getItem('apexAssists') || 'null');
    if (saved) Object.keys(assists).forEach((k) => { if (typeof saved[k] === 'boolean') assists[k] = saved[k]; });
  } catch (err) { /* private mode */ }
  syncAssistUi();

  // Mobile Touch pads
  const bindTouch = (id, key) => {
    const el = $(id);
    const on = (e) => { e.preventDefault(); input[key] = true; };
    const off = (e) => { e.preventDefault(); input[key] = false; };
    el.addEventListener('pointerdown', on);
    el.addEventListener('pointerup', off);
    el.addEventListener('pointercancel', off);
    el.addEventListener('pointerleave', off);
  };
  // Analog touch: steering lock grows towards the outer edge of each pad; pedal depth grows towards its top
  const bindAnalog = (id, fn, release) => {
    const el = $(id);
    const set = (e) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      fn(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)));
    };
    el.addEventListener('pointerdown', (e) => { el.setPointerCapture && el.setPointerCapture(e.pointerId); set(e); });
    el.addEventListener('pointermove', (e) => { if (e.buttons || e.pointerType === 'touch') set(e); });
    const off = (e) => { e.preventDefault(); release(); };
    el.addEventListener('pointerup', off);
    el.addEventListener('pointercancel', off);
  };
  bindAnalog('touchLeft', (x) => { input.left = true; input.touchSteerL = 0.45 + 0.55 * (1 - x); }, () => { input.left = false; input.touchSteerL = null; });
  bindAnalog('touchRight', (x) => { input.right = true; input.touchSteerR = 0.45 + 0.55 * x; }, () => { input.right = false; input.touchSteerR = null; });
  bindAnalog('touchGas', (x, y) => { input.gas = true; input.touchGas = Math.min(1, 0.35 + 0.85 * (1 - y)); }, () => { input.gas = false; input.touchGas = null; });
  bindAnalog('touchBrake', (x, y) => { input.brake = true; input.touchBrake = Math.min(1, 0.35 + 0.85 * (1 - y)); }, () => { input.brake = false; input.touchBrake = null; });
  bindTouch('touchDrs', 'boost');

  // Theme & Camera HUD buttons
  $('themeGroup').addEventListener('click', (e) => {
    const b = e.target.closest('.p-btn');
    if (b) applyTheme(b.dataset.theme);
  });
  $('camGroup').addEventListener('click', (e) => {
    const b = e.target.closest('.p-btn');
    if (b) setCamMode(b.dataset.cam);
  });
  $('btnAudio').addEventListener('click', toggleAudio);
  $('radioChoices').addEventListener('click', (e) => {
    const b = e.target.closest('.radio-opt');
    if (b) resolveChoice(+b.dataset.choice);
  });
  $('radioChoices').addEventListener('pointerdown', (e) => e.stopPropagation());
  $('btnRestart').addEventListener('click', startCountdown);
  $('btnHudMenu').addEventListener('click', () => {
    const open = $('hudTR').classList.toggle('open');
    $('btnHudMenu').setAttribute('aria-expanded', String(open));
    $('btnHudMenu').textContent = open ? 'CLOSE' : 'MENU';
  });
  $('btnTracks').addEventListener('click', () => {
    countdownTimers.forEach(clearTimeout);
    countdownTimers = [];
    if (state.camMode === 'photo') setCamMode(state.prevCam || 'chase');
    resetRaceEngineer();
    state.phase = 'menu';
    $('finishModal').classList.add('hidden');
    $('startLights').classList.add('hidden');
    $('startModal').classList.remove('hidden');
    renderMenuCareer();
  });
  $('circuitGrid').addEventListener('click', async (e) => {
    const btn = e.target.closest('.circuit-opt');
    if (!btn || btn.dataset.circuit === state.circuit) return;
    $('circuitGrid').querySelectorAll('.circuit-opt').forEach((b) => b.classList.add('loading'));
    try {
      await loadCircuit(btn.dataset.circuit);
    } finally {
      $('circuitGrid').querySelectorAll('.circuit-opt').forEach((b) => b.classList.remove('loading'));
    }
  });

  // Start Modal team + theme pickers
  $('teamGrid').addEventListener('click', (e) => {
    const btn = e.target.closest('.team-opt');
    if (!btn) return;
    $('teamGrid').querySelectorAll('.team-opt').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.playerTeam = { code: btn.dataset.team, color: btn.dataset.color, name: btn.dataset.name };
  });
  $('modalThemeRow').addEventListener('click', (e) => {
    const btn = e.target.closest('.mode-opt');
    if (!btn) return;
    $('modalThemeRow').querySelectorAll('.mode-opt').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    applyTheme(btn.dataset.theme);
  });
  $('btnStartRace').addEventListener('click', () => { state.quali = false; startCountdown(false); });
  $('btnStartQuali')?.addEventListener('click', () => { state.quali = true; startCountdown(false); });
  $('btnPlayAgain').addEventListener('click', () => { state.quali = false; startCountdown(false); });
  $('btnStartSeason').addEventListener('click', startSeasonRound);
  $('btnNextRound').addEventListener('click', () => {
    if (career.season && career.season.round < SEASON_ROUNDS.length) startSeasonRound();
    else {
      state.phase = 'menu';
      $('finishModal').classList.add('hidden');
      $('startModal').classList.remove('hidden');
      setMenuTab('season');
    }
  });
  $('btnResetSeason').addEventListener('click', () => { newSeason(); renderMenuCareer(); });
  $('garageGrid').addEventListener('click', (e) => {
    const b = e.target.closest('.upg-btn');
    if (b) buyUpgrade(b.dataset.upg);
  });
  $('ghostList')?.addEventListener('click', (e) => {
    const b = e.target.closest('.ghost-share');
    if (!b) return;
    const url = encodeGhostUrl(b.dataset.share);
    if (url && navigator.clipboard) {
      navigator.clipboard.writeText(url).then(() => showBanner('GHOST CHALLENGE LINK COPIED!', 2000)).catch(() => showBanner('LINK READY IN ADDRESS BAR', 2000));
    }
  });
  $('btnGhostToggle').addEventListener('click', () => {
    career.ghost = !career.ghost;
    saveCareer();
    renderMenuCareer();
  });
  const setMenuTab = (t) => {
    $('menuTabs').querySelectorAll('.menu-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
    ['race', 'season', 'garage'].forEach((id) => $('tab' + id[0].toUpperCase() + id.slice(1)).classList.toggle('hidden', id !== t));
    renderMenuCareer();
  };
  $('menuTabs').addEventListener('click', (e) => {
    const b = e.target.closest('.menu-tab');
    if (b) setMenuTab(b.dataset.tab);
  });
}

function setCamMode(mode) {
  if (mode === state.camMode) return;
  if (state.camMode === 'photo') {
    if (photoControls) { photoControls.dispose(); photoControls = null; }
    document.body.classList.remove('photo-mode');
  }
  if (mode === 'photo') {
    state.prevCam = state.camMode;
    const p = state.player;
    photoControls = new OrbitControls(camera, renderer.domElement);
    photoControls.target.set(p.wx, (p.y || 0) + 0.8, p.wz);
    photoControls.enableDamping = true;
    photoControls.minDistance = 2.5;
    photoControls.maxDistance = 160;
    photoControls.maxPolarAngle = Math.PI * 0.495;
    const entry = carMeshes.get(p.id);
    if (entry) {
      entry.group.updateMatrixWorld();
      photoControls.target.copy(entry.group.localToWorld(_camV.set(0, 0.6, 0)));
      camera.position.copy(entry.group.localToWorld(_camV.set(4.2, 2.2, 6.5)));
    }
    photoControls.update();
    camera.fov = 40;
    camera.updateProjectionMatrix();
    document.body.classList.add('photo-mode');
  }
  if (mode === 'tv') { state.tvIdx = -1; }
  state.camMode = mode;
  $('camGroup').querySelectorAll('.p-btn').forEach((b) => b.classList.toggle('active', b.dataset.cam === mode));
}

function toggleAudio() {
  state.audioOn = !state.audioOn;
  $('btnAudio').textContent = state.audioOn ? 'SFX ON' : 'SFX OFF';
  if (!state.audioOn && typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
  if (state.audioOn) initAudio();
}

function resizeAll() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  resizeHaze();
  if (composer) { composer.setSize(w, h); }
  camera.aspect = w / h;
  camera.updateProjectionMatrix();

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  overlayCanvas.width = Math.round(w * dpr);
  overlayCanvas.height = Math.round(h * dpr);
  overlayCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

/* ===================== 9B. HEAT HAZE POST PASS + DYNAMIC CAR LIGHTING ===================== */
const HAZE_SPOTS = 4;
function buildHaze() {
  if (new URLSearchParams(location.search).get('haze') === '0') return;
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  hazeRT = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: coarse ? 0 : 4 });
  hazeMat = new THREE.ShaderMaterial({
    uniforms: {
      tDiffuse: { value: hazeRT.texture },
      uTime: { value: 0 },
      uAspect: { value: size.x / size.y },
      uSpots: { value: Array.from({ length: HAZE_SPOTS }, () => new THREE.Vector4()) }
    },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      uniform sampler2D tDiffuse;
      uniform float uTime;
      uniform float uAspect;
      uniform vec4 uSpots[${HAZE_SPOTS}];
      varying vec2 vUv;
      void main() {
        vec2 off = vec2(0.0);
        for (int i = 0; i < ${HAZE_SPOTS}; i++) {
          vec4 sp = uSpots[i];
          if (sp.w <= 0.0) continue;
          vec2 d = vUv - sp.xy;
          d.x *= uAspect;
          d.y -= sp.z * 1.4;
          vec2 q = d / vec2(sp.z * 1.3, sp.z * 2.0);
          float fall = exp(-dot(q, q));
          float w1 = sin(vUv.y * 210.0 - uTime * 24.0 + vUv.x * 37.0);
          float w2 = sin(vUv.x * 160.0 + uTime * 19.0 - vUv.y * 53.0);
          off += vec2(w1 * 0.0011, w2 * 0.0007) * fall * sp.w;
        }
        gl_FragColor = texture2D(tDiffuse, vUv + off);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    depthTest: false,
    depthWrite: false
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), hazeMat);
  quad.frustumCulled = false;
  hazeScene = new THREE.Scene();
  hazeScene.add(quad);
  hazeCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
}

function resizeHaze() {
  if (!hazeRT) return;
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  hazeRT.setSize(size.x, size.y);
  hazeMat.uniforms.uAspect.value = size.x / size.y;
}

const _hazeV = new THREE.Vector3();
function renderWithHaze(tSec) {
  if (REAL && composer) { renderReal(); return; }
  if (!hazeRT) { renderer.render(scene, camera); return; }
  const spots = hazeMat.uniforms.uSpots.value;
  spots.forEach((v) => v.set(0, 0, 0, 0));
  if (state.phase === 'racing' && state.theme !== 'storm' && state.camMode !== 'heli') {
    const p = state.player;
    const cands = state.cars
      .map((c) => ({ c, d: Math.hypot(c.wx - camera.position.x, c.wz - camera.position.z) }))
      .filter((o) => o.d < 70 && o.c.speed > 20)
      .sort((a, b) => a.d - b.d)
      .slice(0, HAZE_SPOTS);
    cands.forEach(({ c, d }, i) => {
      const fx = Math.sin(c.heading), fz = Math.cos(c.heading);
      _hazeV.set(c.wx - fx * 2.4, (c.y || 0) + 0.9, c.wz - fz * 2.4).project(camera);
      if (_hazeV.z > 1 || Math.abs(_hazeV.x) > 1.2 || Math.abs(_hazeV.y) > 1.2) return;
      const onGas = c.isPlayer ? input.gas : (c.brake || 0) < 0.2;
      const heat = Math.min(1, c.speed / 70) * (onGas ? 1 : 0.45) * (CAR_MOUNTS[state.camMode] && c === p ? 0 : 1);
      spots[i].set(_hazeV.x * 0.5 + 0.5, _hazeV.y * 0.5 + 0.5, Math.min(0.09, 0.9 / Math.max(6, d)), heat);
    });
  }
  hazeMat.uniforms.uTime.value = tSec;
  renderer.setRenderTarget(hazeRT);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  renderer.render(hazeScene, hazeCam);
}

function updateDynamicLighting(dt) {
  const p = state.player;
  if (!p || !sunLight) return;
  if (!carLight) {
    carLight = new THREE.PointLight(0xfff1d6, 0, 26, 1.6);
    scene.add(carLight);
  }
  // Monaco tunnel: daylight drops away and warm strip lights flicker over the car
  const cfg = CIRCUITS[state.circuit];
  let inTunnel = 0;
  if (cfg.tunnel) {
    const [t0, t1] = cfg.tunnel;
    const u = ((p.u % 1) + 1) % 1;
    if (u > t0 - 0.004 && u < t1 + 0.004) inTunnel = 1;
  }
  dynLight.tunnel += (inTunnel - dynLight.tunnel) * Math.min(1, dt * 5);
  const hideRoof = state.camMode === 'heli' && inTunnel === 1;
  for (const m of tunnelRoof) if (m) m.visible = !hideRoof;
  // Night floodlights: the car brightens as it passes under each light tower
  let flood = 0;
  if (state.theme === 'night' && floodSpots.length) {
    let best = Infinity;
    for (const f of floodSpots) best = Math.min(best, Math.hypot(f.x - p.wx, f.z - p.wz));
    flood = Math.max(0, 1 - best / 45);
  }
  dynLight.flood += (flood - dynLight.flood) * Math.min(1, dt * 6);

  if (state.lightningFlash <= 0) {
    const base = state.sunBase || sunLight.intensity;
    sunLight.intensity = base * (1 - 0.8 * dynLight.tunnel);
    hemiLight.intensity = (state.hemiBase || hemiLight.intensity) * (1 - 0.6 * dynLight.tunnel);
  }
  const flicker = dynLight.tunnel > 0.05 ? 0.75 + 0.25 * Math.sin(p.u * state.trackLen * 1.1) : 1;
  carLight.position.set(p.wx, (p.y || 0) + 5.5, p.wz);
  carLight.color.setHex(dynLight.tunnel > 0.05 ? 0xffd28a : 0xe0ecff);
  carLight.intensity = dynLight.tunnel * 60 * flicker + dynLight.flood * 45;
}

/* ===================== 10. MAIN LOOP & BOOT ===================== */
let lastT = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;
  if (CINE.on) { requestAnimationFrame(loop); return; }

  if (state.camMode === 'photo') updateCamera(dt);
  else { pollGamepad(); stepGame(dt); }
  if (ferrisWheel) ferrisWheel.rotation.z += dt * 0.12;
  const tSec = now / 1000;
  for (const fn of animatedProps) fn(tSec, dt);
  updateDynamicLighting(dt);
  updateCockpitRig(dt);
  renderWithHaze(tSec);
  renderCockpitRig();
  if (state.camMode !== 'photo') drawOverlayLabels();

  if (now - state.lastHudRender > 65) {
    state.lastHudRender = now;
    renderHud();
  }
  requestAnimationFrame(loop);
}

/* ===================== CINEMATIC DIRECTOR (?cine=1) ===================== */
// Deterministic trailer renderer: an external recorder calls __cine.setup(i) then __cine.frame()
// once per video frame, so the game runs at a fixed timestep regardless of render speed.
const CINE = { on: false, shot: null, lt: 0, fps: 30 };
const _cv1 = new THREE.Vector3(), _cv2 = new THREE.Vector3();
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
function carPose(c) {
  const fx = Math.sin(c.heading), fz = Math.cos(c.heading);
  return { x: c.wx, y: c.y || 0, z: c.wz, fx, fz, rx: fz, rz: -fx };
}
const cineLeader = () => state.cars.reduce((a, b) => (a.pos < b.pos ? a : b));
const cineByPos = (p) => state.cars.find((c) => c.pos === p) || state.player;

// Each shot: circuit, theme, pre-roll seconds, length, game speed, camera(lt, k) -> {pos, look, fov}
const CINE_SHOTS = [
  { circuit: 'monaco', theme: 'sunset', pre: 9, len: 4.6, title: 'APEX F1', sub: 'an open-source F1 game in your browser',
    cam(lt, k) { const c = carPose(cineLeader()); const a = 2.2 + k * 0.7; const r = lerp(230, 70, ease(k));
      return { pos: [c.x + Math.cos(a) * r, lerp(140, 34, ease(k)), c.z + Math.sin(a) * r], look: [c.x, c.y + 2, c.z], fov: 38 }; } },
  { circuit: 'monaco', theme: 'sunset', pre: 14, len: 3.4, tag: 'MONACO · GOLDEN HOUR',
    cam(lt, k) { const c = carPose(cineByPos(2)); const side = lerp(7.5, 5, k), back = lerp(-6, 3, k);
      return { pos: [c.x + c.rx * side + c.fx * back, c.y + 1.1, c.z + c.rz * side + c.fz * back], look: [c.x + c.fx * 3, c.y + 0.6, c.z + c.fz * 3], fov: 46 }; } },
  { circuit: 'suzuka', theme: 'day', pre: 30, len: 4.2, tag: 'SUZUKA · REAL OPENSTREETMAP CITY',
    cam(lt, k) { const w = new THREE.Vector3(); if (ferrisWheel) ferrisWheel.getWorldPosition(w); const a = -0.6 + k * 0.9, r = lerp(150, 105, k);
      return { pos: [w.x + Math.cos(a) * r, lerp(70, 38, ease(k)), w.z + Math.sin(a) * r], look: [w.x, 26, w.z], fov: 44 }; } },
  { circuit: 'monza', theme: 'day', pre: 7, len: 3.8, tag: 'MONZA · 1:1 SCALE · 340 KM/H',
    cam(lt, k) { const c = carPose(cineLeader()); const ahead = lerp(34, 13, ease(k)), up = lerp(16, 3.2, ease(k));
      return { pos: [c.x + c.fx * ahead + c.rx * 2, c.y + up, c.z + c.fz * ahead + c.rz * 2], look: [c.x - c.fx * 18, c.y + 0.5, c.z - c.fz * 18], fov: 50 }; } },
  { circuit: 'lusail', theme: 'night', pre: 10, len: 4.2, tag: 'LUSAIL · UNDER THE LIGHTS',
    cam(lt, k) { const c = PITL.ok ? pitWorld(lerp(-60, 40, k), PITL.garD) : { x: 0, y: 0, z: 0 }; const o = PITL.ok ? pitWorld(lerp(-110, -10, k), PITL.hw - 30) : c;
      return { pos: [o.x, lerp(42, 22, ease(k)), o.z], look: [c.x, 4, c.z], fov: 48 }; } },
  { circuit: 'monaco', theme: 'day', pit: true, len: 4.4, speed: 0.6, tag: '16-PERSON PIT CREW · 2.4S LIVE TYRE CHANGE',
    cam(lt, k) { const c = carPose(state.player); const a = lerp(-0.45, 0.95, ease(k)) * -PITL.side, r = lerp(7.4, 5.4, k);
      const ox = c.rx * Math.cos(a) * r * -PITL.side + c.fx * Math.sin(a) * r, oz = c.rz * Math.cos(a) * r * -PITL.side + c.fz * Math.sin(a) * r;
      return { pos: [c.x + ox, c.y + lerp(2.6, 1.8, k), c.z + oz], look: [c.x, c.y + 0.85, c.z], fov: 48 }; } },
  { circuit: 'suzuka', theme: 'sunset', pre: 8, len: 3.6, tag: 'SUZUKA · SUNSET',
    cam(lt, k) { const c = carPose(cineByPos(3)); const side = lerp(-9, 9, ease(k)), back = lerp(4, -2, k);
      return { pos: [c.x + c.rx * side - c.fx * back, c.y + lerp(1.4, 2.4, k), c.z + c.rz * side - c.fz * back], look: [c.x + c.fx * 4, c.y + 0.5, c.z + c.fz * 4], fov: 44 }; } },
  { circuit: 'monaco', theme: 'night', pre: 22, len: 3.6, tag: 'MONACO · NIGHT',
    cam(lt, k) { const c = carPose(cineLeader()); const a = Math.atan2(c.fz, c.fx) + Math.PI / 2 + k * 0.6;
      return { pos: [c.x + Math.cos(a) * 40, lerp(26, 16, k), c.z + Math.sin(a) * 40], look: [c.x, c.y + 1, c.z], fov: 46 }; } },
  { circuit: 'lusail', theme: 'sunset', pre: 12, len: 5.2, end: true,
    cam(lt, k) { const c = carPose(state.player); const e = ease(Math.min(1, k * 1.15)); const back = lerp(8, 160, e);
      return { pos: [c.x - c.fx * back, c.y + lerp(2.4, 420, e), c.z - c.fz * back], look: [c.x + c.fx * lerp(6, 120, e), c.y, c.z + c.fz * lerp(6, 120, e)], fov: lerp(52, 48, e) }; } }
];

function cineOverlay() {
  let o = document.getElementById('cineOverlay');
  if (!o) {
    o = document.createElement('div');
    o.id = 'cineOverlay';
    o.innerHTML = '<div class="cine-bar top"></div><div class="cine-bar bot"></div><div class="cine-title"><h1></h1><p></p></div><div class="cine-tag"></div><div class="cine-end"><h1>APEX F1</h1><p>4 real circuits · 1:1 scale · 22 cars · live pit stops</p><span>apex-f1-xi.vercel.app · open source</span></div>';
    document.body.appendChild(o);
  }
  return o;
}

async function cineSetup(i, fps = 30) {
  CINE.fps = fps;
  const sh = CINE_SHOTS[i];
  CINE.on = true;
  document.body.classList.add('cine');
  if (sh.pit) state.playerTeam = { code: 'FER', color: '#E80020', name: 'Ferrari' };
  if (state.circuit !== sh.circuit) await loadCircuit(sh.circuit);
  applyTheme(sh.theme);
  setupRaceGrid();
  $('startModal').classList.add('hidden');
  ['finishModal'].forEach((m) => $(m) && $(m).classList.add('hidden'));
  state.phase = 'racing';
  state.autopilot = true;
  input.gas = true;
  input.boost = true;
  setCamMode('chase');
  if (sh.pit) {
    const L = state.trackLen;
    let called = false;
    for (let n = 0; n < 6000; n++) {
      stepGame(1 / 30);
      if (!called && state.player.lap >= 1 && Math.abs(pitTrackS(state.player.u)) > L * 0.3) { state.pit = { stage: 'called' }; called = true; }
      const p = state.player.pit;
      if (p && p.stage === 'lane' && p.s > p.sb - 4) break;
    }
  } else {
    for (let n = 0; n < sh.pre * 30; n++) stepGame(1 / 30);
  }
  CINE.shot = sh;
  CINE.lt = 0;
  const o = cineOverlay();
  o.className = sh.end ? 'end' : '';
  o.querySelector('.cine-title h1').textContent = sh.title || '';
  o.querySelector('.cine-title p').textContent = sh.sub || '';
  o.querySelector('.cine-tag').textContent = sh.tag || '';
  return { frames: Math.round(sh.len * CINE.fps), circuit: state.circuit };
}

function cineFrame(skipRender = false) {
  const sh = CINE.shot, dt = 1 / CINE.fps;
  const gdt = dt * (sh.speed || 1);
  stepGame(gdt);
  CINE.lt += dt;
  const k = Math.min(1, CINE.lt / sh.len);
  const v = sh.cam(CINE.lt, k);
  camera.position.set(...v.pos);
  camera.lookAt(_cv1.set(...v.look));
  camera.fov = v.fov;
  camera.updateProjectionMatrix();
  if (skyDomeMesh) skyDomeMesh.position.copy(camera.position);
  if (horizonGroup) horizonGroup.position.set(camera.position.x, 0, camera.position.z);
  _cv2.set(...v.look);
  sunLight.target.position.copy(_cv2);
  sunLight.position.set(_cv2.x + state.sunOffset.x, _cv2.y + state.sunOffset.y, _cv2.z + state.sunOffset.z);
  if (ferrisWheel) ferrisWheel.rotation.z += gdt * 0.12;
  const tSec = (CINE.clock = (CINE.clock || 0) + gdt);
  for (const fn of animatedProps) fn(tSec, gdt);
  updateDynamicLighting(gdt);
  if (!skipRender) renderWithHaze(tSec);
  // Overlay fades
  const o = cineOverlay();
  const fadeIn = Math.min(1, CINE.lt / 0.5), fadeOut = Math.min(1, (sh.len - CINE.lt) / 0.4);
  o.querySelector('.cine-title').style.opacity = sh.title ? Math.min(Math.min(1, Math.max(0, (CINE.lt - 0.6) / 0.6)), fadeOut) : 0;
  o.querySelector('.cine-tag').style.opacity = sh.tag ? Math.min(Math.max(0, (CINE.lt - 0.3) / 0.5), fadeOut) : 0;
  o.querySelector('.cine-end').style.opacity = sh.end ? Math.max(0, Math.min(1, (k - 0.45) / 0.2)) : 0;
  o.style.setProperty('--fade', String(1 - Math.min(fadeIn * 1.6, 1)));
  return k >= 1;
}

async function boot() {
  const params = new URLSearchParams(window.location.search);
  initThreeScene();
  initRealLook();
  bindEvents();
  await loadCircuit(params.get('circuit') || 'lusail');
  resizeAll();

  // Optional query params for instant preview/testing (?autoplay=1&theme=night&circuit=monaco)
  const qTheme = params.get('theme');
  if (qTheme && ['day', 'sunset', 'night', 'storm', 'toon'].includes(qTheme)) applyTheme(qTheme);
  if (params.get('cam') === 'photo') setTimeout(() => setCamMode('photo'), 2500);
  else if (params.get('cam')) setCamMode(params.get('cam'));
  if (params.get('helih')) state.heliHeight = +params.get('helih');
  if (params.get('menu')) $('btnHudMenu').click();
  if (params.get('camdist')) { state.chaseDist = +params.get('camdist'); state.chaseHeight = +(params.get('camh') || 2.2); }
  if (params.get('autoplay') === '1') {
    $('startModal').classList.add('hidden');
    state.phase = 'racing';
    state.autopilot = true;
    input.gas = true;
    input.boost = true;
    const startU = parseFloat(params.get('startu'));
    if (!Number.isNaN(startU)) {
      const sp = sampleTrack(startU);
      Object.assign(state.player, { wx: sp.x, wz: sp.z, u: startU, hintIdx: Math.floor(startU * state.trackPts.length), heading: Math.atan2(sp.tx, sp.tz), speed: 60 });
    }
    for (let i = 0; i < (Number.isNaN(startU) ? 120 : 30); i++) stepGame(0.04);
  }
  if (params.get('debug') === '1') window.__dbg = { setCam: (c) => { dbgCam = c; }, scene, renderer, state, camera, THREE, input, step: stepGame, profileSpeed, sampleTrack, assists, career, ghost, PITL: () => PITL, pitWorld, setCamMode, carMeshes, startSeasonRound, buyUpgrade, renderMenuCareer, encodeGhostUrl, finishQualifying, pitEnter };
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  if (SHARED_GHOST) {
    setTimeout(() => showBanner(`CHALLENGE GHOST · BEAT ${formatTime(SHARED_GHOST.t)}`, 3200), 800);
  }
  if (params.get('cine') === '1') window.__cine = { setup: cineSetup, frame: cineFrame, shots: CINE_SHOTS.length, stop: () => { CINE.on = false; document.body.classList.remove('cine'); }, dbg: { scene, get camera() { return camera; }, THREE } };
  renderMenuCareer();
  requestAnimationFrame(loop);
}

boot();
