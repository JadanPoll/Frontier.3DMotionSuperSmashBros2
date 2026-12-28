# Game Discs Architecture & Roadmap (Manifold Console Alignment)

## 1. Per-Disc Folder Layout (inspired by `Manifold_Console`)

Each game disc lives in its own folder under `ui/js/games/`, mirroring [`Manifold_Console`](https://github.com/JadanPoll/Manifold_Console)'s `Applications/<AppName>/` and `AppOS/Contracts/` model:

```text
ui/js/games/
  catalog.js            # Aggregates every disc's manifest (mirrors AppOS/Runtime/catalog.py)
  assets.js             # Shared procedural MIT-clean sprites (creatures, karts, P1/P2 badges)
  explore/
    manifest.js         # Capability contract (hand.pose, hand.tilt, hand.2p_dropin, render.canvas3d)
    disc.js             # Pal & Trail Explore (1P/2P auto drop-in split-screen)
  race/
    manifest.js         # Capability contract (hand.pose, hand.tilt, hand.2p_dropin, render.pseudo3d)
    disc.js             # All-Stars Turbo (1P/2P auto drop-in split-screen + boost pads)
  smash/
    manifest.js         # Contract for Smash Arena (core fighter in ui/js/engine.js & renderer.js)
  zones/
    manifest.js         # Contract for Zones Party (core bubbles in ui/js/evaluators.js)
```

### How this maps to `Manifold_Console`
| Manifold Console Concept | Motion Smash 3D Equivalent |
| --- | --- |
| `AppOS/Contracts/app.example.json` | Each disc's `manifest.js` (id, genre, capabilities, splitScreen, controls) |
| `AppOS/Runtime/catalog.py` | `ui/js/games/catalog.js` |
| `Applications/<App>/` | `ui/js/games/<disc>/` |
| `Playroom/` (signal playground & testbeds) | **Dojo** (`ui/js/dojo.js`) — 25-sign lab + SVG diagrams + transition reports |
| `AppOS/Latent/` (evidence export / observability) | `DIAG` & `DOJO REPORT` clipboard snapshots (`ui/js/telemetry.js`) |
| Device-agnostic input contracts | `readGameHand()` feeds normalized P1 & P2 inputs into every disc |

## 2. Always-On 2P Drop-In Standard
- Third-person, bright daylight, family-friendly games — **no FPS discs**.
- Whenever the 2nd ("right-hand") `liveP2Hand` enters frame (or Force 2P is toggled), every split-screen disc automatically splits vertically into **P1 (left, cyan badge)** and **P2 (right, rose badge)** and draws the other player inside the same world/track.

## 3. Nintendo / SEGA Family Disc Lineup

| Disc | Inspiration | Status | 2P Mode | Next Upgrades |
| --- | --- | --- | --- | --- |
| **Smash Arena** (`smash`) | Super Smash Bros. | Playable | Shared stage drop-in | Stage variants, stocks/items, epic hitstop & KO blast zones |
| **Pal & Trail Explore** (`explore`) | Pokémon / Palworld | Playable (`v6.0.0`) | Split-screen co-op | Catch animations, Pal dex/party follow, biome props & shrines |
| **All-Stars Turbo** (`race`) | Sonic & SEGA All-Stars Racing / OutRun | Playable (`v6.0.0`) | Split-screen versus | Multi-track select, drift mini-turbo, item boxes |
| **Zones Party** (`zones`) | WarioWare / Mario Party | Playable base | Planned 2P duel | 5-second microgames (Balloon Pop, Rhythm Bubbles, Dodge Rain) |
| **Sky-Course 3D** | Super Mario 3D World | Concept | Split-screen co-op | Bouncing pads, coin trails, moving platforms & flagpoles |

## 4. Clean MIT / CC0 Asset Sources (Zero-Risk)
- **Procedural built-in (current):** `ui/js/games/assets.js` — instant 60 FPS on iPad Safari with zero network fetches.
- **CC0 3D / 2D packs to adopt if/when moving to WebGL/Three.js:**
  - [Kenney.nl](https://kenney.nl/assets) (CC0 — Kart Kit, Platformer Kit, Nature Kit, UI icons)
  - [Quaternius](https://quaternius.com/) (CC0 — Low-poly animated creatures, characters, trees)
  - [jakesgordon/javascript-racer](https://github.com/jakesgordon/javascript-racer) (MIT — classic segmented pseudo-3D road math reference)
  - [OpenGameArt.org](https://opengameart.org/) (filter strictly for CC0 / MIT)
