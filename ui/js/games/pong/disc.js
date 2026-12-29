// PongMaster 3D — Sleek 3rd-Person Studio Table Tennis Disc (v6.3.0).
// Visual layout calibrated directly to clean 3rd-person broadcast framing:
//   - Pulled-back elevated camera so you clearly see BOTH players, arms, paddles & full table
//   - Dark charcoal arena court with crisp glowing crimson boundary rectangle
//   - Matte obsidian-slate table with bold crimson edges, clean mesh net & overhead light pool
//   - Real timing sweet-spot (no more 100% EARLY in ASSIST!)
//   - 3-Tier Assist Dial: ASSIST -> BALANCED -> PRO (press T to cycle)
//   - Auto 2P split-screen ONLY when 2 simultaneous hands are present (right-hand solo = P1!)

import { drawSplitBadge } from "../assets.js";

const TABLE_W = 2.5;
const HALF_W = TABLE_W * 0.5;
const TABLE_L = 4.2;
const HALF_L = TABLE_L * 0.5;
const NET_H = 0.22;
const BALL_R = 0.055;
const GRAVITY = 9.8;
const PADDLE_RX = 0.34;
const PADDLE_RY = 0.30;

export const ASSIST_MODES = {
  assist:   { label: "ASSIST",   magnet: 0.48, rxMult: 1.25, ryMult: 1.22, zBuf: 0.24, color: "#4ade80" },
  balanced: { label: "BALANCED", magnet: 0.18, rxMult: 1.08, ryMult: 1.06, zBuf: 0.14, color: "#facc15" },
  pro:      { label: "PRO",      magnet: 0.00, rxMult: 0.96, ryMult: 0.96, zBuf: 0.05, color: "#fb7185" },
};
const ASSIST_ORDER = ["assist", "balanced", "pro"];

function makePaddle(id, zPos, color, shirtCol, hairCol) {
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
    shirtCol,
    hairCol,
    hasHand: false,
    sign: "READY",
    swingFlash: 0,
    score: 0,
    ghosts: [],
  };
}

export class PongGame {
  constructor() {
    this.assistLevel = "balanced";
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
    this.p1 = makePaddle("P1", -HALF_L - 0.16, "#ef4444", "#0f172a", "#fde047"); // black shirt, bright hair, red paddle
    this.p2 = makePaddle("P2", HALF_L + 0.16, "#38bdf8", "#f8fafc", "#475569");  // white jersey, blue paddle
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
    this.lastTiming = null;
    this.lastEvent = "RALLY!";
    this.eventColor = "#f8fafc";
    this.eventTimer = 0;
    this.serveTimer = 0.4;
    this.serveSide = "P1";
    this.shake = 0;
    this.hitstop = 0;
    this.bounces = [];
    this.sparks = [];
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
    this.ball.x = Math.max(-0.80, Math.min(0.80, p.x * 0.7));
    this.ball.y = 0.58;
    this.ball.z = dir * -1.40;
    this.ball.vx = (Math.random() - 0.5) * 0.72;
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
    this.eventColor = winner === "P1" ? "#fb7185" : "#38bdf8";
    this.eventTimer = 1.2;
    this.serveSide = winner;
    this.serveTimer = 0.80;
    this.ball.trail = [];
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
      targetX = Math.max(-HALF_W - 0.25, Math.min(HALF_W + 0.25, mx * 3.0));
      targetY = Math.max(0.14, Math.min(0.95, 0.98 - (inp.hy ?? 0.5) * 1.1));
    } else if (Number.isFinite(inp.moveX) || Number.isFinite(inp.moveY)) {
      targetX = Math.max(-HALF_W - 0.25, Math.min(HALF_W + 0.25, p.x + (inp.moveX || 0) * 2.9 * clampDt));
      targetY = Math.max(0.14, Math.min(0.95, p.y + (inp.moveY || 0) * 1.9 * clampDt));
    }

    if (incoming && cfg.magnet > 0) {
      const ballX = Math.max(-HALF_W - 0.15, Math.min(HALF_W + 0.15, this.ball.x));
      const ballY = Math.max(0.16, Math.min(0.88, this.ball.y + 0.02));
      targetX = targetX * (1 - cfg.magnet) + ballX * cfg.magnet;
      targetY = targetY * (1 - cfg.magnet) + ballY * cfg.magnet;
    }

    const alpha = Math.min(1, clampDt * 28);
    p.x += (targetX - p.x) * alpha;
    p.y += (targetY - p.y) * alpha;

    if (p.hasHand && !wasHand) {
      p.vx = 0;
      p.vy = 0;
    } else {
      p.vx = (p.x - p.prevX) / clampDt;
      p.vy = (p.y - p.prevY) / clampDt;
    }

    if (!inp.tiltFrozen) {
      const rawTilt = Number.isFinite(inp.tiltDeg) ? inp.tiltDeg : 0;
      p.tiltDeg += (Math.max(-68, Math.min(68, rawTilt)) - p.tiltDeg) * Math.min(1, clampDt * 34);
    }

    if (p.swingFlash > 0) p.swingFlash = Math.max(0, p.swingFlash - clampDt);

    if (Math.hypot(p.vx, p.vy) > 1.35 || p.swingFlash > 0.05) {
      p.ghosts.push({ x: p.x, y: p.y, tiltDeg: p.tiltDeg, life: 0.15 });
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
    const targetX = incoming ? Math.max(-HALF_W + 0.10, Math.min(HALF_W - 0.10, this.ball.x)) : 0;
    const targetY = incoming ? Math.max(0.18, Math.min(0.76, this.ball.y + 0.04)) : 0.38;
    const follow = incoming ? 7.6 : 4.2;
    p.x += (targetX - p.x) * Math.min(1, dt * follow);
    p.y += (targetY - p.y) * Math.min(1, dt * follow);
    p.vx = (p.x - p.prevX) / Math.max(0.004, dt);
    p.vy = (p.y - p.prevY) / Math.max(0.004, dt);
    p.tiltDeg = p.vx * -14;
    p.hasHand = false;
    p.sign = "AI";
    if (p.swingFlash > 0) p.swingFlash = Math.max(0, p.swingFlash - dt);
  }

  _evaluateTiming(p, zAtHit, dirToOpponent) {
    const offsetRaw = (zAtHit - p.z) * dirToOpponent;
    const norm = Math.max(-1, Math.min(1, offsetRaw / 0.28));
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

    let speedZ = isSmash ? 7.85 : isSlice ? 4.25 : (isAI && this.rally >= 4 ? 6.15 : 5.65);
    if (isPerfect && !isSlice) speedZ += 0.55;
    if (this.rally > 4 && !isSlice) speedZ += Math.min(2.1, (this.rally - 4) * 0.16);

    // Smart AI aims toward the open corner opposite P1's paddle!
    const aiAimX = -Math.sign(this.p1.x || (Math.random() - 0.5)) * (0.75 + Math.random() * 0.85);
    const angleDir = isAI
      ? (aiAimX - b.x * 0.55)
      : Math.sin(tiltRad) * 3.85 * dirToOpponent + hitOffX * 0.90;
    b.vx = Math.max(-4.4, Math.min(4.4, angleDir + p.vx * 0.36));
    b.vz = dirToOpponent * speedZ;

    let sparkCol = p.color;
    if (isSmash) {
      b.vy = b.y > 0.55 ? 0.55 : 1.35;
      b.spinY = 4.2;
      b.shotType = "SMASH!";
      this.smashes++;
      this.shake = 7;
      this.hitstop = 0.045;
      sparkCol = "#fb923c";
      this._spawnSparks(b.x, b.y, b.z, "#fef08a", 18, 1.45);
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
      sparkCol = isPerfect ? "#4ade80" : "#e2e8f0";
      this._spawnSparks(b.x, b.y, b.z, sparkCol, isPerfect ? 14 : 8, isPerfect ? 1.15 : 0.8);
    }
    b.spinX = isAI ? 0 : Math.max(-4.5, Math.min(4.5, p.vx * 0.8 + Math.sin(tiltRad) * 2.8));
    b.lastHitBy = p.id;
    b.bouncedThisSide = false;
    b.speedKmh = Math.round(Math.hypot(b.vx, b.vy, b.vz) * 14);
    p.swingFlash = 0.24;
    this.rally++;
    if (this.rally > this.maxRally) this.maxRally = this.rally;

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
    const p1ActiveSwing = !!(p1Input.smash || p1Input.slice || Math.hypot(this.p1.vx, this.p1.vy) > 1.8);
    const p2ActiveSwing = !!(p2Input.smash || p2Input.slice || Math.hypot(this.p2.vx, this.p2.vy) > 1.8);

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
        this.bounces.push({ x: b.x, z: b.z, r: 0.05, life: 0.42, maxLife: 0.42, col: "#f8fafc" });
        this._spawnSparks(b.x, 0.03, b.z, "#f8fafc", 5, 0.55);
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

      // Real timing fix: in ASSIST/BALANCED, only trigger early (z > p.z + 0.08) on an active swing;
      // otherwise let the ball travel into the PERFECT sweet spot (~p.z) before auto-returning!
      const p1Sweet = b.vz < 0 && prevZ >= this.p1.z - cfg.zBuf && b.z <= this.p1.z + (p1ActiveSwing ? cfg.zBuf : 0.08);
      if (p1Sweet && Math.abs(b.x - this.p1.x) <= hitRX && Math.abs(b.y - this.p1.y) <= hitRY) {
        const hitZ = b.z;
        b.z = this.p1.z + 0.02;
        this._applyPaddleHit(this.p1, 1, p1Input, false, hitZ);
        break;
      }

      const p2Sweet = b.vz > 0 && prevZ <= this.p2.z + (twoP ? cfg.zBuf : 0.04) && b.z >= this.p2.z - (twoP ? (p2ActiveSwing ? cfg.zBuf : 0.08) : 0.04);
      const p2RX = twoP ? hitRX : PADDLE_RX * 1.05;
      const p2RY = twoP ? hitRY : PADDLE_RY * 1.05;
      if (p2Sweet && Math.abs(b.x - this.p2.x) <= p2RX && Math.abs(b.y - this.p2.y) <= p2RY) {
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
    // Pulled-back elevated 3rd-person camera (like xQc reference): clearly sees BOTH avatars & paddles!
    const camY = 2.08;
    const camZ = -5.35;
    const dz = lz - camZ;
    if (dz < 0.25) return null;
    const dy = wy - camY;
    const pitch = 0.29;
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const ry = dy * cp + dz * sp;
    const rz = -dy * sp + dz * cp;
    if (rz < 0.25) return null;
    const fov = Math.min(w, h) * 1.28;
    const sc = fov / rz;
    return [w * 0.5 + lx * sc, h * 0.52 - ry * sc, sc, rz];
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

  _drawPaddleOnly(ctx, p, w, h, side, isNear) {
    for (const g of p.ghosts) {
      const gc = this._proj(g.x, g.y, p.z, w, h, side);
      if (!gc) continue;
      const rad = Math.max(8, gc[2] * 0.16);
      ctx.save();
      ctx.translate(gc[0], gc[1]);
      ctx.rotate(((side === "P2" ? -g.tiltDeg : g.tiltDeg) * Math.PI) / 180);
      ctx.globalAlpha = Math.max(0, (g.life / 0.15) * 0.30);
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.ellipse(0, 0, rad * 1.05, rad * 0.92, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    const c = this._proj(p.x, p.y, p.z, w, h, side);
    if (!c) return;
    const [sx, sy, sc] = c;
    const rad = Math.max(10, sc * 0.17);
    const tiltRad = ((side === "P2" ? -p.tiltDeg : p.tiltDeg) * Math.PI) / 180;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(tiltRad);
    // Flared wood handle
    ctx.fillStyle = "#b45309";
    ctx.strokeStyle = "#451a03";
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.roundRect(-rad * 0.22, rad * 0.72, rad * 0.44, rad * 0.95, rad * 0.14); ctx.fill(); ctx.stroke();
    // Bright crisp paddle face (clearly visible on both sides!)
    ctx.fillStyle = p.swingFlash > 0 ? "#ffffff" : p.color;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = isNear ? 2.2 : 1.6;
    ctx.beginPath(); ctx.ellipse(0, 0, rad * 1.08, rad * 0.94, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  _drawPlayerAvatar(ctx, p, w, h, side, isNear) {
    const dir = isNear ? -1 : 1;
    const bodyZ = p.z + dir * (side === "P2" ? -0.52 : 0.52);
    const bodyX = p.x * 0.76 + (isNear ? -0.22 : 0.14);
    const foot = this._proj(bodyX, -0.75, bodyZ, w, h, side);
    const hip = this._proj(bodyX, 0.02, bodyZ, w, h, side);
    const chest = this._proj(bodyX, 0.62, bodyZ, w, h, side);
    const head = this._proj(bodyX, 0.92, bodyZ, w, h, side);
    const hand = this._proj(p.x, p.y, p.z, w, h, side);
    if (!hip || !chest || !head) return;

    const sr = Math.max(9, head[2] * 0.16);
    ctx.save();
    // Grounded contact shadow under avatar
    if (foot) {
      ctx.fillStyle = "rgba(0,0,0,0.42)";
      ctx.beginPath(); ctx.ellipse(foot[0], foot[1], sr * 1.6, sr * 0.5, 0, 0, Math.PI * 2); ctx.fill();
    }
    // Legs
    if (foot) {
      ctx.strokeStyle = "#1e293b"; ctx.lineWidth = Math.max(5, sr * 0.58); ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(hip[0] - sr * 0.5, hip[1]); ctx.lineTo(foot[0] - sr * 0.65, foot[1]); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(hip[0] + sr * 0.5, hip[1]); ctx.lineTo(foot[0] + sr * 0.65, foot[1]); ctx.stroke();
    }
    // Torso / shirt (slight translucency on near player so table never hides behind torso!)
    ctx.globalAlpha = isNear ? 0.90 : 0.98;
    ctx.fillStyle = p.shirtCol;
    ctx.strokeStyle = isNear ? "rgba(255,255,255,0.28)" : "rgba(15,23,42,0.35)";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(chest[0] - sr * 1.25, chest[1] - sr * 0.25, sr * 2.5, Math.max(24, hip[1] - chest[1] + sr * 0.5), sr * 0.65);
    ctx.fill(); ctx.stroke();
    // Paddle arm reaching directly to the paddle!
    if (hand) {
      const shX = chest[0] + (isNear ? sr * 0.95 : -sr * 0.95);
      const shY = chest[1] + sr * 0.2;
      ctx.strokeStyle = p.shirtCol;
      ctx.lineWidth = Math.max(5, sr * 0.48);
      ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(shX, shY); ctx.lineTo(hand[0], hand[1]); ctx.stroke();
      ctx.fillStyle = "#fde68a";
      ctx.beginPath(); ctx.arc(hand[0], hand[1], Math.max(4, sr * 0.32), 0, Math.PI * 2); ctx.fill();
    }
    // Head + hair cap
    ctx.fillStyle = "#f1c27d";
    ctx.beginPath(); ctx.arc(head[0], head[1], sr * 0.92, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = p.hairCol;
    ctx.beginPath(); ctx.arc(head[0], head[1] - sr * 0.10, sr * 0.96, isNear ? 0 : Math.PI, isNear ? Math.PI * 2 : 0); ctx.fill();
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

    // 1. Sleek matte obsidian studio floor & dark arena walls (clean xQc reference vibe!)
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, "#0b0f17");
    bg.addColorStop(0.32, "#171c26");
    bg.addColorStop(0.36, "#2c313b");
    bg.addColorStop(1, "#1e232b");
    ctx.fillStyle = bg;
    ctx.fillRect(-16, -16, vw + 32, h + 32);

    // Glowing crimson court boundary box on the floor
    const courtPts = [
      this._proj(-2.65, -0.74, -3.55, vw, h, side),
      this._proj(2.65, -0.74, -3.55, vw, h, side),
      this._proj(2.65, -0.74, 3.55, vw, h, side),
      this._proj(-2.65, -0.74, 3.55, vw, h, side),
    ];
    this._drawQuad(ctx, courtPts, "rgba(15,19,26,0.45)", "#e11d48", 2.8);

    // Soft overhead studio light pool
    const pool = ctx.createRadialGradient(vw * 0.5, h * 0.50, 12, vw * 0.5, h * 0.50, vw * 0.45);
    pool.addColorStop(0, "rgba(255,255,255,0.12)");
    pool.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = pool;
    ctx.fillRect(0, 0, vw, h);

    // 2. Floor shadow & steel legs under table
    const fsh = [
      this._proj(-HALF_W - 0.12, -0.74, -HALF_L, vw, h, side),
      this._proj(HALF_W + 0.12, -0.74, -HALF_L, vw, h, side),
      this._proj(HALF_W + 0.12, -0.74, HALF_L + 0.12, vw, h, side),
      this._proj(-HALF_W - 0.12, -0.74, HALF_L + 0.12, vw, h, side),
    ];
    this._drawQuad(ctx, fsh, "rgba(0,0,0,0.48)");

    ctx.strokeStyle = "#0f172a"; ctx.lineWidth = 5;
    for (const [lx, lz] of [[-HALF_W + 0.2, HALF_L - 0.25], [HALF_W - 0.2, HALF_L - 0.25], [-HALF_W + 0.2, -HALF_L + 0.25], [HALF_W - 0.2, -HALF_L + 0.25]]) {
      const a = this._proj(lx, -0.06, lz, vw, h, side);
      const b = this._proj(lx, -0.74, lz, vw, h, side);
      if (a && b) { ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
    }

    // 3. Matte charcoal-slate tournament table with crisp glowing RED edges!
    const apron = [
      this._proj(-HALF_W, 0, -HALF_L, vw, h, side),
      this._proj(HALF_W, 0, -HALF_L, vw, h, side),
      this._proj(HALF_W, -0.08, -HALF_L, vw, h, side),
      this._proj(-HALF_W, -0.08, -HALF_L, vw, h, side),
    ];
    this._drawQuad(ctx, apron, "#090d14", "#e11d48", 1.5);

    const c1 = this._proj(-HALF_W, 0, -HALF_L, vw, h, side);
    const c2 = this._proj(HALF_W, 0, -HALF_L, vw, h, side);
    const c3 = this._proj(HALF_W, 0, HALF_L, vw, h, side);
    const c4 = this._proj(-HALF_W, 0, HALF_L, vw, h, side);
    this._drawQuad(ctx, [c1, c2, c3, c4], "#151a24", "#e11d48", 3.2);

    const ml1 = this._proj(0, 0.002, -HALF_L, vw, h, side);
    const ml2 = this._proj(0, 0.002, HALF_L, vw, h, side);
    if (ml1 && ml2) {
      ctx.strokeStyle = "rgba(255,255,255,0.55)"; ctx.lineWidth = 1.6;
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
      ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.ellipse(bp[0], bp[1], bn.r * bp[2], bn.r * bp[2] * 0.42, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }

    // 4. Far Player Avatar & Paddle
    this._drawPlayerAvatar(ctx, opp, vw, h, side, false);
    this._drawPaddleOnly(ctx, opp, vw, h, side, false);

    // 5. Crisp translucent mesh net + white top tape
    const n1 = this._proj(-HALF_W - 0.14, 0, 0, vw, h, side);
    const n2 = this._proj(HALF_W + 0.14, 0, 0, vw, h, side);
    const n3 = this._proj(HALF_W + 0.14, NET_H, 0, vw, h, side);
    const n4 = this._proj(-HALF_W - 0.14, NET_H, 0, vw, h, side);
    this._drawQuad(ctx, [n1, n2, n3, n4], "rgba(248,250,252,0.18)", "#e2e8f0", 1.4);
    if (n1 && n2 && n3 && n4) {
      ctx.strokeStyle = "rgba(255,255,255,0.28)"; ctx.lineWidth = 1;
      for (let k = 1; k < 14; k++) {
        const f = k / 14;
        ctx.beginPath();
        ctx.moveTo(n1[0] + (n2[0] - n1[0]) * f, n1[1] + (n2[1] - n1[1]) * f);
        ctx.lineTo(n4[0] + (n3[0] - n4[0]) * f, n4[1] + (n3[1] - n4[1]) * f);
        ctx.stroke();
      }
      ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(n4[0], n4[1]); ctx.lineTo(n3[0], n3[1]); ctx.stroke();
    }

    // 6. Ball contact shadow on table
    const b = this.ball;
    if (Math.abs(b.x) <= HALF_W + 0.35 && Math.abs(b.z) <= HALF_L + 0.35) {
      const sh = this._proj(b.x, 0.005, b.z, vw, h, side);
      if (sh) {
        const sScale = Math.max(0.35, 1 - Math.max(0, b.y) * 0.65);
        ctx.fillStyle = "rgba(0,0,0,0.55)";
        ctx.beginPath(); ctx.ellipse(sh[0], sh[1], Math.max(4, BALL_R * sh[2] * 1.2 * sScale), Math.max(2, BALL_R * sh[2] * 0.48 * sScale), 0, 0, Math.PI * 2); ctx.fill();
      }
    }

    // 7. Tapered ball trail
    const trailCol = b.shotType === "SMASH!" ? "#fb923c" : b.shotType === "SLICE" ? "#4ade80" : "#e2e8f0";
    for (let i = 1; i < b.trail.length; i++) {
      const a = this._proj(b.trail[i - 1].x, b.trail[i - 1].y, b.trail[i - 1].z, vw, h, side);
      const c = this._proj(b.trail[i].x, b.trail[i].y, b.trail[i].z, vw, h, side);
      if (!a || !c) continue;
      const t = i / b.trail.length;
      ctx.strokeStyle = trailCol;
      ctx.globalAlpha = t * 0.80;
      ctx.lineWidth = Math.max(1.5, BALL_R * c[2] * 1.3 * t);
      ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(c[0], c[1]); ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // 8. Sparks
    for (const sp of this.sparks) {
      const pp = this._proj(sp.x, sp.y, sp.z, vw, h, side);
      if (!pp) continue;
      const al = Math.max(0, sp.life / sp.maxLife);
      ctx.fillStyle = sp.col;
      ctx.globalAlpha = al;
      ctx.beginPath(); ctx.arc(pp[0], pp[1], Math.max(2, pp[2] * 0.024 * al), 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 9. Ball
    const bp = this._proj(b.x, b.y, b.z, vw, h, side);
    if (bp) {
      const br = Math.max(5.5, BALL_R * bp[2]);
      if (b.shotType === "SMASH!") {
        ctx.fillStyle = "rgba(251,146,60,0.40)";
        ctx.beginPath(); ctx.arc(bp[0], bp[1], br * 1.9, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = b.shotType === "SMASH!" ? "#fef08a" : "#ffffff";
      ctx.strokeStyle = "#0f172a"; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(bp[0], bp[1], br, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }

    // 10. Near Player Avatar & Red Paddle (clearly visible at bottom-center, zero clipping!)
    this._drawPlayerAvatar(ctx, me, vw, h, side, true);
    this._drawPaddleOnly(ctx, me, vw, h, side, true);

    // 11. Broadcast Scoreboard
    const aCfg = ASSIST_MODES[this.assistLevel];
    if (split) {
      drawSplitBadge(ctx, 14, 14, me.id, me.color);
      ctx.fillStyle = "rgba(15,23,42,0.84)";
      ctx.strokeStyle = "rgba(255,255,255,0.22)";
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.roundRect(58, 12, Math.min(vw - 74, 240), 26, 8); ctx.fill(); ctx.stroke();
      ctx.font = "800 10.5px ui-monospace, monospace";
      ctx.textAlign = "left";
      ctx.fillStyle = "#f8fafc";
      ctx.fillText(`P1 ${this.p1.score}-${this.p2.score} P2 · R${this.rally} · ${aCfg.label}`, 68, 29);
    } else {
      const bw = Math.min(vw - 380, 520);
      ctx.fillStyle = "rgba(15,23,42,0.88)";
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

    // 12. Timing Sweet-Spot Bar tucked cleanly in bottom-left so it NEVER covers your avatar/paddle!
    if (!split && this.lastTiming) {
      const tw = 190, th = 9, tx = 20, ty = h - 32;
      ctx.save();
      ctx.globalAlpha = Math.max(0.32, Math.min(1, this.lastTiming.timer * 1.4));
      ctx.fillStyle = "rgba(15,23,42,0.86)";
      ctx.strokeStyle = "rgba(255,255,255,0.18)";
      ctx.beginPath(); ctx.roundRect(tx - 10, ty - 20, tw + 20, 36, 9); ctx.fill(); ctx.stroke();
      ctx.font = "800 8.5px ui-monospace, monospace";
      ctx.textAlign = "left"; ctx.fillStyle = "#38bdf8"; ctx.fillText("EARLY", tx, ty - 7);
      ctx.textAlign = "center"; ctx.fillStyle = "#4ade80"; ctx.fillText("PERFECT", tx + tw * 0.5, ty - 7);
      ctx.textAlign = "right"; ctx.fillStyle = "#fb7185"; ctx.fillText("LATE", tx + tw, ty - 7);
      ctx.fillStyle = "#334155";
      ctx.beginPath(); ctx.roundRect(tx, ty, tw, th, 5); ctx.fill();
      ctx.fillStyle = "rgba(74,222,128,0.48)";
      ctx.fillRect(tx + tw * 0.34, ty, tw * 0.32, th);
      const mx = tx + tw * 0.5 - this.lastTiming.offset * (tw * 0.45);
      ctx.fillStyle = this.lastTiming.color;
      ctx.beginPath(); ctx.arc(mx, ty + th * 0.5, 6.5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.restore();
    }

    // 13. Floating Callout Banner
    if (this.eventTimer > 0) {
      ctx.font = "900 18px ui-monospace, monospace";
      ctx.textAlign = "center";
      ctx.fillStyle = this.eventColor;
      ctx.fillText(this.lastEvent, vw * 0.5, h * 0.16);
      if (this.ball.speedKmh > 0 && !split) {
        ctx.font = "700 10px ui-monospace, monospace";
        ctx.fillStyle = "#e2e8f0";
        ctx.fillText(`${this.ball.speedKmh} km/h · TILT ${Math.round(me.tiltDeg)}°`, vw * 0.5, h * 0.16 + 15);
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
      ctx.fillStyle = "#e11d48";
      ctx.fillRect(half - 1.5, 0, 3, h);
      ctx.restore();
    } else {
      this._renderViewport(ctx, "P1", 0, w, h, false);
    }
  }
}

export { PongGame as Pong3D };
