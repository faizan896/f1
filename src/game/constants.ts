export type CircuitSlug = 'monaco' | 'lusail' | 'monza' | 'suzuka';
export type ThemeMode = 'day' | 'sunset' | 'night' | 'storm';
export type CamMode = 'chase' | 'cockpit' | 'tcam' | 'wing' | 'rear' | 'tv';

export interface CircuitCfg {
  slug: CircuitSlug;
  name: string;
  subtitle: string;
  country: string;
  poleSec: number;
  groundColor: string;
  nightGroundColor: string;
  hasWater?: boolean;
  hasBridge?: boolean;
  hasTunnel?: boolean;
  trackHalfW: number;
  pitSide: 1 | -1;
}

export const CIRCUITS: Record<CircuitSlug, CircuitCfg> = {
  monaco: {
    slug: 'monaco',
    name: 'MONACO',
    subtitle: 'Harbor & Tunnel',
    country: 'Monte Carlo',
    poleSec: 71.0,
    groundColor: '#5c6b57',
    nightGroundColor: '#1f2521',
    hasWater: true,
    hasTunnel: true,
    trackHalfW: 5.5,
    pitSide: 1,
  },
  lusail: {
    slug: 'lusail',
    name: 'LUSAIL',
    subtitle: 'Qatar Desert',
    country: 'Qatar',
    poleSec: 82.0,
    groundColor: '#c2a378',
    nightGroundColor: '#2d261d',
    trackHalfW: 7.0,
    pitSide: -1,
  },
  monza: {
    slug: 'monza',
    name: 'MONZA',
    subtitle: 'Royal Forest',
    country: 'Italy',
    poleSec: 79.0,
    groundColor: '#4d6f3d',
    nightGroundColor: '#1a2718',
    trackHalfW: 6.8,
    pitSide: -1,
  },
  suzuka: {
    slug: 'suzuka',
    name: 'SUZUKA',
    subtitle: 'Figure-8 · Sakura',
    country: 'Japan',
    poleSec: 87.5,
    groundColor: '#527343',
    nightGroundColor: '#1b2619',
    hasBridge: true,
    trackHalfW: 6.4,
    pitSide: 1,
  },
};

export interface TeamCfg {
  code: string;
  name: string;
  color: string;
  low: string;
  accent: string;
  tip: string;
}

export const TEAMS: TeamCfg[] = [
  { code: 'MCL', name: 'McLaren', color: '#ff8000', low: '#16181e', accent: '#38bdf8', tip: '#ff8000' },
  { code: 'FER', name: 'Ferrari', color: '#e10600', low: '#1a1114', accent: '#facc15', tip: '#e10600' },
  { code: 'RBR', name: 'Red Bull', color: '#254087', low: '#162758', accent: '#e10600', tip: '#ffc906' },
  { code: 'MER', name: 'Mercedes', color: '#c4ccd6', low: '#111419', accent: '#00d2be', tip: '#00d2be' },
  { code: 'AMR', name: 'Aston Martin', color: '#006f62', low: '#0c2925', accent: '#cedc00', tip: '#cedc00' },
  { code: 'ALP', name: 'Alpine', color: '#0090ff', low: '#121824', accent: '#ff66b2', tip: '#ff66b2' },
  { code: 'WIL', name: 'Williams', color: '#005aff', low: '#0c1b3a', accent: '#38bdf8', tip: '#005aff' },
  { code: 'VRB', name: 'Racing Bulls', color: '#f1f5f9', low: '#1d4ed8', accent: '#ef4444', tip: '#facc15' },
  { code: 'HAA', name: 'Haas', color: '#e2e8f0', low: '#18181b', accent: '#e10600', tip: '#e10600' },
  { code: 'AUD', name: 'Audi', color: '#d4d4d8', low: '#18181b', accent: '#ef4444', tip: '#ef4444' },
  { code: 'CAD', name: 'Cadillac', color: '#1e293b', low: '#0f172a', accent: '#facc15', tip: '#e2e8f0' },
];

export interface DriverCfg {
  num: number;
  code: string;
  team: string;
  pace: number;
}

export const AI_DRIVERS: DriverCfg[] = [
  { num: 1, code: 'NOR', team: 'MCL', pace: 1.015 },
  { num: 81, code: 'PIA', team: 'MCL', pace: 1.010 },
  { num: 3, code: 'VER', team: 'RBR', pace: 1.018 },
  { num: 16, code: 'LEC', team: 'FER', pace: 1.012 },
  { num: 44, code: 'HAM', team: 'FER', pace: 1.008 },
  { num: 63, code: 'RUS', team: 'MER', pace: 1.006 },
  { num: 12, code: 'ANT', team: 'MER', pace: 0.998 },
  { num: 14, code: 'ALO', team: 'AMR', pace: 0.996 },
  { num: 55, code: 'SAI', team: 'WIL', pace: 0.994 },
  { num: 23, code: 'ALB', team: 'WIL', pace: 0.991 },
  { num: 10, code: 'GAS', team: 'ALP', pace: 0.988 },
  { num: 6, code: 'HAD', team: 'VRB', pace: 0.985 },
  { num: 30, code: 'LAW', team: 'RBR', pace: 0.992 },
  { num: 87, code: 'BEA', team: 'HAA', pace: 0.983 },
  { num: 31, code: 'OCO', team: 'HAA', pace: 0.982 },
  { num: 18, code: 'STR', team: 'AMR', pace: 0.980 },
  { num: 27, code: 'HUL', team: 'AUD', pace: 0.979 },
  { num: 5, code: 'BOR', team: 'AUD', pace: 0.977 },
  { num: 43, code: 'COL', team: 'ALP', pace: 0.976 },
  { num: 41, code: 'LIN', team: 'VRB', pace: 0.974 },
  { num: 11, code: 'PER', team: 'CAD', pace: 0.975 },
];

export const COMPOUND_COLOR: Record<string, string> = {
  S: '#ef4444',
  M: '#facc15',
  H: '#f8fafc',
  I: '#22c55e',
};

export const TOTAL_LAPS = 3;
export const RAW_TO_UNITS = 0.1;
export const PIT_SPEED = 22.22; // 80 km/h in m/s
export const SEASON_ROUNDS: CircuitSlug[] = ['suzuka', 'monaco', 'monza', 'lusail'];
export const F1_POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
