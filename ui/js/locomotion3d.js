// Pure Canvas 2D perspective-projected 3D Locomotion Sandbox.
// Driven by the proven zero-flicker 1-hand gesture profile + analog wrist joystick (and WASD keyboard fallback).

export class Locomotion3D {
  constructor() {
    this.reset();
  }

  reset() {
    this.x = 0;
    this.y = 0;      // elevation above floor (>= 0)
    this.z = -8;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.yaw = 0;    // radians, 0 = facing +Z
    this.speed = 0;
    this.crouching = false;
    this.sprinting = false;
    this.braking = false;
    this.dashCooldown = 0;
    this.pulseTimer = 0;
    this.score = 0;
    this.activeSign = "READY";
    this.pulses = [];
    this.beacons = [
      { x: 0,    z: 8,   col: "#38bdf8", r: 1.1 },
      { x: 10,   z: 16,  col: "#4ade80", r: 1.1 },
      { x: -11,  z: 18,  col: "#c084fc", r: 1.1 },
      { x: 0,    z: 28,  col: "#fbbf24", r: 1.1 },
      { x: 14,   z: -2,  col: "#fb7185", r: 1.1 },
      { x: -14,  z: 0,   col: "#2dd4bf", r: 1.1 },
    ];
    this.pillars = [
      { x: -8, z: 6,  w: 1.4, h: 4.2 },
      { x: 8,  z: 6,  w: 1.4, h: 4.2 },
      { x: -6, z: 22, w: 1.6, h: 5.8 },
      { x: 6,  z: 22, w: 1.6, h: 5.8 },
      { x: 18, z: 12, w: 2.0, h: 6.5 },
      { x: -18, z: 12, w: 2.0, h: 6.5 },
    ];
  }

  _respawnBeacon(b) {
    const a = Math.random() * Math.PI * 2;
    const rad = 8 + Math.random() * 18;
    b.x = Math.cos(a) * rad;
    b.z = 8 + Math.sin(a) * rad;
  }

  step({ dt = 1 / 60, move = 0, turn = 0, jump = false, sprint = false, brake = false, crouch = false, pulse = false, dash = false, sign = "READY" } = {}) {
    const clampDt = Math.min(0.05, Math.max(0.001, dt));
    this.activeSign = sign;
    this.crouching = crouch;
    this.sprinting = sprint && !brake && !crouch;
    this.braking = brake;

    this.yaw += turn * 2.4 * clampDt;
    const maxSpd = brake ? 0 : (crouch ? 5.2 : (this.sprinting ? 15.5 : 9.8));
    const targetSpd = move * maxSpd;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);

    if (brake) {
      this.vx *= 0.72;
      this.vz *= 0.72;
    } else {
      const accel = 10.5 * clampDt;
      this.vx += (fx * targetSpd - this.vx) * Math.min(1, accel);
      this.vz += (fz * targetSpd - this.vz) * Math.min(1, accel);
    }

    if (this.dashCooldown > 0) this.dashCooldown = Math.max(0, this.dashCooldown - clampDt);
    if (dash && this.dashCooldown <= 0) {
      this.vx = fx * 28;
      this.vz = fz * 28;
      this.dashCooldown = 0.65;
      this.pulses.push({ x: this.x, y: 0.6, z: this.z, r: 0.8, maxR: 6.5, col: "#c084fc" });
    }

    if (jump && this.y <= 0.02) {
      this.vy = 11.5;
    }
    if (this.y > 0 || this.vy > 0) {
      this.vy -= 28 * clampDt;
      this.y += this.vy * clampDt;
      if (this.y < 0) { this.y = 0; this.vy = 0; }
    }

    if (this.pulseTimer > 0) this.pulseTimer = Math.max(0, this.pulseTimer - clampDt);
    if (pulse && this.pulseTimer <= 0) {
      this.pulseTimer = 0.24;
      this.pulses.push({ x: this.x + fx * 1.8, y: crouch ? 0.9 : 1.5, z: this.z + fz * 1.8, r: 0.4, maxR: 8.5, col: "#4ade80" });
    }

    this.x = Math.max(-34, Math.min(34, this.x + this.vx * clampDt));
    this.z = Math.max(-24, Math.min(44, this.z + this.vz * clampDt));
    this.speed = Math.hypot(this.vx, this.vz);

    // Collect beacons via proximity OR OK_RING pulse wave!
    for (const b of this.beacons) {
      const d = Math.hypot(this.x - b.x, this.z - b.z);
      const hitByPulse = this.pulses.some((p) => Math.hypot(p.x - b.x, p.z - b.z) < p.r + 1.2);
      if (d < 2.2 || hitByPulse) {
        this.score++;
        this.pulses.push({ x: b.x, y: 1.4, z: b.z, r: 0.5, maxR: 5.5, col: b.col });
        this._respawnBeacon(b);
      }
    }

    for (let i = this.pulses.length - 1; i >= 0; i--) {
      const p = this.pulses[i];
      p.r += 16 * clampDt;
      if (p.r >= p.maxR) this.pulses.splice(i, 1);
    }
  }

  _project(wx, wy, wz, w, h, eyeY, fov) {
    const dx = wx - this.x;
    const dy = wy - eyeY;
    const dz = wz - this.z;
    const cs = Math.cos(-this.yaw), sn = Math.sin(-this.yaw);
    const rx = dx * cs - dz * sn;
    const rz = dx * sn + dz * cs;
    if (rz < 0.35) return null;
    const s = fov / rz;
    return [w * 0.5 + rx * s, h * 0.52 - dy * s, rz, s];
  }

  render(ctx, w, h, now = performance.now()) {
    const t = now * 0.001;
    const eyeY = (this.crouching ? 1.15 : 2.35) + this.y;
    const fov = this.sprinting ? 410 : 470;

    // Sky & horizon gradient
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, this.crouching ? "#1e1033" : "#0b1426");
    sky.addColorStop(0.52, "#13233d");
    sky.addColorStop(0.54, "#07101f");
    sky.addColorStop(1, "#040812");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // 3D floor grid
    ctx.save();
    ctx.strokeStyle = this.crouching ? "rgba(192,132,252,0.22)" : "rgba(56,189,248,0.20)";
    ctx.lineWidth = 1.2;
    const step = 4;
    for (let gx = -32; gx <= 32; gx += step) {
      const a = this._project(gx, 0, -24, w, h, eyeY, fov);
      const b = this._project(gx, 0, 44, w, h, eyeY, fov);
      if (a && b) {
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      }
    }
    for (let gz = -24; gz <= 44; gz += step) {
      const a = this._project(-32, 0, gz, w, h, eyeY, fov);
      const b = this._project(32, 0, gz, w, h, eyeY, fov);
      if (a && b) {
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      }
    }
    ctx.restore();

    // Depth-sorted pillars & beacons
    const items = [];
    for (const p of this.pillars) {
      const pr = this._project(p.x, p.h * 0.5, p.z, w, h, eyeY, fov);
      if (pr) items.push({ kind: "pillar", p, pr });
    }
    for (const b of this.beacons) {
      const bob = Math.sin(t * 3.5 + b.x) * 0.35;
      const pr = this._project(b.x, 1.5 + bob, b.z, w, h, eyeY, fov);
      if (pr) items.push({ kind: "beacon", b, pr });
    }
    items.sort((a, b) => b.pr[2] - a.pr[2]);

    for (const it of items) {
      const [sx, sy, rz, s] = it.pr;
      const alpha = Math.max(0.2, Math.min(1, 1 - rz / 62));
      ctx.save();
      ctx.globalAlpha = alpha;
      if (it.kind === "pillar") {
        const pw = it.p.w * s;
        const ph = it.p.h * s;
        ctx.fillStyle = "rgba(30,41,59,0.92)";
        ctx.strokeStyle = "rgba(56,189,248,0.45)";
        ctx.lineWidth = 1.5;
        ctx.fillRect(sx - pw * 0.5, sy - ph * 0.5, pw, ph);
        ctx.strokeRect(sx - pw * 0.5, sy - ph * 0.5, pw, ph);
      } else {
        const br = Math.max(6, it.b.r * s * 0.72);
        ctx.strokeStyle = it.b.col;
        ctx.lineWidth = Math.max(2, br * 0.16);
        ctx.beginPath(); ctx.arc(sx, sy, br, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = it.b.col;
        ctx.globalAlpha = alpha * 0.25;
        ctx.fill();
      }
      ctx.restore();
    }

    // Pulse / dash shockwave rings
    for (const p of this.pulses) {
      const pr = this._project(p.x, p.y, p.z, w, h, eyeY, fov);
      if (!pr) continue;
      const [sx, sy, , s] = pr;
      const al = Math.max(0, 1 - p.r / p.maxR);
      ctx.save();
      ctx.strokeStyle = p.col;
      ctx.globalAlpha = al;
      ctx.lineWidth = Math.max(1.5, 5 * al);
      ctx.beginPath(); ctx.arc(sx, sy, p.r * s * 0.4, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }

    // Crisp HUD banner
    ctx.save();
    ctx.fillStyle = "rgba(8,13,24,0.82)";
    ctx.strokeStyle = "rgba(56,189,248,0.4)";
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.roundRect(w * 0.5 - 235, 16, 470, 42, 12); ctx.fill(); ctx.stroke();
    ctx.font = "700 12px ui-monospace, monospace";
    ctx.textAlign = "center";
    ctx.fillStyle = "#e2e8f0";
    const modeTag = this.braking ? "BRAKE" : this.crouching ? "CROUCH" : this.sprinting ? "SPRINT" : (this.y > 0.1 ? "AIR" : "WALK");
    ctx.fillText(`SIGN: ${this.activeSign}  ·  ${modeTag}  ·  SPD ${this.speed.toFixed(1)}  ·  BEACONS: ${this.score}`, w * 0.5, 35);
    ctx.font = "600 10px ui-monospace, monospace";
    ctx.fillStyle = "#94a3b8";
    ctx.fillText("WRIST = Move/Turn  ·  👌 OK = Pulse  ·  👆 L = Jump  ·  ✌️ PEACE = Sprint  ·  👊 FIST = Brake  ·  🤚 BACK = Crouch  ·  🤘/🤙 = Dash  ·  (WASD)", w * 0.5, 50);
    ctx.restore();
  }
}
