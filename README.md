# Frontier 3D Motion Super Smash Bros v2

Zero-drift, real-time 3D hand & pose matching powering a modular suite of family-friendly **Game Discs** on iPad Safari and desktop — **all before even turning on full-body tracking!**

No DBSCAN. No PCA. No `StandardScaler`. Zero build step. Runs directly in the browser at ~19 ms MediaPipe inference with **`err=0`** and automatic **2-Player drop-in split-screen** when a second hand appears.

| Pal & Trail Explore (`v6.0.x`) | All-Stars Turbo (`v6.0.x`) |
| :---: | :---: |
| ![Pal & Trail Explore — sunlit 3rd-person 3D creature-catch with A. READ / B. ACTION intent HUD](docs/images/explore-pals.jpg) | ![All-Stars Turbo — OutRun-style pseudo-3D kart racer with boost pads & nitro](docs/images/race-turbo.jpg) |

## Playable Game Discs (`ui/js/games/`)

Each disc lives in its own folder with a [`Manifold_Console`](https://github.com/JadanPoll/Manifold_Console)-inspired `manifest.js` contract (`id`, `genre`, `capabilities`, `splitScreen`, `controls`), aggregated in [`ui/js/games/catalog.js`](ui/js/games/catalog.js):

| Disc | Folder | Description | 2P Mode |
| --- | --- | --- | --- |
| **🥊 Smash Arena** | `ui/js/games/smash/` | Stick-figure fighter with `FIST` twist roll, `SNAKE`/`FISH`/`TEETH` attacks, `L-shape` jump, and jutsu combos | Shared stage auto drop-in |
| **🧭 Pal & Trail Explore** | `ui/js/games/explore/` | Sunlit 3rd-person 3D adventure & creature-catch (`PEACE + Tilt ±14°` sprint & turn, `OK` capture orb, `L-shape` jump, `FIST` brake) | **Auto split-screen drop-in** |
| **🏎 All-Stars Turbo** | `ui/js/games/race/` | OutRun-style pseudo-3D arcade kart racer with boost chevron pads, rolling hills, traffic, nitro & hop | **Auto split-screen drop-in** |
| **🎯 Zones Party** | `ui/js/games/zones/` | Tactile bubble targets (WarioWare-style family microgame foundation) | Planned 2P duels |

- **Open live:** [`ui/arena.html`](https://raw.githack.com/JadanPoll/Frontier.3DMotionSuperSmashBros2/refs/heads/main/ui/arena.html)
- **🥋 Dojo Lab (`ui/js/dojo.js`):** 25 categorized hand signs (`core`, `rot_safe`, `z_risk`, `orient`) with inline 5-finger SVG diagrams, multi-select target practice, 15-feature `p10/p50/p90` atlas export, and transition-robustness recommendations.
- **Pose & Controls Studio (`ui/index.html`)** & **HSV Color-Dot Lab (`ui/puppet.html`)**.
- **Roadmap:** [`docs/game_discs_roadmap.md`](docs/game_discs_roadmap.md) & [`docs/hand_twin_and_optimizer_spec.md`](docs/hand_twin_and_optimizer_spec.md).

## Real iPad Telemetry Highlights (`v6.0.0`)

Measured live on iPad Safari (`640×480` camera, GPU MediaPipe Hands):
- **20,689 tracked frames**, **`93%` detection**, **`19.3 ms` median inference** (`[11..75]`), **`err=0`**
- **Degeneracy:** reduced from `13.1%` (`v5.5.5`) to **`0.7%` overall** (`4.7%` in boxing)
- **2P drop-in:** **`1,033` simultaneous 2P frames**, `dup=106` duplicate boxes dropped, only `sw=25` role switches
- **`v6.0.1` polish:** added `RACE:` and `EXPLORE:` disc telemetry lines to `DIAG` and tightened `FIST` roll gating (`fistStay < 1.30`, roll `ext < 1.22`, `|dAng| > 0.22`) to curb false rolls during fast hand openings.

## Why v1 Had Latency & Drift

The original scripts (`FullCode_And_UI.py`, `FullCodePutTogether.py`) had three core bottlenecks:
1. **Per-frame ML refitting**: re-ran `StandardScaler`, `PCA`, and `DBSCAN` on up to 500 frames *every frame*.
2. **Cluster drift**: unsupervised cluster labels mutate as your history window slides.
3. **Only clustering `["Nose"]`**: ignored limbs, angles, and body orientation.

## Quickstart & Tests

```bash
python3 -m unittest discover -s tests -v
node tests/test_ui_replay.mjs
```

- **No webcam?** Open `ui/arena.html` and click **🎬 Replay** to watch sculpted 21-landmark virtual hands drive every mode.
- **Desktop MediaPipe Pose (full body):**
  ```bash
  pip install mediapipe opencv-python pyautogui
  python3 -m smash_motion.runner --profile smash_motion_profile.json
  ```

## Next Frontier (When Picking This Back Up)
- **Full-body mode** using the same zero-drift `pose_math.py` + `pose_matcher.py` pipeline for kicks, ducks, jumps, and full-body Zones!
- **Manifold-style Disc Launcher Shell** (`AppOS/Shell`), **Zones Rush** 5-second microgames, and **Sky-Course 3D** platformer.
- **Legacy archive:** [`docs/legacy_readme_notes.md`](docs/legacy_readme_notes.md) · **Latency analysis:** [`docs/latency_budget.md`](docs/latency_budget.md)