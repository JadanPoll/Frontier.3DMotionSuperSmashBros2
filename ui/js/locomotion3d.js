// Light-mode 3rd-person perspective 3D Locomotion Sandbox (zero external deps, 60 FPS on iPad).
// Features:
//   - Sunlit daylight palette & grounded contact shadows
//   - Elevated 3rd-person chase camera looking slightly down at an animated runner
//   - OK_RING wrist-tilt turning with ±14° stability deadzone lockout & visual tilt gauge
//   - Analog wrist move/turn + WASD keyboard fallback

const DEADZONE_DEG = 14;
const FULL_TURN_DEG = 65;

export function okTiltToTurn(tiltDeg, deadzoneDeg = DEADZONE_DEG, fullDeg = FULL_TURN_DEG) {
  const abs = Math.abs(tiltDeg);
  if (abs <= deadzoneDeg) return 0;
  const mag = Math.min(1, (abs - deadzoneDeg) / Math.max(1, fullDeg - deadzoneDeg));
  return Math.sign(tiltDeg) * mag;
}

export class Locomotion3D {
  constructor() {
    this.reset();
  }

  reset() {
    this.x = 0;
    this.y = 0;       // height above floor (>= 0)
    this.z = -8;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.yaw = 0;     // radians, 0 = facing +Z
    this.camYaw = 0;  // smoothly trailing chase camera yaw
    this.speed = 0;
    this.crouching = false;
    this.sprinting = false;
    this.braking = false;
    this.okActive = false;
    this.tiltDeg = 0;
    this.tiltLocked = true;
    this.turnInput = 0;
    this.dashCooldown = 0;
    this.pulseTimer = 0;
    this.score = 0;
    this.activeSign = "READY";
    this.stridePhase = 0;
    this.pulses = [];
    this.dust = [];
    this.beacons = [
      { x: 0,   z: 8,   col: "#0284c7", r: 1.05 },
      { x: 10,  z: 16,  col: "#16a34a", r: 1.05 },
      { x: -11, z: 18,  col: "#9333ea", r: 1.05 },
      { x: 0,   z: 28,  col: "#d97706", r: 1.05 },
      { x: 14,  z: -2,  col: "#e11d48", r: 1.05 },
      { x: -14, z: 0,   col: "#0d9488", r: 1.05 },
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

  _respawnBeacon(b) {
    const a = Math.random() * Math.PI * 2;
    const rad = 8 + Math.random() * 18;
    b.x = Math.cos(a) * rad;
    b.z = 8 + Math.sin(a) * rad;
  }

  step({
    dt = 1 / 60, move = 0, turn = 0, jump = false, sprint = false,
    brake = false, crouch = false, pulse = false, dash = false,
    okActive = false, tiltDeg = 0, hasHand = false, matchedList = [], sign = "READY",
  } = {}) {
    const clampDt = Math.min(0.05, Math.max(0.001, dt));
    this.activeSign = sign;
    this.crouching = crouch;
    this.sprinting = sprint && !brake && !crouch;
    this.braking = brake;
    this.okActive = okActive;
    this.tiltDeg = tiltDeg;
    this.hasHand = hasHand;
    this.rawMove = move;
    this.matchedList = matchedList;
    this.pulseNow = pulse;
    this.dashNow = dash;
    this.jumpNow = jump;

    // Tilt-to-turn works with ANY hand pose (OK_RING, PEACE, neutral) outside ±14° deadzone, except FIST brake!
    let effTurn = turn;
    if (hasHand && !brake) {
      const tiltTurn = okTiltToTurn(tiltDeg);
      this.tiltLocked = tiltTurn === 0;
      if (Math.abs(tiltTurn) > 0) effTurn = tiltTurn;
    } else {
      this.tiltLocked = true;
    }
    this.turnInput = effTurn;

    this.yaw += effTurn * 2.2 * clampDt;
    // Smooth trailing camera yaw
    let dyaw = this.yaw - this.camYaw;
    while (dyaw > Math.PI) dyaw -= Math.PI * 2;
    while (dyaw < -Math.PI) dyaw += Math.PI * 2;
    this.camYaw += dyaw * Math.min(1, clampDt * 7.5);

    const maxSpd = brake ? 0 : (crouch ? 5.4 : (this.sprinting ? 15.8 : 10.2));
    // Natural intent: PEACE (Sprint) actually sprints forward; OK_RING cruises gently while tilt-steering!
    const effMove = brake
      ? 0
      : (Math.abs(move) > 0.05 ? move : (this.sprinting ? 1.0 : (okActive ? 0.68 : 0)));
    this.effMove = effMove;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);

    if (brake) {
      this.vx *= 0.72;
      this.vz *= 0.72;
    } else {
      const accel = 10.5 * clampDt;
      this.vx += (fx * effMove * maxSpd - this.vx) * Math.min(1, accel);
      this.vz += (fz * effMove * maxSpd - this.vz) * Math.min(1, accel);
    }

    if (this.dashCooldown > 0) this.dashCooldown = Math.max(0, this.dashCooldown - clampDt);
    if (dash && this.dashCooldown <= 0) {
      this.vx = fx * 27;
      this.vz = fz * 27;
      this.dashCooldown = 0.65;
      this.pulses.push({ x: this.x, y: 0.9, z: this.z, r: 0.7, maxR: 6.5, col: "#9333ea" });
    }

    const wasAir = this.y > 0.05;
    if (jump && this.y <= 0.04) {
      this.vy = 12.8;
      for (let i = 0; i < 6; i++) {
        this.dust.push({
          x: this.x + (Math.random() - 0.5) * 0.8, y: 0.15, z: this.z + (Math.random() - 0.5) * 0.8,
          vx: (Math.random() - 0.5) * 2.5, vy: 1.5 + Math.random() * 2, vz: (Math.random() - 0.5) * 2.5,
          life: 0.45, maxLife: 0.45, col: "#94a3b8",
        });
      }
    }
    if (this.y > 0 || this.vy > 0) {
      this.vy -= 29 * clampDt;
      this.y += this.vy * clampDt;
      if (this.y <= 0) {
        this.y = 0;
        if (wasAir && this.vy < -5) {
          this.pulses.push({ x: this.x, y: 0.05, z: this.z, r: 0.4, maxR: 3.4, col: "#64748b" });
        }
        this.vy = 0;
      }
    }

    if (this.pulseTimer > 0) this.pulseTimer = Math.max(0, this.pulseTimer - clampDt);
    if (pulse && this.pulseTimer <= 0) {
      this.pulseTimer = 0.28;
      this.pulses.push({ x: this.x + fx * 1.6, y: crouch ? 0.8 : 1.35, z: this.z + fz * 1.6, r: 0.4, maxR: 7.5, col: "#16a34a" });
    }

    this.x = Math.max(-34, Math.min(34, this.x + this.vx * clampDt));
    this.z = Math.max(-24, Math.min(44, this.z + this.vz * clampDt));
    this.speed = Math.hypot(this.vx, this.vz);
    if (this.y <= 0.05 && this.speed > 0.4) {
      this.stridePhase += this.speed * clampDt * 1.65;
    }

    for (const b of this.beacons) {
      const d = Math.hypot(this.x - b.x, this.z - b.z);
      const hitByPulse = this.pulses.some((p) => p.col === "#16a34a" && Math.hypot(p.x - b.x, p.z - b.z) < p.r + 1.2);
      if (d < 2.2 || hitByPulse) {
        this.score++;
        this.pulses.push({ x: b.x, y: 1.2, z: b.z, r: 0.5, maxR: 5.5, col: b.col });
        this._respawnBeacon(b);
      }
    }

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

  _camera() {
    const camDist = this.sprinting ? 11.0 : 9.6;
    const camH = (this.crouching ? 3.2 : 4.2) + this.y * 0.42;
    const cx = this.x - Math.sin(this.camYaw) * camDist;
    const cz = this.z - Math.cos(this.camYaw) * camDist;
    const pitch = 0.24; // positive = look downward so runner sits squarely at ~74% down the frame
    return { cx, cy: camH, cz, yaw: this.camYaw, pitch, fov: this.sprinting ? 440 : 500 };
  }

  _project(wx, wy, wz, w, h, cam) {
    const dx = wx - cam.cx;
    const dy = wy - cam.cy;
    const dz = wz - cam.cz;
    const cs = Math.cos(-cam.yaw), sn = Math.sin(-cam.yaw);
    const rx = dx * cs - dz * sn;
    const rz0 = dx * sn + dz * cs;
    // Rotate camera downward by +pitch (ground/runner move UP into view)
    const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    const ry = dy * cp + rz0 * sp;
    const rz = -dy * sp + rz0 * cp;
    if (rz < 0.4) return null;
    const s = cam.fov / rz;
    return [w * 0.5 + rx * s, h * 0.46 - ry * s, rz, s];
  }

  _drawRunner(ctx, w, h, cam) {
    // 1. Grounded contact shadow pinned to y = 0 (scales down as player jumps higher!)
    const shProj = this._project(this.x, 0.02, this.z, w, h, cam);
    if (shProj) {
      const shScale = Math.max(0.32, 1 - this.y / 6.0);
      ctx.save();
      ctx.fillStyle = "rgba(15, 23, 42, 0.28)";
      ctx.beginPath();
      ctx.ellipse(shProj[0], shProj[1], Math.max(6, shProj[3] * 0.72 * shScale), Math.max(2.5, shProj[3] * 0.26 * shScale), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 2. Articulated 3rd-person runner body projected in 3D
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    const hipY = this.y + (this.crouching ? 0.65 : 1.05);
    const lean = this.sprinting ? 0.34 : (this.crouching ? 0.24 : (this.speed > 0.5 ? 0.14 : 0));
    const headY = hipY + (this.crouching ? 0.85 : 1.18);
    const swing = this.y > 0.08 ? 0.55 : Math.sin(this.stridePhase) * Math.min(1, this.speed / 8) * 0.62;
    const bank = -this.turnInput * 0.22;

    const pt3 = (rightOff, upY, fwdOff) => this._project(
      this.x + rx * rightOff + fx * fwdOff,
      upY,
      this.z + rz * rightOff + fz * fwdOff,
      w, h, cam
    );

    const hip = pt3(0, hipY, 0);
    const chest = pt3(bank, hipY + (this.crouching ? 0.52 : 0.76), lean);
    const head = pt3(bank * 1.2, headY, lean * 1.25);
    const lFoot = this.y > 0.08 ? pt3(-0.28, this.y + 0.32, 0.28) : pt3(-0.26, this.y + Math.max(0, swing) * 0.38, -swing);
    const rFoot = this.y > 0.08 ? pt3(0.28, this.y + 0.08, -0.32) : pt3(0.26, this.y + Math.max(0, -swing) * 0.38, swing);
    const lHand = pt3(-0.48 + bank, chest ? hipY + 0.56 : hipY, lean + swing * 0.8);
    const rHand = pt3(0.48 + bank, chest ? hipY + 0.56 : hipY, lean - swing * 0.8);

    if (!hip || !chest || !head) return;
    const bodyCol = this.crouching ? "#7e22ce" : this.okActive ? "#16a34a" : this.sprinting ? "#0284c7" : "#0f172a";
    const strokeW = Math.max(3, hip[3] * 0.16);

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    // Subtle outer white halo so the runner pops on light grid lines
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

    // Head with crisp rim + headband/scarf trailing behind
    const hr = Math.max(7, head[3] * 0.30);
    ctx.fillStyle = bodyCol;
    ctx.beginPath(); ctx.arc(head[0], head[1], hr, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Flowing scarf ribbon opposite velocity
    const tail = pt3(0, headY - 0.18, -0.55 - this.speed * 0.06);
    if (tail) {
      drawSeg(chest, tail, this.okActive ? "#22c55e" : "#f97316", Math.max(3, strokeW * 0.65));
    }
    ctx.restore();
  }

  _drawTiltGauge(ctx, w, h) {
    if (!this.hasHand && !this.okActive) return;
    const active = this.hasHand && !this.braking;
    const gx = w - 74, gy = 108, rad = 34;
    ctx.save();
    ctx.globalAlpha = active ? 1 : 0.55;
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.strokeStyle = active ? (this.tiltLocked ? "rgba(22,163,74,0.55)" : "rgba(2,132,199,0.65)") : "rgba(15,23,42,0.18)";
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(gx, gy, rad + 10, Math.PI, 0); ctx.lineTo(gx + rad + 10, gy + 18); ctx.lineTo(gx - rad - 10, gy + 18); ctx.closePath();
    ctx.fill(); ctx.stroke();

    // Deadzone stability lock arc (±14° around straight up)
    const up = -Math.PI / 2;
    const dzRad = (DEADZONE_DEG * Math.PI) / 180;
    ctx.strokeStyle = active && this.tiltLocked ? "#16a34a" : "rgba(148,163,184,0.5)";
    ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(gx, gy, rad, up - dzRad, up + dzRad); ctx.stroke();

    // Active tilt needle
    const clamped = Math.max(-75, Math.min(75, this.tiltDeg));
    const na = up + (clamped * Math.PI) / 180;
    ctx.strokeStyle = !active ? "#64748b" : (this.tiltLocked ? "#16a34a" : "#0284c7");
    ctx.lineWidth = 3.5;
    ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx + Math.cos(na) * (rad - 2), gy + Math.sin(na) * (rad - 2)); ctx.stroke();

    ctx.font = "800 9.5px ui-monospace, monospace";
    ctx.textAlign = "center";
    ctx.fillStyle = !active ? "#64748b" : (this.tiltLocked ? "#15803d" : "#0369a1");
    const lbl = !active ? "LOCKED" : (this.tiltLocked ? `LOCK ${Math.round(this.tiltDeg)}°` : `${this.tiltDeg > 0 ? "TURN R" : "TURN L"} ${Math.round(this.tiltDeg)}°`);
    ctx.fillText(lbl, gx, gy + 13);
    ctx.restore();
  }

  _drawIntentPanels(ctx, w, h) {
    const py = h - 72; // clear bottom Safari/extension badges
    // (A) READING: compact left card
    ctx.save();
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.strokeStyle = "rgba(15,23,42,0.18)";
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.roundRect(14, py, 270, 50, 10); ctx.fill(); ctx.stroke();
    ctx.font = "800 9.5px ui-monospace, monospace";
    ctx.textAlign = "left";
    ctx.fillStyle = "#64748b";
    ctx.fillText("A. READ", 24, py + 15);
    ctx.fillStyle = this.hasHand ? "#0f172a" : "#94a3b8";
    const readTxt = this.hasHand ? (this.activeSign || "NEUTRAL") : "NO HAND";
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
    const mv = Math.max(-1, Math.min(1, this.rawMove || 0));
    const fillW = Math.abs(mv) * bw * 0.5;
    ctx.fillStyle = mv > 0.05 ? "#16a34a" : mv < -0.05 ? "#e11d48" : "#64748b";
    ctx.beginPath();
    ctx.roundRect(mv >= 0 ? bx + bw * 0.5 : bx + bw * 0.5 - fillW, by, Math.max(2, fillW), bh, 4);
    ctx.fill();
    ctx.fillStyle = "#475569";
    const tState = !this.hasHand || this.braking ? "OFF" : (this.tiltLocked ? "LOCK" : "TURN");
    ctx.fillText(`TILT ${Math.round(this.tiltDeg || 0)}° · ${tState}`, bx + bw + 10, py + 36);

    // (B) ACTION: compact 2-row chip grid kept well inside right margin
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
    ctx.fillText(`SPD ${this.speed.toFixed(1)} · H ${this.y.toFixed(1)}`, ax + pw - 10, py + 4);

    const chips = [
      ["BRAKE", this.braking, "#e11d48"],
      ["CROUCH", this.crouching, "#7e22ce"],
      ["SPRINT", this.sprinting, "#0284c7"],
      ["CRUISE", this.okActive && !this.braking && !this.sprinting && Math.abs(this.rawMove || 0) <= 0.05, "#16a34a"],
      ["JUMP", this.y > 0.08 || this.jumpNow, "#d97706"],
      ["TURN", Math.abs(this.turnInput || 0) > 0.05, "#0284c7"],
      ["PULSE", this.pulseNow, "#16a34a"],
      ["DASH", this.dashNow, "#9333ea"],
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

  render(ctx, w, h, now = performance.now()) {
    const t = now * 0.001;
    const cam = this._camera();

    // Bright sunlit daylight sky & clean light ground
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, this.crouching ? "#e9d5ff" : "#bae6fd");
    sky.addColorStop(0.42, this.crouching ? "#f5f3ff" : "#f0f9ff");
    sky.addColorStop(0.46, "#e2e8f0");
    sky.addColorStop(1, "#cbd5e1");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // Subtle crisp architectural floor grid
    ctx.save();
    ctx.strokeStyle = this.crouching ? "rgba(126,34,206,0.20)" : "rgba(15,23,42,0.16)";
    ctx.lineWidth = 1.1;
    const step = 4;
    for (let gx = -32; gx <= 32; gx += step) {
      const a = this._project(gx, 0, -24, w, h, cam);
      const b = this._project(gx, 0, 44, w, h, cam);
      if (a && b) { ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
    }
    for (let gz = -24; gz <= 44; gz += step) {
      const a = this._project(-32, 0, gz, w, h, cam);
      const b = this._project(32, 0, gz, w, h, cam);
      if (a && b) { ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
    }
    ctx.restore();

    // Depth-sorted pillars, beacons, and runner!
    const items = [{ kind: "runner", rz: Math.hypot(this.x - cam.cx, this.z - cam.cz) }];
    for (const p of this.pillars) {
      const pr = this._project(p.x, p.h * 0.5, p.z, w, h, cam);
      if (pr) items.push({ kind: "pillar", p, pr, rz: pr[2] });
    }
    for (const b of this.beacons) {
      const bob = Math.sin(t * 3.5 + b.x) * 0.35;
      const pr = this._project(b.x, 1.4 + bob, b.z, w, h, cam);
      if (pr) items.push({ kind: "beacon", b, pr, rz: pr[2] });
    }
    items.sort((a, b) => b.rz - a.rz);

    for (const it of items) {
      if (it.kind === "runner") {
        this._drawRunner(ctx, w, h, cam);
        continue;
      }
      const [sx, sy, rz, s] = it.pr;
      const alpha = Math.max(0.28, Math.min(1, 1 - rz / 68));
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
        const br = Math.max(7, it.b.r * s * 0.72);
        ctx.strokeStyle = it.b.col;
        ctx.lineWidth = Math.max(2.5, br * 0.18);
        ctx.beginPath(); ctx.arc(sx, sy, br, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = it.b.col;
        ctx.globalAlpha = alpha * 0.22;
        ctx.fill();
      }
      ctx.restore();
    }

    // Dust puffs & shockwave rings
    for (const d of this.dust) {
      const pr = this._project(d.x, d.y, d.z, w, h, cam);
      if (!pr) continue;
      const al = Math.max(0, d.life / d.maxLife);
      ctx.save();
      ctx.fillStyle = d.col;
      ctx.globalAlpha = al * 0.65;
      ctx.beginPath(); ctx.arc(pr[0], pr[1], Math.max(2, pr[3] * 0.18 * al), 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    for (const p of this.pulses) {
      const pr = this._project(p.x, p.y, p.z, w, h, cam);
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

    // Compact centered HUD banner fitting cleanly between top-left & top-right corner pills
    ctx.save();
    const bw = Math.min(w - 380, 520);
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.strokeStyle = "rgba(15,23,42,0.18)";
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.roundRect(w * 0.5 - bw * 0.5, 14, bw, 40, 12); ctx.fill(); ctx.stroke();
    ctx.font = "800 11.5px ui-monospace, monospace";
    ctx.textAlign = "center";
    ctx.fillStyle = "#0f172a";
    const modeTag = this.braking ? "BRAKE" : this.crouching ? "CROUCH" : this.sprinting ? "SPRINT" : (this.y > 0.1 ? "AIR" : "RUN");
    ctx.fillText(`${this.activeSign} · ${modeTag} · SPD ${this.speed.toFixed(1)} · ★ ${this.score}`, w * 0.5, 31);
    ctx.font = "600 9.5px ui-monospace, monospace";
    ctx.fillStyle = "#475569";
    ctx.fillText("TILT(±14°)=Turn · 👌=Cruise · ✌️=Sprint · 👆=Jump · 👊=Brake", w * 0.5, 45);
    ctx.restore();

    this._drawTiltGauge(ctx, w, h);
    this._drawIntentPanels(ctx, w, h);
  }
}
