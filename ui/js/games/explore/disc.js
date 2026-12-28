// Pal & Trail Explore — Light-mode 3rd-person 3D Adventure & Creature-Catch Disc.
// Supports seamless 1P full-screen and 2P auto drop-in split-screen when a 2nd hand appears.
// Zero external dependencies, locked 60 FPS on iPad Safari.

import { drawCreatureSprite, drawSplitBadge } from "../assets.js";

const DEADZONE_DEG = 14;
const FULL_TURN_DEG = 65;

export function okTiltToTurn(tiltDeg, deadzoneDeg = DEADZONE_DEG, fullDeg = FULL_TURN_DEG) {
  const abs = Math.abs(tiltDeg);
  if (abs <= deadzoneDeg) return 0;
  const mag = Math.min(1, (abs - deadzoneDeg) / Math.max(1, fullDeg - deadzoneDeg));
  return Math.sign(tiltDeg) * mag;
}

function makeRunner(id, x, z, accentCol, labelCol) {
  return {
    id,
    accentCol,
    labelCol,
    x,
    y: 0,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: 0,
    camYaw: 0,
    speed: 0,
    crouching: false,
    sprinting: false,
    braking: false,
    okActive: false,
    tiltDeg: 0,
    tiltLocked: true,
    turnInput: 0,
    dashCooldown: 0,
    pulseTimer: 0,
    score: 0,
    activeSign: "READY",
    stridePhase: 0,
    hasHand: false,
    rawMove: 0,
    effMove: 0,
    pulseNow: false,
    dashNow: false,
    jumpNow: false,
  };
}

export class ExploreGame {
  constructor() {
    this.reset();
  }

  reset() {
    this.twoP = false;
    this.p1 = makeRunner("P1", 0, -8, "#0284c7", "#0284c7");
    this.p2 = makeRunner("P2", 3.2, -8, "#e11d48", "#e11d48");
    this.pulses = [];
    this.dust = [];
    this.creatures = [
      { x: 0,   z: 8,   kind: 0, col: "#38bdf8", r: 1.05, name: "Sky Puff" },
      { x: 10,  z: 16,  kind: 1, col: "#4ade80", r: 1.05, name: "Leaf Sprout" },
      { x: -11, z: 18,  kind: 2, col: "#fbbf24", r: 1.05, name: "Volt Chick" },
      { x: 0,   z: 28,  kind: 3, col: "#c084fc", r: 1.05, name: "Star Kit" },
      { x: 14,  z: -2,  kind: 0, col: "#38bdf8", r: 1.05, name: "Sky Puff" },
      { x: -14, z: 0,   kind: 1, col: "#4ade80", r: 1.05, name: "Leaf Sprout" },
      { x: 6,   z: -12, kind: 2, col: "#fbbf24", r: 1.05, name: "Volt Chick" },
    ];
    this.pillars = [
      { x: -8,  z: 6,  w: 1.6, h: 4.4 },
      { x: 8,   z: 6,  w: 1.6, h: 4.4 },
      { x: -6,  z: 22, w: 1.8, h: 6.0 },
      { x: 6,   z: 22, w: 1.8, h: 6.0 },
      { x: 18,  z: 12, w: 2.2, h: 6.8 },
      { x: -18, z: 12, w: 2.2, h: 6.8 },
      { x: 0,   z: 36, w: 3.4, h: 5.2 },
    ];
  }

  // Backward-compatible P1 getters for single-player scripts/checks.
  get x() { return this.p1.x; }
  get y() { return this.p1.y; }
  get z() { return this.p1.z; }
  get yaw() { return this.p1.yaw; }
  get camYaw() { return this.p1.camYaw; }
  get speed() { return this.p1.speed; }
  get score() { return this.p1.score; }
  get sprinting() { return this.p1.sprinting; }
  get tiltLocked() { return this.p1.tiltLocked; }

  _respawnCreature(c) {
    const a = Math.random() * Math.PI * 2;
    const rad = 8 + Math.random() * 18;
    c.x = Math.cos(a) * rad;
    c.z = 8 + Math.sin(a) * rad;
    c.kind = (c.kind + 1) % 4;
  }

  _stepRunner(r, inp = {}) {
    const {
      dt = 1 / 60, move = 0, turn = 0, jump = false, sprint = false,
      brake = false, crouch = false, pulse = false, dash = false,
      okActive = false, tiltDeg = 0, hasHand = false, sign = "READY",
    } = inp;
    const clampDt = Math.min(0.05, Math.max(0.001, dt));
    r.activeSign = sign;
    r.crouching = crouch;
    r.sprinting = sprint && !brake && !crouch;
    r.braking = brake;
    r.okActive = okActive;
    r.tiltDeg = tiltDeg;
    r.hasHand = hasHand;
    r.rawMove = move;
    r.pulseNow = pulse;
    r.dashNow = dash;
    r.jumpNow = jump;

    // Tilt-to-turn (±14° lockout) is bound strictly to PEACE (sprint), NOT OK_RING!
    let effTurn = turn;
    if (r.sprinting && hasHand) {
      const tiltTurn = okTiltToTurn(tiltDeg);
      r.tiltLocked = tiltTurn === 0;
      if (Math.abs(tiltTurn) > 0) effTurn = tiltTurn;
    } else {
      r.tiltLocked = true;
    }
    r.turnInput = effTurn;

    r.yaw += effTurn * 2.2 * clampDt;
    let dyaw = r.yaw - r.camYaw;
    while (dyaw > Math.PI) dyaw -= Math.PI * 2;
    while (dyaw < -Math.PI) dyaw += Math.PI * 2;
    r.camYaw += dyaw * Math.min(1, clampDt * 7.5);

    const maxSpd = brake ? 0 : (crouch ? 5.4 : (r.sprinting ? 15.8 : 10.2));
    // PEACE sprints forward (with tilt steering); OK_RING is capture-orb pulse only!
    const effMove = brake ? 0 : (Math.abs(move) > 0.05 ? move : (r.sprinting ? 1.0 : 0));
    r.effMove = effMove;
    const fx = Math.sin(r.yaw), fz = Math.cos(r.yaw);

    if (brake) {
      r.vx *= 0.72;
      r.vz *= 0.72;
    } else {
      const accel = 10.5 * clampDt;
      r.vx += (fx * effMove * maxSpd - r.vx) * Math.min(1, accel);
      r.vz += (fz * effMove * maxSpd - r.vz) * Math.min(1, accel);
    }

    if (r.dashCooldown > 0) r.dashCooldown = Math.max(0, r.dashCooldown - clampDt);
    if (dash && r.dashCooldown <= 0) {
      r.vx = fx * 27;
      r.vz = fz * 27;
      r.dashCooldown = 0.65;
      this.pulses.push({ x: r.x, y: 0.9, z: r.z, r: 0.7, maxR: 6.5, col: "#9333ea", owner: r.id });
    }

    const wasAir = r.y > 0.05;
    if (jump && r.y <= 0.04) {
      r.vy = 12.8;
      for (let i = 0; i < 6; i++) {
        this.dust.push({
          x: r.x + (Math.random() - 0.5) * 0.8, y: 0.15, z: r.z + (Math.random() - 0.5) * 0.8,
          vx: (Math.random() - 0.5) * 2.5, vy: 1.5 + Math.random() * 2, vz: (Math.random() - 0.5) * 2.5,
          life: 0.45, maxLife: 0.45, col: "#94a3b8",
        });
      }
    }
    if (r.y > 0 || r.vy > 0) {
      r.vy -= 29 * clampDt;
      r.y += r.vy * clampDt;
      if (r.y <= 0) {
        r.y = 0;
        if (wasAir && r.vy < -5) {
          this.pulses.push({ x: r.x, y: 0.05, z: r.z, r: 0.4, maxR: 3.4, col: "#64748b", owner: r.id });
        }
        r.vy = 0;
      }
    }

    if (r.pulseTimer > 0) r.pulseTimer = Math.max(0, r.pulseTimer - clampDt);
    if (pulse && r.pulseTimer <= 0) {
      r.pulseTimer = 0.28;
      this.pulses.push({ x: r.x + fx * 1.6, y: crouch ? 0.8 : 1.35, z: r.z + fz * 1.6, r: 0.4, maxR: 7.5, col: "#16a34a", owner: r.id });
    }

    r.x = Math.max(-34, Math.min(34, r.x + r.vx * clampDt));
    r.z = Math.max(-24, Math.min(44, r.z + r.vz * clampDt));
    r.speed = Math.hypot(r.vx, r.vz);
    if (r.y <= 0.05 && r.speed > 0.4) {
      r.stridePhase += r.speed * clampDt * 1.65;
    }

    for (const c of this.creatures) {
      const d = Math.hypot(r.x - c.x, r.z - c.z);
      const hitByOrb = this.pulses.some(
        (p) => p.col === "#16a34a" && p.owner === r.id && Math.hypot(p.x - c.x, p.z - c.z) < p.r + 1.35
      );
      if (d < 2.2 || hitByOrb) {
        r.score++;
        this.pulses.push({ x: c.x, y: 1.2, z: c.z, r: 0.5, maxR: 5.5, col: c.col, owner: r.id });
        this._respawnCreature(c);
      }
    }
  }

  _tickFx(dt) {
    const clampDt = Math.min(0.05, Math.max(0.001, dt));
    for (let i = this.pulses.length - 1; i >= 0; i--) {
      const p = this.pulses[i];
      p.r += 15 * clampDt;
      if (p.r >= p.maxR) this.pulses.splice(i, 1);
    }
    for (let i = this.dust.length - 1; i >= 0; i--) {
      const d = this.dust[i];
      d.x += d.vx * clampDt; d.y += d.vy * clampDt; d.z += d.vz * clampDt;
      d.life -= clampDt;
      if (d.life <= 0) this.dust.splice(i, 1);
    }
  }

  step(p1Input = {}) {
    this.twoP = false;
    this._stepRunner(this.p1, p1Input);
    this._tickFx(p1Input.dt || 1 / 60);
  }

  stepTwo(p1Input = {}, p2Input = {}, twoP = true) {
    this.twoP = twoP;
    this._stepRunner(this.p1, p1Input);
    if (twoP) this._stepRunner(this.p2, p2Input);
    this._tickFx(p1Input.dt || p2Input.dt || 1 / 60);
  }

  _cameraFor(r, fovScale = 1) {
    const camDist = r.sprinting ? 11.0 : 9.6;
    const camH = (r.crouching ? 3.2 : 4.2) + r.y * 0.42;
    const cx = r.x - Math.sin(r.camYaw) * camDist;
    const cz = r.z - Math.cos(r.camYaw) * camDist;
    const pitch = 0.24; // positive = look downward so runner sits squarely in lower third
    return { cx, cy: camH, cz, yaw: r.camYaw, pitch, fov: (r.sprinting ? 440 : 500) * fovScale };
  }

  _project(wx, wy, wz, w, h, cam) {
    const dx = wx - cam.cx;
    const dy = wy - cam.cy;
    const dz = wz - cam.cz;
    // Rotate world into camera space by -yaw: forward (sin(yaw), cos(yaw)) maps to (0, +1)
    const cs = Math.cos(cam.yaw), sn = Math.sin(cam.yaw);
    const rx = dx * cs - dz * sn;
    const rz0 = dx * sn + dz * cs;
    const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    const ry = dy * cp + rz0 * sp;
    const rz = -dy * sp + rz0 * cp;
    if (rz < 0.4) return null;
    const s = cam.fov / rz;
    return [w * 0.5 + rx * s, h * 0.46 - ry * s, rz, s];
  }

  _drawRunner(ctx, r, w, h, cam) {
    const shProj = this._project(r.x, 0.02, r.z, w, h, cam);
    if (shProj) {
      const shScale = Math.max(0.32, 1 - r.y / 6.0);
      ctx.save();
      ctx.fillStyle = "rgba(15, 23, 42, 0.28)";
      ctx.beginPath();
      ctx.ellipse(shProj[0], shProj[1], Math.max(6, shProj[3] * 0.72 * shScale), Math.max(2.5, shProj[3] * 0.26 * shScale), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    const fx = Math.sin(r.yaw), fz = Math.cos(r.yaw);
    const rx = Math.cos(r.yaw), rz = -Math.sin(r.yaw);
    const hipY = r.y + (r.crouching ? 0.65 : 1.05);
    const lean = r.sprinting ? 0.34 : (r.crouching ? 0.24 : (r.speed > 0.5 ? 0.14 : 0));
    const headY = hipY + (r.crouching ? 0.85 : 1.18);
    const swing = r.y > 0.08 ? 0.55 : Math.sin(r.stridePhase) * Math.min(1, r.speed / 8) * 0.62;
    const bank = 0; // humans turn around yaw naturally instead of banking sideways

    const pt3 = (rightOff, upY, fwdOff) => this._project(
      r.x + rx * rightOff + fx * fwdOff,
      upY,
      r.z + rz * rightOff + fz * fwdOff,
      w, h, cam
    );

    const hip = pt3(0, hipY, 0);
    const chest = pt3(bank, hipY + (r.crouching ? 0.52 : 0.76), lean);
    const head = pt3(bank * 1.2, headY, lean * 1.25);
    const lFoot = r.y > 0.08 ? pt3(-0.28, r.y + 0.32, 0.28) : pt3(-0.26, r.y + Math.max(0, swing) * 0.38, -swing);
    const rFoot = r.y > 0.08 ? pt3(0.28, r.y + 0.08, -0.32) : pt3(0.26, r.y + Math.max(0, -swing) * 0.38, swing);
    const lHand = pt3(-0.48 + bank, chest ? hipY + 0.56 : hipY, lean + swing * 0.8);
    const rHand = pt3(0.48 + bank, chest ? hipY + 0.56 : hipY, lean - swing * 0.8);

    if (!hip || !chest || !head) return;
    const bodyCol = r.crouching ? "#7e22ce" : r.okActive ? "#16a34a" : r.sprinting ? r.accentCol : (r.id === "P2" ? "#9f1239" : "#0f172a");
    const strokeW = Math.max(3, hip[3] * 0.16);

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const drawSeg = (a, b, col, lw) => {
      if (!a || !b) return;
      ctx.strokeStyle = col;
      ctx.lineWidth = lw;
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    };
    drawSeg(hip, lFoot, bodyCol, strokeW * 0.9);
    drawSeg(hip, rFoot, bodyCol, strokeW * 0.9);
    drawSeg(hip, chest, bodyCol, strokeW * 1.25);
    drawSeg(chest, lHand, bodyCol, strokeW * 0.8);
    drawSeg(chest, rHand, bodyCol, strokeW * 0.8);

    const hr = Math.max(7, head[3] * 0.30);
    ctx.fillStyle = bodyCol;
    ctx.beginPath(); ctx.arc(head[0], head[1], hr, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2;
    ctx.stroke();

    const tail = pt3(0, headY - 0.18, -0.55 - r.speed * 0.06);
    if (tail) {
      drawSeg(chest, tail, r.okActive ? "#22c55e" : (r.id === "P2" ? "#fb7185" : "#f97316"), Math.max(3, strokeW * 0.65));
    }
    ctx.restore();
  }

  _drawTiltGauge(ctx, r, w) {
    if (!r.hasHand) return;
    const active = r.hasHand && r.sprinting;
    const gx = w - 62, gy = 104, rad = 28;
    ctx.save();
    ctx.globalAlpha = active ? 1 : 0.52;
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.strokeStyle = active ? (r.tiltLocked ? "rgba(22,163,74,0.55)" : "rgba(2,132,199,0.65)") : "rgba(15,23,42,0.18)";
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(gx, gy, rad + 9, Math.PI, 0); ctx.lineTo(gx + rad + 9, gy + 16); ctx.lineTo(gx - rad - 9, gy + 16); ctx.closePath();
    ctx.fill(); ctx.stroke();

    const up = -Math.PI / 2;
    const dzRad = (DEADZONE_DEG * Math.PI) / 180;
    ctx.strokeStyle = active && r.tiltLocked ? "#16a34a" : "rgba(148,163,184,0.5)";
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(gx, gy, rad, up - dzRad, up + dzRad); ctx.stroke();

    const clamped = Math.max(-75, Math.min(75, r.tiltDeg));
    const na = up + (clamped * Math.PI) / 180;
    ctx.strokeStyle = !active ? "#64748b" : (r.tiltLocked ? "#16a34a" : r.accentCol);
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx + Math.cos(na) * (rad - 2), gy + Math.sin(na) * (rad - 2)); ctx.stroke();

    ctx.font = "800 8.5px ui-monospace, monospace";
    ctx.textAlign = "center";
    ctx.fillStyle = !active ? "#64748b" : (r.tiltLocked ? "#15803d" : "#0369a1");
    const lbl = !active ? "✌️ STEER" : (r.tiltLocked ? `LOCK ${Math.round(r.tiltDeg)}°` : `${r.tiltDeg > 0 ? "R" : "L"} ${Math.round(r.tiltDeg)}°`);
    ctx.fillText(lbl, gx, gy + 12);
    ctx.restore();
  }

  _drawIntentPanels(ctx, r, w, h, compact = false) {
    const py = h - 72;
    ctx.save();
    if (compact) {
      // Compact split-screen bottom bar
      const bw = Math.max(160, w - 24);
      ctx.fillStyle = "rgba(255,255,255,0.92)";
      ctx.strokeStyle = "rgba(15,23,42,0.18)";
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.roundRect(12, h - 46, bw, 34, 8); ctx.fill(); ctx.stroke();
      ctx.font = "800 10px ui-monospace, monospace";
      ctx.textAlign = "left";
      ctx.fillStyle = r.hasHand ? "#0f172a" : "#94a3b8";
      const readTxt = r.hasHand ? (r.activeSign || "NEUTRAL") : "NO HAND";
      ctx.fillText(`${r.id}: ${readTxt.slice(0, 16)}`, 22, h - 25);
      ctx.textAlign = "right";
      ctx.fillStyle = r.accentCol;
      ctx.fillText(`SPD ${r.speed.toFixed(1)} · TILT ${Math.round(r.tiltDeg)}° · ★${r.score}`, w - 22, h - 25);
      ctx.restore();
      return;
    }

    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.strokeStyle = "rgba(15,23,42,0.18)";
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.roundRect(14, py, 270, 50, 10); ctx.fill(); ctx.stroke();
    ctx.font = "800 9.5px ui-monospace, monospace";
    ctx.textAlign = "left";
    ctx.fillStyle = "#64748b";
    ctx.fillText("A. READ", 24, py + 15);
    ctx.fillStyle = r.hasHand ? "#0f172a" : "#94a3b8";
    const readTxt = r.hasHand ? (r.activeSign || "NEUTRAL") : "NO HAND";
    ctx.font = "800 11px ui-monospace, monospace";
    ctx.fillText(readTxt.slice(0, 22), 78, py + 15);

    ctx.font = "700 9px ui-monospace, monospace";
    ctx.fillStyle = "#475569";
    ctx.fillText("Y", 24, py + 36);
    const bx = 36, bw = 96, bh = 8, by = py + 29;
    ctx.fillStyle = "#e2e8f0";
    ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 4); ctx.fill();
    ctx.fillStyle = "#94a3b8";
    ctx.fillRect(bx + bw * 0.5 - 1, by - 2, 2, bh + 4);
    const mv = Math.max(-1, Math.min(1, r.rawMove || 0));
    const fillW = Math.abs(mv) * bw * 0.5;
    ctx.fillStyle = mv > 0.05 ? "#16a34a" : mv < -0.05 ? "#e11d48" : "#64748b";
    ctx.beginPath();
    ctx.roundRect(mv >= 0 ? bx + bw * 0.5 : bx + bw * 0.5 - fillW, by, Math.max(2, fillW), bh, 4);
    ctx.fill();
    ctx.fillStyle = "#475569";
    const tState = !r.sprinting ? "IDLE" : (r.tiltLocked ? "LOCK" : "TURN");
    ctx.fillText(`TILT ${Math.round(r.tiltDeg || 0)}° · ${tState}`, bx + bw + 10, py + 36);

    const pw = 248;
    const ax = w - pw - 52;
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.strokeStyle = "rgba(15,23,42,0.18)";
    ctx.beginPath(); ctx.roundRect(ax, py - 10, pw, 60, 10); ctx.fill(); ctx.stroke();
    ctx.font = "800 9.5px ui-monospace, monospace";
    ctx.fillStyle = "#64748b";
    ctx.fillText("B. ACTION", ax + 10, py + 4);
    ctx.fillStyle = "#0f172a";
    ctx.textAlign = "right";
    ctx.fillText(`SPD ${r.speed.toFixed(1)} · H ${r.y.toFixed(1)}`, ax + pw - 10, py + 4);

    const chips = [
      ["BRAKE", r.braking, "#e11d48"],
      ["CROUCH", r.crouching, "#7e22ce"],
      ["SPRINT", r.sprinting, "#0284c7"],
      ["TURN", Math.abs(r.turnInput || 0) > 0.05, "#0284c7"],
      ["JUMP", r.y > 0.08 || r.jumpNow, "#d97706"],
      ["ORB", r.pulseNow, "#16a34a"],
      ["DASH", r.dashNow, "#9333ea"],
      ["LOCK", r.sprinting && r.tiltLocked, "#16a34a"],
    ];
    ctx.font = "800 9px ui-monospace, monospace";
    ctx.textAlign = "center";
    const cw = 54;
    for (let i = 0; i < chips.length; i++) {
      const [label, on, col] = chips[i];
      const colIdx = i % 4, rowIdx = Math.floor(i / 4);
      const cx = ax + 10 + colIdx * (cw + 4);
      const cy = py + 11 + rowIdx * 18;
      ctx.fillStyle = on ? col : "#e2e8f0";
      ctx.beginPath(); ctx.roundRect(cx, cy, cw, 15, 5); ctx.fill();
      ctx.fillStyle = on ? "#ffffff" : "#64748b";
      ctx.fillText(label, cx + cw * 0.5, cy + 10.5);
    }
    ctx.restore();
  }

  _renderViewport(ctx, r, vx, vw, h, now, split) {
    const t = now * 0.001;
    const cam = this._cameraFor(r, split ? 0.72 : 1.0);

    ctx.save();
    ctx.beginPath();
    ctx.rect(vx, 0, vw, h);
    ctx.clip();
    ctx.translate(vx, 0);

    // Bright sunlit sky & crisp light meadow-grid floor
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, r.crouching ? "#e9d5ff" : "#7dd3fc");
    sky.addColorStop(0.42, r.crouching ? "#f5f3ff" : "#f0f9ff");
    sky.addColorStop(0.46, "#dcfce7");
    sky.addColorStop(1, "#bbf7d0");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, vw, h);

    ctx.strokeStyle = r.crouching ? "rgba(126,34,206,0.20)" : "rgba(15,23,42,0.12)";
    ctx.lineWidth = 1.1;
    const step = 4;
    for (let gx = -32; gx <= 32; gx += step) {
      const a = this._project(gx, 0, -24, vw, h, cam);
      const b = this._project(gx, 0, 44, vw, h, cam);
      if (a && b) { ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
    }
    for (let gz = -24; gz <= 44; gz += step) {
      const a = this._project(-32, 0, gz, vw, h, cam);
      const b = this._project(32, 0, gz, vw, h, cam);
      if (a && b) { ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
    }

    // Depth-sorted pillars, Pal creatures, self runner, and other player in 2P!
    const items = [{ kind: "runner", runner: r, rz: Math.hypot(r.x - cam.cx, r.z - cam.cz) }];
    if (this.twoP) {
      const other = r.id === "P1" ? this.p2 : this.p1;
      const opr = this._project(other.x, 1.0, other.z, vw, h, cam);
      if (opr) items.push({ kind: "runner", runner: other, rz: opr[2] });
    }
    for (const p of this.pillars) {
      const pr = this._project(p.x, p.h * 0.5, p.z, vw, h, cam);
      if (pr) items.push({ kind: "pillar", p, pr, rz: pr[2] });
    }
    for (const c of this.creatures) {
      const bob = Math.sin(t * 3.5 + c.x) * 0.28;
      const pr = this._project(c.x, 1.15 + bob, c.z, vw, h, cam);
      if (pr) items.push({ kind: "creature", c, pr, rz: pr[2], bob });
    }
    items.sort((a, b) => b.rz - a.rz);

    for (const it of items) {
      if (it.kind === "runner") {
        this._drawRunner(ctx, it.runner, vw, h, cam);
        continue;
      }
      const [sx, sy, rz, s] = it.pr;
      const alpha = Math.max(0.32, Math.min(1, 1 - rz / 68));
      ctx.save();
      ctx.globalAlpha = alpha;
      if (it.kind === "pillar") {
        const pw = it.p.w * s;
        const ph = it.p.h * s;
        ctx.fillStyle = "rgba(15,23,42,0.14)";
        ctx.beginPath();
        ctx.ellipse(sx + pw * 0.16, sy + ph * 0.5, pw * 0.65, Math.max(4, pw * 0.18), 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#f8fafc";
        ctx.strokeStyle = "#64748b";
        ctx.lineWidth = 1.6;
        ctx.fillRect(sx - pw * 0.5, sy - ph * 0.5, pw, ph);
        ctx.strokeRect(sx - pw * 0.5, sy - ph * 0.5, pw, ph);
        ctx.fillStyle = "#e2e8f0";
        ctx.fillRect(sx - pw * 0.5, sy - ph * 0.5, pw * 0.25, ph);
      } else {
        const br = Math.max(9, it.c.r * s * 0.68);
        const sh = this._project(it.c.x, 0.02, it.c.z, vw, h, cam);
        if (sh) {
          ctx.fillStyle = "rgba(15,23,42,0.22)";
          ctx.beginPath(); ctx.ellipse(sh[0], sh[1], br * 0.72, Math.max(3, br * 0.25), 0, 0, Math.PI * 2); ctx.fill();
        }
        drawCreatureSprite(ctx, sx, sy, br, it.c.kind, 0);
      }
      ctx.restore();
    }

    for (const d of this.dust) {
      const pr = this._project(d.x, d.y, d.z, vw, h, cam);
      if (!pr) continue;
      const al = Math.max(0, d.life / d.maxLife);
      ctx.save();
      ctx.fillStyle = d.col;
      ctx.globalAlpha = al * 0.65;
      ctx.beginPath(); ctx.arc(pr[0], pr[1], Math.max(2, pr[3] * 0.18 * al), 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    for (const p of this.pulses) {
      const pr = this._project(p.x, p.y, p.z, vw, h, cam);
      if (!pr) continue;
      const [sx, sy, , s] = pr;
      const al = Math.max(0, 1 - p.r / p.maxR);
      ctx.save();
      ctx.strokeStyle = p.col;
      ctx.globalAlpha = al;
      ctx.lineWidth = Math.max(1.5, 5 * al);
      ctx.beginPath(); ctx.arc(sx, sy, p.r * s * 0.36, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }

    if (split) {
      drawSplitBadge(ctx, 14, 14, r.id, r.labelCol);
      this._drawTiltGauge(ctx, r, vw);
      this._drawIntentPanels(ctx, r, vw, h, true);
    } else {
      const bw = Math.min(vw - 380, 520);
      ctx.fillStyle = "rgba(255,255,255,0.92)";
      ctx.strokeStyle = "rgba(15,23,42,0.18)";
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.roundRect(vw * 0.5 - bw * 0.5, 14, bw, 40, 12); ctx.fill(); ctx.stroke();
      ctx.font = "800 11.5px ui-monospace, monospace";
      ctx.textAlign = "center";
      ctx.fillStyle = "#0f172a";
      const modeTag = r.braking ? "BRAKE" : r.crouching ? "CROUCH" : r.sprinting ? "SPRINT" : (r.y > 0.1 ? "AIR" : "RUN");
      ctx.fillText(`${r.activeSign} · ${modeTag} · SPD ${r.speed.toFixed(1)} · PALS ${r.score}`, vw * 0.5, 31);
      ctx.font = "600 9.5px ui-monospace, monospace";
      ctx.fillStyle = "#475569";
      ctx.fillText("✌️+TILT(±14°)=Sprint & Turn · 👌=Capture Orb · 👆=Jump · 👊=Brake", vw * 0.5, 45);
      this._drawTiltGauge(ctx, r, vw);
      this._drawIntentPanels(ctx, r, vw, h, false);
    }
    ctx.restore();
  }

  render(ctx, w, h, now = performance.now(), twoP = this.twoP) {
    if (twoP) {
      const half = Math.floor(w * 0.5);
      this._renderViewport(ctx, this.p1, 0, half, h, now, true);
      this._renderViewport(ctx, this.p2, half, w - half, h, now, true);
      ctx.save();
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(half - 2, 0, 4, h);
      ctx.restore();
    } else {
      this._renderViewport(ctx, this.p1, 0, w, h, now, false);
    }
  }
}

export { ExploreGame as Locomotion3D };
