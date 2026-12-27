# Frontier 3D Motion Super Smash Bros v2

Zero-drift, real-time 3D pose matching and Smash Bros-style control mapping on top of MediaPipe Pose.

No DBSCAN. No PCA. No `StandardScaler`. No `pd.concat` in the frame loop. No drift over time.

## Why v1 Had Latency & Drift

The original scripts (`FullCode_And_UI.py`, `FullCodePutTogether.py`) had three core bottlenecks:
1. **Per-frame ML refitting**: re-ran `StandardScaler`, `PCA`, and `DBSCAN` on up to 500 frames *every frame*.
2. **Cluster drift**: unsupervised cluster labels mutate as your history window slides, so a punch at minute 10 is no longer the same ID as minute 1.
3. **Only clustering `["Nose"]`**: ignored the limbs, angles, and body orientation, while `angle_calculations.py` had a coordinate-packing bug and `coordinate_calculations.py` quantized values to strings.

## v2 Architecture

```text
MediaPipe Pose (33 landmarks)
   │
   ▼
smash_motion/pose_math.py        Translate to hip midpoint → scale by torso length →
   │                             yaw-align shoulders → 12 unit bone vectors + 8 3D joint angles
   ▼
smash_motion/pose_matcher.py     Stateless template comparison (0.00% drift) + Schmitt-trigger hysteresis
   │                             ~105 µs/frame (~9,500 FPS in pure Python stdlib!)
   ▼
smash_motion/transitions.py      Bounded ring-buffer detector for Pose A → Pose B combos
   │
   ▼
smash_motion/bindings.py         Smash-style button map: TAP / HOLD / COMBO + priority + suppression
   │
   ▼
smash_motion/runner.py           Live webcam runner (dry-run by default; --send-keys for emulator input)
```

- **Motion Smash Arena (`ui/arena.html`, v5.0.0)**: [Open live](https://raw.githack.com/JadanPoll/Frontier.3DMotionSuperSmashBros2/refs/heads/main/ui/arena.html) — unified modular ES app combining **Fingers**, **Body**, **Zones**, **Boxing**, **Jutsu** (`OPEN → FIST → POINT` = `🔥 FIREBALL`, `PEACE → FIST → ROCK` = `🌩 CHIDORI`, 2-hand seals), **BroadcastChannel receiver** (replaces `dojo.html`), **Virtual Articulated Hands Replay Studio** (sculpted shaded 21-landmark hands, not sticks!), Web Audio SFX, and persistent telemetry.
- **Pose & Controls Studio (`ui/index.html`)**: [Open live](https://raw.githack.com/JadanPoll/Frontier.3DMotionSuperSmashBros2/refs/heads/main/ui/index.html) — customize poses, transitions, and export `profile.json`.
- **HSV Color-Dot Lab (`ui/puppet.html`)**: [Open live](https://raw.githack.com/JadanPoll/Frontier.3DMotionSuperSmashBros2/refs/heads/main/ui/puppet.html) — `160×120` colored-glove tracker + MediaPipe Hands `✨ Auto` handoff + Monte Carlo coordinate audit.
- **Modular UI architecture (`ui/css/theme.css`, `ui/js/`)**: `version.js` (single source of truth), `vision.js` (shared camera + MediaPipe loader), `evaluators.js` (pure gesture/body/zone/boxing/jutsu pipeline), `virtual-hands.js` (procedural 21-landmark articulated hand generator + sculpted renderer + 9 replay clips), `renderer.js`, `audio.js`, `constants.js`, `bus.js`, `engine.js`, and `telemetry.js`.
- **Latency & Complexity Analysis (`docs/latency_budget.md`)**: stage-by-stage breakdown from intended human action → in-game input.
- **Portable `profile.json`**: exact same schema shared between `ui/index.html` and `smash_motion/runner.py`.
- **Legacy archive**: the original README notes are preserved at [`docs/legacy_readme_notes.md`](docs/legacy_readme_notes.md).

## Quickstart

### 1. Run the test suites (Python engine + JS virtual articulated hand replays)
```bash
python3 -m unittest discover -s tests -v
node tests/test_ui_replay.mjs
```

### 2. Try Virtual Articulated Hands (no webcam needed!)
Open `ui/arena.html` and click **🎬 Replay** (or press `Space`) to watch sculpted 21-landmark virtual hands drive every mode live (`Auto Showcase`, `Fireball Jutsu`, `Chidori Jutsu`, `2-Hand Seals`, `Shadow Boxing`, `Palm Compass`, `Index+Mid Pair`, `Stage Zone Tour`, and `3D Pinch`).

### 3. Customize poses & Smash buttons
Open `ui/index.html` in your browser, tune your poses & transitions, and click **Export profile.json**.

### 4. Run live with MediaPipe Pose (desktop)
```bash
pip install mediapipe opencv-python pyautogui
python3 -m smash_motion.runner --profile smash_motion_profile.json
# Add --send-keys when ready to forward inputs to your emulator (Citra / Dolphin / Slippi):
python3 -m smash_motion.runner --profile smash_motion_profile.json --send-keys
```

## Ways to Megacook Next

1. **One-Euro Filter on MediaPipe landmarks** — zero-lag adaptive smoothing (heavy smoothing when holding Guard, near-zero smoothing during a fast Jab).
2. **Velocity-gated flick triggers** — detect *wrist/ankle speed spikes* before a pose finishes completing to shave another 40–80 ms off attack latency!
3. **Webcam live capture inside `ui/index.html`** — hook MediaPipe Pose JS directly into the Mii Locker so you can strike a pose on camera, hold 3...2...1, and lock it in.
4. **Virtual controller backend (ViGEmBus / vgamepad)** — emit true GameCube/XInput analog stick tilt + digital buttons instead of keyboard presses (huge for walk vs. run vs. smash attacks in Dolphin/Slippi).
5. **Mirror-symmetry toggle** — auto-flip left/right poses so recording Right Jab gives you Left Jab for free.
6. **Separate camera thread + frame drop** — read webcam in a dedicated thread keeping only the newest frame so OpenCV buffering never adds hidden latency.
7. **Frame-data telemetry HUD** — log `capture → mediapipe → match → emit` percentiles (p50/p95/p99) per `proof_specification.md`.