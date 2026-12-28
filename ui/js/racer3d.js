// Standalone OutRun-style pseudo-3D Racing Game Disc (MIT-inspired segmented road projection).
// Zero external dependencies, sunlit light-mode aesthetic, locked 60 FPS on iPad Safari.

import { okTiltToTurn } from "./locomotion3d.js";

const SEG_LEN = 200;
const ROAD_W = 2000;
const DRAW_DIST = 140;
const CAM_H = 1050;
const CAM_DEPTH = 0.84;
const DEADZONE_DEG = 14;

export class Race3D {
  constructor() {
    this.segments = [];
    this.cars = [];
    this._buildTrack();
    this.reset();
  }

  _buildTrack() {
    this.segments = [];
    const addSeg = (curve, y) => {
      const n = this.segments.length;
      const prevY = n > 0 ? this.segments[n - 1].p2.world.y : 0;
      const light = Math.floor(n / 3) % 2 === 0;
      this.segments.push({
        index: n,
        curve,
        p1: { world: { y: prevY, z: n * SEG_LEN }, screen: {} },
        p2: { world: { y, z: (n + 1) * SEG_LEN }, screen: {} },
        color: light
          ? { road: "#475569", grass: "#86efac", rumble: "#ef4444", lane: "#f8fafc" }
          : { road: "#334155", grass: "#4ade80", rumble: "#ffffff", lane: "#334155" },
        treeSide: n % 7 === 0 ? -1 : n % 11 === 0 ? 1 : 0,
      });
    };
    const addRun = (count, curve = 0, hillAmp = 0) => {
      const startY = this.segments.length ? this.segments[this.segments.length - 1].p2.world.y : 0;
      for (let i = 0; i < count; i++) {
        const y = startY + Math.sin((i / count) * Math.PI) * hillAmp;
        addSeg(curve, y);
      }
    };
    // Fun looping circuit: straights, sweeping curves, and rolling hills
    addRun(35, 0, 0);
    addRun(45, 2.2, 600);
    addRun(25, 0, 0);
    addRun(50, -3.2, 1200);
    addRun(30, 0, -400);
    addRun(45, 3.8, 900);
    addRun(35, -2.0, 0);
    addRun(35, 0, 0);
    this.trackLen = this.segments.length * SEG_LEN;
  }

  reset() {
    this.pos = 0;
    this.playerX = 0; // -1..+1 road width normalized
    this.hopY = 0;
    this.hopVy = 0;
    this.speed = 0;
    this.maxSpeed = 12800;
    this.nitroSpeed = 17800;
    this.lap = 1;
    this.lapTime = 0;
    this.bestLap = null;
    this.overtakes = 0;
    this.skyOffset = 0;
    this.tiltDeg = 0;
    this.tiltLocked = true;
    this.steerInput = 0;
    this.hasHand = false;
    this.braking = false;
    this.nitro = false;
    this.activeSign = "READY";
    this.shake = 0;

    // Rival traffic cars
    const cols = ["#e11d48", "#0284c7", "#f59e0b", "#7c3aed", "#0d9488", "#ea580c"];
    this.cars = [];
    for (let i = 0; i < 8; i++) {
      this.cars.push({
        z: (i + 1) * (this.trackLen / 8.5),
        offset: (i % 3 - 1) * 0.52,
        speed: 4200 + (i % 4) * 1100,
        col: cols[i % cols.length],
        passed: false,
      });
    }
  }

  _seg(z) {
    const idx = Math.floor(((z % this.trackLen) + this.trackLen) % this.trackLen / SEG_LEN);
    return this.segments[idx] || this.segments[0];
  }

  step({
    dt = 1 / 60, steer = 0, gas = false, nitro = false, brake = false, hop = false,
    hasHand = false, tiltDeg = 0, sign = "READY",
  } = {}) {
    const clampDt = Math.min(0.05, Math.max(0.001, dt));
    this.hasHand = hasHand;
    this.tiltDeg = tiltDeg;
    this.braking = brake;
    this.nitro = nitro && !brake;
    this.activeSign = sign;

    // Steering: PEACE + tilt OR any hand tilt past ±14° (locked straight inside ±14°)
    let effSteer = steer;
    if (hasHand && !brake) {
      const t = okTiltToTurn(tiltDeg, DEADZONE_DEG, 62);
      this.tiltLocked = t === 0;
      if (Math.abs(t) > 0) effSteer = t;
    } else {
      this.tiltLocked = true;
    }
    this.steerInput = effSteer;

    const topSpd = this.nitro ? this.nitroSpeed : this.maxSpeed;
    const isOffRoad = Math.abs(this.playerX) > 1.05;
    if (brake) {
      this.speed = Math.max(0, this.speed - 14000 * clampDt);
    } else if (this.nitro) {
      this.speed = Math.min(topSpd, this.speed + 9800 * clampDt);
    } else if (gas) {
      this.speed = Math.min(topSpd, this.speed + 6800 * clampDt);
    } else {
      // Gentle arcade cruise decay (stays fun if player momentarily transitions signs!)
      const cruise = hasHand ? 4200 : 0;
      if (this.speed < cruise) this.speed += 3600 * clampDt;
      else this.speed = Math.max(cruise, this.speed - 3200 * clampDt);
    }
    if (isOffRoad && this.speed > 5600) {
      this.speed = Math.max(5600, this.speed - 9500 * clampDt);
      this.shake = Math.min(6, this.shake + 0.8);
    } else {
      this.shake *= 0.8;
    }

    const speedRatio = this.speed / this.maxSpeed;
    const seg = this._seg(this.pos);
    // Apply steering + subtle centrifugal pull on curves
    this.playerX += effSteer * 2.15 * Math.max(0.25, speedRatio) * clampDt;
    this.playerX -= seg.curve * 0.28 * speedRatio * speedRatio * clampDt;
    this.playerX = Math.max(-1.65, Math.min(1.65, this.playerX));
    this.skyOffset += seg.curve * speedRatio * clampDt * 18;

    // Mario-Kart hop!
    if (hop && this.hopY <= 1) this.hopVy = 480;
    if (this.hopY > 0 || this.hopVy > 0) {
      this.hopVy -= 1550 * clampDt;
      this.hopY += this.hopVy * clampDt;
      if (this.hopY < 0) { this.hopY = 0; this.hopVy = 0; }
    }

    // Advance road position & laps
    const prevPos = this.pos;
    this.pos = (this.pos + this.speed * clampDt) % this.trackLen;
    this.lapTime += clampDt;
    if (this.pos < prevPos) {
      if (this.bestLap === null || this.lapTime < this.bestLap) this.bestLap = this.lapTime;
      this.lap++;
      this.lapTime = 0;
      for (const c of this.cars) c.passed = false;
    }

    // Traffic cars & overtakes
    for (const c of this.cars) {
      const oldRel = c.z - prevPos;
      c.z = (c.z + c.speed * clampDt) % this.trackLen;
      const dz = ((c.z - this.pos) + this.trackLen) % this.trackLen;
      if (!c.passed && oldRel > 0 && oldRel < 900 && dz > this.trackLen - 900) {
        c.passed = true;
        this.overtakes++;
      }
      // Simple collision check (avoided if hopping high!)
      if (dz < 170 && Math.abs(this.playerX - c.offset) < 0.28 && this.hopY < 45) {
        this.speed = Math.max(2400, this.speed * 0.55);
        this.playerX += (this.playerX >= c.offset ? 0.25 : -0.25);
        this.shake = 10;
      }
    }
  }

  _projPoint(p, camX, camY, camZ, w, h) {
    const wx = p.world.x || 0;
    const dz = Math.max(10, p.world.z - camZ);
    const scale = CAM_DEPTH / dz;
    p.screen.x = Math.round(w * 0.5 + scale * (wx - camX) * (w * 0.5));
    p.screen.y = Math.round(h * 0.48 - scale * (p.world.y - camY) * (h * 0.5));
    p.screen.w = Math.round(scale * ROAD_W * (w * 0.5));
    p.screen.scale = scale;
  }

  _drawPoly(ctx, x1, y1, w1, x2, y2, w2, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x1 - w1, y1);
    ctx.lineTo(x2 - w2, y2);
    ctx.lineTo(x2 + w2, y2);
    ctx.lineTo(x1 + w1, y1);
    ctx.closePath();
    ctx.fill();
  }

  _drawCarSprite(ctx, cx, cy, cw, col, isPlayer = false) {
    const ch = cw * 0.48;
    ctx.save();
    ctx.translate(cx, cy);
    if (isPlayer) ctx.rotate(this.steerInput * 0.10);
    // Ground shadow
    ctx.fillStyle = "rgba(15,23,42,0.28)";
    ctx.beginPath(); ctx.ellipse(0, isPlayer ? this.hopY * 0.28 : 2, cw * 0.56, ch * 0.20, 0, 0, Math.PI * 2); ctx.fill();
    // Wheels
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(-cw * 0.48, -ch * 0.34, cw * 0.18, ch * 0.34);
    ctx.fillRect(cw * 0.30, -ch * 0.34, cw * 0.18, ch * 0.34);
    // Lower chassis
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.roundRect(-cw * 0.50, -ch * 0.72, cw, ch * 0.54, cw * 0.12); ctx.fill();
    // Cabin & windshield
    ctx.fillStyle = "#e0f2fe";
    ctx.beginPath(); ctx.roundRect(-cw * 0.33, -ch * 1.12, cw * 0.66, ch * 0.46, cw * 0.12); ctx.fill();
    ctx.strokeStyle = "#0f172a"; ctx.lineWidth = Math.max(1.2, cw * 0.02); ctx.stroke();
    // Taillights
    ctx.fillStyle = isPlayer && this.braking ? "#ff2a2a" : "#991b1b";
    ctx.fillRect(-cw * 0.44, -ch * 0.55, cw * 0.18, ch * 0.14);
    ctx.fillRect(cw * 0.26, -ch * 0.55, cw * 0.18, ch * 0.14);
    // Twin nitro flames when PEACE is active!
    if (isPlayer && this.nitro) {
      const fLen = ch * (0.45 + Math.random() * 0.35);
      ctx.fillStyle = "#38bdf8";
      ctx.beginPath(); ctx.ellipse(-cw * 0.20, -ch * 0.10, cw * 0.09, fLen * 0.5, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(cw * 0.20, -ch * 0.10, cw * 0.09, fLen * 0.5, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath(); ctx.ellipse(-cw * 0.20, -ch * 0.14, cw * 0.04, fLen * 0.25, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(cw * 0.20, -ch * 0.14, cw * 0.04, fLen * 0.25, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  render(ctx, w, h) {
    const shx = this.shake > 0.3 ? (Math.random() - 0.5) * this.shake : 0;
    const shy = this.shake > 0.3 ? (Math.random() - 0.5) * this.shake : 0;
    ctx.save();
    ctx.translate(shx, shy);

    // 1. Sunlit daylight sky + parallax hills
    const sky = ctx.createLinearGradient(0, 0, 0, h * 0.52);
    sky.addColorStop(0, "#38bdf8");
    sky.addColorStop(0.6, "#bae6fd");
    sky.addColorStop(1, "#f0f9ff");
    ctx.fillStyle = sky;
    ctx.fillRect(-16, -16, w + 32, h + 32);

    // Distant mountain silhouettes scrolling with curves
    ctx.fillStyle = "#93c5fd";
    ctx.beginPath();
    ctx.moveTo(-20, h * 0.5);
    for (let x = -20; x <= w + 40; x += 60) {
      const mh = Math.sin((x + this.skyOffset * 1.4) * 0.012) * 38 + Math.cos((x + this.skyOffset) * 0.025) * 18;
      ctx.lineTo(x, h * 0.44 - Math.abs(mh));
    }
    ctx.lineTo(w + 40, h * 0.5);
    ctx.closePath();
    ctx.fill();

    // Base grass horizon
    ctx.fillStyle = "#4ade80";
    ctx.fillRect(-16, h * 0.48, w + 32, h * 0.6);

    // 2. Segmented pseudo-3D road projection (front-to-back clip, back-to-front draw)
    const baseSeg = this._seg(this.pos);
    const basePct = (this.pos % SEG_LEN) / SEG_LEN;
    const playerY = baseSeg.p1.world.y + (baseSeg.p2.world.y - baseSeg.p1.world.y) * basePct;
    let x = 0, dx = -(baseSeg.curve * basePct);
    let maxY = h;
    const drawList = [];

    for (let n = 0; n < DRAW_DIST; n++) {
      const seg = this.segments[(baseSeg.index + n) % this.segments.length];
      const looped = seg.index < baseSeg.index;
      const camZ = this.pos - (looped ? this.trackLen : 0);
      const camX = this.playerX * ROAD_W;
      seg.p1.world.x = x;
      seg.p2.world.x = x + dx;
      this._projPoint(seg.p1, camX, playerY + CAM_H, camZ, w, h);
      this._projPoint(seg.p2, camX, playerY + CAM_H, camZ, w, h);
      x += dx;
      dx += seg.curve;
      if (seg.p1.world.z <= camZ || seg.p2.screen.y >= maxY || seg.p2.screen.y >= seg.p1.screen.y) continue;
      drawList.push({ seg, clipY: maxY });
      maxY = seg.p2.screen.y;
    }

    for (let i = drawList.length - 1; i >= 0; i--) {
      const { seg } = drawList[i];
      const p1 = seg.p1.screen, p2 = seg.p2.screen;
      const c = seg.color;
      // Grass strip
      ctx.fillStyle = c.grass;
      ctx.fillRect(-16, p2.y, w + 32, Math.max(1, p1.y - p2.y + 1));
      // Rumble strips
      this._drawPoly(ctx, p1.x, p1.y, p1.w * 1.18, p2.x, p2.y, p2.w * 1.18, c.rumble);
      // Road asphalt
      this._drawPoly(ctx, p1.x, p1.y, p1.w, p2.x, p2.y, p2.w, c.road);
      // Center lane dashes
      if (c.lane === "#f8fafc") {
        this._drawPoly(ctx, p1.x, p1.y, p1.w * 0.03, p2.x, p2.y, p2.w * 0.03, "#f8fafc");
        this._drawPoly(ctx, p1.x - p1.w * 0.36, p1.y, p1.w * 0.015, p2.x - p2.w * 0.36, p2.y, p2.w * 0.015, "rgba(255,255,255,0.65)");
        this._drawPoly(ctx, p1.x + p1.w * 0.36, p1.y, p1.w * 0.015, p2.x + p2.w * 0.36, p2.y, p2.w * 0.015, "rgba(255,255,255,0.65)");
      }
      // Roadside trees / posts
      if (seg.treeSide !== 0) {
        const tx = p1.x + seg.treeSide * p1.w * 1.48;
        const ts = Math.max(4, p1.w * 0.22);
        ctx.fillStyle = "#78350f";
        ctx.fillRect(tx - ts * 0.14, p1.y - ts * 1.0, ts * 0.28, ts * 1.0);
        ctx.fillStyle = "#15803d";
        ctx.beginPath(); ctx.arc(tx, p1.y - ts * 1.25, ts * 0.55, 0, Math.PI * 2); ctx.fill();
      }
      // Rival cars on this segment
      for (const car of this.cars) {
        if (Math.floor(car.z / SEG_LEN) === seg.index) {
          const cx = p1.x + car.offset * p1.w;
          const cw = Math.max(16, p1.w * 0.32);
          this._drawCarSprite(ctx, cx, p1.y, cw, car.col, false);
        }
      }
    }

    // 3. Player arcade car (raised on hop!)
    const mph = Math.round(this.speed * 0.012);
    this._drawCarSprite(ctx, w * 0.5, h - 42 - this.hopY * 0.55, 134, this.nitro ? "#0284c7" : "#ef4444", true);

    // 4. Compact sunlit HUD banner (fits between corner pills)
    const bw = Math.min(w - 380, 500);
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.strokeStyle = "rgba(15,23,42,0.18)";
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.roundRect(w * 0.5 - bw * 0.5, 14, bw, 40, 12); ctx.fill(); ctx.stroke();
    ctx.font = "800 12px ui-monospace, monospace";
    ctx.textAlign = "center";
    ctx.fillStyle = "#0f172a";
    ctx.fillText(`${mph} MPH · LAP ${this.lap} · ${this.lapTime.toFixed(1)}s · PASS ${this.overtakes}`, w * 0.5, 31);
    ctx.font = "600 9.5px ui-monospace, monospace";
    ctx.fillStyle = "#475569";
    ctx.fillText("TILT(±14°)=Steer · 👌=Gas · ✌️=Nitro · 👆=Hop · 👊=Brake", w * 0.5, 45);

    // 5. Compact tilt dial (right side)
    if (this.hasHand) {
      const gx = w - 74, gy = 108, rad = 34;
      const active = !this.braking;
      ctx.fillStyle = "rgba(255,255,255,0.92)";
      ctx.strokeStyle = active ? (this.tiltLocked ? "rgba(22,163,74,0.6)" : "rgba(2,132,199,0.7)") : "rgba(15,23,42,0.2)";
      ctx.beginPath(); ctx.arc(gx, gy, rad + 10, Math.PI, 0); ctx.lineTo(gx + rad + 10, gy + 18); ctx.lineTo(gx - rad - 10, gy + 18); ctx.closePath();
      ctx.fill(); ctx.stroke();
      const up = -Math.PI / 2;
      const dz = (DEADZONE_DEG * Math.PI) / 180;
      ctx.strokeStyle = active && this.tiltLocked ? "#16a34a" : "rgba(148,163,184,0.5)";
      ctx.lineWidth = 6;
      ctx.beginPath(); ctx.arc(gx, gy, rad, up - dz, up + dz); ctx.stroke();
      const clamped = Math.max(-75, Math.min(75, this.tiltDeg));
      const na = up + (clamped * Math.PI) / 180;
      ctx.strokeStyle = this.tiltLocked ? "#16a34a" : "#0284c7";
      ctx.lineWidth = 3.5; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx + Math.cos(na) * (rad - 2), gy + Math.sin(na) * (rad - 2)); ctx.stroke();
      ctx.font = "800 9.5px ui-monospace, monospace";
      ctx.fillStyle = this.tiltLocked ? "#15803d" : "#0369a1";
      ctx.fillText(this.tiltLocked ? `LOCK ${Math.round(this.tiltDeg)}°` : `STEER ${Math.round(this.tiltDeg)}°`, gx, gy + 13);
    }

    ctx.restore();
  }
}
