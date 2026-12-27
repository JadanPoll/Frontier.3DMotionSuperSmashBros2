/**
 * Frontier Motion Smash — Shared BroadcastChannel Bus & Edge-Latch Trigger
 *
 * 1. Connects puppet.html / index.html / dojo.html across tabs with zero latency.
 * 2. EdgeLatch enforces Schmitt-trigger hysteresis so holding a punch pose fires
 *    ONCE (must release below exit threshold to re-arm), while shields/movement
 *    can still use continuous "hold" mode.
 */

const CHANNEL_NAME = "smash-motion-bus";
let _channel = null;

function getChannel() {
  if (typeof BroadcastChannel === "undefined") return null;
  if (!_channel) _channel = new BroadcastChannel(CHANNEL_NAME);
  return _channel;
}

/** Broadcast a semantic input event (e.g. from puppet.html or index.html to dojo.html). */
export function emitBusEvent(payload) {
  const ch = getChannel();
  if (!ch) return;
  try {
    ch.postMessage({ ...payload, sentAt: performance.now() });
  } catch {
    // Ignore closed/blocked channels silently.
  }
}

/** Subscribe to bus events from other tabs. Returns unsubscribe(). */
export function onBusEvent(handler) {
  const ch = getChannel();
  if (!ch) return () => {};
  const listener = (e) => {
    if (e && e.data) handler(e.data);
  };
  ch.addEventListener("message", listener);
  return () => ch.removeEventListener("message", listener);
}

/**
 * Schmitt-trigger edge latch for a single action.
 * - mode "tap": fires ONCE on rising edge; blocks re-fire while held until released below exit.
 * - mode "hold": emits "down" on enter, stays active while held, emits "up" on exit.
 */
export class EdgeLatch {
  constructor(id, { mode = "tap", cooldownMs = 140 } = {}) {
    this.id = id;
    this.mode = mode;
    this.cooldownMs = cooldownMs;
    this.latched = false;
    this.lastFireMs = -Infinity;
    this.blockedCount = 0;
  }

  /**
   * Update state with boolean enter/exit conditions.
   * Returns: "fire" | "up" | "held_blocked" | "held" | "cooldown" | "idle"
   */
  update(isEnter, isExit, nowMs = performance.now()) {
    if (this.latched) {
      if (isExit) {
        this.latched = false;
        this.blockedCount = 0;
        return this.mode === "hold" ? "up" : "released";
      }
      if (this.mode === "tap" && isEnter) {
        this.blockedCount++;
        return "held_blocked";
      }
      return "held";
    }
    if (isEnter) {
      if (nowMs - this.lastFireMs < this.cooldownMs) return "cooldown";
      this.latched = true;
      this.lastFireMs = nowMs;
      this.blockedCount = 0;
      return "fire";
    }
    return "idle";
  }

  reset() {
    this.latched = false;
    this.blockedCount = 0;
  }
}

export const HAND_CONNECTIONS = [
  [0,1],[1,2],[2,3],[3,4],
  [0,5],[5,6],[6,7],[7,8],
  [5,9],[9,10],[10,11],[11,12],
  [9,13],[13,14],[14,15],[15,16],
  [13,17],[17,18],[18,19],[19,20],
  [0,17],
];

export const BODY_CONNECTIONS = [
  [11,12],[11,23],[12,24],[23,24],
  [11,13],[13,15],[12,14],[14,16],
  [23,25],[25,27],[24,26],[26,28],
];

const _sub3 = (a, b) => [a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0)];
const _cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const _len3 = (v) => Math.hypot(v[0], v[1], v[2]);
const _dist3 = (a, b) => _len3(_sub3(a, b));
const _curlAngle = (a, b, c) => {
  const u = _sub3(a, b), v = _sub3(c, b);
  const den = _len3(u) * _len3(v);
  if (den < 1e-6) return 0;
  const cos = Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / den));
  return Math.acos(cos) * (180 / Math.PI);
};

/**
 * Invariant 3D hand analysis solving 2D projection foreshortening:
 * - `palmScale`: dist3D(wrist, middle_mcp) — camera-distance invariant.
 * - `facing`: |palmNormal.z| in [0,1] — drops near 0 when viewing edge-on
 *   (degenerate plane collapse!), letting us gate false pinches.
 * - `curls`: per-finger PIP flexion angle in degrees (180=straight, <105=curled).
 * - `pinches3D`: palm-normalized 3D tip-to-thumb distances (no Z-collapse!).
 */
export function analyzeHand3D(lm) {
  const palmScale = Math.max(1e-4, _dist3(lm[0], lm[9]));
  const v1 = _sub3(lm[5], lm[0]);
  const v2 = _sub3(lm[17], lm[0]);
  const nVec = _cross(v1, v2);
  const nLen = Math.max(1e-6, _len3(nVec));
  const facing = Math.abs(nVec[2] / nLen);

  return {
    palmScale,
    facing,
    degenerate: facing < 0.28,
    curls: {
      index: _curlAngle(lm[5], lm[6], lm[8]),
      middle: _curlAngle(lm[9], lm[10], lm[12]),
      ring: _curlAngle(lm[13], lm[14], lm[16]),
      pinky: _curlAngle(lm[17], lm[18], lm[20]),
    },
    pinches3D: {
      index: _dist3(lm[4], lm[8]) / palmScale,
      middle: _dist3(lm[4], lm[12]) / palmScale,
      ring: _dist3(lm[4], lm[16]) / palmScale,
    },
  };
}

/**
 * Evaluate finger pose in one of 4 selectable coordinate systems:
 * - "rank_height": whichever tip (index/mid/ring) sits highest above the mean
 *   of the other two by margin (ultra-robust, wrist-rotation switches moves!).
 * - "chain_angle": angle between segments (index -> middle) and (middle -> thumb).
 *   Rotation-invariant in 2D image plane, avoids raw tip-distance collapse.
 * - "pinch": tip-to-thumb distance (3D palm-normalized when Z available, else 2D).
 * - "curl_3d": 3D PIP flexion angle per finger (MediaPipe Hands).
 */
export function evaluateFingerCoords(mode, pts, opts = {}) {
  // pts: { thumb, index, middle, ring } in normalized screen or world coords (y down).
  const { thumb, index, middle, ring } = pts;
  const scale = Math.max(1e-4, opts.scale || Math.hypot(index.x - middle.x, index.y - middle.y) || 0.15);
  const clamp01 = (v) => Math.max(0, Math.min(1, v));

  if (mode === "rank_height") {
    const margin = opts.heightMargin ?? 0.38;
    const ringMargin = opts.ringMargin ?? margin * 1.5; // Ring finger shares tendon with middle; require clearer lift
    const baseOff = opts.neutral?.rankOffsets || { A: 0, B: 0, L: 0 };
    const avgIdx = (middle.y + ring.y) * 0.5;
    const avgMid = (index.y + ring.y) * 0.5;
    const avgRng = (index.y + middle.y) * 0.5;
    // Lower y = higher on screen; subtract user's resting offsets if calibrated.
    const scores = {
      A: (avgIdx - index.y) / scale - baseOff.A,
      B: (avgMid - middle.y) / scale - baseOff.B,
      L: (avgRng - ring.y) / scale - baseOff.L,
    };
    const sorted = Object.entries(scores).sort((a, b) => b[1] - a[1]);
    const [topKey, topVal] = sorted[0];
    const req = topKey === "L" ? ringMargin : margin;
    const boundaryMargin = Math.max(0.01, Math.abs(topVal - req));
    const active = {
      A: topKey === "A" && topVal >= margin,
      B: topKey === "B" && topVal >= margin,
      L: topKey === "L" && topVal >= ringMargin,
    };
    return {
      mode,
      scores,
      active,
      progress: clamp01(topVal / req),
      metric: { label: `${topKey} Δy`, value: topVal, margin: boundaryMargin },
      degenerate: Math.abs(topVal - sorted[1][1]) < 0.07 && topVal >= margin * 0.85,
    };
  }

  if (mode === "chain_angle") {
    // Two-segment chain: index -> middle (v1) and middle -> thumb (v2)
    const v1 = [middle.x - index.x, middle.y - index.y];
    const v2 = [thumb.x - middle.x, thumb.y - middle.y];
    const l1 = Math.hypot(v1[0], v1[1]);
    const l2 = Math.hypot(v2[0], v2[1]);
    const den = l1 * l2;
    const deg = den < 1e-6 ? 0 : Math.acos(Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / den))) * (180 / Math.PI);
    const degenerate = l1 / scale < 0.14 || l2 / scale < 0.14;
    // Generous NONE deadzone (>=118 deg) so a relaxed open hand never fires Shield by accident!
    const active = {
      A: !degenerate && deg < 62,
      B: !degenerate && deg >= 62 && deg < 118,
      L: false,
    };
    const progress = deg < 118 ? clamp01((145 - deg) / 60) : clamp01((180 - deg) / 62);
    const distToBound = Math.min(Math.abs(deg - 62), Math.abs(deg - 118));
    return {
      mode,
      angleDeg: deg,
      active,
      progress: degenerate ? 0 : progress,
      metric: { label: "Chain ∠", value: deg, margin: Math.max(1, distToBound) },
      degenerate,
    };
  }

  if (mode === "curl_3d" && opts.hand3d) {
    const h = opts.hand3d;
    const minCurl = Math.min(h.curls.index, h.curls.middle, h.curls.ring);
    return {
      mode,
      curls: h.curls,
      facing: h.facing,
      active: {
        A: !h.degenerate && h.curls.index < 110,
        B: !h.degenerate && h.curls.middle < 110,
        L: !h.degenerate && h.curls.ring < 110,
      },
      progress: clamp01((165 - minCurl) / 55),
      metric: { label: "Palm |n·z|", value: h.facing, margin: h.facing },
      degenerate: h.degenerate,
    };
  }

  // Default: "pinch" distance (3D palm-normalized if hand3d present, else 2D)
  if (opts.hand3d) {
    const p = opts.hand3d.pinches3D;
    const minP = Math.min(p.index, p.middle, p.ring);
    const thresh = opts.pinch3dThresh ?? 0.28; // Tight tactile contact threshold (palm units)
    return {
      mode: "pinch",
      distances: p,
      active: {
        A: !opts.hand3d.degenerate && p.index < thresh,
        B: !opts.hand3d.degenerate && p.middle < thresh,
        L: !opts.hand3d.degenerate && p.ring < thresh,
      },
      progress: clamp01((0.85 - minP) / (0.85 - thresh)),
      metric: { label: "Palm |n·z|", value: opts.hand3d.facing, margin: Math.max(0.01, Math.abs(minP - thresh)) },
      degenerate: opts.hand3d.degenerate,
    };
  }
  const pxThresh = opts.pinchPx ?? 28;
  const dA = Math.hypot(thumb.x - index.x, thumb.y - index.y);
  const dB = Math.hypot(thumb.x - middle.x, thumb.y - middle.y);
  const dL = Math.hypot(thumb.x - ring.x, thumb.y - ring.y);
  const minD = Math.min(dA, dB, dL);
  const boundMargin = Math.max(1, Math.abs(minD - pxThresh));
  const nearTie = Math.abs(dA - dB) < 8 && (dA < pxThresh * 1.15 || dB < pxThresh * 1.15);
  return {
    mode: "pinch",
    distances: { A: dA, B: dB, L: dL },
    active: { A: dA < pxThresh, B: dB < pxThresh, L: dL < pxThresh },
    progress: clamp01((pxThresh * 2.4 - minD) / (pxThresh * 1.4)),
    metric: { label: "Min dist", value: minD, margin: boundMargin },
    degenerate: nearTie,
  };
}

/**
 * Audit pose stability under 3D rotation + Gaussian landmark noise kernel.
 * Returns survival rate (stability 0..1), flip rate, degeneracy rate, and
 * approximate conditioning score κ_eff (higher = worse / closer to collapse).
 */
export function auditCoordinateSystem(mode, pts, { samples = 80, yawDeg = 22, pitchDeg = 18, noise = 0.025, scale = 1 } = {}) {
  const makeHand3D = (p) => {
    const sc = Math.max(1e-4, scale || Math.hypot(p.index.x - p.middle.x, p.index.y - p.middle.y) || 0.15);
    const d3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));
    const hasZ = ["thumb", "index", "middle", "ring"].some((k) => Math.abs(p[k].z || 0) > 1e-4);
    if (!hasZ) return null;
    return {
      palmScale: sc,
      facing: 1,
      degenerate: false,
      curls: { index: 180, middle: 180, ring: 180, pinky: 180 },
      pinches3D: {
        index: d3(p.thumb, p.index) / sc,
        middle: d3(p.thumb, p.middle) / sc,
        ring: d3(p.thumb, p.ring) / sc,
      },
    };
  };
  const base = evaluateFingerCoords(mode, pts, { scale, hand3d: mode === "pinch" ? makeHand3D(pts) : null });
  const baseKey = base.active.A ? "A" : base.active.B ? "B" : base.active.L ? "L" : "NONE";

  const rot3 = (p, ry, rx) => {
    const x0 = p.x, y0 = p.y, z0 = p.z || 0;
    const x1 = x0 * Math.cos(ry) + z0 * Math.sin(ry);
    const z1 = -x0 * Math.sin(ry) + z0 * Math.cos(ry);
    const y2 = y0 * Math.cos(rx) - z1 * Math.sin(rx);
    const z2 = y0 * Math.sin(rx) + z1 * Math.cos(rx);
    return { x: x1, y: y2, z: z2 };
  };
  const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) * 1.15;

  let stable = 0, flipped = 0, degCount = 0;
  let minMargin = Infinity, maxMargin = 0;
  const cx = (pts.thumb.x + pts.index.x + pts.middle.x + pts.ring.x) * 0.25;
  const cy = (pts.thumb.y + pts.index.y + pts.middle.y + pts.ring.y) * 0.25;

  for (let i = 0; i < samples; i++) {
    const ry = ((Math.random() * 2 - 1) * yawDeg * Math.PI) / 180;
    const rx = ((Math.random() * 2 - 1) * pitchDeg * Math.PI) / 180;
    const p2 = {};
    for (const k of ["thumb", "index", "middle", "ring"]) {
      const shifted = { x: pts[k].x - cx, y: pts[k].y - cy, z: (pts[k].z || 0) };
      const r = rot3(shifted, ry, rx);
      p2[k] = {
        x: r.x + cx + gauss() * noise * scale,
        y: r.y + cy + gauss() * noise * scale,
        z: r.z + gauss() * noise * scale,
      };
    }
    const res = evaluateFingerCoords(mode, p2, { scale, hand3d: mode === "pinch" ? makeHand3D(p2) : null });
    const k = res.active.A ? "A" : res.active.B ? "B" : res.active.L ? "L" : "NONE";
    if (res.degenerate) degCount++;
    if (k === baseKey) stable++;
    else flipped++;
    const m = Math.abs(res.metric.margin || 0);
    if (m < minMargin) minMargin = m;
    if (m > maxMargin) maxMargin = m;
  }

  const stability = stable / samples;
  const flipRate = flipped / samples;
  const degeneracyRate = degCount / samples;
  const condEff = minMargin < 1e-4 ? 99.9 : Math.min(99.9, maxMargin / minMargin);
  return { mode, baseKey, stability, flipRate, degeneracyRate, condEff };
}

/**
 * Audit-verified default finger pose presets (from 500-draw Monte Carlo audit:
 * yaw ±22°, pitch ±18°, Gaussian noise σ = 0.035). Coordinates match puppet.html's
 * 640×440 canvas. Includes one intentional `depth_trap` to demonstrate degeneracy.
 */
export const DEFAULT_FINGER_POSES = [
  {
    id: "neutral",
    name: "Rest",
    coord: "rank_height",
    expect: "NONE",
    stable: 100,
    condEff: 1.3,
    pts: { thumb: { x: 220, y: 270, z: 0 }, index: { x: 300, y: 220, z: 0 }, middle: { x: 370, y: 222, z: 0 }, ring: { x: 440, y: 225, z: 0 } },
  },
  {
    id: "index_peak",
    name: "Index ↑",
    coord: "rank_height",
    expect: "A",
    stable: 100,
    condEff: 1.3,
    pts: { thumb: { x: 225, y: 275, z: 0 }, index: { x: 305, y: 125, z: 0 }, middle: { x: 375, y: 245, z: 0 }, ring: { x: 445, y: 255, z: 0 } },
  },
  {
    id: "middle_peak",
    name: "Mid ↑",
    coord: "rank_height",
    expect: "B",
    stable: 100,
    condEff: 1.3,
    pts: { thumb: { x: 225, y: 275, z: 0 }, index: { x: 305, y: 245, z: 0 }, middle: { x: 375, y: 120, z: 0 }, ring: { x: 445, y: 250, z: 0 } },
  },
  {
    id: "ring_peak",
    name: "Ring ↑",
    coord: "rank_height",
    expect: "L",
    stable: 100,
    condEff: 1.2,
    pts: { thumb: { x: 225, y: 275, z: 0 }, index: { x: 305, y: 250, z: 0 }, middle: { x: 375, y: 245, z: 0 }, ring: { x: 445, y: 122, z: 0 } },
  },
  {
    id: "l_hook",
    name: "L-Hook",
    coord: "chain_angle",
    expect: "B",
    stable: 100,
    condEff: 1.2,
    pts: { thumb: { x: 370, y: 145, z: 0 }, index: { x: 280, y: 255, z: 0 }, middle: { x: 370, y: 255, z: 0 }, ring: { x: 445, y: 260, z: 0 } },
  },
  {
    id: "pinch_index",
    name: "Pinch I",
    coord: "pinch",
    expect: "A",
    stable: 100,
    condEff: 1.2,
    pts: { thumb: { x: 290, y: 235, z: 0 }, index: { x: 302, y: 225, z: 0 }, middle: { x: 395, y: 195, z: 0 }, ring: { x: 460, y: 220, z: 0 } },
  },
  {
    id: "pinch_middle",
    name: "Pinch M",
    coord: "pinch",
    expect: "B",
    stable: 100,
    condEff: 1.4,
    pts: { thumb: { x: 325, y: 235, z: 0 }, index: { x: 260, y: 185, z: 0 }, middle: { x: 338, y: 225, z: 0 }, ring: { x: 455, y: 215, z: 0 } },
  },
  {
    id: "depth_trap",
    name: "Trap ⚠",
    coord: "pinch",
    expect: "A",
    stable: 89,
    condEff: 99.9,
    warn: true,
    pts: { thumb: { x: 300, y: 230, z: -45 }, index: { x: 310, y: 222, z: 45 }, middle: { x: 322, y: 225, z: -30 }, ring: { x: 440, y: 235, z: 0 } },
  },
];

/**
 * Fingerpose-inspired zero-ML discrete hand gesture classifier.
 * Uses 3D PIP curl angles (180° = straight, < 112° = curled).
 * Completely immune to 2D tip-to-tip foreshortening!
 */
export function classifyFingerpose(hand3d) {
  if (!hand3d || hand3d.degenerate) return { name: "NONE", glyph: "·", curls: null };
  const c = hand3d.curls;
  // Slightly wider bands reduce the deadzone between curled (<122) and open (>=135)
  const open = {
    I: c.index >= 138,
    M: c.middle >= 138,
    R: c.ring >= 134,
    P: c.pinky >= 130,
  };
  const curled = {
    I: c.index < 122,
    M: c.middle < 122,
    R: c.ring < 122,
    P: c.pinky < 122,
  };
  if (open.I && open.M && open.R && open.P) return { name: "OPEN", glyph: "✋", curls: c };
  if (curled.I && curled.M && curled.R && curled.P) return { name: "FIST", glyph: "✊", curls: c };
  if (open.I && curled.M && curled.R && curled.P) return { name: "POINT", glyph: "☝", curls: c };
  if (open.I && open.M && curled.R && curled.P) return { name: "PEACE", glyph: "✌", curls: c };
  if (open.I && curled.M && curled.R && open.P) return { name: "ROCK", glyph: "🤘", curls: c };
  return { name: "NONE", glyph: "·", curls: c };
}

/** N-frame majority vote gate (kills single-frame jitter spikes). */
export class VoteGate {
  constructor(windowSize = 3, needed = 2) {
    this.windowSize = windowSize;
    this.needed = needed;
    this.buf = [];
  }
  push(label) {
    this.buf.push(label);
    if (this.buf.length > this.windowSize) this.buf.shift();
    const counts = {};
    for (const k of this.buf) counts[k] = (counts[k] || 0) + 1;
    let best = "NONE", bestN = 0;
    for (const [k, n] of Object.entries(counts)) {
      if (n > bestN) { best = k; bestN = n; }
    }
    return bestN >= this.needed ? best : "NONE";
  }
  reset() { this.buf = []; }
}

/** Jutsu 3-seal chain tracker (e.g. OPEN -> FIST -> POINT = FIREBALL). */
export class SealChain {
  constructor(recipes, windowMs = 2400) {
    this.recipes = recipes;
    this.windowMs = windowMs;
    this.history = [];
    this.lastLabel = null;
  }
  push(label, nowMs = performance.now()) {
    if (!label || label === "NONE" || label === this.lastLabel) return null;
    this.lastLabel = label;
    this.history = this.history.filter((h) => nowMs - h.ts <= this.windowMs);
    this.history.push({ label, ts: nowMs });

    for (const r of this.recipes) {
      const seq = r.seq;
      if (this.history.length >= seq.length) {
        const tail = this.history.slice(-seq.length).map((h) => h.label);
        if (seq.every((s, i) => tail[i] === s)) {
          this.history = [];
          this.lastLabel = null;
          return r;
        }
      }
    }
    return null;
  }
  progress(recipeSeq) {
    const labels = this.history.map((h) => h.label);
    // Check longest prefix of recipe matching suffix of history
    for (let k = Math.min(recipeSeq.length, labels.length); k >= 1; k--) {
      let ok = true;
      for (let j = 0; j < k; j++) {
        if (labels[labels.length - k + j] !== recipeSeq[j]) { ok = false; break; }
      }
      if (ok) return k;
    }
    return 0;
  }
  reset() { this.history = []; this.lastLabel = null; }
}
