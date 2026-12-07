# APEX GP: the story, and the kind of realism we want

## 1. The story

**You are the rookie who got the call-up.** It is 2026. A seat opened on the grid, and you start at the back, P12, at real circuits: Suzuka, Monaco, Monza and Lusail. Every weekend you see the world the way an F1 fan sees it on TV and at the track:

- the paddock and pit lane at dawn,
- the city and the crowds around the circuit,
- the race under a real sun or real floodlights,
- your crew changing four tyres in 2.4 seconds while the leader goes past.

The game tells that story through **places**, not cutscenes. Each circuit should feel like a real place you could visit.

## 2. The kind of realism: "real world, clean miniature"

The Minecraft video you sent is the model to learn from. Its shapes are simple blocks. It looks real for three reasons:

1. **Light and air.** It has one consistent sun, soft sky light and soft shadows, haze that turns distant buildings blue-grey, warm golden hours and a glow around the sun.
2. **Real places at real size.** The cities, bridges and landmarks are where they are in real life and at their real size.
3. **Density without mess.** Every block of the city has something in it: roofs, trees, streets. But nothing floats, overlaps or clashes.

**Our version:** simple, clean shapes (our identity) with real scale, real places, real procedures and real light. We drop anything that only exists in arcade games.

## 3. The seven rules every element must pass

| # | Rule | Test |
|---|---|---|
| 1 | **It exists at a real Grand Prix** | Would you see it on F1 TV or at the track? If not, remove it. |
| 2 | **Real size, real place** | It is measured in metres and placed where it is in real life (OpenF1 and OpenStreetMap data). |
| 3 | **One light** | Everything is lit by the same sun and sky. No fake glows, no black outlines, no flat colours. |
| 4 | **Nothing overlaps, nothing floats** | No geometry clips through other geometry. UI sits only where F1 TV puts graphics. |
| 5 | **Clean detail** | Each surface has its real details (seams, lines, logos, wear), drawn with simple shapes and without visual noise. |
| 6 | **It moves like the real thing** | Cars, crew, crowd, flags, cameras and weather move the way they do in reality. |
| 7 | **It runs on a phone** | 60 fps on a mid-range phone, so it can later ship as an app. |

## 4. Audit of the current game against the rules

**Remove** (fails rule 1 or rule 4):
- Floating driver name tags above every car. They pile up and cover the road.
- "LEFT TURN / RIGHT TURN" arrows and corner cue signs. Real tracks have braking boards only.
- Overhead "APEX GP", "DRS ZONE" and "LUSAIL CIRCUIT" banner bridges in random places.
- Radial speed lines, "OVERTAKE!" pop-ups and full-width banners.
- The circling TV helicopter, puffy box clouds and generic dune/hill cones.
- Black ink outlines and two-tone toon shading. They break rule 3.

**Rebuild** (it belongs at a GP but looks wrong):
- **Lighting and atmosphere:** physically based sun and sky, soft shadows, ambient occlusion, distance haze, bloom, a colour grade for each time of day, and real floodlights at night.
- **Broadcast UI:** an F1 TV-style timing tower, a small speed and gear display, and a team-radio ticker. Nothing covers the road.
- **2026 car:** proper silhouette, wheels, halo, wings and liveries with smooth simple shapes and no clipping.
- **Pit crew:** human figures in race suits and helmets. Front and rear jack, three crew per wheel (gun, off, on), a lollipop or release light, tyre blankets, a stop on the marks, then release.
- **Pit lane and garages:** real pit-lane markings, real garage interiors with the car on stands, team branding, and the pit exit light.
- **Trackside:** real kerb profiles, run-off paint, TecPro and armco barriers, catch-fence posts, marshal posts with flags, advertising hoardings, TV camera platforms and grandstands with crowds.
- **Cities (OpenStreetMap):** believable materials and roofs, streets with markings, trees and parked cars. No dark flat blocks next to the track.
- **Circuit landmarks:** only real ones, such as the Monaco casino, harbour and tunnel, the Suzuka ferris wheel and figure-8 bridge, the Monza podium and old banking, and Lusail's floodlights and grandstand.

**Keep** (passes the rules):
- 1:1 circuits from OpenF1, the OpenStreetMap buildings and streets, and the physics, gearbox and assists.
- AI personalities, race-engineer radio, strategy, the season, upgrades and ghosts.
- The camera set: chase, cockpit, T-cam, TV and photo.

## 5. Build order (one at a time, each checked against the rules)

1. **Light and atmosphere.** This makes the biggest difference and is the main lesson from your video. *(Done: real light is the default.)*
2. **Clean broadcast UI.** Remove every overlap. *(Done: nothing is drawn over the road; controls live behind MENU.)*
3. **2026 car model and liveries.** *(Done: smooth lofted body, airfoil wings, rounded tyres, 11 team liveries.)*
4. **Track surface and trackside** for each circuit. *(Done: kerbs only at corners, thin white track-limit lines, TecPro at corners and concrete walls with hoardings elsewhere, fine catch fences, dark marshal panels, grass ground at Monza and Suzuka.)*
5. **Cities and landmarks.** *(Done: varied Riviera and modern facades with glass reflections, shopfronts and sparse night windows, real asphalt streets with markings draped onto hills, Monaco harbour yachts and Casino domes, park trees, moonlit Lusail night ground and PBR landmarks.)*
6. **Pit lane, garages and a realistic human pit crew.** *(Done: 16-person articulated human pit crew with helmets, visors, bending legs and reaching arms, 3-per-wheel gunner/tyre-off/tyre-on choreography, wheel guns, tilting jacks, Pirelli compound rings, yellow pit-box stop marks and overhead gantry with live red/amber/green release light.)*
7. **Life:** crowds, marshals, flags and moving cameras. *(Done: 3D instanced cheering grandstand crowds on clean concrete tiers, PBR waving flags, FIA orange-overalled trackside marshals behind barriers with live green/yellow/chequered flags and FIA LED panels, and open-frame TV scaffold towers with panning cameras and human operators tracking the cars.)*
8. **Trailer v2,** made only after steps 1 to 7 pass the rules. *(Done: 37s 720p 24fps real-light GTAO trailer showcasing Monaco golden hour  night, Suzuka cherry blossoms  sunset, Monza 340 km/h grid, Lusail night floodlights, and close-up 16-person Ferrari pit stop.)*
