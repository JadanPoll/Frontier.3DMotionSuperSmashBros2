# Hand Digital Twin & Gesture Profile Optimizer Specification

This document defines the exact data needed to move from **feature-space simulation** (our current `v5.7–v5.8` `p10/p50/p90` Monte Carlo bounds) to a **true 21-landmark digital twin** of a specific player's hand, plus a principled **gesture profile optimizer** for arbitrary games.

## 1. What We Already Have (`v5.8` Dojo Reports)
- **Static report (`DOJO REPORT`)**: per-gesture marginal quantiles (`p10/p50/p90`) for 15 isotropic 3D features (`idxExt`, `midExt`, `ringExt`, `pinkyExt`, `tAng`, `jawGap`, `tiDist`, `tmDist`, `trDist`, `tpDist`, `imSpread`, `mrSpread`, `rpSpread`, `palmNz`, `palmNx`), match rate, flicker count (`<180ms`), and cross-collisions.
- **Transition report (`DOJO TRANSITION REPORT`)**: directed edges `A -> B` with count, transition duration `[p10/p50/p90]ms`, clean rate (`%` with zero ghost signs), oscillation count (`A -> B -> A < 400ms`), intermediate ghost signs (`ghosts=[...]`), and an automatic `RECOMMENDED_NEXT` ranking.

## 2. Raw Data Needed for a Full 3D Hand Digital Twin (`A`)
To simulate *your exact hand* mathematically (including idiosyncratic finger coupling, palm tilt habits, and Z-noise under real morphs), record raw frames via **`Export Real Dataset (JSON)`** with this schema per sample:

```json
{
  "t": 1735420000123,
  "label": "PEACE",
  "prevLabel": "FIST",
  "isTransition": false,
  "handedness": "Right",
  "aspect": 0.75,
  "delegate": "GPU",
  "landmarks": [[x, y, z], "... 21 landmarks ..."]
}
```

### Required Coverage per Gesture (Target: ~150–300 frames each)
1. **Neutral front-on hold** (`palmNz > 0.85`): captures baseline finger lengths, curl limits, and anatomical coupling (e.g., ring tagging along with pinky in `SHAKA`).
2. **Moderate X/Y/Z tilt sweep** (`±25°` yaw/pitch, `±45°` roll): measures the true degradation curve of `palmNz`, `palmNx`, and pairwise contacts (`ti/tm/tr/tp`) under MediaPipe's monocular `z` noise.
3. **Edge-on stress test** (`|palmNx| > 0.75`): tags which gestures collapse into Z-axis degeneracy first.
4. **Real transition clips** (`A -> B` repeated 5× for every pair inside a candidate moveset): captures non-linear real-hand morph paths (humans do *not* interpolate linearly between two poses in joint space!).

## 3. Mathematical Model for the Digital Twin
1. **Canonicalization**: translate `lm[0]` (wrist) to origin, divide by palm scale `||lm[9] - lm[0]||`, apply aspect correction (`y *= aspect, z *= aspect`).
2. **Anatomical bone-length prior**: fit median segment lengths for each player so synthetic poses preserve exact hand proportions.
3. **Per-gesture Gaussian / mixture covariance** $\Sigma_g \in \mathbb{R}^{63 \times 63}$ (or reduced joint-angle PCA space $\mathbb{R}^{d}$, $d \approx 10$–$14$): captures *correlated* jitter (e.g., ring and pinky bending together), unlike independent marginal `p10/p50/p90` noise.
4. **Transition generator**: resample real recorded `A -> B` trajectories in joint-angle space and inject calibrated noise $\epsilon \sim \mathcal{N}(0, \Sigma_{\text{noise}})$ to estimate exact ghost-fire rates before shipping a moveset.

## 4. Profile Optimizer Objective Function
For a candidate subset $S$ of size $K$ (with user ergonomic weights $e_g \in [0, 1]$, where `1.0` = effortless like `OK_RING`/`PALM_BACK` and `0.2` = straining like `ROCK`):

$$\text{Score}(S) = w_1 \cdot \min_{a,b \in S} d_Z(a, b) \;+\; w_2 \cdot \frac{1}{|S|} \sum_{g \in S} \text{StaticRobust}(g) \;+\; w_3 \cdot \text{TransClean}(S) \;+\; w_4 \cdot \frac{1}{|S|} \sum_{g \in S} e_g \;-\; w_5 \cdot \text{GhostPenalty}(S)$$

- **StaticRobust$(g)$**: empirical match stability minus flicker penalty and Z-risk penalty (when `|palmNx|` sensitivity is high).
- **TransClean$(S)$**: fraction of observed `a -> b` transitions inside $S$ with zero intermediate ghost triggers.
- **GhostPenalty$(S)$**: penalizes adding a sign $c$ that sits directly on the morph path between two signs already in $S$ (e.g., `INDEX_ONLY` between `FIST` and `JUMP`, or `U_BLADE` near `PEACE`).
- **Orthogonal multiplier bonus**: `PALM_BACK` (`pnz <= -0.22`) is scored independently as a **2× stance bit** rather than competing in finger-shape distance space.
