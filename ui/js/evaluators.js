/**
 * Frontier Motion Smash — Unified Pure-ish Evaluator Pipeline
 *
 * Consumes normalized landmarks from EITHER live MediaPipe OR Virtual Replay Hands
 * and emits unified action events without hidden cross-mode coupling or 60Hz SFX spam.
 */
import { normalizeLandmarks, computeSimilarity } from "./engine.js";
import {
  EdgeLatch, VoteGate, SealChain,
  analyzeHand3D, evaluateFingerCoords, classifyFingerpose,
} from "./bus.js";
import { HAND_TIPS, STAGE_ZONES, JUTSU_RECIPES, MOVES, FLOOR_Y, buildBodyTemplates } from "./constants.js";

export function isLmVis(lm, minVis = 0.55) {
  if (!lm) return false;
  const v = lm.visibility ?? 1;
  return v >= minVis && lm.x >= -0.05 && lm.x <= 1.05 && lm.y >= -0.05 && lm.y <= 0.96;
}

export function handDirVec(lm) {
  const f4 = [8, 12, 16, 20];
  let cx = 0, cy = 0;
  for (const i of f4) { cx += lm[i].x; cy += lm[i].y; }
  cx /= 4; cy /= 4;
  const dx = -(cx - lm[0].x), dy = cy - lm[0].y;
  const m = Math.hypot(dx, dy) || 1;
  return [dx / m, dy / m];
}

/**
 * Deterministically maps detected hands to Player 1 (left) and Player 2 (right)
 * using mirrored selfie screen X (`mx = 1 - wrist.x`), which always matches the
 * mirrored PiP video preview and avoids MediaPipe's flaky Left/Right label flips.
 *
 * Safeguards against phantom P2 glitches:
 * - Duplicate-hand filter: if 2 detections sit within 0.14 norm-units of each
 *   other, the extra box is treated as a duplicate on the same hand and dropped.
 * - 2P entry debounce: requires >= 4 consecutive frames of 2 distinct hands
 *   before entering "2P" mode (kills 1-frame MediaPipe ghosts).
 * - Solo-P2 threshold: a single hand only enters "P2" when clearly on the right
 *   side (`mx > 0.72`), and stays "P2" while `mx >= 0.52` — so normal left-hand
 *   drift past center never accidentally flips into Player 2.
 */
export function assignPlayerHands(hands, prevMode = "1P", { twoPStreak = 0, minTwoPFrames = 4, dupDist = 0.14 } = {}) {
  const rawHands = hands ? hands.length : 0;
  if (rawHands === 0) {
    return { p1: null, p2: null, autoTwoP: false, modeLabel: "1P", rawHands: 0, dupDropped: false, mx: null };
  }

  let effectiveHands = hands;
  let dupDropped = false;
  if (hands.length >= 2) {
    const d = Math.hypot(hands[0][0].x - hands[1][0].x, hands[0][0].y - hands[1][0].y);
    if (d < dupDist) {
      effectiveHands = [hands[0]];
      dupDropped = true;
    }
  }

  if (effectiveHands.length >= 2) {
    const sorted = [...effectiveHands].sort((a, b) => (1 - a[0].x) - (1 - b[0].x));
    const mx = 1 - sorted[0][0].x;
    if (prevMode === "2P" || twoPStreak >= minTwoPFrames) {
      return { p1: sorted[0], p2: sorted[1], autoTwoP: true, modeLabel: "2P", rawHands, dupDropped, mx };
    }
    // Still debouncing 2P: treat leftmost hand as P1 (or rightmost as P2 if already solo P2).
    if (prevMode === "P2") {
      return { p1: null, p2: sorted[1], autoTwoP: true, modeLabel: "P2", rawHands, dupDropped, mx: 1 - sorted[1][0].x };
    }
    return { p1: sorted[0], p2: null, autoTwoP: false, modeLabel: "1P", rawHands, dupDropped, mx };
  }

  const h = effectiveHands[0];
  const mx = 1 - h[0].x;
  let isRightSide;
  if (prevMode === "P2") isRightSide = mx >= 0.52;
  else if (prevMode === "2P") isRightSide = mx >= 0.56;
  else isRightSide = mx > 0.72;
  if (isRightSide) {
    return { p1: null, p2: h, autoTwoP: true, modeLabel: "P2", rawHands, dupDropped, mx };
  }
  return { p1: h, p2: null, autoTwoP: false, modeLabel: "1P", rawHands, dupDropped, mx };
}

export class MotionEvaluator {
  constructor() {
    this.bodyTemplates = buildBodyTemplates();
    this.voteGate = new VoteGate(3, 2);
    this.sealChain = new SealChain(JUTSU_RECIPES, 2800);
    this.lastAcceptedSeal = "NONE";
    this.lastPairFiredRel = null;

    this.latches = {
      jab: new EdgeLatch("jab", { mode: "tap", cooldownMs: 160 }),
      upper: new EdgeLatch("upper", { mode: "tap", cooldownMs: 180 }),
      guard: new EdgeLatch("guard", { mode: "hold", cooldownMs: 90 }),
      fsmash: new EdgeLatch("fsmash", { mode: "tap", cooldownMs: 240 }),
    };
    this.burstLatch = new EdgeLatch("fsmash_burst", { mode: "tap", cooldownMs: 380 });
    this.pairLatch = new EdgeLatch("pair_jutsu", { mode: "tap", cooldownMs: 520 });
    this.smashZoneLatch = new EdgeLatch("smash_zone", { mode: "tap", cooldownMs: 360 });
    this.boxLatches = {
      a: new EdgeLatch("box_a", { mode: "tap", cooldownMs: 170 }),
      b: new EdgeLatch("box_b", { mode: "tap", cooldownMs: 220 }),
      z: new EdgeLatch("box_z", { mode: "tap", cooldownMs: 260 }),
      shield: new EdgeLatch("box_shield", { mode: "hold", cooldownMs: 90 }),
      roll: new EdgeLatch("box_roll", { mode: "tap", cooldownMs: 210 }),
      roll_f: new EdgeLatch("box_roll_f", { mode: "tap", cooldownMs: 260 }),
      roll_b: new EdgeLatch("box_roll_b", { mode: "tap", cooldownMs: 260 }),
      jump: new EdgeLatch("box_jump", { mode: "tap", cooldownMs: 240 }),
      walk: new EdgeLatch("box_walk", { mode: "tap", cooldownMs: 95 }),
      smash: new EdgeLatch("box_smash", { mode: "tap", cooldownMs: 340 }),
    };

    this.restCenter = { x: 0.5, y: 0.5, alpha: 0.005 };
    this.zoneState = {
      shield: { prox: 0, active: false, flash: 0 },
      jab:    { prox: 0, active: false, flash: 0, scale: 1.0 },
      smash:  { prox: 0, active: false, flash: 0, scale: 1.0, armedAt: 0 },
      upper:  { prox: 0, active: false, flash: 0 },
      probes: [],
    };
    this.burstState = { outCount: 0, tipOut: [false, false, false, false, false], ratio: 0.82, flash: 0 };
    this.compassState = { dir: "CENTER", dx: 0, dy: 0, cohesion: "NEUTRAL", spread: 0, normal: "FLAT" };
    this.pairState = { active: false, dist: 0, dot: 0, rel: "NONE" };
    this.imState = { locked: false, dir: "NONE", agree: 0, gap: 0, split: false, dx: 0, dy: 0 };
    this.boxState = {
      shape: "IDLE", dir: "CENTER", jawGap: 0.5, topSpread: 0.4, ext: 1.7, tAng: 20, flatY: 1.0,
      ang: 0, dAng: 0, prevAng: null, prevStrideSign: 0, stride: 0,
      prevX: null, prevY: null, lastMove: "READY", lastSpecialAt: -Infinity,
    };
    this.boxShapeGate = new VoteGate(5, 3);
    this.boxSmooth = null;
    this.degenerate = false;
  }

  resetModeState() {
    this.zoneState.probes = [];
    Object.values(this.latches).forEach((l) => l.reset());
    Object.values(this.boxLatches).forEach((l) => l.reset());
    this.burstLatch.reset();
    this.pairLatch.reset();
    this.smashZoneLatch.reset();
    this.voteGate.reset();
    this.boxShapeGate.reset();
    this.boxSmooth = null;
    this.boxState.shape = "IDLE";
    this.boxState.prevAng = null;
    this.boxState.prevY = null;
    this.boxState.prevX = null;
    this.boxState.dAng = 0;
    this.boxState.prevStrideSign = 0;
    this.boxState.lastSpecialAt = -Infinity;
    this.sealChain.reset();
    this.lastAcceptedSeal = "NONE";
    this.lastPairFiredRel = null;
  }

  resetHandPresence() {
    this.boxState.prevX = null;
    this.boxState.prevY = null;
    this.pairState.active = false;
    this.pairState.rel = "NONE";
    this.imState.locked = false;
    this.imState.dir = "NONE";
    this.compassState.dir = "CENTER";
    this.compassState.cohesion = "NEUTRAL";
    this.compassState.spread = 0;
    this.lastAcceptedSeal = "NONE";
    this.lastPairFiredRel = null;
    this.pairLatch.update(false, true, 0);
  }

  resetMatch() {
    this.restCenter.x = 0.5;
    this.restCenter.y = 0.5;
    this.zoneState.jab.scale = 1.0;
    this.zoneState.smash.scale = 1.0;
    this.zoneState.smash.armedAt = 0;
    this.resetModeState();
  }

  updateRestCenter(palm) {
    this.restCenter.x = Math.max(0.25, Math.min(0.75, this.restCenter.x + this.restCenter.alpha * (palm.x - this.restCenter.x)));
    this.restCenter.y = Math.max(0.26, Math.min(0.74, this.restCenter.y + this.restCenter.alpha * (palm.y - this.restCenter.y)));
  }

  mapZonePoint(lm, anchor = null, gain = 1.8, yGain = 1.35, yOffset = 0.08) {
    const a = anchor || lm;
    const ax = 0.5 + (a.x - this.restCenter.x) * gain;
    const ay = 0.5 + (a.y - this.restCenter.y) * gain * yGain + yOffset;
    const bx = 120 + (1 - ax) * 470;
    const by = 74 + ay * 316;
    const dx = -(lm.x - a.x) * 470;
    const dy = (lm.y - a.y) * 316 * yGain;
    return [
      Math.max(40, Math.min(720, bx + dx)),
      Math.max(40, Math.min(410, by + dy)),
    ];
  }

  decayVisuals() {
    this.burstState.flash *= 0.85;
    if (this.burstState.flash < 0.01) this.burstState.flash = 0;
    this.zoneState.shield.flash *= 0.86;
    this.zoneState.jab.flash *= 0.86;
    this.zoneState.smash.flash *= 0.86;
    this.zoneState.upper.flash *= 0.86;
    this.zoneState.jab.scale = Math.min(1.0, this.zoneState.jab.scale + 0.0022);
    this.zoneState.smash.scale = Math.min(1.0, this.zoneState.smash.scale + 0.0018);
  }

  _computeCompass(lm, h3) {
    const w = lm[0];
    const sc = Math.max(0.05, Math.hypot(lm[9].x - w.x, lm[9].y - w.y, (lm[9].z || 0) - (w.z || 0)));
    const f4 = [8, 12, 16, 20];
    let cx = 0, cy = 0, cz = 0;
    for (const i of f4) { cx += lm[i].x; cy += lm[i].y; cz += (lm[i].z || 0); }
    cx /= 4; cy /= 4; cz /= 4;

    const dx = -(cx - w.x) / sc;
    const dy = (cy - w.y) / sc;
    const mag = Math.hypot(dx, dy);
    this.compassState.dx = mag > 0.01 ? dx / mag : 0;
    this.compassState.dy = mag > 0.01 ? dy / mag : 0;

    const wasCenter = this.compassState.dir === "CENTER";
    const inCenter = wasCenter ? (mag < 1.18) : (mag < 0.92);
    if (inCenter) {
      this.compassState.dir = "CENTER";
    } else {
      const ax = Math.abs(dx), ay = Math.abs(dy);
      if (ax >= ay * 1.12) this.compassState.dir = dx > 0 ? "RIGHT" : "LEFT";
      else if (ay >= ax * 1.12) this.compassState.dir = dy > 0 ? "DOWN" : "UP";
    }

    let sumD = 0;
    for (const i of f4) {
      sumD += Math.hypot(lm[i].x - cx, lm[i].y - cy, (lm[i].z || 0) - cz) / sc;
    }
    const spread = sumD / 4;
    this.compassState.spread = spread;
    this.compassState.cohesion = spread < 0.42 ? "BUNCHED" : (spread > 0.62 ? "SPREAD" : "NEUTRAL");
    this.compassState.normal = (h3?.facing ?? 1) >= 0.42 ? "FLAT" : "EDGE";
    return spread;
  }

  _computeIndexMiddlePair(lm, h3) {
    const sc = Math.max(0.05, h3?.palmScale || Math.hypot(lm[9].x - lm[0].x, lm[9].y - lm[0].y));
    const ix = -(lm[8].x - lm[5].x), iy = lm[8].y - lm[5].y;
    const mx = -(lm[12].x - lm[9].x), my = lm[12].y - lm[9].y;
    const li = Math.hypot(ix, iy), lmLen = Math.hypot(mx, my);
    const extI = li / sc, extM = lmLen / sc;
    const uiX = ix / (li || 1), uiY = iy / (li || 1);
    const umX = mx / (lmLen || 1), umY = my / (lmLen || 1);
    const agree = uiX * umX + uiY * umY;
    const gap = Math.hypot(lm[8].x - lm[12].x, lm[8].y - lm[12].y) / sc;

    const wasLocked = this.imState.locked;
    const locked = wasLocked
      ? (extI >= 0.56 && extM >= 0.56 && agree >= 0.65)
      : (extI >= 0.72 && extM >= 0.72 && agree >= 0.78);

    this.imState.locked = locked;
    this.imState.agree = agree;
    this.imState.gap = gap;
    this.imState.split = gap >= 0.42;

    if (locked) {
      const ax = (uiX + umX) * 0.5, ay = (uiY + umY) * 0.5;
      const am = Math.hypot(ax, ay) || 1;
      this.imState.dx = ax / am;
      this.imState.dy = ay / am;
      if (Math.abs(ax) >= Math.abs(ay) * 1.1) this.imState.dir = ax > 0 ? "RIGHT" : "LEFT";
      else if (Math.abs(ay) >= Math.abs(ax) * 1.1) this.imState.dir = ay > 0 ? "DOWN" : "UP";
    } else {
      this.imState.dir = "NONE";
    }
    // Self-contained fist check (no hidden dependency on compassState!)
    const isFist = extI < 0.52 && extM < 0.52;
    return { locked, isFist };
  }

  _evalPalmBurst(lm, h3, ms, now, out) {
    const p = lm[9];
    const sc = Math.max(0.05, h3?.palmScale || Math.hypot(lm[9].x - lm[0].x, lm[9].y - lm[0].y));
    let outCount = 0;
    for (let i = 0; i < 5; i++) {
      const tip = lm[HAND_TIPS[i]];
      const r = Math.hypot(tip.x - p.x, tip.y - p.y, ((tip.z || 0) - (p.z || 0)) * 0.5) / sc;
      const outside = r >= this.burstState.ratio;
      this.burstState.tipOut[i] = outside;
      if (outside) outCount++;
    }
    this.burstState.outCount = outCount;
    const stS = this.burstLatch.update(outCount === 5, outCount <= 3, now);
    if (stS === "fire") {
      this.burstState.flash = 1;
      out.moves.push({ id: "fsmash", src: "radial:SPREAD_5", latencyMs: Math.round(ms + 24) });
    } else if (stS === "held_blocked") {
      out.heldBlocks.push("fsmash");
    }
  }

  _evalTwoHands(hands, appMode, ms, now, out) {
    if (!hands || hands.length < 2) {
      this.pairState.active = false;
      this.pairState.rel = "NONE";
      this.lastPairFiredRel = null;
      this.pairLatch.update(false, true, now);
      return;
    }
    const h0 = hands[0], h1 = hands[1];
    const sc0 = Math.max(0.05, Math.hypot(h0[9].x - h0[0].x, h0[9].y - h0[0].y));
    const sc1 = Math.max(0.05, Math.hypot(h1[9].x - h1[0].x, h1[9].y - h1[0].y));
    const avgSc = (sc0 + sc1) * 0.5;
    const dist = Math.hypot(h0[9].x - h1[9].x, h0[9].y - h1[9].y) / avgSc;
    const [dx0, dy0] = handDirVec(h0);
    const [dx1, dy1] = handDirVec(h1);
    const dot = dx0 * dx1 + dy0 * dy1;

    let rel = "APART";
    if (Math.abs(dot) < 0.42 && dist < 2.35) rel = "CROSS";
    else if (dot < -0.68 && dist < 2.5) rel = "OPPOSED";
    else if (dist < 1.35) rel = "CLASP";
    else if (dot > 0.72 && dist < 2.5) rel = "PARALLEL";

    this.pairState.active = true;
    this.pairState.dist = dist;
    this.pairState.dot = dot;
    this.pairState.rel = rel;

    if (appMode === "jutsu") {
      const isTrigger = rel === "CROSS" || rel === "OPPOSED" || rel === "CLASP";
      // Fix: exit whenever hands separate, turn parallel, OR switch to a different seal!
      const isExit = rel === "APART" || rel === "PARALLEL" || (this.lastPairFiredRel && rel !== this.lastPairFiredRel);
      const st = this.pairLatch.update(isTrigger, isExit, now);
      if (st === "fire") {
        this.lastPairFiredRel = rel;
        if (rel === "CROSS") {
          out.moves.push({ id: "chidori", src: "2hand:CROSS", latencyMs: Math.round(ms + 30), callout: "CROSS SEAL · CHIDORI!", color: "#38bdf8" });
        } else {
          out.moves.push({ id: "fireball", src: `2hand:${rel}`, latencyMs: Math.round(ms + 30), callout: `${rel} SEAL · FIREBALL!`, color: "#f97316" });
        }
      } else if (st === "released") {
        this.lastPairFiredRel = null;
      }
    }
  }

  _evalBoxing(lm, lmIso, h3, ms, now, tier, out, zoneGain = 1.8, yGain = 1.35, yOffset = 0.08) {
    const wRaw = lm[0];
    const w = lmIso[0];
    const sc = Math.max(0.05, Math.hypot(lmIso[9].x - w.x, lmIso[9].y - w.y, (lmIso[9].z || 0) - (w.z || 0)));

    // Isotropic 3D jawGap (no z*0.5 anisotropy & aspect-ratio corrected!)
    const tx = (lmIso[8].x + lmIso[12].x) * 0.5;
    const ty = (lmIso[8].y + lmIso[12].y) * 0.5;
    const tz = ((lmIso[8].z || 0) + (lmIso[12].z || 0)) * 0.5;
    const jawRaw = Math.hypot(lmIso[4].x - tx, lmIso[4].y - ty, (lmIso[4].z || 0) - tz) / sc;

    const topRaw = this._computeCompass(lmIso, h3);
    const f4 = [8, 12, 16, 20];
    const fingerExts = f4.map((i) => Math.hypot(lmIso[i].x - w.x, lmIso[i].y - w.y, (lmIso[i].z || 0) - (w.z || 0)) / sc);
    const idxExtRaw = fingerExts[0];
    const midExtRaw = fingerExts[1];
    const pinkyExtRaw = fingerExts[3];
    const otherExtRaw = (fingerExts[1] + fingerExts[2] + fingerExts[3]) / 3;
    const extRaw = (fingerExts[0] + fingerExts[1] + fingerExts[2] + fingerExts[3]) * 0.25;

    // 3D thumb abduction angle: angle between palm axis [0->9] and thumb ray [2->4].
    // Finger-length-invariant! Flat SNAKE paddle (~10-28°) stays SNAKE even when EXT=2.1 & JAW=0.94!
    const pv = [lmIso[9].x - w.x, lmIso[9].y - w.y, (lmIso[9].z || 0) - (w.z || 0)];
    const tv = [lmIso[4].x - lmIso[2].x, lmIso[4].y - lmIso[2].y, (lmIso[4].z || 0) - (lmIso[2].z || 0)];
    const pLen = Math.hypot(pv[0], pv[1], pv[2]);
    const tLen = Math.hypot(tv[0], tv[1], tv[2]);
    const tDot = (pv[0] * tv[0] + pv[1] * tv[1] + pv[2] * tv[2]) / Math.max(1e-6, pLen * tLen);
    const tAngRaw = Math.acos(Math.max(-1, Math.min(1, tDot))) * (180 / Math.PI);

    // EMA smoothing cuts real iPad MediaPipe jitter down ~3x with minimal lag!
    const alpha = 0.35;
    if (!this.boxSmooth) {
      this.boxSmooth = { jaw: jawRaw, top: topRaw, ext: extRaw, tAng: tAngRaw, idxExt: idxExtRaw, midExt: midExtRaw, pinkyExt: pinkyExtRaw, otherExt: otherExtRaw };
    } else {
      this.boxSmooth.jaw += alpha * (jawRaw - this.boxSmooth.jaw);
      this.boxSmooth.top += alpha * (topRaw - this.boxSmooth.top);
      this.boxSmooth.ext += alpha * (extRaw - this.boxSmooth.ext);
      this.boxSmooth.tAng += alpha * (tAngRaw - this.boxSmooth.tAng);
      this.boxSmooth.idxExt = (this.boxSmooth.idxExt ?? idxExtRaw) + alpha * (idxExtRaw - (this.boxSmooth.idxExt ?? idxExtRaw));
      this.boxSmooth.midExt = (this.boxSmooth.midExt ?? midExtRaw) + alpha * (midExtRaw - (this.boxSmooth.midExt ?? midExtRaw));
      this.boxSmooth.pinkyExt = (this.boxSmooth.pinkyExt ?? pinkyExtRaw) + alpha * (pinkyExtRaw - (this.boxSmooth.pinkyExt ?? pinkyExtRaw));
      this.boxSmooth.otherExt = (this.boxSmooth.otherExt ?? otherExtRaw) + alpha * (otherExtRaw - (this.boxSmooth.otherExt ?? otherExtRaw));
    }
    const jawGap = this.boxSmooth.jaw;
    const topSpread = this.boxSmooth.top;
    const ext = this.boxSmooth.ext;
    const tAng = this.boxSmooth.tAng;
    const idxExt = this.boxSmooth.idxExt;
    const midExt = this.boxSmooth.midExt;
    const pinkyExt = this.boxSmooth.pinkyExt;
    const otherExt = this.boxSmooth.otherExt;
    const idxLead = idxExt - otherExt;

    // Wrist -> middle MCP mirrored angle for FIST rotational flick (Roll Forward / Backward)
    const ang = Math.atan2(lmIso[9].y - w.y, -(lmIso[9].x - w.x));
    let dAng = 0;
    if (this.boxState.prevAng !== null) {
      dAng = ang - this.boxState.prevAng;
      while (dAng > Math.PI) dAng -= Math.PI * 2;
      while (dAng < -Math.PI) dAng += Math.PI * 2;
    }
    this.boxState.prevAng = ang;
    this.boxState.ang = ang;
    this.boxState.dAng = dAng;

    const vx = this.boxState.prevX === null ? 0 : -(wRaw.x - this.boxState.prevX);
    this.boxState.prevX = wRaw.x;
    this.boxState.prevY = wRaw.y;

    // Real-data calibrated shape classification:
    //   JUMP:  L-shape (thumb swung out + index extended, middle/ring/pinky curled — photo-3!)
    //          Checked BEFORE FIST because avg EXT (~1.27) sits inside fistStay (< 1.38).
    //          midExt <= 1.28 blocks PEACE, pinkyExt <= 1.15 blocks ILY.
    //   FIST:  ext < 1.24 (most rotation-stable invariant!)
    //   FISH:  jaw < 0.30, ext >= 1.24
    //   TEETH: thumb genuinely swung OUT (tAng >= 34°) AND tips separated (jaw >= 0.72)
    //   SNAKE: extended paddle with thumb tucked parallel to palm (tAng < 36°), even at EXT=2.1!
    //   STAR:  wide open 5-finger palm (reserved for future move!)
    const prevShape = this.boxState.shape;
    const jumpEnter = tier === "full" && idxExt >= 1.50 && midExt <= 1.28 && pinkyExt <= 1.15 && otherExt <= 1.35 && idxLead >= 0.35 && tAng >= 32 && jawGap >= 0.70;
    const jumpStay = tier === "full" && prevShape === "JUMP" && idxExt >= 1.38 && midExt <= 1.38 && pinkyExt <= 1.25 && otherExt <= 1.45 && idxLead >= 0.25 && tAng >= 24 && jawGap >= 0.58;
    const isJumpL = jumpEnter || jumpStay;

    const fistEnter = ext < 1.24;
    const fistStay = prevShape === "FIST" && ext < 1.30;
    const isFist = !isJumpL && (fistEnter || fistStay);

    const starEnter = tier === "full" && ext >= 1.68 && topSpread >= 0.50 && jawGap >= 1.05;
    const starStay = tier === "full" && prevShape === "STARFISH" && ext >= 1.56 && topSpread >= 0.44 && jawGap >= 0.92;
    const isStar = !isJumpL && !isFist && (starEnter || starStay);

    const fishEnter = jawGap < 0.30 && topSpread < 0.48;
    const fishStay = prevShape === "FISH" && jawGap < 0.40 && topSpread < 0.54;
    const isFish = !isJumpL && !isFist && !isStar && (fishEnter || fishStay);

    // Thumb abduction angle kills the flat-extended-SNAKE -> false-TEETH bug (photo-2/photo-4)!
    const teethEnter = tAng >= 34 && jawGap >= 0.72;
    const teethStay = prevShape === "TEETH" && tAng >= 27 && jawGap >= 0.64;
    const isTeeth = !isJumpL && !isFist && !isStar && !isFish && (teethEnter || teethStay);

    const isSnakeRaw = !isJumpL && !isFist && !isStar && !isFish && !isTeeth && tAng < 36 && topSpread < 0.42;

    const rawShape = isJumpL ? "JUMP"
      : isFist ? "FIST"
      : isStar ? "STARFISH"
      : isFish ? "FISH"
      : isTeeth ? "TEETH"
      : isSnakeRaw ? "SNAKE" : "IDLE";

    const settled = this.boxShapeGate.push(rawShape);
    const activeShape = settled === "NONE" ? rawShape : settled;

    if (prevShape === "FISH" || prevShape === "TEETH") {
      if (activeShape !== prevShape) this.boxState.lastSpecialAt = now;
    }
    const inSpecialSuppress = (now - this.boxState.lastSpecialAt) < 240;
    const isSnake = activeShape === "SNAKE" && !inSpecialSuppress;

    this.boxState.jawGap = jawGap;
    this.boxState.topSpread = topSpread;
    this.boxState.ext = ext;
    this.boxState.tAng = tAng;
    this.boxState.dir = this.compassState.dir;
    this.boxState.shape = activeShape;

    // Compute ground contact directly against the RENDERED blue stage floor (FLOOR_Y = 366)!
    // What you see visually touching the blue bar is literally what triggers walking/dashing.
    const tipYs = [lm[8].y, lm[12].y, lm[16].y, lm[20].y];
    const tipScreenYs = [8, 12, 16, 20].map((i) => this.mapZonePoint(lm[i], lm[0], zoneGain, yGain, yOffset)[1]);
    const tipMaxScreenY = Math.max(...tipScreenYs);
    const inGround = tipMaxScreenY >= (FLOOR_Y - 10);
    const wasInGround = !!this.boxState.inGround;
    let tipVib = 0;
    if (this.boxState.prevTipYs) {
      for (let i = 0; i < 4; i++) tipVib += Math.abs(tipYs[i] - this.boxState.prevTipYs[i]);
      tipVib *= 0.25;
    }
    this.boxState.prevTipYs = tipYs;
    this.boxState.inGround = inGround;
    this.boxState.tipMaxScreenY = tipMaxScreenY;
    this.boxState.tipVib = tipVib;

    // Intuitive ground-walk direction from hand pitch angle:
    //   flatter / slanted near ground (< 62°) -> walk/dash FORWARD (right)
    //   steeper / vertical into ground (>= 62°) -> walk/dash BACKWARD (left)
    const pitchDeg = Math.atan2(Math.abs(this.compassState.dy), Math.abs(this.compassState.dx)) * (180 / Math.PI);
    this.boxState.pitchDeg = pitchDeg;

    // Full tier: Finger Crawl (alternating index/middle stride) ONLY when touching the blue floor!
    if (tier === "full" && inGround && !isStar && ext >= 1.15 && ext <= 1.75) {
      const stride = (lmIso[8].y - lmIso[12].y) / sc;
      this.boxState.stride = stride;
      const sign = Math.abs(stride) > 0.14 ? (stride > 0 ? 1 : -1) : 0;
      if (sign !== 0 && this.boxState.prevStrideSign !== 0 && sign !== this.boxState.prevStrideSign) {
        const stW = this.boxLatches.walk.update(true, false, now);
        this.boxLatches.walk.update(false, true, now + 1);
        if (stW === "fire") {
          const isBackward = pitchDeg >= 62;
          const mv = isBackward ? "walk_l" : "walk_r";
          this.boxState.lastMove = MOVES[mv].name;
          out.moves.push({ id: mv, src: `box:CRAWL_${mv === "walk_r" ? "R" : "L"}`, latencyMs: Math.round(ms + 18) });
        }
      }
      if (sign !== 0) this.boxState.prevStrideSign = sign;
    }

    const enteredGround = inGround && !wasInGround;
    const pianoTap = inGround && tipVib > 0.008 && (now - (this.boxState.lastGroundTapAt ?? -Infinity)) >= 120;
    if (tier === "full" && (enteredGround || pianoTap)) {
      this.boxState.lastGroundTapAt = now;
      const isOpenTap = topSpread >= 0.45 && ext >= 1.65;
      const isBackward = pitchDeg >= 62;
      const mv = isOpenTap
        ? (isBackward ? "dash_l" : "dash_r")
        : (isBackward ? "walk_l" : "walk_r");
      this.boxState.lastMove = MOVES[mv].name;
      out.moves.push({ id: mv, src: `box:GTAP_${mv.toUpperCase()}`, latencyMs: Math.round(ms + 18) });
      return;
    }
    const groundTapSuppress = tier === "full" && (now - (this.boxState.lastGroundTapAt ?? -Infinity)) < 260;

    // Full tier: L-shape (thumb swung out + index up, middle/ring/pinky curled — photo-3) -> JUMP!
    if (activeShape === "JUMP" && !groundTapSuppress) {
      const stJ = this.boxLatches.jump.update(true, false, now);
      if (stJ === "fire") {
        this.boxState.lastMove = "JUMP ↑";
        out.moves.push({ id: "jump", src: "box:L_JUMP", latencyMs: Math.round(ms + 18) });
      }
      this.boxLatches.a.update(false, true, now);
      this.boxLatches.z.update(false, true, now);
      this.boxLatches.b.update(false, true, now);
      this.boxLatches.smash.update(false, true, now);
      return;
    } else {
      this.boxLatches.jump.update(false, true, now);
    }

    // Standard + Full tier: FIST Rotational Flick -> Roll Forward / Roll Backward
    // Opposite-direction rebound debounce (360ms) blocks return-twist double-rolls while letting same-direction rolls chain fast!
    if (activeShape === "FIST") {
      if (tier !== "compact" && ext < 1.22) {
        const lastDir = this.boxState.lastRollDir ?? 0;
        const sinceRoll = now - (this.boxState.lastRollAt ?? -Infinity);
        const allowF = !(lastDir === -1 && sinceRoll < 360);
        const allowB = !(lastDir === 1 && sinceRoll < 360);
        const stRF = this.boxLatches.roll_f.update(dAng > 0.22 && allowF, Math.abs(dAng) < 0.08, now);
        const stRB = this.boxLatches.roll_b.update(dAng < -0.22 && allowB, Math.abs(dAng) < 0.08, now);
        if (stRF === "fire") {
          this.boxState.lastRollDir = 1;
          this.boxState.lastRollAt = now;
          this.boxState.lastMove = "ROLL →";
          out.moves.push({ id: "roll_f", src: "box:FIST_ROLL_F", latencyMs: Math.round(ms + 20) });
        } else if (stRB === "fire") {
          this.boxState.lastRollDir = -1;
          this.boxState.lastRollAt = now;
          this.boxState.lastMove = "ROLL ←";
          out.moves.push({ id: "roll_b", src: "box:FIST_ROLL_B", latencyMs: Math.round(ms + 20) });
        }
      }
      // Closed FIST blocks all accidental SNAKE/FISH/TEETH fires!
      this.boxLatches.a.update(false, true, now);
      this.boxLatches.z.update(false, true, now);
      this.boxLatches.b.update(false, true, now);
      this.boxLatches.smash.update(false, true, now);
      return;
    }

    // STARFISH is left free / reserved for a future move.
    if (activeShape === "STARFISH") {
      return;
    }

    const stZ = this.boxLatches.z.update(activeShape === "FISH" && !groundTapSuppress, jawGap > 0.40, now);
    if (stZ === "fire") {
      this.boxState.lastSpecialAt = now;
      this.boxState.lastMove = "GRAB (Z)";
      out.moves.push({ id: "grab", src: "box:FISH_GRAB", latencyMs: Math.round(ms + 26) });
      return;
    }

    const stB = this.boxLatches.b.update(activeShape === "TEETH" && !(groundTapSuppress && this.compassState.dir === "DOWN"), jawGap < 0.66, now);
    if (stB === "fire") {
      this.boxState.lastSpecialAt = now;
      const mv = this.compassState.dir === "UP" ? "upper"
        : this.compassState.dir === "DOWN" ? "downb"
        : this.compassState.dir === "RIGHT" ? "sideb" : "nspec";
      this.boxState.lastMove = MOVES[mv].name;
      out.moves.push({ id: mv, src: `box:TEETH_${this.compassState.dir}`, latencyMs: Math.round(ms + 30) });
      return;
    }

    const isFastSweep = isSnake && vx > 0.055;
    const stS = this.boxLatches.smash.update(isFastSweep, vx < 0.02, now);
    if (stS === "fire") {
      this.boxState.lastMove = "F-SMASH";
      out.moves.push({ id: "fsmash", src: "box:SNAKE_SWEEP", latencyMs: Math.round(ms + 24) });
      return;
    }

    const isSnakeDownBlocked = groundTapSuppress && this.compassState.dir === "DOWN";
    const stA = this.boxLatches.a.update(isSnake && !isSnakeDownBlocked, !isSnake, now);
    if (stA === "fire") {
      const mv = this.compassState.dir === "UP" ? "utilt"
        : this.compassState.dir === "DOWN" ? "dtilt"
        : this.compassState.dir === "RIGHT" ? "ftilt" : "jab";
      this.boxState.lastMove = MOVES[mv].name;
      out.moves.push({ id: mv, src: `box:SNAKE_${this.compassState.dir}`, latencyMs: Math.round(ms + 22) });
    }
  }

  _evalZones(probes, zonesInput, ms, now, out) {
    this.zoneState.probes = probes;
    if (!probes.length) {
      this.zoneState.shield.prox = this.zoneState.jab.prox = this.zoneState.smash.prox = this.zoneState.upper.prox = 0;
      this.zoneState.shield.active = this.zoneState.jab.active = this.zoneState.smash.active = this.zoneState.upper.active = false;
      return;
    }
    const z = STAGE_ZONES;

    let minFloorDist = 999, inShield = false;
    for (const [px, py] of probes) {
      if (px >= z.shield.x1 - 24 && px <= z.shield.x2 + 24) {
        const d = Math.max(0, z.shield.yTop - py);
        if (d < minFloorDist) minFloorDist = d;
        if (py >= z.shield.yTop && py <= z.shield.yBot + 36) inShield = true;
      }
    }
    this.zoneState.shield.prox = Math.max(0, Math.min(1, 1 - minFloorDist / 90));
    this.zoneState.shield.active = inShield;
    const stL = this.latches.guard.update(inShield, !inShield && minFloorDist > 22, now);
    if (stL === "fire") {
      this.zoneState.shield.flash = 1;
      out.moves.push({ id: "guard", src: `zone:${zonesInput}:FLOOR`, latencyMs: Math.round(ms + 22) });
    } else if (stL === "held") {
      out.holdShield = true;
    }

    const windupX = z.jab.cx - z.jab.r * this.zoneState.jab.scale - 14;
    for (const [px] of probes) {
      if (px < windupX) this.zoneState.smash.armedAt = now;
    }

    const jabR = z.jab.r * this.zoneState.jab.scale;
    let minOrbDist = 999;
    for (const [px, py] of probes) {
      const d = Math.hypot(px - z.jab.cx, py - z.jab.cy);
      if (d < minOrbDist) minOrbDist = d;
    }
    const inOrb = minOrbDist <= jabR + 10;
    this.zoneState.jab.prox = Math.max(0, Math.min(1, 1 - Math.max(0, minOrbDist - jabR) / 100));
    this.zoneState.jab.active = inOrb;
    const stA = this.latches.jab.update(inOrb, minOrbDist > jabR + 28, now);
    if (stA === "fire") {
      this.zoneState.jab.flash = 1;
      this.zoneState.jab.scale = Math.max(0.46, this.zoneState.jab.scale - 0.14);
      out.moves.push({ id: "jab", src: `zone:${zonesInput}:ORB`, latencyMs: Math.round(ms + 24) });
    } else if (stA === "held_blocked") {
      out.heldBlocks.push("jab");
    }

    const smashR = z.smash.r * this.zoneState.smash.scale;
    let minSmashDist = 999;
    for (const [px, py] of probes) {
      const d = Math.hypot(px - z.smash.cx, py - z.smash.cy);
      if (d < minSmashDist) minSmashDist = d;
    }
    const inSmash = minSmashDist <= smashR + 12;
    const isArmed = this.zoneState.smash.armedAt > 0 && (now - this.zoneState.smash.armedAt < 650);
    this.zoneState.smash.prox = Math.max(0, Math.min(1, 1 - Math.max(0, minSmashDist - smashR) / 100));
    this.zoneState.smash.active = inSmash && isArmed;
    const stS = this.smashZoneLatch.update(inSmash && isArmed, minSmashDist > smashR + 28, now);
    if (stS === "fire") {
      this.zoneState.smash.flash = 1;
      this.zoneState.smash.armedAt = 0;
      this.zoneState.smash.scale = Math.max(0.5, this.zoneState.smash.scale - 0.16);
      out.moves.push({ id: "fsmash", src: `zone:${zonesInput}:SMASH`, latencyMs: Math.round(ms + 26) });
    }

    let minUpDist = 999, inUp = false;
    for (const [px, py] of probes) {
      if (px >= z.upper.x1 - 24 && px <= z.upper.x2 + 24) {
        const d = Math.max(0, py - z.upper.yLine);
        if (d < minUpDist) minUpDist = d;
        if (py <= z.upper.yLine) inUp = true;
      }
    }
    this.zoneState.upper.prox = Math.max(0, Math.min(1, 1 - minUpDist / 85));
    this.zoneState.upper.active = inUp;
    const stB = this.latches.upper.update(inUp, minUpDist > 26, now);
    if (stB === "fire") {
      this.zoneState.upper.flash = 1;
      out.moves.push({ id: "upper", src: `zone:${zonesInput}:CEIL`, latencyMs: Math.round(ms + 26) });
    } else if (stB === "held_blocked") {
      out.heldBlocks.push("upper");
    }
  }

  evaluateHands(hands, { appMode, coordMode, pinchThresh, zoneGain = 1.8, yGain = 1.35, yOffset = 0.08, aspect = 1.0, tier = "standard", ms = 0, now = 0 }) {
    const out = { moves: [], heldBlocks: [], holdShield: false, sealChanged: false, facing: null, degenerate: false };
    if (!hands || !hands[0]) {
      this.resetHandPresence();
      return out;
    }
    const lm = hands[0];
    // Aspect-correct Y into X-width units so rotating a hand on a 4:3/16:9 webcam never warps distances!
    const lmIso = (aspect && Math.abs(aspect - 1.0) > 1e-3)
      ? lm.map((p) => ({ x: p.x, y: p.y * aspect, z: p.z || 0 }))
      : lm;
    const h3 = analyzeHand3D(lmIso);
    out.facing = h3.facing;
    out.degenerate = h3.degenerate;
    this.degenerate = h3.degenerate;

    if (appMode === "jutsu") {
      this._evalTwoHands(hands, appMode, ms, now, out);
      const raw = classifyFingerpose(h3).name;
      const g = this.voteGate.push(raw);
      const fired = this.sealChain.push(g, now);
      if (fired) {
        this.lastAcceptedSeal = "NONE";
        out.moves.push({ id: fired.move, src: `jutsu:${fired.id}`, latencyMs: Math.round(ms + 38) });
      } else if (g !== "NONE" && g !== this.lastAcceptedSeal) {
        // Edge-triggered! Plays SFX once per new seal, never 60Hz spam!
        this.lastAcceptedSeal = g;
        out.sealChanged = true;
      }
      return out;
    }

    if (appMode === "boxing") {
      this.updateRestCenter(lm[0]);
      this._evalBoxing(lm, lmIso, h3, ms, now, tier, out, zoneGain, yGain, yOffset);
      return out;
    }

    if (appMode === "zones") {
      this.updateRestCenter(lm[0]);
      const probes = [this.mapZonePoint(lm[8], lm[0], zoneGain), this.mapZonePoint(lm[9], lm[0], zoneGain)];
      this._evalZones(probes, "hands", ms, now, out);
      if (!this.zoneState.shield.active) this._evalPalmBurst(lm, h3, ms, now, out);
      return out;
    }

    // Fingers mode (only runs the selected coordinate evaluator!)
    if (coordMode === "compass") {
      this.degenerate = false;
      out.degenerate = false;
      const spread = this._computeCompass(lm, h3);
      const isJab = this.compassState.dir === "RIGHT" && this.compassState.cohesion !== "SPREAD";
      const isUp = this.compassState.dir === "UP" && this.compassState.cohesion !== "SPREAD";
      const isGuard = this.compassState.dir === "DOWN" || (this.compassState.dir === "CENTER" && this.compassState.cohesion === "BUNCHED");
      const stA = this.latches.jab.update(isJab, !isJab, now);
      const stB = this.latches.upper.update(isUp, !isUp, now);
      const stL = this.latches.guard.update(isGuard, !isGuard, now);
      const stS = this.burstLatch.update(this.compassState.cohesion === "SPREAD", spread < 0.50, now);
      if (stA === "fire") out.moves.push({ id: "jab", src: "compass:RIGHT", latencyMs: Math.round(ms + 24) });
      if (stB === "fire") out.moves.push({ id: "upper", src: "compass:UP", latencyMs: Math.round(ms + 26) });
      if (stL === "fire") out.moves.push({ id: "guard", src: `compass:${this.compassState.dir}`, latencyMs: Math.round(ms + 20) });
      else if (stL === "held") out.holdShield = true;
      if (stS === "fire") { this.burstState.flash = 1; out.moves.push({ id: "fsmash", src: "compass:SPREAD", latencyMs: Math.round(ms + 26) }); }
      if (stA === "held_blocked") out.heldBlocks.push("jab");
      if (stB === "held_blocked") out.heldBlocks.push("upper");
      return out;
    }

    if (coordMode === "im_pair") {
      this.degenerate = false;
      out.degenerate = false;
      const { locked, isFist } = this._computeIndexMiddlePair(lm, h3);
      const isJab = locked && !this.imState.split && this.imState.dir === "RIGHT";
      const isUp = locked && !this.imState.split && this.imState.dir === "UP";
      const isGuard = (locked && this.imState.dir === "DOWN") || (!locked && isFist);
      const isSmash = locked && this.imState.split;
      const stA = this.latches.jab.update(isJab, !isJab, now);
      const stB = this.latches.upper.update(isUp, !isUp, now);
      const stL = this.latches.guard.update(isGuard, !isGuard, now);
      const stS = this.burstLatch.update(isSmash, !isSmash, now);
      if (stA === "fire") out.moves.push({ id: "jab", src: "im:RIGHT", latencyMs: Math.round(ms + 22) });
      if (stB === "fire") out.moves.push({ id: "upper", src: "im:UP", latencyMs: Math.round(ms + 24) });
      if (stL === "fire") out.moves.push({ id: "guard", src: locked ? "im:DOWN" : "im:FIST", latencyMs: Math.round(ms + 20) });
      else if (stL === "held") out.holdShield = true;
      if (stS === "fire") { this.burstState.flash = 1; out.moves.push({ id: "fsmash", src: "im:V_SPLIT", latencyMs: Math.round(ms + 24) }); }
      if (stA === "held_blocked") out.heldBlocks.push("jab");
      if (stB === "held_blocked") out.heldBlocks.push("upper");
      return out;
    }

    this._evalPalmBurst(lm, h3, ms, now, out);
    if (coordMode === "fingerpose") {
      const g = this.voteGate.push(classifyFingerpose(h3).name);
      const stA = this.latches.jab.update(g === "POINT", g !== "POINT", now);
      const stB = this.latches.upper.update(g === "PEACE", g !== "PEACE", now);
      const stL = this.latches.guard.update(g === "FIST", g !== "FIST", now);
      const stS = this.latches.fsmash.update(g === "ROCK", g !== "ROCK", now);
      if (stA === "fire") out.moves.push({ id: "jab", src: "fp:POINT", latencyMs: Math.round(ms + 30) });
      if (stB === "fire") out.moves.push({ id: "upper", src: "fp:PEACE", latencyMs: Math.round(ms + 32) });
      if (stL === "fire") out.moves.push({ id: "guard", src: "fp:FIST", latencyMs: Math.round(ms + 24) });
      if (stS === "fire") out.moves.push({ id: "fsmash", src: "fp:ROCK", latencyMs: Math.round(ms + 35) });
      if (stA === "held_blocked") out.heldBlocks.push("jab");
      if (stB === "held_blocked") out.heldBlocks.push("upper");
      return out;
    }

    const pts = { thumb: lm[4], index: lm[8], middle: lm[12], ring: lm[16] };
    const r = evaluateFingerCoords(coordMode === "pinch3d" ? "pinch" : "rank_height", pts, {
      hand3d: h3, pinch3dThresh: pinchThresh, scale: h3.palmScale,
    });
    this.degenerate = r.degenerate;
    out.degenerate = r.degenerate;
    const stA = this.latches.jab.update(r.active.A, !r.active.A, now);
    const stB = this.latches.upper.update(r.active.B, !r.active.B, now);
    const stL = this.latches.guard.update(r.active.L, !r.active.L, now);
    if (stA === "fire") out.moves.push({ id: "jab", src: `${coordMode}:A`, latencyMs: Math.round(ms + 28) });
    if (stB === "fire") out.moves.push({ id: "upper", src: `${coordMode}:B`, latencyMs: Math.round(ms + 32) });
    if (stL === "fire") out.moves.push({ id: "guard", src: `${coordMode}:L`, latencyMs: Math.round(ms + 24) });
    return out;
  }

  evaluateBody(bodyLm, { appMode, bodyProbes = [], ms = 0, now = 0 }) {
    const out = { moves: [], heldBlocks: [], holdShield: false, degenerate: false };
    if (!bodyLm) return out;
    this.degenerate = false;
    if (appMode === "zones") {
      this._evalZones(bodyProbes, "body", ms, now, out);
      return out;
    }
    const canon = normalizeLandmarks(bodyLm, true, 0.45);
    for (const id of ["upper", "jab", "guard"]) {
      const s = computeSimilarity(canon, this.bodyTemplates[id], "upper_body", 0.45, 0.65).score;
      const st = this.latches[id].update(s >= 0.84, s < 0.74, now);
      if (st === "fire") out.moves.push({ id, src: `body:${id}`, latencyMs: Math.round(ms + 45) });
      else if (st === "held_blocked") out.heldBlocks.push(id);
    }
    return out;
  }
}
