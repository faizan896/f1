import { create } from 'zustand';
import { CamMode, CircuitSlug, F1_POINTS, SEASON_ROUNDS, TEAMS, ThemeMode } from './constants';

export type Phase = 'menu' | 'countdown' | 'racing' | 'finished';

export interface CarLive {
  id: string;
  code: string;
  team: string;
  color: string;
  isPlayer: boolean;
  u: number;
  lap: number;
  totalProgress: number;
  pos: number;
  speed: number;
  wx: number;
  wy: number;
  wz: number;
  heading: number;
  compound: 'S' | 'M' | 'H' | 'I';
}

export interface CareerState {
  credits: number;
  up: { aero: number; engine: number; brakes: number; tyres: number };
  seasonRound: number;
  seasonPts: Record<string, number>;
  pb: Partial<Record<CircuitSlug, number>>;
}

function loadCareer(): CareerState {
  try {
    const raw = localStorage.getItem('apexF1_r3f_career');
    if (raw) return JSON.parse(raw);
  } catch {}
  return {
    credits: 250,
    up: { aero: 0, engine: 0, brakes: 0, tyres: 0 },
    seasonRound: 0,
    seasonPts: {},
    pb: {},
  };
}

function saveCareer(c: CareerState) {
  try { localStorage.setItem('apexF1_r3f_career', JSON.stringify(c)); } catch {}
}

export interface GameStore {
  phase: Phase;
  circuit: CircuitSlug;
  teamCode: string;
  theme: ThemeMode;
  camMode: CamMode;
  quali: boolean;
  seasonRace: boolean;
  gridSlot: number;
  countdownLights: number;
  raceTime: number;
  lap: number;
  bestLap: number | null;
  topSpeed: number;
  speedKmh: number;
  rpm: number;
  gear: number;
  drs: boolean;
  ers: number;
  tyre: number;
  compound: 'S' | 'M' | 'H' | 'I';
  wingDmg: number;
  latG: number;
  longG: number;
  limiter: boolean;
  vscActive: boolean;
  vscTimer: number;
  penaltySec: number;
  pitStage: null | 'lane' | 'stopped' | 'exit';
  pitT: number;
  pitDur: number;
  boxCalled: boolean;
  radioMsg: string | null;
  bannerMsg: string | null;
  soundOn: boolean;
  menuOpen: boolean;
  assists: { abs: boolean; tc: boolean; steer: boolean; autoGear: boolean };
  standings: { code: string; color: string; pos: number; gap: string; isPlayer: boolean }[];
  playerPos: number;
  career: CareerState;
  resetCounter: number;

  // Actions
  setCircuit: (c: CircuitSlug) => void;
  setTeam: (code: string) => void;
  setTheme: (t: ThemeMode) => void;
  setCamMode: (m: CamMode) => void;
  cycleCam: () => void;
  toggleAssist: (k: keyof GameStore['assists']) => void;
  toggleSound: () => void;
  toggleLimiter: () => void;
  callBox: () => void;
  setMenuOpen: (v: boolean) => void;
  startSession: (opts: { quali?: boolean; season?: boolean }) => void;
  backToMenu: () => void;
  setRadio: (msg: string | null) => void;
  setBanner: (msg: string | null) => void;
  buyUpgrade: (k: keyof CareerState['up']) => void;
  finishQualifying: (lapTime: number, poleSec: number) => void;
  finishRace: () => void;
  updateTelemetry: (patch: Partial<GameStore>) => void;
}

const CAM_ORDER: CamMode[] = ['chase', 'cockpit', 'tcam', 'wing', 'rear', 'tv'];

const urlParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();
const initCircuit = (['monaco', 'lusail', 'monza', 'suzuka'].includes(urlParams.get('circuit') || '')
  ? urlParams.get('circuit')
  : 'monaco') as CircuitSlug;
const initTheme = (['day', 'sunset', 'night', 'storm'].includes(urlParams.get('theme') || '')
  ? urlParams.get('theme')
  : 'sunset') as ThemeMode;
const initCam = (CAM_ORDER.includes((urlParams.get('cam') || '') as CamMode)
  ? urlParams.get('cam')
  : 'chase') as CamMode;

export const useGameStore = create<GameStore>((set, get) => ({
  phase: urlParams.get('autoplay') === '1' ? 'racing' : 'menu',
  circuit: initCircuit,
  teamCode: 'MCL',
  theme: initTheme,
  camMode: initCam,
  quali: false,
  seasonRace: false,
  gridSlot: 11,
  countdownLights: 0,
  raceTime: 0,
  lap: 1,
  bestLap: null,
  topSpeed: 0,
  speedKmh: 0,
  rpm: 4800,
  gear: 1,
  drs: false,
  ers: 100,
  tyre: 100,
  compound: initTheme === 'storm' ? 'I' : 'S',
  wingDmg: 0,
  latG: 0,
  longG: 0,
  limiter: false,
  vscActive: false,
  vscTimer: 0,
  penaltySec: 0,
  pitStage: null,
  pitT: 0,
  pitDur: 2.4,
  boxCalled: false,
  radioMsg: null,
  bannerMsg: null,
  soundOn: true,
  menuOpen: false,
  assists: { abs: true, tc: true, steer: true, autoGear: true },
  standings: [],
  playerPos: 12,
  career: loadCareer(),
  resetCounter: 0,

  setCircuit: (circuit) => set({ circuit, gridSlot: 11 }),
  setTeam: (teamCode) => set({ teamCode }),
  setTheme: (theme) => set({ theme, compound: theme === 'storm' ? 'I' : 'S' }),
  setCamMode: (camMode) => set({ camMode }),
  cycleCam: () => set((s) => ({ camMode: CAM_ORDER[(CAM_ORDER.indexOf(s.camMode) + 1) % CAM_ORDER.length] })),
  toggleAssist: (k) => set((s) => ({ assists: { ...s.assists, [k]: !s.assists[k] } })),
  toggleSound: () => set((s) => ({ soundOn: !s.soundOn })),
  toggleLimiter: () => set((s) => ({
    limiter: !s.limiter,
    bannerMsg: !s.limiter ? 'PIT LIMITER ON · 80 KM/H' : 'PIT LIMITER OFF',
  })),
  callBox: () => set((s) => ({
    boxCalled: !s.boxCalled,
    radioMsg: !s.boxCalled ? 'Copy, box this lap. Pit crew standing by.' : 'Stay out, stay out!',
  })),
  setMenuOpen: (menuOpen) => set({ menuOpen }),

  startSession: ({ quali = false, season = false }) => {
    const s = get();
    const circuit = season ? SEASON_ROUNDS[s.career.seasonRound % SEASON_ROUNDS.length] : s.circuit;
    set({
      circuit,
      quali,
      seasonRace: season,
      phase: 'countdown',
      countdownLights: 1,
      raceTime: 0,
      lap: 1,
      bestLap: null,
      topSpeed: 0,
      speedKmh: 0,
      wingDmg: 0,
      tyre: 100,
      ers: 100,
      compound: s.theme === 'storm' ? 'I' : 'S',
      limiter: false,
      vscActive: false,
      vscTimer: 0,
      penaltySec: 0,
      pitStage: null,
      boxCalled: false,
      menuOpen: false,
      radioMsg: quali ? '1-Lap Qualifying! Clean track ahead — push on the exit!' : 'Five red lights... get ready for the launch!',
      bannerMsg: quali ? '1-LAP QUALIFYING' : null,
      resetCounter: s.resetCounter + 1,
    });
  },

  backToMenu: () => set((s) => ({
    phase: 'menu',
    menuOpen: false,
    vscActive: false,
    pitStage: null,
    resetCounter: s.resetCounter + 1,
  })),

  setRadio: (radioMsg) => set({ radioMsg }),
  setBanner: (bannerMsg) => set({ bannerMsg }),

  buyUpgrade: (k) => set((s) => {
    const lvl = s.career.up[k];
    const cost = 120 + lvl * 90;
    if (lvl >= 5 || s.career.credits < cost) return s;
    const career: CareerState = {
      ...s.career,
      credits: s.career.credits - cost,
      up: { ...s.career.up, [k]: lvl + 1 },
    };
    saveCareer(career);
    return { career };
  }),

  finishQualifying: (lapTime, poleSec) => {
    const rank = Math.max(1, Math.min(22, Math.round(1 + Math.max(0, lapTime - poleSec) * 1.45)));
    set({
      phase: 'finished',
      gridSlot: rank - 1,
      quali: false,
      bestLap: lapTime,
      bannerMsg: `QUALIFIED P${rank} · ${formatTime(lapTime)}`,
      radioMsg: `Mega lap! P${rank} on the grid — launching the 3-lap Grand Prix!`,
    });
    setTimeout(() => {
      if (get().phase === 'finished') get().startSession({ quali: false, season: false });
    }, 2400);
  },

  finishRace: () => {
    const s = get();
    const pos = s.playerPos;
    const pts = pos <= F1_POINTS.length ? F1_POINTS[pos - 1] : 0;
    const creditsEarned = 50 + Math.max(0, 23 - pos) * 10 + pts * 4;
    const career: CareerState = {
      ...s.career,
      credits: s.career.credits + creditsEarned,
      seasonRound: s.seasonRace ? (s.career.seasonRound + 1) % SEASON_ROUNDS.length : s.career.seasonRound,
      seasonPts: s.seasonRace
        ? { ...s.career.seasonPts, YOU: (s.career.seasonPts.YOU || 0) + pts }
        : s.career.seasonPts,
      pb: s.bestLap && (!s.career.pb[s.circuit] || s.bestLap < s.career.pb[s.circuit]!)
        ? { ...s.career.pb, [s.circuit]: s.bestLap }
        : s.career.pb,
    };
    saveCareer(career);
    set({
      phase: 'finished',
      career,
      bannerMsg: `CHEQUERED FLAG · P${pos}`,
      radioMsg: pos <= 3 ? `P${pos}! Podium finish, what a drive!` : `Chequered flag, P${pos}. Earned +${creditsEarned} CR.`,
    });
  },

  updateTelemetry: (patch) => set(patch),
}));

export function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.floor((sec % 1) * 1000);
  return `${m}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function getTeamByCode(code: string) {
  return TEAMS.find((t) => t.code === code) || TEAMS[0];
}
