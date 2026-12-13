# APEX F1

An open-source F1 racing game that runs in the browser (desktop and phone). Drive real circuits at 1:1 scale against 21 AI rivals.

- Circuits: Suzuka, Monaco, Monza, Lusail (track shapes from OpenF1 GPS data, real OpenStreetMap buildings).
- Weather: day, sunset, night, storm.
- Cameras: chase, cockpit, T-cam, wing, rear, TV, heli, photo.
- Tyre physics, gearbox, DRS/ERS, pit stops, season mode, upgrades and ghost laps.

## Run locally

It is a static site with no build step:

```bash
python3 -m http.server 4173
```

Then open http://localhost:4173.

URL options: `?look=real|lite|toon` picks the graphics look, `?cine=1` enables the trailer camera mode.

See [docs/STORY.md](docs/STORY.md) for the visual direction.

## Credits

- Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, available under the Open Database License (ODbL).
- Circuit geometry from [OpenF1](https://openf1.org).
- [three.js](https://threejs.org) (MIT), vendored in `vendor/`.
- HDRI skies (`citrus_orchard_puresky`, `belfast_sunset_puresky`, `clarens_night_01`, `kloofendal_overcast_puresky`) and photographic PBR textures (`asphalt_track`, `asphalt_pit_lane`, `aerial_grass_rock`, `brushed_concrete`) from [Poly Haven](https://polyhaven.com) (CC0).
- Recorded F1 engine loop derived from Wikimedia Commons `File:Brawn-Mercedes BGP 001 (2009).ogg` (CC BY-SA 3.0).

### 2026 car models

The following models in `assets/models/` are by **Dave Love SketchFab / Tyler_Dave**, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), not the code's MIT licence. Obtained through the [upstream conversion and attribution record](https://github.com/Rayman0106/f1-economics-3d-deck/blob/main/assets/asset-sources.json). For this game the meshes were simplified and Meshopt-compressed, textures resized and converted to WebP, and materials, scale and animation pivots adapted.

- [McLaren MCL40](https://sketchfab.com/3d-models/2026-mclaren-mcl40-96214ad5624f42a0861f77008f8d29e7)
- [Ferrari SF-26](https://sketchfab.com/3d-models/2026-ferrari-sf-26-e5ca6cecdc42449283f4bed27360f2a7)
- [Mercedes W17](https://sketchfab.com/3d-models/2026-mercedes-w17-b806f1e70aa343219e7158169549b97b)
- [Red Bull RB22](https://sketchfab.com/3d-models/2026-redbull-rb22-0a3d24a58e0549d591a5a48c22eec383)
- [Aston Martin AMR26](https://sketchfab.com/3d-models/2026-aston-martin-amr26-a50d1c7bc086455c9412470d93fc3fc7)
- [Williams FW48](https://sketchfab.com/3d-models/2026-williams-fw48-4efa51e6d64a4192a83418f1b715c671)
- [Haas VF-26](https://sketchfab.com/3d-models/2026-haas-vf-26-1f41e03886724bc6acd16c92402989bc)
- [Audi R26](https://sketchfab.com/3d-models/2026-audi-r26-32bf228264b047669b100b0f1b8769ac)
- [Cadillac MAC26](https://sketchfab.com/3d-models/2026-cadillac-mac-26-95bcd37aa7c649779efc33b90b6c023e)

Alpine and Racing Bulls use the built-in procedural cars. Lite loads the player's model only. All teams fall back to procedural cars if a model fails to load. Team and sponsor marks remain the property of their respective owners.

This is a fan project and is not affiliated with Formula 1 or the FIA.
