// PongMaster 3D — Broadcast-Studio 3D Table Tennis Disc (v6.2.0).
// Inspired by real-time studio table tennis games, upgraded with:
//   - 3-Tier Assist Dial: ASSIST (Wii-Sports auto-guide) -> BALANCED -> PRO (pure 1:1)
//   - Wii-Baseball-style timing feedback: EARLY / PERFECT! / LATE + live sweet-spot bar
//   - Hands-only guards: edge-on tilt freeze, dt-spike guard on dropped frames, late-hit buffer
//   - Studio Broadcast Visuals: volumetric lights, animated crowd & LED ribbon board,
//     beveled tournament table, cross-hatched net, opponent silhouette, spark bursts & afterimages
//   - Auto 2P split-screen duel when a 2nd hand enters frame

import { drawSplitBadge } from "../assets.js";

const TABLE_W = 2.6;
const HALF_W = TABLE_W * 0.5;
const TABLE_L = 4.4;
const HALF_L = TABLE_L * 0.5;
const NET_H = 0.22;
const BALL_R = 0.055;
const GRAVITY = 9.8;
const PADDLE_RX = 0.34;
const PADDLE_RY = 0.30;

export const ASSIST_MODES = {
  assist:   { label: "ASSIST",   magnet: 0.78, rxMult: 1.48, ryMult: 1.42, zBuf: 0.34, color: "#4ade80" },
  balanced: { label: "BALANCED", magnet: 0.42, rxMult: 1.18, ryMult: 1.15, zBuf: 0.18, color: "#facc15" },
  pro:      { label: "PRO",      magnet: 0.00, rxMult: 1.00, ryMult: 1.00, zBuf: 0.06, color: "#fb7185" },
};
const ASSIST_ORDER = ["assist", "balanced", "pro"];

function makePaddle(id, zPos, color) {
  return {
    id,
    x: 0,
    y: 0.36,
    z: zPos,
    prevX: 0,
    prevY: 0,
    vx: 0,
    vy: 0,
    tiltDeg: 0,
    color,
    hasHand: false,
    sign: "READY",
    swingFlash: 0,
    score: 0,
    ghosts: [], // motion-blur afterimages
  };
}

export class PongGame {
  constructor() {
    this.assistLevel = "assist";
    this.crowd = Array.from({ length: 34 }, (_, i) => ({
      x: ((i / 33) - 0.5) * 9.8,
      row: i % 2,
      phase: i * 0.73,
      col: i % 3 === 0 ? "#1e293b" : i % 3 === 1 ? "#334155" : "#273549",
    }));
    this.reset();
  }

  setAssist(level) {
    if (ASSIST_MODES[level]) this.assistLevel = level;
    return this.assistLevel;
  }

  cycleAssist() {
    const idx = ASSIST_ORDER.indexOf(this.assistLevel);
    this.assistLevel = ASSIST_ORDER[(idx + 1) % ASSIST_ORDER.length];
    this.lastEvent = `MODE: ${ASSIST_MODES[this.assistLevel].label}`;
    this.eventColor = ASSIST_MODES[this.assistLevel].color;
    this.eventTimer = 0.9;
    return this.assistLevel;
  }

  reset() {
    this.twoP = false;
    this.p1 = makePaddle("P1", -HALF_L - 0.16, "#f472b6"); // iconic pink paddle
    this.p2 = makePaddle("P2", HALF_L + 0.16, "#38bdf8");  // crisp cyan paddle
    this.ball = {
      x: 0, y: 0.55, z: -1.1,
      vx: 0, vy: 1.0, vz: 3.8,
      spinX: 0,
      spinY: 0,
      lastHitBy: "P1",
      bouncedThisSide: false,
      shotType: "SERVE",
      trail: [],
      speedKmh: 0,
    };
    this.rally = 0;
    this.maxRally = 0;
    this.smashes = 0;
    this.slices = 0;
    this.drives = 0;
    this.timingCounts = { early: 0, perfect: 0, late: 0 };
    this.lastTiming = null;      // { label, offset (-1..+1), color, timer }
    this.lastEvent = "RALLY!";
    this.eventColor = "#f8fafc";
    this.eventTimer = 0;
    this.serveTimer = 0.4;
    this.serveSide = "P1";
    this.shake = 0;
    this.hitstop = 0;
    this.bounces = [];
    this.sparks = [];
    this.crowdCheer = 0;
    this.t = 0;
  }

  _spawnSparks(x, y, z, col, count = 12, power = 1) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (0.8 + Math.random() * 2.2) * power;
      this.sparks.push({
        x, y, z,
        vx: Math.cos(a) * spd,
        vy: (0.6 + Math.random() * 2.0) * power,
        vz: Math.sin(a) * spd * 0.6,
        life: 0.28 + Math.random() * 0.22,
        maxLife: 0.50,
        col,
      });
    }
  }

  _serve(side = "P1") {
    this.serveSide = side;
    const dir = side === "P1" ? 1 : -1;
    const p = side === "P1" ? this.p1 : this.p2;
    this.ball.x = Math.max(-0.85, Math.min(0.85, p.x * 0.7));
    this.ball.y = 0.58;
    this.ball.z = dir * -1.45;
    this.ball.vx = (Math.random() - 0.5) * 0.75;
    this.ball.vy = 1.65;
    this.ball.vz = dir * 4.25;
    this.ball.spinX = 0;
    this.ball.spinY = 0.7;
    this.ball.lastHitBy = side;
    this.ball.bouncedThisSide = false;
    this.ball.shotType = "SERVE";
    this.ball.trail = [];
    this.rally = 0;
    this.serveTimer = 0;
    this.lastEvent = `${side} SERVE`;
    this.eventColor = "#f8fafc";
    this.eventTimer = 0.75;
  }

  _scorePoint(winner, reason = "") {
    if (winner === "P1") this.p1.score++;
    else this.p2.score++;
    this.lastEvent = reason ? `${winner} PT · ${reason}` : `${winner} POINT!`;
    this.eventColor = winner === "P1" ? "#f472b6" : "#38bdf8";
    this.eventTimer = 1.25;
    this.serveSide = winner;
    this.serveTimer = 0.82;
    this.ball.trail = [];
    this.crowdCheer = 1.0;
    this.rally = 0;
  }

  _updatePaddleFromInput(p, inp, dt, isP2 = false) {
    const clampDt = Math.max(0.004, Math.min(0.05, dt));
    const wasHand = p.hasHand;
    p.prevX = p.x;
    p.prevY = p.y;
    p.hasHand = !!inp.hasHand;
    p.sign = inp.sign || (p.hasHand ? "TRACK" : "READY");

    const cfg = ASSIST_MODES[this.assistLevel] || ASSIST_MODES.assist;
    const incoming = isP2 ? this.ball.vz > 0 : this.ball.vz < 0;

    let targetX = p.x;
    let targetY = p.y;
    if (inp.hasHand && Number.isFinite(inp.hx)) {
      const mx = isP2 ? (0.5 - inp.hx) : (inp.hx - 0.5);
      targetX = Math.max(-HALF_W - 0.25, Math.min(HALF_W + 0.25, mx * 3.1));
      targetY = Math.max(0.14, Math.min(0.95, 0.98 - (inp.hy ?? 0.5) * 1.1));
    } else if (Number.isFinite(inp.moveX) || Number.isFinite(inp.moveY)) {
      targetX = Math.max(-HALF_W - 0.25, Math.min(HALF_W + 0.25, p.x + (inp.moveX || 0) * 2.9 * clampDt));
      targetY = Math.max(0.14, Math.min(0.95, p.y + (inp.moveY || 0) * 1.9 * clampDt));
    }

    // Wii-Sports-style magnetic assist toward incoming ball (scales smoothly by ASSIST/BALANCED/PRO!)
    if (incoming && cfg.magnet > 0) {
      const ballX = Math.max(-HALF_W - 0.15, Math.min(HALF_W + 0.15, this.ball.x));
      const ballY = Math.max(0.16, Math.min(0.88, this.ball.y + 0.02));
      targetX = targetX * (1 - cfg.magnet) + ballX * cfg.magnet;
      targetY = targetY * (1 - cfg.magnet) + ballY * cfg.magnet;
    }

    const alpha = Math.min(1, clampDt * 18);
    p.x += (targetX - p.x) * alpha;
    p.y += (targetY - p.y) * alpha;

    // Guard #1: zero out velocity spike on the very first frame after a dropped MediaPipe detection
    if (p.hasHand && !wasHand) {
      p.vx = 0;
      p.vy = 0;
    } else {
      p.vx = (p.x - p.prevX) / clampDt;
      p.vy = (p.y - p.prevY) / clampDt;
    }

    // Guard #2: freeze tiltDeg if caller flags edge-on foreshortening (prevents random chop whips!)
    if (!inp.tiltFrozen) {
      const rawTilt = Number.isFinite(inp.tiltDeg) ? inp.tiltDeg : 0;
      p.tiltDeg += (Math.max(-60, Math.min(60, rawTilt)) - p.tiltDeg) * Math.min(1, clampDt * 14);
    }

    if (p.swingFlash > 0) p.swingFlash = Math.max(0, p.swingFlash - clampDt);

    // Record motion-blur afterimage on fast swings
    if (Math.hypot(p.vx, p.vy) > 1.35 || p.swingFlash > 0.05) {
      p.ghosts.push({ x: p.x, y: p.y, tiltDeg: p.tiltDeg, life: 0.16 });
      if (p.ghosts.length > 5) p.ghosts.shift();
    }
    for (let i = p.ghosts.length - 1; i >= 0; i--) {
      p.ghosts[i].life -= clampDt;
      if (p.ghosts[i].life <= 0) p.ghosts.splice(i, 1);
    }
  }

  _updateAI(dt) {
    const p = this.p2;
    p.prevX = p.x;
    p.prevY = p.y;
    const incoming = this.ball.vz > 0;
    const targetX = incoming ? Math.max(-HALF_W + 0.12, Math.min(HALF_W - 0.12, this.ball.x)) : 0;
    const targetY = incoming ? Math.max(0.18, Math.min(0.76, this.ball.y + 0.04)) : 0.38;
    const follow = incoming ? 6.0 : 3.2;
    p.x += (targetX - p.x) * Math.min(1, dt * follow);
    p.y += (targetY - p.y) * Math.min(1, dt * follow);
    p.vx = (p.x - p.prevX) / Math.max(0.004, dt);
    p.vy = (p.y - p.prevY) / Math.max(0.004, dt);
    p.tiltDeg = p.vx * -10;
    p.hasHand = false;
    p.sign = "AI";
    if (p.swingFlash > 0) p.swingFlash = Math.max(0, p.swingFlash - dt);
    if (Math.hypot(p.vx, p.vy) > 1.3) {
      p.ghosts.push({ x: p.x, y: p.y, tiltDeg: p.tiltDeg, life: 0.14 });
      if (p.ghosts.length > 4) p.ghosts.shift();
    }
    for (let i = p.ghosts.length - 1; i >= 0; i--) {
      p.ghosts[i].life -= dt;
      if (p.ghosts[i].life <= 0) p.ghosts.splice(i, 1);
    }
  }

  _evaluateTiming(p, zAtHit, dirToOpponent) {
    // Positive = early (closer to net), Negative = late (past paddle center)
    const offsetRaw = (zAtHit - p.z) * dirToOpponent;
    const norm = Math.max(-1, Math.min(1, offsetRaw / 0.30));
    let label = "PERFECT!";
    let color = "#4ade80";
    if (Math.abs(offsetRaw) <= 0.11) {
      this.timingCounts.perfect++;
    } else if (offsetRaw > 0.11) {
      label = "EARLY";
      color = "#38bdf8";
      this.timingCounts.early++;
    } else {
      label = "LATE";
      color = "#fb7185";
      this.timingCounts.late++;
    }
    this.lastTiming = { label, offset: norm, color, timer: 1.15 };
    return label;
  }

  _applyPaddleHit(p, dirToOpponent, inp = {}, isAI = false, zAtHit = p.z) {
    const b = this.ball;
    const tiltRad = (p.tiltDeg * Math.PI) / 180;
    const hitOffX = (b.x - p.x) / PADDLE_RX;

    const timingLabel = !isAI ? this._evaluateTiming(p, zAtHit, dirToOpponent) : "DRIVE";
    const isPerfect = !isAI && timingLabel === "PERFECT!";
    const isSmash = !isAI && (inp.smash || Math.abs(p.vy) > 2.2 || (Math.hypot(p.vx, p.vy) > 3.1 && b.y > 0.32));
    const isSlice = !isAI && !isSmash && !!inp.slice;

    let speedZ = isSmash ? 7.35 : isSlice ? 4.15 : 5.35;
    if (isPerfect && !isSlice) speedZ += 0.45;
    if (this.rally > 6 && !isSlice) speedZ += Math.min(1.6, (this.rally - 6) * 0.12);

    const angleDir = isAI
      ? (Math.random() - 0.5) * 1.1
      : Math.sin(tiltRad) * 2.55 * dirToOpponent + hitOffX * 0.85;
    b.vx = Math.max(-3.6, Math.min(3.6, angleDir + p.vx * 0.32));
    b.vz = dirToOpponent * speedZ;

    let sparkCol = p.color;
    if (isSmash) {
      b.vy = b.y > 0.55 ? 0.55 : 1.35;
      b.spinY = 4.2;
      b.shotType = "SMASH!";
      this.smashes++;
      this.shake = 8;
      this.hitstop = 0.048;
      sparkCol = "#fb923c";
      this._spawnSparks(b.x, b.y, b.z, "#fef08a", 18, 1.45);
      this.crowdCheer = Math.max(this.crowdCheer, 0.7);
    } else if (isSlice) {
      b.vy = 2.65;
      b.spinY = -3.4;
      b.shotType = "SLICE";
      this.slices++;
      sparkCol = "#4ade80";
      this._spawnSparks(b.x, b.y, b.z, "#4ade80", 10, 0.85);
    } else {
      b.vy = Math.max(1.45, 2.25 - (b.y - 0.25) * 1.1);
      b.spinY = 1.6;
      b.shotType = Math.abs(p.tiltDeg) > 18 ? "CURVE" : "DRIVE";
      this.drives++;
      sparkCol = isPerfect ? "#4ade80" : "#38bdf8";
      this._spawnSparks(b.x, b.y, b.z, sparkCol, isPerfect ? 14 : 8, isPerfect ? 1.15 : 0.8);
    }
    b.spinX = isAI ? 0 : Math.max(-4.5, Math.min(4.5, p.vx * 0.8 + Math.sin(tiltRad) * 2.8));
    b.lastHitBy = p.id;
    b.bouncedThisSide = false;
    b.speedKmh = Math.round(Math.hypot(b.vx, b.vy, b.vz) * 14);
    p.swingFlash = 0.24;
    this.rally++;
    if (this.rally > this.maxRally) this.maxRally = this.rally;
    if (this.rally >= 5) this.crowdCheer = Math.max(this.crowdCheer, 0.45);

    this.lastEvent = isAI ? `AI ${b.shotType}` : `${timingLabel} · ${b.shotType}`;
    this.eventColor = isSmash ? "#fb923c" : (isPerfect ? "#4ade80" : (timingLabel === "EARLY" ? "#38bdf8" : (timingLabel === "LATE" ? "#fb7185" : "#f8fafc")));
    this.eventTimer = 0.78;
    this.bounces.push({ x: b.x, z: b.z, r: 0.08, life: 0.36, maxLife: 0.36, col: sparkCol });
  }

  step(p1Input = {}) {
    this.stepTwo(p1Input, {}, false);
  }

  stepTwo(p1Input = {}, p2Input = {}, twoP = true) {
    this.twoP = twoP;
    const dt = Math.min(0.05, Math.max(0.001, p1Input.dt || p2Input.dt || 1 / 60));
    this.t += dt;
    if (this.crowdCheer > 0) this.crowdCheer = Math.max(0, this.crowdCheer - dt * 0.8);

    this._updatePaddleFromInput(this.p1, p1Input, dt, false);
    if (twoP) this._updatePaddleFromInput(this.p2, p2Input, dt, true);
    else this._updateAI(dt);

    if (this.shake > 0.2) this.shake *= 0.78;
    else this.shake = 0;
    if (this.eventTimer > 0) this.eventTimer = Math.max(0, this.eventTimer - dt);
    if (this.lastTiming && this.lastTiming.timer > 0) {
      this.lastTiming.timer = Math.max(0, this.lastTiming.timer - dt);
    }

    for (let i = this.bounces.length - 1; i >= 0; i--) {
      const bn = this.bounces[i];
      bn.r += dt * 1.45;
      bn.life -= dt;
      if (bn.life <= 0) this.bounces.splice(i, 1);
    }
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i];
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.z += sp.vz * dt;
      sp.vy -= 5.2 * dt;
      sp.life -= dt;
      if (sp.life <= 0) this.sparks.splice(i, 1);
    }

    if (this.hitstop > 0) {
      this.hitstop = Math.max(0, this.hitstop - dt);
      return;
    }

    if (this.serveTimer > 0) {
      this.serveTimer = Math.max(0, this.serveTimer - dt);
      if (this.serveTimer <= 0 || p1Input.serve || (twoP && p2Input.serve)) {
        this._serve(this.serveSide);
      }
      return;
    }

    const cfg = ASSIST_MODES[this.assistLevel] || ASSIST_MODES.assist;
    const hitRX = PADDLE_RX * cfg.rxMult;
    const hitRY = PADDLE_RY * cfg.ryMult;

    const steps = 2;
    const subDt = dt / steps;
    const b = this.ball;
    for (let s = 0; s < steps; s++) {
      const prevZ = b.z;
      const prevY = b.y;

      b.vx += b.spinX * subDt * 0.55;
      b.vy -= (GRAVITY + b.spinY * 0.85) * subDt;
      b.x += b.vx * subDt;
      b.y += b.vy * subDt;
      b.z += b.vz * subDt;

      // Table bounce
      if (prevY >= BALL_R && b.y < BALL_R && Math.abs(b.x) <= HALF_W + 0.04 && Math.abs(b.z) <= HALF_L + 0.04) {
        b.y = BALL_R;
        b.vy = Math.abs(b.vy) * 0.86;
        b.vz *= b.spinY < -1 ? 0.90 : 0.99;
        b.bouncedThisSide = true;
        this.bounces.push({ x: b.x, z: b.z, r: 0.05, life: 0.42, maxLife: 0.42, col: "#ffffff" });
        this._spawnSparks(b.x, 0.03, b.z, "#e0f2fe", 5, 0.55);
      }

      // Net collision
      if ((prevZ < 0 && b.z >= 0) || (prevZ > 0 && b.z <= 0)) {
        if (b.y < NET_H + BALL_R * 0.5 && Math.abs(b.x) <= HALF_W + 0.14) {
          b.vz *= -0.35;
          b.vy = Math.abs(b.vy) * 0.3;
          this.shake = 3;
          this._spawnSparks(b.x, b.y, 0, "#ffffff", 8, 0.7);
          this._scorePoint(b.lastHitBy === "P1" ? "P2" : "P1", "NET");
          return;
        }
      }

      // Swept-Z P1 hit with assist timing buffer (prevents late/early misses in ASSIST/BALANCED!)
      const p1Front = this.p1.z + cfg.zBuf;
      const p1Back = this.p1.z - cfg.zBuf;
      const p1Crossed = b.vz < 0 && prevZ >= p1Back && b.z <= p1Front;
      if (p1Crossed && Math.abs(b.x - this.p1.x) <= hitRX && Math.abs(b.y - this.p1.y) <= hitRY) {
        const hitZ = b.z;
        b.z = this.p1.z + 0.02;
        this._applyPaddleHit(this.p1, 1, p1Input, false, hitZ);
        break;
      }

      // Swept-Z P2 / AI hit
      const p2Front = this.p2.z - (twoP ? cfg.zBuf : 0.04);
      const p2Back = this.p2.z + (twoP ? cfg.zBuf : 0.04);
      const p2Crossed = b.vz > 0 && prevZ <= p2Back && b.z >= p2Front;
      const p2RX = twoP ? hitRX : PADDLE_RX * 1.05;
      const p2RY = twoP ? hitRY : PADDLE_RY * 1.05;
      if (p2Crossed && Math.abs(b.x - this.p2.x) <= p2RX && Math.abs(b.y - this.p2.y) <= p2RY) {
        const hitZ = b.z;
        b.z = this.p2.z - 0.02;
        this._applyPaddleHit(this.p2, -1, p2Input, !twoP, hitZ);
        break;
      }

      if (b.z < -HALF_L - 0.95) { this._scorePoint("P2", "MISS"); return; }
      if (b.z > HALF_L + 0.95) { this._scorePoint("P1", "ACE!"); return; }
      if (b.y < -0.55) { this._scorePoint(b.lastHitBy === "P1" ? "P2" : "P1", "OUT"); return; }
    }

    b.trail.push({ x: b.x, y: b.y, z: b.z });
    if (b.trail.length > 16) b.trail.shift();
  }

  _proj(wx, wy, wz, w, h, side = "P1") {
    const s = side === "P2" ? -1 : 1;
    const lx = wx * s;
    const lz = wz * s;
    const camY = 1.66;
    const camZ = -3.88;
    const dz = lz - camZ;
    if (dz < 0.25) return null;
    const dy = wy - camY;
    const pitch = 0.26;
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const ry = dy * cp + dz * sp;
    const rz = -dy * sp + dz * cp;
    if (rz < 0.25) return null;
    const fov = Math.min(w, h) * 1.15;
    const sc = fov / rz;
    return [w * 0.5 + lx * sc, h * 0.56 - ry * sc, sc, rz];
  }

  _drawQuad(ctx, pts, fill, stroke = null, lw = 1.5) {
    if (pts.some((p) => !p)) return;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
  }

  _drawOpponentAvatar(ctx, opp, w, h, side) {
    const hip = this._proj(opp.x * 0.72, 0.25, opp.z + (side === "P2" ? -0.45 : 0.45), w, h, side);
    const head = this._proj(opp.x * 0.72, 0.98, opp.z + (side === "P2" ? -0.45 : 0.45), w, h, side);
    const hand = this._proj(opp.x, opp.y, opp.z, w, h, side);
    if (!hip || !head) return;
    const sr = Math.max(8, head[2] * 0.16);
    ctx.save();
    ctx.fillStyle = opp.id === "P2" ? "rgba(14,116,144,0.85)" : "rgba(157,23,77,0.85)";
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.lineWidth = 2;
    // Shoulders / torso
    ctx.beginPath();
    ctx.roundRect(head[0] - sr * 1.45, head[1] + sr * 0.9, sr * 2.9, Math.max(24, (hip[1] - head[1]) * 0.92), sr * 0.7);
    ctx.fill();
    ctx.stroke();
    // Reaching paddle arm
    if (hand) {
      ctx.strokeStyle = opp.id === "P2" ? "#0891b2" : "#be185d";
      ctx.lineWidth = Math.max(4, sr * 0.52);
      ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(head[0] + sr * 0.9, head[1] + sr * 1.4); ctx.lineTo(hand[0], hand[1]); ctx.stroke();
    }
    // Head silhouette
    ctx.fillStyle = "#e2e8f0";
    ctx.beginPath(); ctx.arc(head[0], head[1], sr, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  _drawPaddle(ctx, p, w, h, side, isNear) {
    // Motion-blur afterimage ghosts
    for (const g of p.ghosts) {
      const gc = this._proj(g.x, g.y, p.z, w, h, side);
      if (!gc) continue;
      const rad = Math.max(9, gc[2] * 0.22);
      ctx.save();
      ctx.translate(gc[0], gc[1]);
      ctx.rotate(((side === "P2" ? -g.tiltDeg : g.tiltDeg) * Math.PI) / 180);
      ctx.globalAlpha = Math.max(0, (g.life / 0.16) * 0.28);
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.ellipse(0, 0, rad * 1.08, rad * 0.94, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    // Contact shadow on table below near paddle for crisp spatial anchoring
    if (Math.abs(p.x) <= HALF_W + 0.1) {
      const psh = this._proj(p.x, 0.004, Math.max(-HALF_L + 0.05, Math.min(HALF_L - 0.05, p.z)), w, h, side);
      if (psh) {
        ctx.save();
        ctx.fillStyle = "rgba(15,23,42,0.28)";
        ctx.beginPath(); ctx.ellipse(psh[0], psh[1], Math.max(8, psh[2] * 0.16), Math.max(3, psh[2] * 0.05), 0, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
    }

    const c = this._proj(p.x, p.y, p.z, w, h, side);
    if (!c) return;
    const [sx, sy, sc] = c;
    const rad = Math.max(11, sc * 0.22);
    const tiltRad = ((side === "P2" ? -p.tiltDeg : p.tiltDeg) * Math.PI) / 180;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(tiltRad);
    // Flared wooden handle
    ctx.fillStyle = "#b45309";
    ctx.strokeStyle = "#451a03";
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.roundRect(-rad * 0.20, rad * 0.72, rad * 0.40, rad * 0.96, rad * 0.14); ctx.fill(); ctx.stroke();
    // Paddle rubber face + gloss highlight
    ctx.fillStyle = p.swingFlash > 0 ? "#ffffff" : p.color;
    ctx.strokeStyle = isNear ? "#0f172a" : "rgba(15,23,42,0.65)";
    ctx.lineWidth = isNear ? 2.6 : 1.6;
    ctx.globalAlpha = isNear ? 0.80 : 0.96;
    ctx.beginPath(); ctx.ellipse(0, 0, rad * 1.08, rad * 0.94, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    const sheen = ctx.createRadialGradient(-rad * 0.3, -rad * 0.35, 1, 0, 0, rad * 1.1);
    sheen.addColorStop(0, "rgba(255,255,255,0.45)");
    sheen.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = sheen;
    ctx.beginPath(); ctx.ellipse(0, 0, rad * 1.06, rad * 0.92, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  _renderViewport(ctx, side, vx, vw, h, split) {
    const me = side === "P2" ? this.p2 : this.p1;
    const opp = side === "P2" ? this.p1 : this.p2;
    const shx = this.shake > 0.2 ? (Math.random() - 0.5) * this.shake : 0;
    const shy = this.shake > 0.2 ? (Math.random() - 0.5) * this.shake : 0;

    ctx.save();
    ctx.beginPath(); ctx.rect(vx, 0, vw, h); ctx.clip();
    ctx.translate(vx + shx, shy);

    // 1. Studio Broadcast Arena Backdrop
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, "#070b14");
    bg.addColorStop(0.38, "#0f172a");
    bg.addColorStop(0.46, "#0d9488");
    bg.addColorStop(1, "#0f5132");
    ctx.fillStyle = bg;
    ctx.fillRect(-16, -16, vw + 32, h + 32);

    // Animated arena crowd silhouettes
    const wallTop = this._proj(-5.0, 1.35, HALF_L + 3.2, vw, h, side);
    const wallBot = this._proj(5.0, -0.35, HALF_L + 3.2, vw, h, side);
    if (wallTop && wallBot) {
      for (const c of this.crowd) {
        const bob = Math.sin(this.t * (2.2 + this.crowdCheer * 5.0) + c.phase) * (0.04 + this.crowdCheer * 0.14);
        const cp = this._proj(c.x, 0.35 + c.row * 0.42 + bob, HALF_L + 2.8 + c.row * 0.6, vw, h, side);
        if (!cp) continue;
        const r = Math.max(8, cp[2] * 0.26);
        ctx.fillStyle = c.col;
        ctx.beginPath(); ctx.arc(cp[0], cp[1], r * 0.65, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.roundRect(cp[0] - r, cp[1] + r * 0.4, r * 2, r * 2.2, r * 0.4); ctx.fill();
      }
    }

    // Glowing LED Arena Ribbon Board (pulses with rally heat & shot type!)
    const ledCol = this.ball.shotType === "SMASH!" ? "#fb923c" : (this.rally >= 4 ? "#f472b6" : "#38bdf8");
    const ledPts = [
      this._proj(-4.6, 0.25, HALF_L + 2.2, vw, h, side),
      this._proj(4.6, 0.25, HALF_L + 2.2, vw, h, side),
      this._proj(4.6, -0.02, HALF_L + 2.2, vw, h, side),
      this._proj(-4.6, -0.02, HALF_L + 2.2, vw, h, side),
    ];
    this._drawQuad(ctx, ledPts, "#0f172a", ledCol, 2.2);
    if (ledPts[0] && ledPts[1]) {
      ctx.font = "900 10px ui-monospace, monospace";
      ctx.textAlign = "center";
      ctx.fillStyle = ledCol;
      const mx = (ledPts[0][0] + ledPts[1][0]) * 0.5;
      const my = (ledPts[0][1] + ledPts[2][1]) * 0.5 + 3;
      ctx.fillText(`PONGMASTER 3D  ·  RALLY ${this.rally}  ·  ${ASSIST_MODES[this.assistLevel].label}`, mx, my);
    }

    // Volumetric overhead studio spotlight cone
    const cone = ctx.createRadialGradient(vw * 0.5, h * 0.46, 10, vw * 0.5, h * 0.46, vw * 0.52);
    cone.addColorStop(0, "rgba(255,255,255,0.22)");
    cone.addColorStop(0.55, "rgba(56,189,248,0.06)");
    cone.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = cone;
    ctx.fillRect(0, 0, vw, h);

    // 2. Floor court shadow beneath table
    const fsh = [
      this._proj(-HALF_W - 0.15, -0.75, -HALF_L, vw, h, side),
      this._proj(HALF_W + 0.15, -0.75, -HALF_L, vw, h, side),
      this._proj(HALF_W + 0.15, -0.75, HALF_L + 0.15, vw, h, side),
      this._proj(-HALF_W - 0.15, -0.75, HALF_L + 0.15, vw, h, side),
    ];
    this._drawQuad(ctx, fsh, "rgba(0,0,0,0.42)");

    // Steel A-frame legs
    const legPairs = [
      [-HALF_W + 0.22, HALF_L - 0.25], [HALF_W - 0.22, HALF_L - 0.25],
      [-HALF_W + 0.22, -HALF_L + 0.25], [HALF_W - 0.22, -HALF_L + 0.25],
    ];
    ctx.strokeStyle = "#1e293b"; ctx.lineWidth = 6;
    for (const [lx, lz] of legPairs) {
      const a = this._proj(lx, -0.08, lz, vw, h, side);
      const b = this._proj(lx, -0.75, lz, vw, h, side);
      if (a && b) { ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
    }

    // 3. Beveled Table Apron / Skirt + Glossy Tournament Blue Surface
    const apron = [
      this._proj(-HALF_W, 0, -HALF_L, vw, h, side),
      this._proj(HALF_W, 0, -HALF_L, vw, h, side),
      this._proj(HALF_W, -0.09, -HALF_L, vw, h, side),
      this._proj(-HALF_W, -0.09, -HALF_L, vw, h, side),
    ];
    this._drawQuad(ctx, apron, "#0f172a");

    const c1 = this._proj(-HALF_W, 0, -HALF_L, vw, h, side);
    const c2 = this._proj(HALF_W, 0, -HALF_L, vw, h, side);
    const c3 = this._proj(HALF_W, 0, HALF_L, vw, h, side);
    const c4 = this._proj(-HALF_W, 0, HALF_L, vw, h, side);
    const tblGrad = ctx.createLinearGradient(0, c3 ? c3[1] : h * 0.4, 0, c1 ? c1[1] : h * 0.9);
    tblGrad.addColorStop(0, "#1e40af");
    tblGrad.addColorStop(0.5, "#1d4ed8");
    tblGrad.addColorStop(1, "#2563eb");
    this._drawQuad(ctx, [c1, c2, c3, c4], tblGrad, "#ffffff", 3);

    // Subtle specular sheen across the glossy table surface
    const sheenPts = [
      this._proj(-HALF_W * 0.55, 0.001, -HALF_L * 0.85, vw, h, side),
      this._proj(HALF_W * 0.55, 0.001, -HALF_L * 0.85, vw, h, side),
      this._proj(HALF_W * 0.35, 0.001, HALF_L * 0.85, vw, h, side),
      this._proj(-HALF_W * 0.35, 0.001, HALF_L * 0.85, vw, h, side),
    ];
    this._drawQuad(ctx, sheenPts, "rgba(255,255,255,0.08)");

    const ml1 = this._proj(0, 0.002, -HALF_L, vw, h, side);
    const ml2 = this._proj(0, 0.002, HALF_L, vw, h, side);
    if (ml1 && ml2) {
      ctx.strokeStyle = "rgba(255,255,255,0.88)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(ml1[0], ml1[1]); ctx.lineTo(ml2[0], ml2[1]); ctx.stroke();
    }

    // Bounce rings
    for (const bn of this.bounces) {
      const bp = this._proj(bn.x, 0.005, bn.z, vw, h, side);
      if (!bp) continue;
      const al = Math.max(0, bn.life / bn.maxLife);
      ctx.save();
      ctx.strokeStyle = bn.col;
      ctx.globalAlpha = al;
      ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.ellipse(bp[0], bp[1], bn.r * bp[2], bn.r * bp[2] * 0.42, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }

    // 4. Opponent Silhouette + Far Paddle
    this._drawOpponentAvatar(ctx, opp, vw, h, side);
    this._drawPaddle(ctx, opp, vw, h, side, false);

    // 5. Cross-hatched Mesh Net + Posts + White Top Tape
    const n1 = this._proj(-HALF_W - 0.14, 0, 0, vw, h, side);
    const n2 = this._proj(HALF_W + 0.14, 0, 0, vw, h, side);
    const n3 = this._proj(HALF_W + 0.14, NET_H, 0, vw, h, side);
    const n4 = this._proj(-HALF_W - 0.14, NET_H, 0, vw, h, side);
    this._drawQuad(ctx, [n1, n2, n3, n4], "rgba(248,250,252,0.22)", "#cbd5e1", 1.5);
    if (n1 && n2 && n3 && n4) {
      ctx.strokeStyle = "rgba(255,255,255,0.34)"; ctx.lineWidth = 1;
      for (let k = 1; k < 16; k++) {
        const f = k / 16;
        ctx.beginPath();
        ctx.moveTo(n1[0] + (n2[0] - n1[0]) * f, n1[1] + (n2[1] - n1[1]) * f);
        ctx.lineTo(n4[0] + (n3[0] - n4[0]) * f, n4[1] + (n3[1] - n4[1]) * f);
        ctx.stroke();
      }
      ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.moveTo(n4[0], n4[1]); ctx.lineTo(n3[0], n3[1]); ctx.stroke();
    }

    // 6. Ball contact shadow on table
    const b = this.ball;
    if (Math.abs(b.x) <= HALF_W + 0.35 && Math.abs(b.z) <= HALF_L + 0.35) {
      const sh = this._proj(b.x, 0.005, b.z, vw, h, side);
      if (sh) {
        const sScale = Math.max(0.35, 1 - Math.max(0, b.y) * 0.65);
        ctx.fillStyle = "rgba(15,23,42,0.52)";
        ctx.beginPath(); ctx.ellipse(sh[0], sh[1], Math.max(4, BALL_R * sh[2] * 1.15 * sScale), Math.max(2, BALL_R * sh[2] * 0.45 * sScale), 0, 0, Math.PI * 2); ctx.fill();
      }
    }

    // 7. Tapered ball trail colored by shot type
    const trailCol = b.shotType === "SMASH!" ? "#fb923c" : b.shotType === "SLICE" ? "#4ade80" : "#38bdf8";
    for (let i = 1; i < b.trail.length; i++) {
      const a = this._proj(b.trail[i - 1].x, b.trail[i - 1].y, b.trail[i - 1].z, vw, h, side);
      const c = this._proj(b.trail[i].x, b.trail[i].y, b.trail[i].z, vw, h, side);
      if (!a || !c) continue;
      const t = i / b.trail.length;
      ctx.strokeStyle = trailCol;
      ctx.globalAlpha = t * 0.78;
      ctx.lineWidth = Math.max(1.5, BALL_R * c[2] * 1.3 * t);
      ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(c[0], c[1]); ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // 8. Impact Sparks
    for (const sp of this.sparks) {
      const pp = this._proj(sp.x, sp.y, sp.z, vw, h, side);
      if (!pp) continue;
      const al = Math.max(0, sp.life / sp.maxLife);
      ctx.fillStyle = sp.col;
      ctx.globalAlpha = al;
      ctx.beginPath(); ctx.arc(pp[0], pp[1], Math.max(2, pp[2] * 0.025 * al), 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 9. Ball sphere with warm glow on smash
    const bp = this._proj(b.x, b.y, b.z, vw, h, side);
    if (bp) {
      const br = Math.max(5.5, BALL_R * bp[2]);
      if (b.shotType === "SMASH!") {
        ctx.fillStyle = "rgba(251,146,60,0.38)";
        ctx.beginPath(); ctx.arc(bp[0], bp[1], br * 1.85, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = b.shotType === "SMASH!" ? "#fef08a" : "#ffffff";
      ctx.strokeStyle = "#0f172a"; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(bp[0], bp[1], br, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }

    // 10. Near (translucent) paddle
    this._drawPaddle(ctx, me, vw, h, side, true);

    // 11. Broadcast Scoreboard & Assist Badge
    const aCfg = ASSIST_MODES[this.assistLevel];
    if (split) {
      drawSplitBadge(ctx, 14, 14, me.id, me.color);
      ctx.fillStyle = "rgba(15,23,42,0.82)";
      ctx.strokeStyle = "rgba(255,255,255,0.22)";
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.roundRect(58, 12, Math.min(vw - 74, 240), 26, 8); ctx.fill(); ctx.stroke();
      ctx.font = "800 10.5px ui-monospace, monospace";
      ctx.textAlign = "left";
      ctx.fillStyle = "#f8fafc";
      ctx.fillText(`P1 ${this.p1.score}-${this.p2.score} P2 · R${this.rally} · ${aCfg.label}`, 68, 29);
    } else {
      const bw = Math.min(vw - 380, 520);
      ctx.fillStyle = "rgba(15,23,42,0.86)";
      ctx.strokeStyle = aCfg.color;
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.roundRect(vw * 0.5 - bw * 0.5, 14, bw, 42, 12); ctx.fill(); ctx.stroke();
      ctx.font = "900 12.5px ui-monospace, monospace";
      ctx.textAlign = "center";
      ctx.fillStyle = "#f8fafc";
      ctx.fillText(`YOU ${this.p1.score} — ${this.p2.score} AI  ·  RALLY ${this.rally} (BEST ${this.maxRally})  ·  [${aCfg.label}]`, vw * 0.5, 32);
      ctx.font = "600 9.5px ui-monospace, monospace";
      ctx.fillStyle = "#cbd5e1";
      ctx.fillText("T=Assist Mode · Tilt=Angle/Spin · Fast/👊=Smash · BACK=Slice · Space=Serve", vw * 0.5, 47);
    }

    // 12. Wii-Style Timing Sweet-Spot Bar (bottom-center)
    if (!split && this.lastTiming) {
      const tw = 220, th = 10, tx = vw * 0.5 - tw * 0.5, ty = h - 38;
      ctx.save();
      ctx.globalAlpha = Math.max(0.28, Math.min(1, this.lastTiming.timer * 1.4));
      ctx.fillStyle = "rgba(15,23,42,0.82)";
      ctx.beginPath(); ctx.roundRect(tx - 16, ty - 20, tw + 32, 38, 9); ctx.fill();
      ctx.font = "800 9px ui-monospace, monospace";
      ctx.textAlign = "left"; ctx.fillStyle = "#38bdf8"; ctx.fillText("EARLY", tx, ty - 7);
      ctx.textAlign = "center"; ctx.fillStyle = "#4ade80"; ctx.fillText("PERFECT", vw * 0.5, ty - 7);
      ctx.textAlign = "right"; ctx.fillStyle = "#fb7185"; ctx.fillText("LATE", tx + tw, ty - 7);
      // Track & sweet spot zone
      ctx.fillStyle = "#334155";
      ctx.beginPath(); ctx.roundRect(tx, ty, tw, th, 5); ctx.fill();
      ctx.fillStyle = "rgba(74,222,128,0.45)";
      ctx.fillRect(vw * 0.5 - tw * 0.16, ty, tw * 0.32, th);
      // Hit marker (note: offset > 0 = early = left side)
      const mx = vw * 0.5 - this.lastTiming.offset * (tw * 0.45);
      ctx.fillStyle = this.lastTiming.color;
      ctx.beginPath(); ctx.arc(mx, ty + th * 0.5, 7, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 1.6; ctx.stroke();
      ctx.restore();
    }

    // 13. Floating Callout Banner
    if (this.eventTimer > 0) {
      ctx.font = "900 19px ui-monospace, monospace";
      ctx.textAlign = "center";
      ctx.fillStyle = this.eventColor;
      ctx.fillText(this.lastEvent, vw * 0.5, h * 0.22);
      if (this.ball.speedKmh > 0 && !split) {
        ctx.font = "700 10.5px ui-monospace, monospace";
        ctx.fillStyle = "#e2e8f0";
        ctx.fillText(`${this.ball.speedKmh} km/h · TILT ${Math.round(me.tiltDeg)}°`, vw * 0.5, h * 0.22 + 16);
      }
    }

    ctx.restore();
  }

  render(ctx, w, h, twoP = this.twoP) {
    if (twoP) {
      const half = Math.floor(w * 0.5);
      this._renderViewport(ctx, "P1", 0, half, h, true);
      this._renderViewport(ctx, "P2", half, w - half, h, true);
      ctx.save();
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(half - 2, 0, 4, h);
      ctx.restore();
    } else {
      this._renderViewport(ctx, "P1", 0, w, h, false);
    }
  }
}

export { PongGame as Pong3D };
