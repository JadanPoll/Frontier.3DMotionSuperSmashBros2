// PongMaster 3D — Motion-Calibrated 3D Table Tennis Disc.
// Features:
//   - True 3D (x, y, z) ball physics with gravity, bounce, net collision & Magnus spin curve
//   - Swept-Z paddle hit detection (fast swings NEVER tunnel through the ball!)
//   - Hand-calibrated pink paddle: position = X/Y, wrist tilt = shot angle & sidespin,
//     vertical speed / FIST = power SMASH, PALM_BACK = floating backspin SLICE
//   - Auto 2P split-screen duel (each player views from their own end with natural controls!)
//   - Grounded contact shadows on the table for effortless depth perception

import { drawSplitBadge } from "../assets.js";

// Standard table-tennis proportions scaled to clean world units (meters-like)
const TABLE_W = 2.6;     // half-width = 1.3
const HALF_W = TABLE_W * 0.5;
const TABLE_L = 4.4;     // z in [-2.2 .. +2.2], net at z = 0
const HALF_L = TABLE_L * 0.5;
const NET_H = 0.22;
const BALL_R = 0.055;
const GRAVITY = 9.8;
const PADDLE_RX = 0.34;  // forgiving arcade-calibrated paddle radius X
const PADDLE_RY = 0.30;  // forgiving arcade-calibrated paddle radius Y

function makePaddle(id, zPos, color) {
  return {
    id,
    x: 0,
    y: 0.36,
    z: zPos,
    prevX: 0,
    prevY: 0.36,
    vx: 0,
    vy: 0,
    tiltDeg: 0,
    color,
    hasHand: false,
    sign: "READY",
    swingFlash: 0,
    score: 0,
  };
}

export class PongGame {
  constructor() {
    this.reset();
  }

  reset() {
    this.twoP = false;
    this.p1 = makePaddle("P1", -HALF_L - 0.16, "#f472b6"); // iconic pink paddle!
    this.p2 = makePaddle("P2", HALF_L + 0.16, "#38bdf8");
    this.ball = {
      x: 0, y: 0.55, z: -1.1,
      vx: 0, vy: 1.0, vz: 3.8,
      spinX: 0, // sidespin (curves X)
      spinY: 0, // topspin (+) dips faster / backspin (-) floats
      lastHitBy: "P1",
      bouncedThisSide: false,
      shotType: "SERVE",
      trail: [],
    };
    this.rally = 0;
    this.maxRally = 0;
    this.smashes = 0;
    this.slices = 0;
    this.drives = 0;
    this.lastEvent = "RALLY!";
    this.eventTimer = 0;
    this.serveTimer = 0.4;
    this.serveSide = "P1";
    this.shake = 0;
    this.hitstop = 0;
    this.bounces = []; // { x, z, r, life, col }
    this.pendingServe = false;
  }

  _serve(side = "P1") {
    this.serveSide = side;
    const dir = side === "P1" ? 1 : -1;
    const p = side === "P1" ? this.p1 : this.p2;
    this.ball.x = Math.max(-0.85, Math.min(0.85, p.x * 0.7));
    this.ball.y = 0.58;
    this.ball.z = dir * -1.45;
    this.ball.vx = (Math.random() - 0.5) * 0.85;
    this.ball.vy = 1.65;
    this.ball.vz = dir * 4.35;
    this.ball.spinX = 0;
    this.ball.spinY = 0.8;
    this.ball.lastHitBy = side;
    this.ball.bouncedThisSide = false;
    this.ball.shotType = "SERVE";
    this.ball.trail = [];
    this.rally = 0;
    this.serveTimer = 0;
    this.lastEvent = `${side} SERVE`;
    this.eventTimer = 0.75;
  }

  _scorePoint(winner, reason = "") {
    if (winner === "P1") this.p1.score++;
    else this.p2.score++;
    this.lastEvent = reason ? `${winner} PT · ${reason}` : `${winner} POINT!`;
    this.eventTimer = 1.15;
    this.serveSide = winner;
    this.serveTimer = 0.78;
    this.ball.trail = [];
    this.rally = 0;
  }

  _updatePaddleFromInput(p, inp, dt, isP2 = false) {
    const clampDt = Math.max(0.004, Math.min(0.05, dt));
    p.prevX = p.x;
    p.prevY = p.y;
    p.hasHand = !!inp.hasHand;
    p.sign = inp.sign || (p.hasHand ? "TRACK" : "READY");

    // Natural view mapping: P1 sees table toward +Z; in 2P P2 sees table toward -Z (flip X)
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

    const alpha = Math.min(1, clampDt * 18);
    p.x += (targetX - p.x) * alpha;
    p.y += (targetY - p.y) * alpha;
    p.vx = (p.x - p.prevX) / clampDt;
    p.vy = (p.y - p.prevY) / clampDt;

    const rawTilt = Number.isFinite(inp.tiltDeg) ? inp.tiltDeg : 0;
    p.tiltDeg += (Math.max(-60, Math.min(60, rawTilt)) - p.tiltDeg) * Math.min(1, clampDt * 14);
    if (p.swingFlash > 0) p.swingFlash = Math.max(0, p.swingFlash - clampDt);
  }

  _updateAI(dt) {
    const p = this.p2;
    p.prevX = p.x;
    p.prevY = p.y;
    const incoming = this.ball.vz > 0;
    const targetX = incoming ? Math.max(-HALF_W + 0.12, Math.min(HALF_W - 0.12, this.ball.x)) : 0;
    const targetY = incoming ? Math.max(0.18, Math.min(0.76, this.ball.y + 0.04)) : 0.38;
    // Fair rally AI speed so players can win points with angle & smashes!
    const follow = incoming ? 6.2 : 3.2;
    p.x += (targetX - p.x) * Math.min(1, dt * follow);
    p.y += (targetY - p.y) * Math.min(1, dt * follow);
    p.vx = (p.x - p.prevX) / Math.max(0.004, dt);
    p.vy = (p.y - p.prevY) / Math.max(0.004, dt);
    p.tiltDeg = (p.vx * -10);
    p.hasHand = false;
    p.sign = "AI";
    if (p.swingFlash > 0) p.swingFlash = Math.max(0, p.swingFlash - dt);
  }

  _applyPaddleHit(p, dirToOpponent, inp = {}, isAI = false) {
    const b = this.ball;
    const tiltRad = (p.tiltDeg * Math.PI) / 180;
    const hitOffX = (b.x - p.x) / PADDLE_RX; // -1..+1 off-center

    // Shot classification from real hand kinematics & pose!
    const isSmash = !isAI && (inp.smash || Math.abs(p.vy) > 2.2 || (Math.hypot(p.vx, p.vy) > 3.1 && b.y > 0.32));
    const isSlice = !isAI && !isSmash && !!inp.slice;

    let speedZ = isSmash ? 7.2 : isSlice ? 4.15 : 5.35;
    if (this.rally > 6 && !isSlice) speedZ += Math.min(1.6, (this.rally - 6) * 0.12);

    // Calibrated paddle angle -> lateral direction & sidespin!
    const angleDir = isAI ? ((Math.random() - 0.5) * 1.1) : (Math.sin(tiltRad) * 2.55 * dirToOpponent + hitOffX * 0.95);
    b.vx = Math.max(-3.6, Math.min(3.6, angleDir + p.vx * 0.35));
    b.vz = dirToOpponent * speedZ;
    // Slight arc calibration so shots reliably clear the net and land on the opponent's table
    if (isSmash) {
      b.vy = b.y > 0.55 ? 0.55 : 1.35;
      b.spinY = 4.2; // heavy topspin dip
      b.shotType = "SMASH!";
      this.smashes++;
      this.shake = 7;
      this.hitstop = 0.045;
    } else if (isSlice) {
      b.vy = 2.65;
      b.spinY = -3.4; // backspin float
      b.shotType = "SLICE";
      this.slices++;
    } else {
      b.vy = Math.max(1.45, 2.25 - (b.y - 0.25) * 1.1);
      b.spinY = 1.6;
      b.shotType = Math.abs(p.tiltDeg) > 18 ? "CURVE" : "DRIVE";
      this.drives++;
    }
    b.spinX = isAI ? 0 : Math.max(-4.5, Math.min(4.5, p.vx * 0.8 + Math.sin(tiltRad) * 2.8));
    b.lastHitBy = p.id;
    b.bouncedThisSide = false;
    p.swingFlash = 0.22;
    this.rally++;
    if (this.rally > this.maxRally) this.maxRally = this.rally;
    this.lastEvent = `${p.id} ${b.shotType}`;
    this.eventTimer = 0.65;
    this.bounces.push({ x: b.x, z: b.z, r: 0.08, life: 0.35, maxLife: 0.35, col: p.color });
  }

  step(p1Input = {}) {
    this.stepTwo(p1Input, {}, false);
  }

  stepTwo(p1Input = {}, p2Input = {}, twoP = true) {
    this.twoP = twoP;
    const dt = Math.min(0.05, Math.max(0.001, p1Input.dt || p2Input.dt || 1 / 60));

    this._updatePaddleFromInput(this.p1, p1Input, dt, false);
    if (twoP) this._updatePaddleFromInput(this.p2, p2Input, dt, true);
    else this._updateAI(dt);

    if (this.shake > 0.2) this.shake *= 0.78;
    else this.shake = 0;
    if (this.eventTimer > 0) this.eventTimer = Math.max(0, this.eventTimer - dt);

    for (let i = this.bounces.length - 1; i >= 0; i--) {
      const bn = this.bounces[i];
      bn.r += dt * 1.4;
      bn.life -= dt;
      if (bn.life <= 0) this.bounces.splice(i, 1);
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

    // Sub-step physics for crisp net & swept-paddle collision (zero tunneling!)
    const steps = 2;
    const subDt = dt / steps;
    const b = this.ball;
    for (let s = 0; s < steps; s++) {
      const prevZ = b.z;
      const prevY = b.y;

      // Gravity + Magnus spin curve
      b.vx += b.spinX * subDt * 0.55;
      b.vy -= (GRAVITY + b.spinY * 0.85) * subDt;
      b.x += b.vx * subDt;
      b.y += b.vy * subDt;
      b.z += b.vz * subDt;

      // Table bounce
      if (prevY >= BALL_R && b.y < BALL_R && Math.abs(b.x) <= HALF_W + 0.04 && Math.abs(b.z) <= HALF_L + 0.04) {
        b.y = BALL_R;
        b.vy = Math.abs(b.vy) * 0.86;
        // Backspin slows slightly, topspin kicks forward
        b.vz *= b.spinY < -1 ? 0.90 : 0.99;
        b.bouncedThisSide = true;
        this.bounces.push({ x: b.x, z: b.z, r: 0.05, life: 0.40, maxLife: 0.40, col: "#ffffff" });
      }

      // Net collision (z crosses 0 while low)
      if ((prevZ < 0 && b.z >= 0) || (prevZ > 0 && b.z <= 0)) {
        if (b.y < NET_H + BALL_R * 0.5 && Math.abs(b.x) <= HALF_W + 0.14) {
          b.vz *= -0.35;
          b.vy = Math.abs(b.vy) * 0.3;
          this.shake = 3;
          this._scorePoint(b.lastHitBy === "P1" ? "P2" : "P1", "NET");
          return;
        }
      }

      // Swept-Z Paddle P1 hit (near side, z = p1.z)
      if (b.vz < 0 && prevZ >= this.p1.z && b.z <= this.p1.z) {
        if (Math.abs(b.x - this.p1.x) <= PADDLE_RX && Math.abs(b.y - this.p1.y) <= PADDLE_RY) {
          b.z = this.p1.z + 0.02;
          this._applyPaddleHit(this.p1, 1, p1Input, false);
          break;
        }
      }
      // Swept-Z Paddle P2/AI hit (far side, z = p2.z)
      if (b.vz > 0 && prevZ <= this.p2.z && b.z >= this.p2.z) {
        const hitRX = twoP ? PADDLE_RX : PADDLE_RX * 1.05;
        const hitRY = twoP ? PADDLE_RY : PADDLE_RY * 1.05;
        if (Math.abs(b.x - this.p2.x) <= hitRX && Math.abs(b.y - this.p2.y) <= hitRY) {
          b.z = this.p2.z - 0.02;
          this._applyPaddleHit(this.p2, -1, p2Input, !twoP);
          break;
        }
      }

      // Out of bounds / miss
      if (b.z < -HALF_L - 0.95) {
        this._scorePoint("P2", "MISS");
        return;
      }
      if (b.z > HALF_L + 0.95) {
        this._scorePoint("P1", "ACE!");
        return;
      }
      if (b.y < -0.55) {
        this._scorePoint(b.lastHitBy === "P1" ? "P2" : "P1", "OUT");
        return;
      }
    }

    b.trail.push({ x: b.x, y: b.y, z: b.z });
    if (b.trail.length > 14) b.trail.shift();
  }

  _proj(wx, wy, wz, w, h, side = "P1") {
    // P1 views from -Z looking toward +Z; P2 views from +Z looking toward -Z
    const s = side === "P2" ? -1 : 1;
    const lx = wx * s;
    const lz = wz * s;
    const camY = 1.68;
    const camZ = -3.85;
    const dz = lz - camZ;
    if (dz < 0.25) return null;
    const dy = wy - camY;
    const pitch = 0.27;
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

  _drawPaddle(ctx, p, w, h, side, isNear) {
    const c = this._proj(p.x, p.y, p.z, w, h, side);
    if (!c) return;
    const [sx, sy, sc] = c;
    const rad = Math.max(10, sc * 0.22);
    const tiltRad = ((side === "P2" ? -p.tiltDeg : p.tiltDeg) * Math.PI) / 180;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(tiltRad);
    // Subtle handle
    ctx.fillStyle = "#92400e";
    ctx.beginPath(); ctx.roundRect(-rad * 0.18, rad * 0.72, rad * 0.36, rad * 0.95, rad * 0.12); ctx.fill();
    // Paddle rubber face (pink for P1, cyan for P2/AI)
    ctx.fillStyle = p.swingFlash > 0 ? "#ffffff" : p.color;
    ctx.strokeStyle = isNear ? "#0f172a" : "rgba(15,23,42,0.55)";
    ctx.lineWidth = isNear ? 2.5 : 1.5;
    ctx.globalAlpha = isNear ? 0.82 : 0.95;
    ctx.beginPath(); ctx.ellipse(0, 0, rad * 1.08, rad * 0.94, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    // Inner highlight rim
    ctx.strokeStyle = "rgba(255,255,255,0.65)";
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.ellipse(0, -rad * 0.06, rad * 0.78, rad * 0.68, 0, 0, Math.PI * 2); ctx.stroke();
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

    // 1. Clean bright studio gym backdrop
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, "#0f172a");
    bg.addColorStop(0.45, "#1e293b");
    bg.addColorStop(0.48, "#0f766e");
    bg.addColorStop(1, "#134e4a");
    ctx.fillStyle = bg;
    ctx.fillRect(-16, -16, vw + 32, h + 32);

    // Overhead studio spotlight cone
    const spot = ctx.createRadialGradient(vw * 0.5, h * 0.42, 20, vw * 0.5, h * 0.42, vw * 0.55);
    spot.addColorStop(0, "rgba(255,255,255,0.16)");
    spot.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = spot;
    ctx.fillRect(0, 0, vw, h);

    // 2. Table legs & under-shadow
    const legTL = this._proj(-HALF_W + 0.15, 0, HALF_L - 0.2, vw, h, side);
    const legBL = this._proj(-HALF_W + 0.15, -0.75, HALF_L - 0.2, vw, h, side);
    const legTR = this._proj(HALF_W - 0.15, 0, HALF_L - 0.2, vw, h, side);
    const legBR = this._proj(HALF_W - 0.15, -0.75, HALF_L - 0.2, vw, h, side);
    ctx.strokeStyle = "#0f172a"; ctx.lineWidth = 6;
    if (legTL && legBL) { ctx.beginPath(); ctx.moveTo(legTL[0], legTL[1]); ctx.lineTo(legBL[0], legBL[1]); ctx.stroke(); }
    if (legTR && legBR) { ctx.beginPath(); ctx.moveTo(legTR[0], legTR[1]); ctx.lineTo(legBR[0], legBR[1]); ctx.stroke(); }

    // 3. Tournament blue ping pong table surface + crisp white lines
    const c1 = this._proj(-HALF_W, 0, -HALF_L, vw, h, side);
    const c2 = this._proj(HALF_W, 0, -HALF_L, vw, h, side);
    const c3 = this._proj(HALF_W, 0, HALF_L, vw, h, side);
    const c4 = this._proj(-HALF_W, 0, HALF_L, vw, h, side);
    this._drawQuad(ctx, [c1, c2, c3, c4], "#1d4ed8", "#ffffff", 3);
    // Center serving line
    const ml1 = this._proj(0, 0.002, -HALF_L, vw, h, side);
    const ml2 = this._proj(0, 0.002, HALF_L, vw, h, side);
    if (ml1 && ml2) {
      ctx.strokeStyle = "rgba(255,255,255,0.85)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(ml1[0], ml1[1]); ctx.lineTo(ml2[0], ml2[1]); ctx.stroke();
    }

    // Bounce rings on table
    for (const bn of this.bounces) {
      const bp = this._proj(bn.x, 0.005, bn.z, vw, h, side);
      if (!bp) continue;
      const al = Math.max(0, bn.life / bn.maxLife);
      ctx.save();
      ctx.strokeStyle = bn.col;
      ctx.globalAlpha = al;
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.ellipse(bp[0], bp[1], bn.r * bp[2], bn.r * bp[2] * 0.42, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }

    // 4. Far paddle behind net
    this._drawPaddle(ctx, opp, vw, h, side, false);

    // 5. Net mesh & white top tape
    const n1 = this._proj(-HALF_W - 0.14, 0, 0, vw, h, side);
    const n2 = this._proj(HALF_W + 0.14, 0, 0, vw, h, side);
    const n3 = this._proj(HALF_W + 0.14, NET_H, 0, vw, h, side);
    const n4 = this._proj(-HALF_W - 0.14, NET_H, 0, vw, h, side);
    this._drawQuad(ctx, [n1, n2, n3, n4], "rgba(248,250,252,0.34)", "#e2e8f0", 1.5);
    if (n3 && n4) {
      ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.moveTo(n4[0], n4[1]); ctx.lineTo(n3[0], n3[1]); ctx.stroke();
    }

    // 6. Ball contact shadow on table (crucial for depth perception!)
    const b = this.ball;
    if (Math.abs(b.x) <= HALF_W + 0.35 && Math.abs(b.z) <= HALF_L + 0.35) {
      const sh = this._proj(b.x, 0.005, b.z, vw, h, side);
      if (sh) {
        const sScale = Math.max(0.35, 1 - Math.max(0, b.y) * 0.65);
        ctx.fillStyle = "rgba(15,23,42,0.45)";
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
      ctx.globalAlpha = t * 0.72;
      ctx.lineWidth = Math.max(1.5, BALL_R * c[2] * 1.2 * t);
      ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(c[0], c[1]); ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // 8. Ball sphere
    const bp = this._proj(b.x, b.y, b.z, vw, h, side);
    if (bp) {
      const br = Math.max(5, BALL_R * bp[2]);
      ctx.fillStyle = b.shotType === "SMASH!" ? "#fef08a" : "#ffffff";
      ctx.strokeStyle = "#0f172a"; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(bp[0], bp[1], br, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }

    // 9. Near (translucent) paddle so player sees BOTH paddle angle and ball!
    this._drawPaddle(ctx, me, vw, h, side, true);

    // 10. Clean Scoreboard HUD
    if (split) {
      drawSplitBadge(ctx, 14, 14, me.id, me.color);
      ctx.fillStyle = "rgba(15,23,42,0.78)";
      ctx.strokeStyle = "rgba(255,255,255,0.22)";
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.roundRect(58, 12, Math.min(vw - 74, 230), 26, 8); ctx.fill(); ctx.stroke();
      ctx.font = "800 11px ui-monospace, monospace";
      ctx.textAlign = "left";
      ctx.fillStyle = "#f8fafc";
      ctx.fillText(`P1 ${this.p1.score} - ${this.p2.score} P2 · RALLY ${this.rally}`, 68, 29);
    } else {
      const bw = Math.min(vw - 380, 500);
      ctx.fillStyle = "rgba(15,23,42,0.82)";
      ctx.strokeStyle = "rgba(255,255,255,0.22)";
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.roundRect(vw * 0.5 - bw * 0.5, 14, bw, 42, 12); ctx.fill(); ctx.stroke();
      ctx.font = "900 13px ui-monospace, monospace";
      ctx.textAlign = "center";
      ctx.fillStyle = "#f8fafc";
      ctx.fillText(`YOU ${this.p1.score}  —  ${this.p2.score} AI   ·   RALLY ${this.rally} (BEST ${this.maxRally})`, vw * 0.5, 32);
      ctx.font = "600 9.5px ui-monospace, monospace";
      ctx.fillStyle = "#94a3b8";
      ctx.fillText("Hand X/Y=Paddle · Tilt=Angle/Spin · Fast/👊=Smash · BACK=Slice · Keys=WASD+Q/E+Space", vw * 0.5, 47);
    }

    if (this.eventTimer > 0) {
      ctx.font = "900 18px ui-monospace, monospace";
      ctx.textAlign = "center";
      ctx.fillStyle = b.shotType === "SMASH!" ? "#fb923c" : "#f8fafc";
      ctx.fillText(this.lastEvent, vw * 0.5, h * 0.22);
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
