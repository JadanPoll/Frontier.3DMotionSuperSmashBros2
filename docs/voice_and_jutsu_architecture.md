# Speculative Voice Pre-Warming & Hand-Sign Jutsu Architecture

Your instincts are actually classic systems & HCI concepts — here's the exact engineering dictionary so you can own them:

| What You Described | Actual Engineering Term | Why It's Legit |
| --- | --- | --- |
| Shouting *"ai!"* / *"Mangekyou Sharingan!"* before a kick/counter so the move starts early | **Cross-Modal Anticipatory Triggering / Speculative Execution** | Same trick CPUs use (*branch prediction*): start work on the faster signal (voice ~40 ms) before the slower signal (72 cm kick ~360 ms) finishes! |
| *"If you don't actually do the kick, decouple it so you can't cheese it"* | **Speculative Rollback + Adaptive Trust Decay** | Each `(voice_cue, pose)` link keeps a `trust` score `[0, 1]`. Follow-through raises trust; fake-outs decay trust until auto-decoupled. |
| Changing your mind mid-swing into a different pose | **Feint / Speculative Cancel** | Entering a different pose inside the commit window cancels the pre-warm cleanly into the new move. |
| Stopping Shulk from yelling *"Vision!"* nonstop | **Per-Link Spam Cooldown / Lockout** | Hard `spam_cooldown_ms` prevents rapid repeated voice triggers even if the player keeps shouting. |
| Pre-registering the sound 3× without a giant speech AI | **Zero-Drift Spectral Envelope Template Matching** | L2-normalized log-mel/FFT band energy matched with cosine similarity in `< 0.2 ms` — volume-invariant and no cloud STT latency! |
| Naruto Ninja Storm hand-sign jutsus | **Hierarchical Landmark Graph + Finite-State Seal Chain** | Exact same `pose_math.py` engine, swapped from 13 body joints to MediaPipe Hands' **21 hand landmarks** + `TransitionDetector` chained as `Tiger → Boar → Ox → Snake`. |

## How It Connects to Our Repo

- [`smash_motion/voice_speculative.py`](../smash_motion/voice_speculative.py): Working pure-Python reference engine for:
  - `VoiceCue` (volume-invariant spectral envelope matching)
  - `VoicePoseLink` (per-link `trust`, `commit_window_ms`, `decouple_threshold`, `spam_cooldown_ms`, `recouple_streak_required`)
  - `SpeculativeCoordinator` (`PREWARM`, `COMMIT_CONFIRMED`, `CANCELLED_BY_POSE`, `FAKEOUT_PENALTY`, `LINK_DECOUPLED`, `LINK_RECOUPLED`)
- [`tests/test_voice_speculative.py`](../tests/test_voice_speculative.py): Verified unit tests for pre-warming, fake-out decoupling, honest recoupling, feint cancels, and spam cooldowns.

## Next Step: Naruto Hand-Sign Jutsu Mode

Because `pose_math.py` is just a list of `(bone_name, start_idx, end_idx)` pairs and `(angle_name, a, vertex, c)` triples:
1. Run **MediaPipe Hands** (21 landmarks per hand) in the browser.
2. Normalize each hand by translating to `WRIST (0)` and scaling by `distance(WRIST, MIDDLE_MCP)`.
3. Compute **5 finger-curl angles + 4 spread angles + palm normal + two-hand wrist offset** (crucial for clasped signs like *Tiger*, *Ram*, *Snake*).
4. Chain signs in `TransitionDetector` with a `max_window_ms` per seal:
   - `Ram → Snake → Tiger` → **Fireball Jutsu (`B`)**
   - `Ox → Rabbit → Monkey` → **Chidori (`→ + B`)**
5. Add a **kiai voice cue** (`"Chidori!"`) to pre-warm the animation right on the final seal!
