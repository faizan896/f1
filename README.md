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

This is a fan project and is not affiliated with Formula 1 or the FIA.
