/**
 * Frontier Motion Smash — Articulated Virtual Hands & Deterministic Replay Studio
 *
 * Generates anatomically grounded 21-landmark 3D MediaPipe-compatible hands so you can
 * replay, scrub, loop, and test EVERY evaluator WITHOUT standing in front of a webcam.
 *
 * Also provides `drawArticulatedHand()`, a shaded sculpted hand renderer (palm polygon,
 * tapered phalanx capsules, rounded knuckle creases, fingernail caps, glow aura) —
 * used identically for BOTH live webcam hands AND virtual replay hands!
 */
import { HAND_CONNECTIONS } from "./bus.js";

const DEG = Math.PI / 180;

// Anatomical proportions relative to wrist-to-middle-MCP palm scale = 0.14 normalized units
const BASE_SCALE = 0.14;
const FINGER_SPECS = [
  { name: "index",  ids: [5, 6, 7, 8],   mcp: [-0.36, -0.96, 0], segs: [0.46, 0.28, 0.22], baseSplay: -0.10 },
  { name: "middle", ids: [9, 10, 11, 12], mcp: [0.00, -1.02, 0], segs: [0.52, 0.32, 0.24], baseSplay:  0.00 },
  { name: "ring",   ids: [13, 14, 15, 16], mcp: [0.33, -0.94, 0], segs: [0.46, 0.28, 0.22], baseSplay:  0.09 },
  { name: "pinky",  ids: [17, 18, 19, 20], mcp: [0.62, -0.80, 0], segs: [0.36, 0.22, 0.18], baseSplay:  0.19 },
];

/**
 * Default neutral pose parameter object.
 * - curls: [index, middle, ring, pinky] flexion in [0 = straight, 1 = tight fist]
 * - splay: extra spread multiplier (-0.5 bunched .. +1.2 wide fan)
 * - thumb: { curl, across, pinchTo } (pinchTo: null | "index" | "middle" | "ring" | "fish")
 * - wrist: { x, y, z } normalized screen coords
 * - rot:   2D wrist rotation in radians (0 = fingers pointing UP; -PI/2 = mirrored RIGHT)
 * - tiltX / tiltY: subtle 3D pitch/yaw (radians)
 */
const DEFAULT_POSE = {
  curls: [0.08, 0.08, 0.08, 0.08],
  splay: 0.15,
  thumbCurl: 0.15,
  thumbAbduct: 0.72,
  pinchTo: null,
  pinchBlend: 0,
  wx: 0.50,
  wy: 0.56,
  wz: 0,
  rot: 0,
  tiltX: 0,
  tiltY: 0,
  scale: 1.0,
};

function mergePose(p = {}) {
  return {
    ...DEFAULT_POSE,
    ...p,
    pinchBlend: p.pinchBlend ?? (p.pinchTo ? 1 : 0),
    curls: p.curls ? [...p.curls] : [...DEFAULT_POSE.curls],
  };
}

function lerp(a, b, t) { return a + (b - a) * t; }
function easeInOut(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }

function lerpPose(a, b, t) {
  const e = easeInOut(Math.max(0, Math.min(1, t)));
  const pinchTarget = e < 0.5 ? a.pinchTo : b.pinchTo;
  const pinchBlend = lerp(a.pinchBlend ?? (a.pinchTo ? 1 : 0), b.pinchBlend ?? (b.pinchTo ? 1 : 0), e);
  return {
    curls: [0, 1, 2, 3].map((i) => lerp(a.curls[i], b.curls[i], e)),
    splay: lerp(a.splay, b.splay, e),
    thumbCurl: lerp(a.thumbCurl, b.thumbCurl, e),
    thumbAbduct: lerp(a.thumbAbduct, b.thumbAbduct, e),
    pinchTo: pinchTarget,
    pinchBlend,
    wx: lerp(a.wx, b.wx, e),
    wy: lerp(a.wy, b.wy, e),
    wz: lerp(a.wz, b.wz, e),
    rot: lerp(a.rot, b.rot, e),
    tiltX: lerp(a.tiltX, b.tiltX, e),
    tiltY: lerp(a.tiltY, b.tiltY, e),
    scale: lerp(a.scale, b.scale, e),
  };
}

/**
 * Build a 21-landmark MediaPipe-format articulated 3D hand from pose parameters.
 * Guarantees accurate 3D PIP curl angles AND palm normal |n.z|!
 */
export function buildArticulatedHand(rawPose = {}) {
  const p = mergePose(rawPose);
  const lm = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
  lm[0] = { x: 0, y: 0, z: 0 }; // wrist at local origin

  // Fingers 1..4 (index, middle, ring, pinky)
  FINGER_SPECS.forEach((f, idx) => {
    const [mcpId, pipId, dipId, tipId] = f.ids;
    const c = Math.max(0, Math.min(1, p.curls[idx]));
    // Joint flexion angles (radians toward -Z so camera-facing curls yield crisp PIP angles!)
    const aMcp = c * 78 * DEG;
    const aPip = c * 92 * DEG;
    const aDip = c * 62 * DEG;
    const splayAngle = f.baseSplay + f.baseSplay * p.splay * 2.1;

    lm[mcpId] = { x: f.mcp[0], y: f.mcp[1], z: f.mcp[2] };

    // Chain segments in local hand space (+Y down, -Y up, -Z toward camera)
    const dirX = Math.sin(splayAngle);
    const dirY = -Math.cos(splayAngle);
    let cur = { ...lm[mcpId] };
    let bend = 0;

    const step = (len, addBend) => {
      bend += addBend;
      const inPlane = Math.cos(bend);
      const outZ = -Math.sin(bend); // curl forward toward camera
      cur = {
        x: cur.x + dirX * inPlane * len,
        y: cur.y + dirY * inPlane * len,
        z: cur.z + outZ * len,
      };
      return { ...cur };
    };

    lm[pipId] = step(f.segs[0], aMcp);
    lm[dipId] = step(f.segs[1], aPip);
    lm[tipId] = step(f.segs[2], aDip);
  });

  // Thumb (CMC [1], MCP [2], IP [3], TIP [4])
  const abd = p.thumbAbduct;
  const tc = p.thumbCurl;
  lm[1] = { x: -0.34, y: -0.22, z: -0.04 };
  lm[2] = { x: -0.58 - abd * 0.16, y: -0.44 - (1 - abd) * 0.08, z: -0.10 - tc * 0.08 };
  lm[3] = { x: lm[2].x - 0.18 * (0.4 + abd * 0.6) + tc * 0.18, y: lm[2].y - 0.24, z: lm[2].z - 0.08 - tc * 0.12 };
  lm[4] = { x: lm[3].x - 0.14 * (0.3 + abd * 0.7) + tc * 0.26, y: lm[3].y - 0.20 + tc * 0.08, z: lm[3].z - 0.05 - tc * 0.10 };

  // Optional precise 3D pinch / fish beak target blending
  if (p.pinchTo && p.pinchBlend > 0.001) {
    let target;
    if (p.pinchTo === "index") target = lm[8];
    else if (p.pinchTo === "middle") target = lm[12];
    else if (p.pinchTo === "ring") target = lm[16];
    else if (p.pinchTo === "fish") {
      target = {
        x: (lm[8].x + lm[12].x) * 0.5,
        y: (lm[8].y + lm[12].y) * 0.5 + 0.05,
        z: (lm[8].z + lm[12].z) * 0.5 - 0.03,
      };
    }
    if (target) {
      const b = p.pinchBlend;
      lm[4] = {
        x: lerp(lm[4].x, target.x, b),
        y: lerp(lm[4].y, target.y, b),
        z: lerp(lm[4].z, target.z, b),
      };
      lm[3] = {
        x: lerp(lm[3].x, (lm[2].x + lm[4].x) * 0.5, b * 0.65),
        y: lerp(lm[3].y, (lm[2].y + lm[4].y) * 0.5, b * 0.65),
        z: lerp(lm[3].z, (lm[2].z + lm[4].z) * 0.5 - 0.06, b * 0.65),
      };
    }
  }

  // Apply 3D tilt (pitch/yaw) + 2D wrist rotation + scale + world translation
  const cr = Math.cos(p.rot), sr = Math.sin(p.rot);
  const cx = Math.cos(p.tiltX), sx = Math.sin(p.tiltX);
  const cy = Math.cos(p.tiltY), sy = Math.sin(p.tiltY);
  const sc = BASE_SCALE * p.scale;

  return lm.map((pt) => {
    // 3D yaw around Y
    let x = pt.x * cy + pt.z * sy;
    let z = -pt.x * sy + pt.z * cy;
    let y = pt.y;
    // 3D pitch around X
    const y2 = y * cx - z * sx;
    const z2 = y * sx + z * cx;
    // 2D wrist rotation in camera plane
    const x3 = x * cr - y2 * sr;
    const y3 = x * sr + y2 * cr;
    return {
      x: p.wx + x3 * sc,
      y: p.wy + y3 * sc,
      z: p.wz + z2 * sc,
    };
  });
}

// ---- Named Articulated Hand Poses (clean building blocks) ----
// Note: MediaPipe screen coords are mirrored in arena rendering, so rot = +Math.PI/2 points RIGHT visually!
export const NAMED_POSES = {
  open:        { curls: [0.02, 0.02, 0.02, 0.02], splay: 0.45, thumbAbduct: 0.95, thumbCurl: 0.05 },
  fist:        { curls: [0.95, 0.96, 0.96, 0.96], splay: -0.25, thumbAbduct: 0.15, thumbCurl: 0.85 },
  point:       { curls: [0.02, 0.95, 0.95, 0.95], splay: -0.1, thumbAbduct: 0.25, thumbCurl: 0.80 },
  peace:       { curls: [0.02, 0.02, 0.95, 0.95], splay: 0.65, thumbAbduct: 0.25, thumbCurl: 0.80 },
  rock:        { curls: [0.02, 0.95, 0.95, 0.02], splay: 0.50, thumbAbduct: 0.45, thumbCurl: 0.60 },
  spread:      { curls: [0.01, 0.01, 0.01, 0.01], splay: 1.15, thumbAbduct: 1.35, thumbCurl: 0.0 },
  bunched:     { curls: [0.08, 0.08, 0.10, 0.12], splay: -0.45, thumbAbduct: 0.2, thumbCurl: 0.45 },
  compassR:    { curls: [0.05, 0.05, 0.06, 0.08], splay: -0.35, rot: -Math.PI * 0.48 },
  compassU:    { curls: [0.05, 0.05, 0.06, 0.08], splay: -0.35, rot: 0 },
  compassD:    { curls: [0.05, 0.05, 0.06, 0.08], splay: -0.35, rot: Math.PI },
  imTogetherR: { curls: [0.02, 0.02, 0.95, 0.95], splay: -0.42, rot: -Math.PI * 0.48 },
  imTogetherU: { curls: [0.02, 0.02, 0.95, 0.95], splay: -0.42, rot: 0 },
  imSplit:     { curls: [0.02, 0.02, 0.95, 0.95], splay: 1.25, rot: -0.15 },
  pinchIndex:  { curls: [0.42, 0.06, 0.08, 0.10], splay: 0.35, pinchTo: "index", thumbAbduct: 0.35 },
  pinchMiddle: { curls: [0.06, 0.42, 0.08, 0.10], splay: 0.35, pinchTo: "middle", thumbAbduct: 0.25 },
  snake:       { curls: [0.04, 0.04, 0.05, 0.06], splay: -0.42, pinchTo: "fish", pinchBlend: 0.52, thumbAbduct: 0.30, thumbCurl: 0.25, rot: -Math.PI * 0.46 },
  snakeUp:     { curls: [0.04, 0.04, 0.05, 0.06], splay: -0.42, pinchTo: "fish", pinchBlend: 0.52, thumbAbduct: 0.30, thumbCurl: 0.25, rot: 0 },
  fish:        { curls: [0.22, 0.22, 0.28, 0.32], splay: -0.35, pinchTo: "fish", thumbAbduct: 0.22, rot: -Math.PI * 0.46 },
  teeth:       { curls: [0.18, 0.18, 0.20, 0.22], splay: 0.45, thumbAbduct: 1.45, thumbCurl: 0.0, rot: -Math.PI * 0.35 },
  teethUp:     { curls: [0.16, 0.16, 0.18, 0.20], splay: 0.48, thumbAbduct: 1.50, thumbCurl: 0.0, rot: 0 },
  flatShield:  { curls: [0.02, 0.02, 0.02, 0.02], splay: -0.30, thumbAbduct: 0.1, thumbCurl: 0.2, rot: -Math.PI * 0.5, wx: 0.50, wy: 0.78 },
};

// ---- Replay Clips (each step specifies mode, durationMs, pose1, optional pose2 for 2-hand seals!) ----
export const REPLAY_CLIPS = {
  showcase: {
    id: "showcase",
    name: "★ Auto Showcase",
    mode: "auto",
    steps: [
      { mode: "jutsu",   coord: "fingerpose", label: "OPEN (Seal 1)",     dur: 680, h1: NAMED_POSES.open },
      { mode: "jutsu",   coord: "fingerpose", label: "FIST (Seal 2)",     dur: 650, h1: NAMED_POSES.fist },
      { mode: "jutsu",   coord: "fingerpose", label: "POINT → FIREBALL!", dur: 950, h1: NAMED_POSES.point },
      { mode: "jutsu",   coord: "fingerpose", label: "APART",             dur: 520, h1: { ...NAMED_POSES.open, wx: 0.34, wy: 0.54 }, h2: { ...NAMED_POSES.open, wx: 0.66, wy: 0.54 } },
      { mode: "jutsu",   coord: "fingerpose", label: "⊥ CROSS → CHIDORI!",dur: 950, h1: { ...NAMED_POSES.open, wx: 0.46, wy: 0.52, rot: 0.0 }, h2: { ...NAMED_POSES.open, wx: 0.52, wy: 0.54, rot: Math.PI * 0.48 } },
      { mode: "boxing",  coord: "compass",    label: "SNAKE → JAB",       dur: 700, h1: { ...NAMED_POSES.snake, wx: 0.52, wy: 0.50 } },
      { mode: "boxing",  coord: "compass",    label: "FISH → GRAB (Z)",   dur: 720, h1: { ...NAMED_POSES.fish, wx: 0.48, wy: 0.50 } },
      { mode: "boxing",  coord: "compass",    label: "TEETH ↑ → UP+B",    dur: 760, h1: { ...NAMED_POSES.teethUp, wx: 0.50, wy: 0.46 } },
      { mode: "boxing",  coord: "compass",    label: "FLAT → SHIELD",     dur: 720, h1: { ...NAMED_POSES.flatShield, wx: 0.50, wy: 0.78 } },
      { mode: "fingers", coord: "compass",    label: "COMPASS → RIGHT",   dur: 680, h1: NAMED_POSES.compassR },
      { mode: "fingers", coord: "compass",    label: "SPREAD → SMASH!",   dur: 780, h1: NAMED_POSES.spread },
    ],
  },
  fireball: {
    id: "fireball",
    name: "🔥 Fireball Jutsu",
    mode: "jutsu",
    coord: "fingerpose",
    steps: [
      { label: "OPEN (✋)",        dur: 720, h1: NAMED_POSES.open },
      { label: "FIST (✊)",        dur: 700, h1: NAMED_POSES.fist },
      { label: "POINT → FIREBALL!", dur: 1100, h1: NAMED_POSES.point },
      { label: "RESET",            dur: 500, h1: NAMED_POSES.open },
    ],
  },
  chidori: {
    id: "chidori",
    name: "🌩 Chidori Jutsu",
    mode: "jutsu",
    coord: "fingerpose",
    steps: [
      { label: "PEACE (✌)",        dur: 720, h1: NAMED_POSES.peace },
      { label: "FIST (✊)",        dur: 700, h1: NAMED_POSES.fist },
      { label: "ROCK → CHIDORI!",  dur: 1100, h1: NAMED_POSES.rock },
      { label: "RESET",            dur: 500, h1: NAMED_POSES.open },
    ],
  },
  two_hand: {
    id: "two_hand",
    name: "🤝 2-Hand Seals",
    mode: "jutsu",
    coord: "fingerpose",
    steps: [
      { label: "APART",              dur: 650, h1: { ...NAMED_POSES.open, wx: 0.30, wy: 0.56 }, h2: { ...NAMED_POSES.open, wx: 0.70, wy: 0.56 } },
      { label: "⊥ CROSS → CHIDORI!", dur: 1000, h1: { ...NAMED_POSES.open, wx: 0.46, wy: 0.52, rot: 0 }, h2: { ...NAMED_POSES.open, wx: 0.52, wy: 0.54, rot: Math.PI * 0.48 } },
      { label: "APART (re-arm)",     dur: 650, h1: { ...NAMED_POSES.open, wx: 0.30, wy: 0.56 }, h2: { ...NAMED_POSES.open, wx: 0.70, wy: 0.56 } },
      { label: "✦ CLASP → FIREBALL!",dur: 1000, h1: { ...NAMED_POSES.bunched, wx: 0.48, wy: 0.52, rot: 0 }, h2: { ...NAMED_POSES.bunched, wx: 0.52, wy: 0.52, rot: 0.12 } },
    ],
  },
  boxing: {
    id: "boxing",
    name: "🥊 Shadow Boxing",
    mode: "boxing",
    coord: "compass",
    steps: [
      { label: "SNAKE → F-TILT",   dur: 700, h1: { ...NAMED_POSES.snake, wx: 0.52, wy: 0.50 } },
      { label: "FISH → GRAB (Z)",  dur: 700, h1: { ...NAMED_POSES.fish, wx: 0.50, wy: 0.50 } },
      { label: "TEETH ↑ → UP+B",   dur: 760, h1: { ...NAMED_POSES.teethUp, wx: 0.50, wy: 0.46 } },
      { label: "FLAT → SHIELD",    dur: 620, h1: { ...NAMED_POSES.flatShield, wx: 0.56, wy: 0.78 } },
      { label: "FLICK ← → ROLL!",  dur: 600, h1: { ...NAMED_POSES.flatShield, wx: 0.36, wy: 0.78 } },
      { label: "SNAKE ↑ → U-TILT", dur: 700, h1: { ...NAMED_POSES.snakeUp, wx: 0.50, wy: 0.48 } },
    ],
  },
  compass: {
    id: "compass",
    name: "🧭 Palm Compass",
    mode: "fingers",
    coord: "compass",
    steps: [
      { label: "CENTER (rest)",    dur: 560, h1: NAMED_POSES.fist },
      { label: "RIGHT → JAB",      dur: 680, h1: NAMED_POSES.compassR },
      { label: "UP → UP+B",        dur: 680, h1: NAMED_POSES.compassU },
      { label: "DOWN → SHIELD",    dur: 680, h1: NAMED_POSES.compassD },
      { label: "SPREAD → F-SMASH", dur: 820, h1: NAMED_POSES.spread },
    ],
  },
  im_pair: {
    id: "im_pair",
    name: "✌ Index+Mid Pair",
    mode: "fingers",
    coord: "im_pair",
    steps: [
      { label: "FIST (shield)",    dur: 600, h1: NAMED_POSES.fist },
      { label: "RIGHT → JAB",      dur: 700, h1: NAMED_POSES.imTogetherR },
      { label: "UP → UP+B",        dur: 700, h1: NAMED_POSES.imTogetherU },
      { label: "V-SPLIT → SMASH!", dur: 850, h1: NAMED_POSES.imSplit },
    ],
  },
  zones: {
    id: "zones",
    name: "🎯 Stage Zone Tour",
    mode: "zones",
    coord: "compass",
    steps: [
      { label: "LOW → SHIELD",     dur: 720, h1: { ...NAMED_POSES.bunched, wx: 0.50, wy: 0.84 } },
      { label: "WIND-UP (left)",   dur: 560, h1: { ...NAMED_POSES.fist,    wx: 0.62, wy: 0.62 } },
      { label: "SWEEP → JAB!",     dur: 460, h1: { ...NAMED_POSES.bunched, wx: 0.35, wy: 0.64 } },
      { label: "FOLLOW → SMASH!",  dur: 640, h1: { ...NAMED_POSES.bunched, wx: 0.20, wy: 0.64 } },
      { label: "CEILING → UP+B!",  dur: 760, h1: { ...NAMED_POSES.bunched, wx: 0.50, wy: 0.34 } },
    ],
  },
  pinch: {
    id: "pinch",
    name: "🤏 3D Pinch",
    mode: "fingers",
    coord: "pinch3d",
    steps: [
      { label: "OPEN (neutral)",   dur: 600, h1: NAMED_POSES.open },
      { label: "INDEX PINCH → A",  dur: 750, h1: NAMED_POSES.pinchIndex },
      { label: "OPEN (re-arm)",    dur: 500, h1: NAMED_POSES.open },
      { label: "MIDDLE PINCH → B", dur: 750, h1: NAMED_POSES.pinchMiddle },
    ],
  },
};

/**
 * Stateful Virtual Hand Replay Controller.
 */
export class VirtualHandPlayer {
  constructor() {
    this.active = false;
    this.paused = false;
    this.loop = true;
    this.speed = 1.0;
    this.clipId = "showcase";
    this.elapsedMs = 0;
    this.stepIndex = 0;
    this.stepLabel = "";
  }

  get clip() {
    return REPLAY_CLIPS[this.clipId] || REPLAY_CLIPS.showcase;
  }

  get totalDuration() {
    return this.clip.steps.reduce((s, st) => s + st.dur, 0);
  }

  setClip(clipId) {
    if (!REPLAY_CLIPS[clipId]) return;
    this.clipId = clipId;
    this.elapsedMs = 0;
    this.stepIndex = 0;
    this.stepLabel = this.clip.steps[0]?.label || "";
  }

  start(clipId = null) {
    if (clipId) this.setClip(clipId);
    this.active = true;
    this.paused = false;
  }

  stop() {
    this.active = false;
    this.paused = false;
  }

  seekFraction(frac) {
    const clamped = Math.max(0, Math.min(0.9999, frac));
    this.elapsedMs = clamped * this.totalDuration;
  }

  sample(dtMs) {
    if (!this.active) return null;
    const total = this.totalDuration;
    if (!this.paused) {
      this.elapsedMs += dtMs * this.speed;
      if (this.elapsedMs >= total) {
        if (this.loop) this.elapsedMs %= total;
        else { this.elapsedMs = total - 1; this.paused = true; }
      }
    }

    const steps = this.clip.steps;
    let acc = 0;
    let idx = 0;
    for (let i = 0; i < steps.length; i++) {
      if (this.elapsedMs < acc + steps[i].dur) { idx = i; break; }
      acc += steps[i].dur;
      idx = i;
    }

    const cur = steps[idx];
    const next = steps[(idx + 1) % steps.length];
    const localFrac = Math.max(0, Math.min(1, (this.elapsedMs - acc) / cur.dur));
    // Hold pose cleanly for first 62% of step, then morph smoothly into next step!
    const morphT = localFrac <= 0.62 ? 0 : (localFrac - 0.62) / 0.38;

    const p1 = lerpPose(mergePose(cur.h1), mergePose(next.h1), morphT);
    const hands = [buildArticulatedHand(p1)];
    if (cur.h2) {
      const targetH2 = next.h2 ? mergePose(next.h2) : mergePose({ ...cur.h2, wx: 0.72, wy: 0.62 });
      const p2 = lerpPose(mergePose(cur.h2), targetH2, next.h2 ? morphT : 0);
      hands.push(buildArticulatedHand(p2));
    }

    this.stepIndex = idx;
    this.stepLabel = cur.label;
    return {
      hands,
      mode: cur.mode || this.clip.mode,
      coord: cur.coord || this.clip.coord || "compass",
      label: cur.label,
      stepIndex: idx,
      stepCount: steps.length,
      progress: this.elapsedMs / total,
    };
  }
}

/**
 * Rich Sculpted Articulated Hand Renderer (NOT sticks!).
 * Draws shaded anatomical palm, tapered phalanx capsules, rounded knuckle creases,
 * and oriented fingernail caps. Works for BOTH live webcam hands AND virtual replays!
 */
export function drawArticulatedHand(ctx, lm, pt, {
  baseColor = "#38bdf8",
  skinTone = "#e8b89a",
  skinShade = "#b98061",
  alpha = 1.0,
  wireframe = false,
  showNails = true,
  highlightTips = null,
  isSecondary = false,
  label = null,
} = {}) {
  if (!lm || lm.length < 21) return;
  const pts = lm.map((_, i) => pt(i));
  const palmDist = Math.max(18, Math.hypot(pts[9][0] - pts[0][0], pts[9][1] - pts[0][1]));
  const rUnit = palmDist * 0.088;

  ctx.save();
  ctx.globalAlpha = alpha;

  if (wireframe) {
    ctx.strokeStyle = baseColor;
    ctx.lineWidth = Math.max(3, rUnit * 0.55);
    ctx.lineCap = "round";
    for (const [a, b] of HAND_CONNECTIONS) {
      ctx.beginPath();
      ctx.moveTo(pts[a][0], pts[a][1]);
      ctx.lineTo(pts[b][0], pts[b][1]);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  // Helper: draw a tapered shaded capsule segment between two joints
  const drawCapsule = (pA, pB, rA, rB, fillCol, hiCol) => {
    const dx = pB[0] - pA[0], dy = pB[1] - pA[1];
    const len = Math.hypot(dx, dy);
    if (len < 0.5) {
      ctx.beginPath(); ctx.arc(pA[0], pA[1], rA, 0, Math.PI * 2);
      ctx.fillStyle = fillCol; ctx.fill();
      return;
    }
    const nx = -dy / len, ny = dx / len;
    ctx.beginPath();
    ctx.moveTo(pA[0] + nx * rA, pA[1] + ny * rA);
    ctx.lineTo(pB[0] + nx * rB, pB[1] + ny * rB);
    ctx.arc(pB[0], pB[1], rB, Math.atan2(ny, nx), Math.atan2(-ny, -nx), false);
    ctx.lineTo(pA[0] - nx * rA, pA[1] - ny * rA);
    ctx.arc(pA[0], pA[1], rA, Math.atan2(-ny, -nx), Math.atan2(ny, nx), false);
    ctx.closePath();

    const grad = ctx.createLinearGradient(
      pA[0] + nx * rA, pA[1] + ny * rA,
      pA[0] - nx * rA, pA[1] - ny * rA
    );
    grad.addColorStop(0, hiCol);
    grad.addColorStop(0.55, fillCol);
    grad.addColorStop(1, isSecondary ? "#334155" : skinShade);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = isSecondary ? "rgba(148,163,184,0.35)" : "rgba(56,28,16,0.38)";
    ctx.lineWidth = Math.max(0.8, rUnit * 0.14);
    ctx.stroke();
  };

  const palmFill = isSecondary ? "#64748b" : skinTone;
  const palmHi = isSecondary ? "#94a3b8" : "#f7d5be";

  // 1. Soft colored rim glow under wrist/palm
  ctx.save();
  ctx.shadowColor = baseColor;
  ctx.shadowBlur = 18;
  ctx.fillStyle = "rgba(8,13,24,0.18)";
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  ctx.lineTo(pts[1][0], pts[1][1]);
  ctx.lineTo(pts[5][0], pts[5][1]);
  ctx.lineTo(pts[9][0], pts[9][1]);
  ctx.lineTo(pts[13][0], pts[13][1]);
  ctx.lineTo(pts[17][0], pts[17][1]);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // 2. Forearm / wrist cuff (grounds the hand cleanly!)
  const wDx = pts[0][0] - pts[9][0], wDy = pts[0][1] - pts[9][1];
  const wLen = Math.hypot(wDx, wDy) || 1;
  const cuffEnd = [pts[0][0] + (wDx / wLen) * palmDist * 0.34, pts[0][1] + (wDy / wLen) * palmDist * 0.34];
  drawCapsule(pts[0], cuffEnd, palmDist * 0.28, palmDist * 0.31, "#1e293b", "#334155");
  ctx.strokeStyle = baseColor;
  ctx.lineWidth = Math.max(2, rUnit * 0.28);
  ctx.beginPath();
  const px = -wDy / wLen, py = wDx / wLen;
  ctx.moveTo(pts[0][0] + px * palmDist * 0.28, pts[0][1] + py * palmDist * 0.28);
  ctx.lineTo(pts[0][0] - px * palmDist * 0.28, pts[0][1] - py * palmDist * 0.28);
  ctx.stroke();

  // 3. Sculpted anatomical palm polygon with 3D gradient
  const palmGrad = ctx.createRadialGradient(
    pts[9][0] * 0.45 + pts[0][0] * 0.55,
    pts[9][1] * 0.45 + pts[0][1] * 0.55,
    palmDist * 0.08,
    pts[0][0], pts[0][1], palmDist * 1.15
  );
  palmGrad.addColorStop(0, palmHi);
  palmGrad.addColorStop(0.65, palmFill);
  palmGrad.addColorStop(1, isSecondary ? "#475569" : skinShade);

  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  ctx.quadraticCurveTo(pts[1][0], pts[1][1], pts[2][0], pts[2][1]);
  ctx.lineTo(pts[5][0], pts[5][1]);
  ctx.lineTo(pts[9][0], pts[9][1]);
  ctx.lineTo(pts[13][0], pts[13][1]);
  ctx.lineTo(pts[17][0], pts[17][1]);
  ctx.quadraticCurveTo(
    (pts[17][0] + pts[0][0]) * 0.5 + (pts[17][0] - pts[5][0]) * 0.08,
    (pts[17][1] + pts[0][1]) * 0.5,
    pts[0][0], pts[0][1]
  );
  ctx.closePath();
  ctx.fillStyle = palmGrad;
  ctx.fill();
  ctx.strokeStyle = isSecondary ? baseColor : "rgba(56,28,16,0.45)";
  ctx.lineWidth = Math.max(1.2, rUnit * 0.2);
  ctx.stroke();

  // Subtle palm crease arcs
  ctx.strokeStyle = "rgba(88,46,24,0.20)";
  ctx.lineWidth = Math.max(1, rUnit * 0.14);
  ctx.beginPath();
  ctx.moveTo(pts[1][0] * 0.4 + pts[5][0] * 0.6, pts[1][1] * 0.4 + pts[5][1] * 0.6);
  ctx.quadraticCurveTo(
    pts[9][0] * 0.5 + pts[0][0] * 0.5,
    pts[9][1] * 0.4 + pts[0][1] * 0.6,
    pts[17][0] * 0.55 + pts[0][0] * 0.45,
    pts[17][1] * 0.55 + pts[0][1] * 0.45
  );
  ctx.stroke();

  // 4. Depth-sort fingers (back-to-front by average Z) so curled fingers overlap naturally!
  const chains = [
    { ids: [1, 2, 3, 4],     radii: [rUnit * 1.48, rUnit * 1.24, rUnit * 1.06, rUnit * 0.90], tipIdx: 0 },
    { ids: [5, 6, 7, 8],     radii: [rUnit * 1.18, rUnit * 1.02, rUnit * 0.88, rUnit * 0.74], tipIdx: 1 },
    { ids: [9, 10, 11, 12],  radii: [rUnit * 1.24, rUnit * 1.08, rUnit * 0.92, rUnit * 0.78], tipIdx: 2 },
    { ids: [13, 14, 15, 16], radii: [rUnit * 1.14, rUnit * 0.98, rUnit * 0.84, rUnit * 0.72], tipIdx: 3 },
    { ids: [17, 18, 19, 20], radii: [rUnit * 0.98, rUnit * 0.84, rUnit * 0.72, rUnit * 0.60], tipIdx: 4 },
  ].sort((a, b) => {
    const za = (lm[a.ids[2]].z || 0) + (lm[a.ids[3]].z || 0);
    const zb = (lm[b.ids[2]].z || 0) + (lm[b.ids[3]].z || 0);
    return zb - za; // larger Z (farther) drawn first
  });

  const tipCols = ["#22d3ee", "#4ade80", "#e879f9", "#facc15", "#fb923c"];

  for (const ch of chains) {
    for (let s = 0; s < 3; s++) {
      drawCapsule(pts[ch.ids[s]], pts[ch.ids[s + 1]], ch.radii[s], ch.radii[s + 1], palmFill, palmHi);
      // Joint knuckle crease dot at PIP / DIP
      if (s < 2) {
        const j = pts[ch.ids[s + 1]];
        ctx.fillStyle = "rgba(70,34,18,0.18)";
        ctx.beginPath(); ctx.arc(j[0], j[1], ch.radii[s + 1] * 0.36, 0, Math.PI * 2); ctx.fill();
      }
    }

    // Oriented fingernail cap on fingertip
    if (showNails) {
      const dip = pts[ch.ids[2]];
      const tip = pts[ch.ids[3]];
      const ang = Math.atan2(tip[1] - dip[1], tip[0] - dip[0]);
      ctx.save();
      ctx.translate(tip[0], tip[1]);
      ctx.rotate(ang);
      ctx.fillStyle = isSecondary ? "rgba(226,232,240,0.45)" : "rgba(255,244,236,0.78)";
      ctx.strokeStyle = "rgba(120,72,54,0.35)";
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.ellipse(ch.radii[3] * 0.14, 0, ch.radii[3] * 0.56, ch.radii[3] * 0.44, 0, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      ctx.restore();
    }

    // Subtle colored tracking pip / highlight halo for spread burst or pinch
    const isLit = highlightTips && highlightTips[ch.tipIdx];
    if (isLit) {
      const tip = pts[ch.ids[3]];
      ctx.beginPath(); ctx.arc(tip[0], tip[1], ch.radii[3] * 1.15, 0, Math.PI * 2);
      ctx.strokeStyle = "#fde047";
      ctx.lineWidth = 2.5;
      ctx.stroke();
    } else if (wireframe === false && !isSecondary) {
      const tip = pts[ch.ids[3]];
      ctx.beginPath(); ctx.arc(tip[0], tip[1], Math.max(2.2, rUnit * 0.24), 0, Math.PI * 2);
      ctx.fillStyle = tipCols[ch.tipIdx];
      ctx.globalAlpha = alpha * 0.72;
      ctx.fill();
      ctx.globalAlpha = alpha;
    }
  }

  if (label) {
    ctx.font = "800 10px ui-monospace, monospace";
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(8,13,24,0.82)";
    ctx.fillRect(pts[0][0] - 40, pts[0][1] + palmDist * 0.36, 80, 16);
    ctx.fillStyle = baseColor;
    ctx.fillText(label, pts[0][0], pts[0][1] + palmDist * 0.36 + 11);
  }

  ctx.restore();
}
