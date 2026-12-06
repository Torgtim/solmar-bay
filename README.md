> **Generated with Claude for a test or project.**

# Solmar Bay

**Play:** https://torgtim.github.io/solmar-bay/

An open-world driving and exploration game set in a sunny, original coastal city.
It runs in the browser on PC and on phones, with no install and no build step,
so it can be hosted as-is on GitHub Pages.

**Stage 1** contains the island district of Solmar Bay: Art Deco hotels with
neon signs, a palm-lined promenade, a beach with surf, a park, glass towers,
a causeway bridge to the mainland skyline, a full day/night cycle, a walking and
running character, and four drivable cars with real suspension physics.

It also has:

- **Weapons**: pistol, SMG, pump shotgun and carbine with hitscan ballistics,
  recoil, reloading, headshots, muzzle flash, tracers and impact effects.
  On touch screens, FIRE auto-aims at the nearest person in front of you.
- **Shops**: *Bayline Arms* (guns, ammo, body armour), *Seabreeze Threads*
  (outfits) and *Coral Auto Body* (drive in for a repair and respray, which also
  shakes off the police if they can't see you). Shops show as squares on the radar.
- **Police**: a 0–5 star wanted level. Crimes only count when someone sees them.
  Patrol cars with sirens route through the street grid to you; officers get out
  to arrest you at one star and shoot from two stars. Leave the search area and
  stay out of sight to lose them. You wake up at the hospital or the police
  station (minus a fee) if you are knocked out or arrested.
- **Pedestrians** walk the sidewalks, panic at gunfire and drop cash.
- Cars can be shot up: they smoke, catch fire and explode.

## Play on GitHub Pages

1. Create a new repository on GitHub (public, or private with Pages enabled on your plan).
2. Upload **everything in this folder** to the root of the repository
   (`index.html` must be at the top level; keep the `.nojekyll` file).
3. Go to **Settings → Pages**, choose **Deploy from a branch**, branch `main`, folder `/ (root)`, and save.
4. After a minute the game is live at `https://<your-user>.github.io/<repo>/`.

To test locally, serve the folder with any static server (ES modules do not load from `file://`):

```
python3 -m http.server 8000
# open http://localhost:8000
```

On a phone: open the link, tap **PLAY**, and turn the phone sideways. "Add to Home Screen"
gives a full-screen app on iPhone.

## Controls

| | PC | Gamepad | Touch |
|---|---|---|---|
| Move / steer | W A S D | Left stick | Left thumb (floating stick) |
| Look | Mouse | Right stick | Drag on the right side |
| Sprint / walk | Shift / Ctrl | X | Lightning button |
| Jump / handbrake | Space | A / B | Arrow / HB |
| Gas / brake-reverse | W / S | RT / LT | GAS / BRAKE |
| Enter / exit car | F | Y | Car button / EXIT |
| Horn, camera, look back | H, V, C | L3, Back, R3 | HORN, CAM |
| Reset flipped car | R | D-pad up | automatic |
| Aim / shoot | Right / left mouse | LT / RT | AIM (toggle) / FIRE |
| Next weapon / pick | Q / 1–5 | LB | WPN / GUN |
| Reload | R | B | RLD |
| Enter a shop | F (in the marker) | Y | Car/shop button |
| Menu | Esc | Start | II |

## Graphics settings

The game picks a preset from the device (High on PC, Medium on phones, Low on
low-memory phones). Presets change shadow resolution, post-processing (bloom,
MSAA, ambient occlusion on Ultra), view distance, texture resolution and the
number of parked cars. Dynamic resolution lowers the render scale automatically
if the frame rate drops.

## Project layout

```
index.html, css/, manifest.webmanifest   page, HUD and menus
js/main.js                 boot sequence and main loop
js/config.js               quality presets and saved settings
js/materials.js            textures and shader patches (lit windows, wet sand, wind)
js/core/                   renderer + post-processing, physics, input, audio
js/world/                  city plan, buildings, props, water, bridge, sky, signals, shops, pickups
js/entities/               human animation, player, NPCs, pedestrians, cars, car physics
js/combat/                 weapons, shooting, particle effects
js/police/                 wanted level, patrol cars, officers, road-following AI driver
js/ui/                     HUD with radar, touch controls, menus
lib/                       three.js r187 and Rapier 0.21 (vendored, no CDN needed)
assets/                    generated textures, the human mesh, fonts, icons
tools/                     generators for textures and the human mesh, car physics test
```

## Regenerating assets

All textures and the character mesh are made by code in `tools/`:

```
pip install numpy scipy pillow scikit-image fast-simplification
python3 tools/gen_textures.py assets/textures
python3 tools/gen_character.py assets/models
```

`tools/vehicle_test.mjs` simulates every car headlessly (0–100 km/h, top speed,
braking distance, cornering). Run it with `npm i three @dimforge/rapier3d-compat`
and `node tools/vehicle_test.mjs`.

## Kort på norsk

Spillet har våpen, butikker (våpen, klær, verksted), politi med 0–5 stjerner og fotgjengere.
Last opp alt i denne mappa til et GitHub-repo, slå på **Settings → Pages** (branch `main`, mappe `/`),
og spillet ligger på `https://<brukernavn>.github.io/<repo>/` etter et minutt. Fungerer med mus og
tastatur, håndkontroll og touch.
