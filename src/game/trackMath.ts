import * as THREE from 'three';
import { CIRCUITS, CircuitSlug, RAW_TO_UNITS } from './constants';

export interface TrackPoint {
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
  nx: number;
  nz: number;
  curv: number;
  s: number;
  u: number;
  kerb: boolean;
}

export interface BuildingFootprint {
  pts: [number, number][];
  h: number;
  type: string;
  cx: number;
  cz: number;
}

export interface CircuitData {
  slug: CircuitSlug;
  pts: TrackPoint[];
  totalLen: number;
  centerX: number;
  centerZ: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  buildings: BuildingFootprint[];
  pitStartU: number;
  pitEndU: number;
}

const cache = new Map<CircuitSlug, CircuitData>();

export async function loadCircuitData(slug: CircuitSlug): Promise<CircuitData> {
  const hit = cache.get(slug);
  if (hit) return hit;

  const cfg = CIRCUITS[slug];
  const [trackRes, bldRes] = await Promise.all([
    fetch(`./data/${slug}-track.json`),
    fetch(`./data/${slug}-buildings.json`).catch(() => null),
  ]);
  const trackJson = await trackRes.json();
  const rawPts: [number, number][] = trackJson.track || trackJson;

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [rx, ry] of rawPts) {
    if (rx < minX) minX = rx;
    if (rx > maxX) maxX = rx;
    if (ry < minY) minY = ry;
    if (ry > maxY) maxY = ry;
  }
  const cxRaw = (minX + maxX) * 0.5;
  const cyRaw = (minY + maxY) * 0.5;

  // Build smooth closed Catmull-Rom spline at true 1:1 scale
  const ctrl: THREE.Vector3[] = [];
  const stride = Math.max(1, Math.floor(rawPts.length / 260));
  for (let i = 0; i < rawPts.length; i += stride) {
    const [rx, ry] = rawPts[i];
    ctrl.push(new THREE.Vector3((rx - cxRaw) * RAW_TO_UNITS, 0, -(ry - cyRaw) * RAW_TO_UNITS));
  }
  const curve = new THREE.CatmullRomCurve3(ctrl, true, 'catmullrom', 0.45);
  const rawLen = curve.getLength();
  const N = Math.max(480, Math.round(rawLen / 4.0));
  const spaced = curve.getSpacedPoints(N);
  spaced.pop(); // closed loop

  // Compute elevation per circuit
  const elevAt = (u: number): number => {
    if (slug === 'monaco') {
      // Sainte Devote climb to Casino (~38m), drop to Fairmont & Portier, flat seafront
      const climb = Math.sin(Math.max(0, Math.min(1, (u - 0.04) / 0.38)) * Math.PI);
      return Math.max(0, climb) * 28;
    }
    if (slug === 'suzuka') {
      // Authentic figure-8 overpass bridge around u ~ 0.48
      const d = Math.abs(((u - 0.48 + 1.5) % 1) - 0.5);
      const bridge = Math.max(0, Math.cos(Math.min(1, d / 0.08) * Math.PI * 0.5));
      return bridge * bridge * 8.5 + (Math.sin(u * Math.PI * 4) + 1) * 1.1;
    }
    return 0;
  };

  const pts: TrackPoint[] = [];
  let accS = 0;
  let wMinX = Infinity, wMaxX = -Infinity, wMinZ = Infinity, wMaxZ = -Infinity;

  for (let i = 0; i < spaced.length; i++) {
    const p = spaced[i];
    const pPrev = spaced[(i - 1 + spaced.length) % spaced.length];
    const pNext = spaced[(i + 1) % spaced.length];
    const u = i / spaced.length;
    const y = elevAt(u);
    const yPrev = elevAt(((i - 1 + spaced.length) % spaced.length) / spaced.length);
    const yNext = elevAt(((i + 1) % spaced.length) / spaced.length);

    if (i > 0) accS += p.distanceTo(pPrev);

    const tx = pNext.x - pPrev.x;
    const ty = yNext - yPrev;
    const tz = pNext.z - pPrev.z;
    const tLen = Math.hypot(tx, ty, tz) || 1;
    const ux = tx / tLen, uy = ty / tLen, uz = tz / tLen;
    const hLen = Math.hypot(tx, tz) || 1;
    const nx = -tz / hLen;
    const nz = tx / hLen;

    // Smoothed curvature
    const v1x = p.x - pPrev.x, v1z = p.z - pPrev.z;
    const v2x = pNext.x - p.x, v2z = pNext.z - p.z;
    const a1 = Math.atan2(v1x, v1z), a2 = Math.atan2(v2x, v2z);
    let da = a2 - a1;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    const curv = Math.abs(da) * 14;

    if (p.x < wMinX) wMinX = p.x;
    if (p.x > wMaxX) wMaxX = p.x;
    if (p.z < wMinZ) wMinZ = p.z;
    if (p.z > wMaxZ) wMaxZ = p.z;

    pts.push({
      x: p.x, y, z: p.z,
      tx: ux, ty: uy, tz: uz,
      nx, nz,
      curv,
      s: accS,
      u,
      kerb: curv > 0.24,
    });
  }

  // Load real OSM buildings transformed into the exact same world coordinates
  const buildings: BuildingFootprint[] = [];
  if (bldRes && bldRes.ok) {
    try {
      const bJson = await bldRes.json();
      const rawB = bJson.buildings || [];
      // Filter to buildings near the track (within 320m) and cap cleanly for high FPS
      for (let i = 0; i < rawB.length && buildings.length < 750; i++) {
        const b = rawB[i];
        if (!b.p || b.p.length < 3) continue;
        const wPts: [number, number][] = b.p.map(([bx, by]: [number, number]) => [
          (bx - cxRaw) * RAW_TO_UNITS,
          -(by - cyRaw) * RAW_TO_UNITS,
        ]);
        let bcx = 0, bcz = 0;
        for (const [wx, wz] of wPts) { bcx += wx; bcz += wz; }
        bcx /= wPts.length; bcz /= wPts.length;
        // Skip buildings overlapping the track or pit lane
        let minDist2 = Infinity;
        for (let k = 0; k < pts.length; k += 4) {
          const dx = bcx - pts[k].x, dz = bcz - pts[k].z;
          const d2 = dx * dx + dz * dz;
          if (d2 < minDist2) minDist2 = d2;
        }
        const clearR = cfg.trackHalfW + 14;
        if (minDist2 < clearR * clearR || minDist2 > 340 * 340) continue;
        buildings.push({
          pts: wPts,
          h: Math.max(4.5, Math.min(48, b.h || 9)),
          type: b.t || 'res',
          cx: bcx,
          cz: bcz,
        });
      }
    } catch {
      // Optional city data fallback
    }
  }

  const data: CircuitData = {
    slug,
    pts,
    totalLen: accS + spaced[0].distanceTo(spaced[spaced.length - 1]),
    centerX: (wMinX + wMaxX) * 0.5,
    centerZ: (wMinZ + wMaxZ) * 0.5,
    minX: wMinX, maxX: wMaxX, minZ: wMinZ, maxZ: wMaxZ,
    buildings,
    pitStartU: 0.94,
    pitEndU: 0.06,
  };
  cache.set(slug, data);
  return data;
}

export function sampleTrack(data: CircuitData, uRaw: number): TrackPoint {
  const pts = data.pts;
  const n = pts.length;
  const u = ((uRaw % 1) + 1) % 1;
  const f = u * n;
  const i0 = Math.floor(f) % n;
  const i1 = (i0 + 1) % n;
  const t = f - Math.floor(f);
  const a = pts[i0], b = pts[i1];
  const tx = a.tx + (b.tx - a.tx) * t;
  const ty = a.ty + (b.ty - a.ty) * t;
  const tz = a.tz + (b.tz - a.tz) * t;
  const tl = Math.hypot(tx, ty, tz) || 1;
  const nx = a.nx + (b.nx - a.nx) * t;
  const nz = a.nz + (b.nz - a.nz) * t;
  const nl = Math.hypot(nx, nz) || 1;
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    tx: tx / tl,
    ty: ty / tl,
    tz: tz / tl,
    nx: nx / nl,
    nz: nz / nl,
    curv: a.curv + (b.curv - a.curv) * t,
    s: a.s + (b.s - a.s) * t,
    u,
    kerb: a.kerb || b.kerb,
  };
}

export function nearestTrackPoint(
  data: CircuitData,
  wx: number,
  wz: number,
  hintU?: number
): { pt: TrackPoint; lat: number; dist: number } {
  const pts = data.pts;
  const n = pts.length;
  let bestI = 0;
  let bestD2 = Infinity;

  if (hintU != null) {
    const center = Math.floor((((hintU % 1) + 1) % 1) * n);
    for (let k = -26; k <= 26; k++) {
      const i = (center + k + n) % n;
      const dx = wx - pts[i].x, dz = wz - pts[i].z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) { bestD2 = d2; bestI = i; }
    }
  } else {
    for (let i = 0; i < n; i++) {
      const dx = wx - pts[i].x, dz = wz - pts[i].z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) { bestD2 = d2; bestI = i; }
    }
  }

  const pt = pts[bestI];
  const dx = wx - pt.x, dz = wz - pt.z;
  const along = dx * pt.tx + dz * pt.tz;
  const uFine = ((pt.u + along / data.totalLen) % 1 + 1) % 1;
  const finePt = sampleTrack(data, uFine);
  const fdx = wx - finePt.x, fdz = wz - finePt.z;
  const lat = fdx * finePt.nx + fdz * finePt.nz;
  return { pt: finePt, lat, dist: Math.hypot(fdx, fdz) };
}

export function profileSpeed(data: CircuitData, u: number): number {
  let maxCurv = 0;
  for (let k = 0; k <= 10; k++) {
    const p = sampleTrack(data, u + (k * 12) / data.totalLen);
    if (p.curv > maxCurv) maxCurv = p.curv;
  }
  // Real F1 cornering speed curve: 335 km/h (93 m/s) straights down to ~72 km/h (20 m/s) hairpins
  return Math.max(20, Math.min(93, 93 / (1 + maxCurv * 2.15)));
}
