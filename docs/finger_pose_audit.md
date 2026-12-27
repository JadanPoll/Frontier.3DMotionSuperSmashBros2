# Finger Pose Monte Carlo Stability Audit

Measured internally using `auditCoordinateSystem()` in [`ui/js/bus.js`](../ui/js/bus.js):
- **Population:** `500` random draws per `(pose, coordinate_system)` pair
- **Perturbations:** `yaw ±22°`, `pitch ±18°`, Gaussian 3D landmark noise `σ = 0.035 × palm_scale`
- **Metric:** Stability % (retains intended key), Flip %, Degeneracy % (near-singular / null-space), and effective conditioning `κ_eff` (higher = worse / closer to collapse)

## Winning Curated Default Presets (`DEFAULT_FINGER_POSES`)

| Preset | Best Coordinate System | Mapped Key | Stable | Flip | Degen | `κ_eff` | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **Rest** (`neutral`) | `rank_height` | `—` (`NONE`) | **100%** | 0% | 0% | **1.3** | Safe idle stance |
| **Index ↑** (`index_peak`) | `rank_height` | **`A`** (Jab) | **100%** | 0% | 0% | **1.3** | Bulletproof default |
| **Mid ↑** (`middle_peak`) | `rank_height` | **`B`** (Up+B) | **100%** | 0% | 0% | **1.3** | Bulletproof default |
| **Ring ↑** (`ring_peak`) | `rank_height` | **`L`** (Shield) | **100%** | 0% | 0% | **1.2** | Bulletproof default |
| **L-Hook** (`l_hook`) | `chain_angle` | **`B`** (Up+B) | **100%** | 0% | 0% | **1.2** | Rotation-invariant 90° chain |
| **Pinch I** (`pinch_index`) | `pinch` | **`A`** (Jab) | **100%** | 0% | 0% | **1.2** | Tactile contact stop |
| **Pinch M** (`pinch_middle`) | `pinch` | **`B`** (Up+B) | **100%** | 0% | 0% | **1.4** | Tactile contact stop |
| **Trap ⚠** (`depth_trap`) | `pinch` | `A` (false!) | 89% | 11% | **51%** | **99.9** | **Ill-conditioned counterexample** |

## Why `depth_trap` Exposed 2D Projection Collapse

When thumb (`z = -45`), index (`z = +45`), and middle (`z = -30`) sit aligned in front/back depth:
- **`pinch` (2D):** collapses to **`48%–51%` degeneracy**, `κ_eff = 99.9`.
- **`chain_angle`:** flips **`70%`** of the time (`κ_eff = 61.2`).
- **`rank_height`:** refuses to fire a false `A` (`NONE`), proving vertical height margin is far safer against Z-axis foreshortening.

## Live iPad Safari Empirical Stability Table (`v3.0–v3.8`)

Measured across **49,620+ frames** on iPad Safari (`Front Ultra Wide 640×480 @ 60 FPS`, GPU delegate `~20–23 ms` avg):

| Feature / Invariant | Rotation Tolerance | Degen / Chatter | Primary Strength | Best Role |
| :--- | :---: | :---: | :--- | :--- |
| **World-Space Zones** (`▼ SHIELD`, `JAB`, `⚡ SMASH`, `▲ UP+B`) | **Very High** | **0.0%** (`0.58%` fire rate) | WYSIWYG feedback + C:D travel gain (`1.8×`) + anti-cheese bubble shrink | **Primary game input** |
| **5/5 Open Hand / Spread Burst** (`radial:SPREAD_5`) | **Very High** | **Low** | Depth/rotation-invariant radial ring around `lm[9]` | **Ultimate / Smash / Cancel** |
| **Snake / C-Pinch** (`tip` close to `thumb` in 3D) | **High** | **Low–Med** | Tactile physical stop works even under wrist rotation | **Grab / Pick up / Hold item** |
| **Index + Middle Pair** (`im_pair` consensus) | **High** | **Low** | Dual-finger agreement, zero thumb glitches, zero ring coupling | **Blade/V-split actions** |
| **2-Hand Relational** (`CROSS ⊥`, `OPPOSED ↔`, `CLASP`) | **Very High** | **0.0%** | Multiplies coarse shapes; resists motion blur | **Jutsu / Special seals** |
| **Palm Compass** (`↑↓←→` + `BUNCHED/SPREAD`) | **High** | **Low** (with `mag >= 1.18` lock) | Huge directional clarity, immune to `EDGE` poses | **Stance / Direction modifier** |
| **2D `rank_height` / `chain_angle`** | **Low** | **~21.5%** | Breaks on wrist roll / Z-depth foreshortening | Legacy benchmark only |
| **Solo Thumb** (`lm[4]` alone) | **Poor** | **High** | Only 2 short segments tucked against palm; glitches unlessThumbs-Up | **Avoid as solo trigger** |

