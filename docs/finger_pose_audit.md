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
