#!/usr/bin/env python3
"""Turn an OpenStreetMap extract into building footprints aligned with an OpenF1 track.

OpenF1 positions use an unknown local frame (decimetres, arbitrary rotation), so the OSM
raceway is fitted onto the OpenF1 lap with a rigid 2D transform (ICP, with reflection
check). Buildings are then written in the OpenF1 frame so the game can place them with
the same transform it uses for the track.

    curl -o monaco.osm "https://api.openstreetmap.org/api/0.6/map?bbox=7.415,43.731,7.432,43.745"
    python3 tools/osm_buildings.py monaco monaco.osm

Map data (c) OpenStreetMap contributors, ODbL.
"""
import json
import math
import sys
import xml.etree.ElementTree as ET

import numpy as np
from scipy.spatial import cKDTree

LEVEL_H = 3.2
MAX_DIST = {'monaco': 650, 'lusail': 900, 'monza': 700, 'suzuka': 800}


def load_osm(path):
    root = ET.parse(path).getroot()
    nodes = {n.get('id'): (float(n.get('lat')), float(n.get('lon'))) for n in root.iter('node')}
    ways = []
    for w in root.iter('way'):
        tags = {t.get('k'): t.get('v') for t in w.iter('tag')}
        refs = [nd.get('ref') for nd in w.iter('nd')]
        ways.append((w.get('id'), tags, [nodes[r] for r in refs if r in nodes]))
    # Street circuits (Monaco) are a route relation over public roads rather than highway=raceway
    circuit_ways = set()
    for rel in root.iter('relation'):
        tags = {t.get('k'): t.get('v') for t in rel.iter('tag')}
        label = (tags.get('name', '') + tags.get('wikipedia', '')).lower()
        if 'circuit' in label and tags.get('type') in ('route', 'circuit', 'multilinestring', None):
            circuit_ways.update(m.get('ref') for m in rel.iter('member') if m.get('type') == 'way')
    ways = [(wid, dict(tags, highway='raceway') if wid in circuit_ways else tags, pts) for wid, tags, pts in ways]
    return ways


def project(latlon, lat0, lon0):
    lat = np.radians(np.array([p[0] for p in latlon]))
    lon = np.radians(np.array([p[1] for p in latlon]))
    R = 6378137.0
    x = (lon - math.radians(lon0)) * math.cos(math.radians(lat0)) * R
    y = (lat - math.radians(lat0)) * R
    return np.stack([x, y], 1)


def rigid_fit(src, dst):
    """Least-squares rotation+translation mapping src -> dst (2D Kabsch, reflection allowed by caller)."""
    cs, cd = src.mean(0), dst.mean(0)
    H = (src - cs).T @ (dst - cd)
    U, _, Vt = np.linalg.svd(H)
    Rm = Vt.T @ U.T
    if np.linalg.det(Rm) < 0:
        Vt[1] *= -1
        Rm = Vt.T @ U.T
    return Rm, cd - cs @ Rm.T


def icp(src, tree, dst, R0, t0, iters=60):
    R, t = R0, t0
    for _ in range(iters):
        cur = src @ R.T + t
        d, idx = tree.query(cur)
        keep = d < max(15.0, np.percentile(d, 85))
        R, t = rigid_fit(src[keep], dst[idx[keep]])
    d, _ = tree.query(src @ R.T + t)
    return R, t, float(np.median(d))


def main(circuit, osm_path):
    track = json.load(open(f'data/{circuit}-track.json'))['track']
    trk = np.array(track, float) / 10.0  # OpenF1 decimetres -> metres
    ways = load_osm(osm_path)
    race = [p for _, tags, pts in ways if tags.get('highway') == 'raceway' for p in pts]
    lat0 = sum(p[0] for p in race) / len(race)
    lon0 = sum(p[1] for p in race) / len(race)
    race_xy = project(race, lat0, lon0)
    # densify raceway so nearest-point matching is smooth
    dense = []
    for _, tags, pts in ways:
        if tags.get('highway') != 'raceway' or len(pts) < 2:
            continue
        xy = project(pts, lat0, lon0)
        for a, b in zip(xy[:-1], xy[1:]):
            n = max(1, int(np.linalg.norm(b - a) / 2))
            for k in range(n):
                dense.append(a + (b - a) * k / n)
    dst = np.array(dense) if dense else race_xy
    tree = cKDTree(dst)

    best = None
    for flip in (1, -1):
        src = trk * np.array([1, flip])
        for deg in range(0, 360, 6):
            a = math.radians(deg)
            R0 = np.array([[math.cos(a), -math.sin(a)], [math.sin(a), math.cos(a)]])
            t0 = dst.mean(0) - src.mean(0) @ R0.T
            R, t, err = icp(src, tree, dst, R0, t0, iters=25)
            if best is None or err < best[0]:
                best = (err, flip, R, t)
    err, flip, R, t = best
    src = trk * np.array([1, flip])
    R, t, err = icp(src, tree, dst, R, t, iters=80)
    print(f'{circuit}: raceway fit median error {err:.1f} m (flip={flip})')

    # inverse: OSM metres -> OpenF1 decimetres
    Rinv = R.T
    track_tree = cKDTree(src @ R.T + t)
    limit = MAX_DIST.get(circuit, 700)
    def to_raw(xy):
        local = (xy - t) @ Rinv.T
        local[:, 1] *= flip
        return [[round(px * 10), round(py * 10)] for px, py in local]  # back to OpenF1 decimetres

    nvec = np.array([0.0, 1.0]) @ Rinv.T
    north = [round(float(nvec[0]), 4), round(float(nvec[1] * flip), 4)]
    road_w = {'motorway': 14, 'trunk': 12, 'primary': 11, 'secondary': 10, 'tertiary': 9, 'unclassified': 7,
              'residential': 7, 'living_street': 6, 'service': 5, 'pedestrian': 6, 'footway': 2.5, 'steps': 2.5}
    area_kind = {'park': 'park', 'garden': 'park', 'grass': 'park', 'pitch': 'park', 'recreation_ground': 'park',
                 'parking': 'paved', 'square': 'paved', 'marketplace': 'paved', 'water': 'water', 'marina': 'water'}
    roads, areas = [], []
    for wid, tags, pts in ways:
        if len(pts) < 2:
            continue
        xy = project(pts, lat0, lon0)
        d, _ = track_tree.query(xy)
        if d.min() > limit:
            continue
        hw = tags.get('highway')
        if hw in road_w and not tags.get('tunnel') and hw != 'raceway':
            roads.append({'p': to_raw(xy), 'w': road_w[hw]})
            continue
        kind = None
        for key in ('leisure', 'landuse', 'amenity', 'place', 'natural'):
            kind = kind or area_kind.get(tags.get(key, ''))
        if kind and len(pts) >= 4:
            areas.append({'p': to_raw(xy), 'k': kind})

    out = []
    for wid, tags, pts in ways:
        b = tags.get('building') or tags.get('building:part')
        if not b or len(pts) < 4:
            continue
        xy = project(pts, lat0, lon0)
        if np.allclose(xy[0], xy[-1]):
            xy = xy[:-1]
        d, _ = track_tree.query(xy.mean(0))
        if d > limit:
            continue
        area = 0.5 * abs(np.dot(xy[:, 0], np.roll(xy[:, 1], 1)) - np.dot(xy[:, 1], np.roll(xy[:, 0], 1)))
        if area < 12:
            continue
        h = None
        for key in ('height', 'building:height'):
            try:
                h = float(tags[key].replace('m', '').strip())
                break
            except (KeyError, ValueError):
                pass
        levels = None
        try:
            levels = float(tags.get('building:levels'))
        except (TypeError, ValueError):
            pass
        if h is None and levels:
            h = levels * LEVEL_H + 1.0
        try:
            minh = float(tags.get('min_height', 0) or 0)
        except ValueError:
            minh = 0
        poly = to_raw(xy)
        rec = {'p': poly, 't': b}
        if h:
            rec['h'] = round(h, 1)
        if minh:
            rec['m'] = round(minh, 1)
        if tags.get('name'):
            rec['n'] = tags['name']
        if tags.get('roof:shape'):
            rec['r'] = tags['roof:shape']
        for ck in ('building:colour', 'roof:colour'):
            if tags.get(ck):
                rec['c' if ck.startswith('building') else 'rc'] = tags[ck]
        out.append(rec)
    json.dump({'source': 'OpenStreetMap contributors (ODbL)', 'fitErrorM': round(err, 1), 'north': north,
               'buildings': out, 'roads': roads, 'areas': areas},
              open(f'data/{circuit}-buildings.json', 'w'), separators=(',', ':'))
    print(f'{circuit}: {len(out)} buildings, {len(roads)} roads, {len(areas)} areas, north={north}')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
