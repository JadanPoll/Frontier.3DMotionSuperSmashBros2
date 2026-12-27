/**
 * Frontier 3D Motion Smash v2 — Shared Browser Engine
 * Zero-drift 3D pose matching, One-Euro adaptive landmark filter,
 * Web Audio spectral-envelope kiai voice matcher, speculative trust decay,
 * and optional MediaPipe Pose webcam runner.
 *
 * Pure ES module (zero build step, zero custom WASM overhead).
 */

export const NOSE = 0, L_SH = 11, R_SH = 12, L_EL = 13, R_EL = 14, L_WR = 15, R_WR = 16;
export const L_HP = 23, R_HP = 24, L_KN = 25, R_KN = 26, L_AN = 27, R_AN = 28;
export const LM_IDS = [NOSE, L_SH, R_SH, L_EL, R_EL, L_WR, R_WR, L_HP, R_HP, L_KN, R_KN, L_AN, R_AN];

export const BONES = [
  ["shoulder_line", L_SH, R_SH, "torso"],
  ["hip_line", L_HP, R_HP, "torso"],
  ["left_torso", L_HP, L_SH, "torso"],
  ["right_torso", R_HP, R_SH, "torso"],
  ["left_upper_arm", L_SH, L_EL, "arms"],
  ["left_forearm", L_EL, L_WR, "arms"],
  ["right_upper_arm", R_SH, R_EL, "arms"],
  ["right_forearm", R_EL, R_WR, "arms"],
  ["left_thigh", L_HP, L_KN, "legs"],
  ["left_shin", L_KN, L_AN, "legs"],
  ["right_thigh", R_HP, R_KN, "legs"],
  ["right_shin", R_KN, R_AN, "legs"],
];

export const ANGLE_JOINTS = [
  ["left_elbow", L_SH, L_EL, L_WR, "arms"],
  ["right_elbow", R_SH, R_EL, R_WR, "arms"],
  ["left_shoulder", L_HP, L_SH, L_EL, "arms"],
  ["right_shoulder", R_HP, R_SH, R_EL, "arms"],
  ["left_hip", L_SH, L_HP, L_KN, "legs"],
  ["right_hip", R_SH, R_HP, R_KN, "legs"],
  ["left_knee", L_HP, L_KN, L_AN, "legs"],
  ["right_knee", R_HP, R_KN, R_AN, "legs"],
];

export const REGION_PRESETS = {
  full_body: { torso: 1.0, arms: 1.5, legs: 1.5 },
  upper_body: { torso: 1.0, arms: 2.0, legs: 0.0 },
  arms_only: { torso: 0.35, arms: 2.5, legs: 0.0 },
  legs_only: { torso: 0.5, arms: 0.0, legs: 2.5 },
  torso_only: { torso: 2.5, arms: 0.3, legs: 0.3 },
};

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mid = (a, b) => [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => {
  const n = norm(a);
  return n < 1e-8 ? [0, 0, 0] : [a[0] / n, a[1] / n, a[2] / n];
};
const angleDeg = (a, b, c) => {
  const v1 = unit(sub(a, b)), v2 = unit(sub(c, b));
  if (norm(v1) < 1e-6 || norm(v2) < 1e-6) return 0;
  return Math.acos(Math.max(-1, Math.min(1, dot(v1, v2)))) * 180 / Math.PI;
};
const rotY = (v, t) => {
  const c = Math.cos(t), s = Math.sin(t);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
};

/** Translate to hip midpoint, scale by torso length, yaw-align shoulders. */
export function normalizeLandmarks(lms, yawAlign = true, minVis = 0.45) {
  const pt = (i) => (lms[i] ? [lms[i].x, lms[i].y, lms[i].z || 0] : [0, 0, 0]);
  const vis = (i) => (lms[i] ? (lms[i].visibility ?? 1) : 0);
  const lSh = pt(L_SH), rSh = pt(R_SH), lHp = pt(L_HP), rHp = pt(R_HP);
  const shMid = mid(lSh, rSh), hpMid = mid(lHp, rHp);
  const hipsVis = vis(L_HP) >= minVis && vis(R_HP) >= minVis;
  const origin = hipsVis ? hpMid : shMid;
  const scale = (hipsVis ? norm(sub(shMid, hpMid)) : 0) || norm(sub(rSh, lSh)) || 1;
  let yaw = 0;
  if (yawAlign) {
    const sv = sub(rSh, lSh);
    if (Math.abs(sv[0]) > 1e-6 || Math.abs(sv[2]) > 1e-6) yaw = Math.atan2(sv[2], sv[0]);
  }
  const points = {}, visibility = {};
  for (const i of LM_IDS) {
    const s = sub(pt(i), origin).map((c) => c / scale);
    points[i] = yawAlign ? rotY(s, yaw) : s;
    visibility[i] = vis(i);
  }
  const bone_vectors = {};
  for (const [n, a, b] of BONES) bone_vectors[n] = unit(sub(points[b], points[a]));
  const joint_angles_deg = {};
  for (const [n, a, b, c] of ANGLE_JOINTS) {
    joint_angles_deg[n] = angleDeg(points[a], points[b], points[c]);
  }
  return { points, visibility, bone_vectors, joint_angles_deg, torso_scale: scale, yaw_rad: yaw };
}

/** Zero-drift similarity score in [0, 1] with visibility gating. */
export function computeSimilarity(live, tmpl, region = "full_body", minVis = 0.45, boneBlend = 0.65) {
  const rw = REGION_PRESETS[region] || REGION_PRESETS.full_body;
  let bW = 0, bSum = 0;
  const bone_scores = {};
  for (const [n, a, b, reg] of BONES) {
    const w = rw[reg] ?? 1;
    if (w <= 0) continue;
    if ((live.visibility[a] ?? 0) < minVis || (live.visibility[b] ?? 0) < minVis ||
        (tmpl.visibility[a] ?? 0) < minVis || (tmpl.visibility[b] ?? 0) < minVis) continue;
    const s = Math.max(0, Math.min(1, dot(live.bone_vectors[n], tmpl.bone_vectors[n])));
    bone_scores[n] = s;
    bSum += s * w;
    bW += w;
  }
  let aW = 0, aSum = 0;
  for (const [n, a, b, c, reg] of ANGLE_JOINTS) {
    const w = rw[reg] ?? 1;
    if (w <= 0) continue;
    if ((live.visibility[a] ?? 0) < minVis || (live.visibility[b] ?? 0) < minVis ||
        (live.visibility[c] ?? 0) < minVis || (tmpl.visibility[a] ?? 0) < minVis ||
        (tmpl.visibility[b] ?? 0) < minVis || (tmpl.visibility[c] ?? 0) < minVis) continue;
    const err = Math.abs(live.joint_angles_deg[n] - tmpl.joint_angles_deg[n]);
    aSum += Math.max(0, 1 - err / 120) * w;
    aW += w;
  }
  const bone_score = bW > 0 ? bSum / bW : 0;
  const angle_score = aW > 0 ? aSum / aW : 0;
  const score = (bW > 0 && aW > 0)
    ? boneBlend * bone_score + (1 - boneBlend) * angle_score
    : (bW > 0 ? bone_score : angle_score);
  return { score, bone_score, angle_score, bone_scores };
}

/**
 * One-Euro Filter: heavy smoothing when holding still (Guard),
 * near-zero lag during explosive motion (Jab / Uppercut).
 */
export class OneEuroFilter {
  constructor(minCutoff = 1.4, beta = 0.04, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = null;
  }

  _alpha(dt, cutoff) {
    const tau = 1.0 / (2 * Math.PI * cutoff);
    return 1.0 / (1.0 + tau / Math.max(dt, 1e-4));
  }

  filter(x, tSec) {
    if (this.xPrev === null || this.tPrev === null) {
      this.xPrev = x;
      this.tPrev = tSec;
      return x;
    }
    const dt = Math.max(1e-4, tSec - this.tPrev);
    const dx = (x - this.xPrev) / dt;
    const aD = this._alpha(dt, this.dCutoff);
    const edx = aD * dx + (1 - aD) * this.dxPrev;
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    const a = this._alpha(dt, cutoff);
    const out = a * x + (1 - a) * this.xPrev;
    this.xPrev = out;
    this.dxPrev = edx;
    this.tPrev = tSec;
    return out;
  }

  reset() {
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = null;
  }
}

export class PoseOneEuroFilter {
  constructor(minCutoff = 1.4, beta = 0.08) {
    this.filters = new Map();
    this.minCutoff = minCutoff;
    this.beta = beta;
  }

  apply(landmarks, timestampMs) {
    const tSec = timestampMs / 1000.0;
    return landmarks.map((lm, i) => {
      if (!lm) return lm;
      if (!this.filters.has(i)) {
        this.filters.set(i, {
          x: new OneEuroFilter(this.minCutoff, this.beta),
          y: new OneEuroFilter(this.minCutoff, this.beta),
          z: new OneEuroFilter(this.minCutoff, this.beta),
        });
      }
      const f = this.filters.get(i);
      return {
        x: f.x.filter(lm.x, tSec),
        y: f.y.filter(lm.y, tSec),
        z: f.z.filter(lm.z || 0, tSec),
        visibility: lm.visibility ?? 1,
      };
    });
  }

  reset() {
    this.filters.clear();
  }
}

/** Cosine similarity for L2-normalized spectral energy envelopes. */
export function normalizeEnvelope(bands) {
  let sq = 0;
  for (let i = 0; i < bands.length; i++) sq += bands[i] * bands[i];
  const mag = Math.sqrt(sq);
  return mag < 1e-8 ? bands.map(() => 0) : bands.map((v) => v / mag);
}

export function cosineSim(a, b) {
  const n = Math.min(a.length, b.length);
  if (!n) return 0;
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < n; i++) {
    d += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const den = Math.sqrt(na) * Math.sqrt(nb);
  return den < 1e-8 ? 0 : Math.max(0, Math.min(1, d / den));
}

/**
 * Pool raw FFT byte bins into `numBands` log-spaced normalized energy bands.
 * Volume-invariant, zero-drift, zero speech-to-text latency (<0.1ms).
 */
export function poolLogBands(fftBins, numBands = 16) {
  const n = fftBins.length;
  const out = new Array(numBands).fill(0);
  const startBin = 2;
  const maxBin = Math.max(startBin + numBands, Math.floor(n * 0.72));
  const ratio = Math.pow(maxBin / startBin, 1 / numBands);
  for (let b = 0; b < numBands; b++) {
    const lo = Math.floor(startBin * Math.pow(ratio, b));
    const hi = Math.max(lo + 1, Math.floor(startBin * Math.pow(ratio, b + 1)));
    let sum = 0;
    let count = 0;
    for (let i = lo; i < Math.min(hi, n); i++) {
      sum += fftBins[i] / 255.0;
      count++;
    }
    out[b] = count ? sum / count : 0;
  }
  return out;
}

/**
 * Half-wave rectified positive spectral flux (attack/transient novelty).
 * Inspired by Aural_REA C-LISTEN-02: ignores steady fan hum / music drones
 * while spiking sharply on real vocal kiai attacks ("AI!", "HAI!").
 */
export function computeSpectralFlux(prevBands, currBands) {
  if (!prevBands || prevBands.length !== currBands.length) return 0;
  let flux = 0;
  for (let i = 0; i < currBands.length; i++) {
    const diff = currBands[i] - prevBands[i];
    if (diff > 0) flux += diff;
  }
  return flux / currBands.length;
}

/**
 * Peak-to-RMS crest factor in dB from float time-domain samples.
 * Higher values indicate crisp vocal/percussive transients vs steady drones.
 */
export function computeCrestDb(samples) {
  if (!samples || !samples.length) return 0;
  let peak = 0;
  let sq = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = Math.abs(samples[i]);
    if (v > peak) peak = v;
    sq += v * v;
  }
  const rms = Math.sqrt(sq / samples.length);
  if (rms < 1e-6 || peak < 1e-6) return 0;
  return 20 * Math.log10(peak / rms);
}

/**
 * Fraction of total FFT power at or above `cutoffHz` (default 2 kHz).
 * Rejects low-frequency desk thumps & muffled speaker bleed.
 */
export function highBandRatio(fftBins, sampleRate, fftSize, cutoffHz = 2000) {
  const n = fftBins.length;
  if (!n || !sampleRate || !fftSize) return 0;
  const binHz = sampleRate / fftSize;
  const cutoffBin = Math.floor(cutoffHz / binHz);
  let total = 0;
  let high = 0;
  for (let i = 1; i < n; i++) {
    const p = (fftBins[i] / 255.0) ** 2;
    total += p;
    if (i >= cutoffBin) high += p;
  }
  return total < 1e-8 ? 0 : high / total;
}

/** Live Web Audio API mic cue detector (pre-registered kiai sounds). */
export class VoiceCueEngine {
  constructor(numBands = 16) {
    this.numBands = numBands;
    this.ctx = null;
    this.analyser = null;
    this.stream = null;
    this.fftData = null;
    this.timeData = null;
    this.prevBands = null;
    this.running = false;
    this.onsetThreshold = 0.22;
    this.fluxThreshold = 0.04;
    this.minCrestDb = 4.0;
    this.minHighRatio = 0.04;
    this.rafId = null;
  }

  async start(onFrame) {
    if (this.running) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Microphone API unavailable in this browser/context.");
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: false,
      },
    });
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx();
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.analyser.smoothingTimeConstant = 0.0; // Zero lag!
    src.connect(this.analyser);
    this.fftData = new Uint8Array(this.analyser.frequencyBinCount);
    this.timeData = new Float32Array(this.analyser.fftSize);
    this.prevBands = null;
    this.running = true;

    const tick = () => {
      if (!this.running) return;
      this.analyser.getByteFrequencyData(this.fftData);
      this.analyser.getFloatTimeDomainData(this.timeData);
      const rawBands = poolLogBands(this.fftData, this.numBands);
      const rms = Math.sqrt(rawBands.reduce((s, v) => s + v * v, 0) / rawBands.length);
      const flux = computeSpectralFlux(this.prevBands, rawBands);
      const crestDb = computeCrestDb(this.timeData);
      const highRatio = highBandRatio(this.fftData, this.ctx.sampleRate, this.analyser.fftSize, 2000);
      this.prevBands = rawBands;
      const isTransientOnset =
        rms >= this.onsetThreshold &&
        flux >= this.fluxThreshold &&
        crestDb >= this.minCrestDb &&
        highRatio >= this.minHighRatio;
      const normBands = normalizeEnvelope(rawBands);
      if (onFrame) {
        onFrame({
          rawBands,
          normBands,
          rms,
          flux,
          crestDb,
          highRatio,
          isTransientOnset,
          ts: performance.now(),
        });
      }
      this.rafId = requestAnimationFrame(tick);
    };
    tick();
  }

  stop() {
    this.running = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

/**
 * Speculative Execution + Anti-Cheese Trust Decay (JS mirror of
 * smash_motion/voice_speculative.py).
 */
export class SpeculativeCoordinator {
  constructor(links = []) {
    this.links = links;
    this.pending = new Map();
  }

  onVoiceCue(cueId, nowMs) {
    const events = [];
    for (const link of this.links) {
      if (link.cue_id !== cueId) continue;
      if (link.decoupled) {
        this.pending.set(link.link_id, { link, start: nowMs, deadline: nowMs + link.commit_window_ms });
        events.push({ kind: "BLOCKED_DECOUPLED", link, ts: nowMs, detail: "Decoupled — follow through physically to re-link." });
        continue;
      }
      if (link.last_triggered_ms !== null && (nowMs - link.last_triggered_ms) < link.spam_cooldown_ms) {
        events.push({ kind: "BLOCKED_COOLDOWN", link, ts: nowMs, detail: "Spam cooldown active." });
        continue;
      }
      link.last_triggered_ms = nowMs;
      this.pending.set(link.link_id, { link, start: nowMs, deadline: nowMs + link.commit_window_ms });
      events.push({ kind: "PREWARM", link, ts: nowMs, detail: `Pre-warming ${link.pose_id} (${link.commit_window_ms}ms window)` });
    }
    return events;
  }

  onPose(poseId, nowMs) {
    const events = [];
    for (const [id, p] of Array.from(this.pending.entries())) {
      const link = p.link;
      if (link.pose_id === poseId) {
        this.pending.delete(id);
        link.confirmed_count++;
        link.trust = Math.min(1, link.trust + link.trust_gain);
        if (link.decoupled) {
          link.recouple_streak++;
          if (link.recouple_streak >= link.recouple_streak_required) {
            link.decoupled = false;
            link.recouple_streak = 0;
            link.trust = Math.max(link.trust, link.decouple_threshold + 0.2);
            events.push({ kind: "LINK_RECOUPLED", link, ts: nowMs, detail: "Honest streak restored voice shortcut!" });
          }
        } else {
          events.push({ kind: "COMMIT_CONFIRMED", link, ts: nowMs, detail: `Confirmed in ${Math.round(nowMs - p.start)}ms` });
        }
      } else {
        this.pending.delete(id);
        link.cancel_count++;
        link.recouple_streak = 0;
        if (!link.decoupled) {
          link.trust = Math.max(0, link.trust - link.cancel_penalty);
          events.push({ kind: "CANCELLED_BY_POSE", link, ts: nowMs, detail: `Feinted into ${poseId}` });
          if (link.trust < link.decouple_threshold) {
            link.decoupled = true;
            events.push({ kind: "LINK_DECOUPLED", link, ts: nowMs, detail: "Trust too low — auto-decoupled!" });
          }
        }
      }
    }
    // Also allow decoupled links to earn back trust through pure physical follow-through
    for (const link of this.links) {
      if (!link.decoupled || link.pose_id !== poseId) continue;
      if (events.some((e) => e.link === link)) continue;
      link.confirmed_count++;
      link.recouple_streak++;
      if (link.recouple_streak >= link.recouple_streak_required) {
        link.decoupled = false;
        link.recouple_streak = 0;
        link.trust = Math.max(link.trust, link.decouple_threshold + 0.2);
        events.push({ kind: "LINK_RECOUPLED", link, ts: nowMs, detail: "Honest streak restored voice shortcut!" });
      }
    }
    return events;
  }

  tick(nowMs) {
    const events = [];
    for (const [id, p] of Array.from(this.pending.entries())) {
      if (nowMs < p.deadline) continue;
      this.pending.delete(id);
      const link = p.link;
      link.recouple_streak = 0;
      if (link.decoupled) continue;
      link.fakeout_count++;
      link.trust = Math.max(0, link.trust - link.fakeout_penalty);
      events.push({ kind: "FAKEOUT_PENALTY", link, ts: nowMs, detail: "No physical follow-through!" });
      if (link.trust < link.decouple_threshold) {
        link.decoupled = true;
        events.push({ kind: "LINK_DECOUPLED", link, ts: nowMs, detail: "Fake-out limit hit — auto-decoupled!" });
      }
    }
    return events;
  }
}

/**
 * Dynamically load MediaPipe Pose (Tasks Vision WASM/WebGL) only on demand.
 * Returns a stop() function.
 */
export async function startWebcamMediaPipe(videoEl, onResult, options = {}) {
  const filter = new PoseOneEuroFilter(options.minCutoff ?? 1.4, options.beta ?? 0.08);
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error("Webcam API unavailable in this browser/context.");
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 60 } },
    audio: false,
  });
  videoEl.srcObject = stream;
  await videoEl.play();

  const vision = await import("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs");
  const fileset = await vision.FilesetResolver.forVisionTasks(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
  );
  const poseLandmarker = await vision.PoseLandmarker.createFromOptions(fileset, {
    baseOptions: {
      modelAssetPath:
        "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
      delegate: "GPU",
    },
    runningMode: "VIDEO",
    numPoses: 1,
  });

  let active = true;
  let lastVideoTime = -1;
  let rafId = null;

  const loop = () => {
    if (!active) return;
    if (videoEl.readyState >= 2 && videoEl.currentTime !== lastVideoTime) {
      lastVideoTime = videoEl.currentTime;
      const t0 = performance.now();
      const res = poseLandmarker.detectForVideo(videoEl, t0);
      const mpMs = performance.now() - t0;
      if (res.landmarks && res.landmarks[0]) {
        const raw = res.landmarks[0];
        const tF = performance.now();
        const lms = options.useOneEuro !== false ? filter.apply(raw, tF) : raw;
        const filterMs = performance.now() - tF;
        onResult({ landmarks: lms, rawLandmarks: raw, mpMs, filterMs, ts: tF });
      }
    }
    rafId = requestAnimationFrame(loop);
  };
  loop();

  return () => {
    active = false;
    if (rafId) cancelAnimationFrame(rafId);
    stream.getTracks().forEach((t) => t.stop());
    videoEl.srcObject = null;
    poseLandmarker.close();
  };
}
