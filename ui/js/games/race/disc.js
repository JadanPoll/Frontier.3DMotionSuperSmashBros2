// All-Stars Turbo — Pseudo-3D Arcade Kart Racer Disc (OutRun-style segmented road projection).
// Supports seamless 1P full-screen and 2P auto drop-in split-screen when a 2nd hand appears!
// Includes boost chevron pads, kart sprites, rival traffic, and zero external deps.

import { okTiltToTurn } from "../explore/disc.js";
import { drawKartSprite, drawSplitBadge } from "../assets.js";

const SEG_LEN = 200;
const ROAD_W = 2000;
const DRAW_DIST = 140;
const CAM_H = 1050;
const CAM_DEPTH = 0.84;
const DEADZONE_DEG = 14;

function makeRacer(id, xOff, bodyCol, labelCol) {
  return {
    id,
    bodyCol,
    labelCol,
    pos: 0,
    playerX: xOff,
    hopY: 0,
    hopVy: 0,
    speed: 0,
    maxSpeed: 12800,
    nitroSpeed: 17800,
    lap: 1,
    lapTime: 0,
    bestLap: null,
    overtakes: 0,
    skyOffset: 0,
    tiltDeg: 0,
    tiltLocked: true,
    steerInput: 0,
    hasHand: false,
    braking: false,
    nitro: false,
    boostTimer: 0,
    activeSign: "READY",
    shake: 0,
    passedIds: new Set(),
  };
}

export class RaceGame {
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
      const boostPad = n > 8 && n % 29 === 10;
      this.segments.push({
        index: n,
        curve,
        p1: { world: { y: prevY, z: n * SEG_LEN }, screen: {} },
        p2: { world: { y, z: (n + 1) * SEG_LEN }, screen: {} },
        color: light
          ? { road: "#475569", grass: "#86efac", rumble: "#ef4444", lane: "#f8fafc" }
          : { road: "#334155", grass: "#4ade80", rumble: "#ffffff", lane: "#334155" },
        treeSide: n % 7 === 0 ? -1 : n % 11 === 0 ? 1 : 0,
        boostPad,
        boostX: boostPad ? ((Math.floor(n / 29) % 3) - 1) * 0.45 : 0,
      });
    };
    const addRun = (count, curve = 0, hillAmp = 0) => {
      const startY = this.segments.length ? this.segments[this.segments.length - 1].p2.world.y : 0;
      for (let i = 0; i < count; i++) {
        const y = startY + Math.sin((i / count) * Math.PI) * hillAmp;
        addSeg(curve, y);
      }
    };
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
    this.twoP = false;
    this.p1 = makeRacer("P1", -0.22, "#ef4444", "#0284c7");
    this.p2 = makeRacer("P2", 0.22, "#0ea5e9", "#e11d48");

    const cols = ["#e11d48", "#0284c7", "#f59e0b", "#7c3aed", "#0d9488", "#ea580c"];
    this.cars = [];
    for (let i = 0; i < 8; i++) {
      this.cars.push({
        id: i,
        z: (i + 1) * (this.trackLen / 8.5),
        offset: ((i % 3) - 1) * 0.52,
        speed: 4200 + (i % 4) * 1100,
        col: cols[i % cols.length],
      });
    }
  }

  // Backward-compatible P1 getters for single-player scripts/checks.
  get pos() { return this.p1.pos; }
  get playerX() { return this.p1.playerX; }
  get speed() { return this.p1.speed; }
  get hopY() { return this.p1.hopY; }
  get steerInput() { return this.p1.steerInput; }
  get lap() { return this.p1.lap; }
  get overtakes() { return this.p1.overtakes; }

  _seg(z) {
    const idx = Math.floor((((z % this.trackLen) + this.trackLen) % this.trackLen) / SEG_LEN);
    return this.segments[idx] || this.segments[0];
  }

  _stepRacer(r, inp = {}, prevPosOut = null) {
    const {
      dt = 1 / 60, steer = 0, gas = false, nitro = false, brake = false, hop = false,
      hasHand = false, tiltDeg = 0, sign = "READY",
    } = inp;
    const clampDt = Math.min(0.05, Math.max(0.001, dt));
    r.hasHand = hasHand;
    r.tiltDeg = tiltDeg;
    r.braking = brake;
    if (r.boostTimer > 0) r.boostTimer = Math.max(0, r.boostTimer - clampDt);
    r.nitro = (nitro || r.boostTimer > 0) && !brake;
    r.activeSign = sign;

    let effSteer = steer;
    if (hasHand && !brake) {
      const t = okTiltToTurn(tiltDeg, DEADZONE_DEG, 62);
      r.tiltLocked = t === 0;
      if (Math.abs(t) > 0) effSteer = t;
    } else {
      r.tiltLocked = true;
    }
    r.steerInput = effSteer;

    const topSpd = r.nitro ? r.nitroSpeed : r.maxSpeed;
    const isOffRoad = Math.abs(r.playerX) > 1.05;
    if (brake) {
      r.speed = Math.max(0, r.speed - 14000 * clampDt);
    } else if (r.nitro) {
      r.speed = Math.min(topSpd, r.speed + 10800 * clampDt);
    } else if (gas) {
      r.speed = Math.min(topSpd, r.speed + 6800 * clampDt);
    } else {
      const cruise = hasHand ? 4200 : 0;
      if (r.speed < cruise) r.speed += 3600 * clampDt;
      else r.speed = Math.max(cruise, r.speed - 3200 * clampDt);
    }
    if (isOffRoad && r.speed > 5600) {
      r.speed = Math.max(5600, r.speed - 9500 * clampDt);
      r.shake = Math.min(6, r.shake + 0.8);
    } else {
      r.shake *= 0.8;
    }

    const speedRatio = r.speed / r.maxSpeed;
    const seg = this._seg(r.pos);
    r.playerX += effSteer * 2.15 * Math.max(0.25, speedRatio) * clampDt;
    r.playerX -= seg.curve * 0.28 * speedRatio * speedRatio * clampDt;
    r.playerX = Math.max(-1.65, Math.min(1.65, r.playerX));
    r.skyOffset += seg.curve * speedRatio * clampDt * 18;

    // Boost chevron pad trigger!
    if (seg.boostPad && r.hopY < 20 && Math.abs(r.playerX - seg.boostX) < 0.34) {
      r.boostTimer = 1.15;
      r.speed = Math.max(r.speed, r.nitroSpeed * 0.92);
      r.shake = 5;
    }

    if (hop && r.hopY <= 1) r.hopVy = 480;
    if (r.hopY > 0 || r.hopVy > 0) {
      r.hopVy -= 1550 * clampDt;
      r.hopY += r.hopVy * clampDt;
      if (r.hopY < 0) { r.hopY = 0; r.hopVy = 0; }
    }

    const prevPos = r.pos;
    if (prevPosOut) prevPosOut.v = prevPos;
    r.pos = (r.pos + r.speed * clampDt) % this.trackLen;
    r.lapTime += clampDt;
    if (r.pos < prevPos) {
      if (r.bestLap === null || r.lapTime < r.bestLap) r.bestLap = r.lapTime;
      r.lap++;
      r.lapTime = 0;
      r.passedIds.clear();
    }

    for (const c of this.cars) {
      const oldRel = c.z - prevPos;
      const dz = ((c.z - r.pos) + this.trackLen) % this.trackLen;
      if (!r.passedIds.has(c.id) && oldRel > 0 && oldRel < 900 && dz > this.trackLen - 900) {
        r.passedIds.add(c.id);
        r.overtakes++;
      }
      if (dz < 170 && Math.abs(r.playerX - c.offset) < 0.28 && r.hopY < 45) {
        r.speed = Math.max(2400, r.speed * 0.55);
        r.playerX += (r.playerX >= c.offset ? 0.25 : -0.25);
        r.shake = 10;
      }
    }
  }

  _tickTraffic(dt) {
    const clampDt = Math.min(0.05, Math.max(0.001, dt));
    for (const c of this.cars) {
      c.z = (c.z + c.speed * clampDt) % this.trackLen;
    }
  }

  step(p1Input = {}) {
    this.twoP = false;
    this._tickTraffic(p1Input.dt || 1 / 60);
    this._stepRacer(this.p1, p1Input);
  }

  stepTwo(p1Input = {}, p2Input = {}, twoP = true) {
    this.twoP = twoP;
    const dt = p1Input.dt || p2Input.dt || 1 / 60;
    this._tickTraffic(dt);
    this._stepRacer(this.p1, p1Input);
    if (twoP) this._stepRacer(this.p2, p2Input);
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

  _renderViewport(ctx, r, vx, vw, h, split) {
    const shx = r.shake > 0.3 ? (Math.random() - 0.5) * r.shake : 0;
    const shy = r.shake > 0.3 ? (Math.random() - 0.5) * r.shake : 0;

    ctx.save();
    ctx.beginPath();
    ctx.rect(vx, 0, vw, h);
    ctx.clip();
    ctx.translate(vx + shx, shy);

    // 1. Sunlit daylight sky + parallax hills
    const sky = ctx.createLinearGradient(0, 0, 0, h * 0.52);
    sky.addColorStop(0, "#38bdf8");
    sky.addColorStop(0.6, "#bae6fd");
    sky.addColorStop(1, "#f0f9ff");
    ctx.fillStyle = sky;
    ctx.fillRect(-16, -16, vw + 32, h + 32);

    ctx.fillStyle = "#93c5fd";
    ctx.beginPath();
    ctx.moveTo(-20, h * 0.5);
    for (let x = -20; x <= vw + 40; x += 60) {
      const mh = Math.sin((x + r.skyOffset * 1.4) * 0.012) * 38 + Math.cos((x + r.skyOffset) * 0.025) * 18;
      ctx.lineTo(x, h * 0.44 - Math.abs(mh));
    }
    ctx.lineTo(vw + 40, h * 0.5);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#4ade80";
    ctx.fillRect(-16, h * 0.48, vw + 32, h * 0.6);

    // 2. Segmented pseudo-3D road projection
    const baseSeg = this._seg(r.pos);
    const basePct = (r.pos % SEG_LEN) / SEG_LEN;
    const playerY = baseSeg.p1.world.y + (baseSeg.p2.world.y - baseSeg.p1.world.y) * basePct;
    let x = 0, dx = -(baseSeg.curve * basePct);
    let maxY = h;
    const drawList = [];

    for (let n = 0; n < DRAW_DIST; n++) {
      const seg = this.segments[(baseSeg.index + n) % this.segments.length];
      const looped = seg.index < baseSeg.index;
      const camZ = r.pos - (looped ? this.trackLen : 0);
      const camX = r.playerX * ROAD_W;
      seg.p1.world.x = x;
      seg.p2.world.x = x + dx;
      this._projPoint(seg.p1, camX, playerY + CAM_H, camZ, vw, h);
      this._projPoint(seg.p2, camX, playerY + CAM_H, camZ, vw, h);
      x += dx;
      dx += seg.curve;
      if (seg.p1.world.z <= camZ || seg.p2.screen.y >= maxY || seg.p2.screen.y >= seg.p1.screen.y) continue;
      drawList.push({ seg });
      maxY = seg.p2.screen.y;
    }

    const other = this.twoP ? (r.id === "P1" ? this.p2 : this.p1) : null;
    for (let i = drawList.length - 1; i >= 0; i--) {
      const { seg } = drawList[i];
      const p1 = seg.p1.screen, p2 = seg.p2.screen;
      const c = seg.color;
      ctx.fillStyle = c.grass;
      ctx.fillRect(-16, p2.y, vw + 32, Math.max(1, p1.y - p2.y + 1));
      this._drawPoly(ctx, p1.x, p1.y, p1.w * 1.18, p2.x, p2.y, p2.w * 1.18, c.rumble);
      this._drawPoly(ctx, p1.x, p1.y, p1.w, p2.x, p2.y, p2.w, c.road);
      if (c.lane === "#f8fafc") {
        this._drawPoly(ctx, p1.x, p1.y, p1.w * 0.03, p2.x, p2.y, p2.w * 0.03, "#f8fafc");
        this._drawPoly(ctx, p1.x - p1.w * 0.36, p1.y, p1.w * 0.015, p2.x - p2.w * 0.36, p2.y, p2.w * 0.015, "rgba(255,255,255,0.65)");
        this._drawPoly(ctx, p1.x + p1.w * 0.36, p1.y, p1.w * 0.015, p2.x + p2.w * 0.36, p2.y, p2.w * 0.015, "rgba(255,255,255,0.65)");
      }
      // Boost chevron pad!
      if (seg.boostPad) {
        const bx1 = p1.x + seg.boostX * p1.w;
        const bx2 = p2.x + seg.boostX * p2.w;
        this._drawPoly(ctx, bx1, p1.y, p1.w * 0.24, bx2, p2.y, p2.w * 0.24, "#facc15");
        this._drawPoly(ctx, bx1, p1.y, p1.w * 0.14, bx2, p2.y, p2.w * 0.14, "#f97316");
      }
      if (seg.treeSide !== 0) {
        const tx = p1.x + seg.treeSide * p1.w * 1.48;
        const ts = Math.max(4, p1.w * 0.22);
        ctx.fillStyle = "#78350f";
        ctx.fillRect(tx - ts * 0.14, p1.y - ts * 1.0, ts * 0.28, ts * 1.0);
        ctx.fillStyle = "#15803d";
        ctx.beginPath(); ctx.arc(tx, p1.y - ts * 1.25, ts * 0.55, 0, Math.PI * 2); ctx.fill();
      }
      for (const car of this.cars) {
        if (Math.floor(car.z / SEG_LEN) === seg.index) {
          const cx = p1.x + car.offset * p1.w;
          const cw = Math.max(16, p1.w * 0.32);
          drawKartSprite(ctx, cx, p1.y, cw, car.col);
        }
      }
      if (other && Math.floor(other.pos / SEG_LEN) === seg.index) {
        const cx = p1.x + other.playerX * p1.w;
        const cw = Math.max(20, p1.w * 0.38);
        drawKartSprite(ctx, cx, p1.y - other.hopY * 0.25, cw, other.bodyCol, { nitro: other.nitro });
      }
    }

    // 3. Player kart
    const mph = Math.round(r.speed * 0.012);
    const kw = split ? 104 : 134;
    drawKartSprite(ctx, vw * 0.5, h - 42 - r.hopY * 0.55, kw, r.nitro ? "#0284c7" : r.bodyCol, {
      isPlayer: true,
      steer: r.steerInput,
      braking: r.braking,
      nitro: r.nitro,
      hopY: r.hopY,
    });

    // 4. HUD
    if (split) {
      drawSplitBadge(ctx, 14, 14, r.id, r.labelCol);
      ctx.fillStyle = "rgba(255,255,255,0.92)";
      ctx.strokeStyle = "rgba(15,23,42,0.18)";
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.roundRect(58, 12, Math.min(vw - 74, 240), 26, 8); ctx.fill(); ctx.stroke();
      ctx.font = "800 10.5px ui-monospace, monospace";
      ctx.textAlign = "left";
      ctx.fillStyle = "#0f172a";
      ctx.fillText(`${mph} MPH · L${r.lap} · P${r.overtakes}`, 68, 29);
    } else {
      const bw = Math.min(vw - 380, 500);
      ctx.fillStyle = "rgba(255,255,255,0.92)";
      ctx.strokeStyle = "rgba(15,23,42,0.18)";
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.roundRect(vw * 0.5 - bw * 0.5, 14, bw, 40, 12); ctx.fill(); ctx.stroke();
      ctx.font = "800 12px ui-monospace, monospace";
      ctx.textAlign = "center";
      ctx.fillStyle = "#0f172a";
      ctx.fillText(`${mph} MPH · LAP ${r.lap} · ${r.lapTime.toFixed(1)}s · PASS ${r.overtakes}`, vw * 0.5, 31);
      ctx.font = "600 9.5px ui-monospace, monospace";
      ctx.fillStyle = "#475569";
      ctx.fillText("TILT(±14°)=Steer · 👌=Gas · ✌️=Nitro · 👆=Hop · 👊=Brake", vw * 0.5, 45);
    }

    // 5. Compact tilt dial
    if (r.hasHand) {
      const gx = vw - 62, gy = 104, rad = 28;
      const active = !r.braking;
      ctx.fillStyle = "rgba(255,255,255,0.92)";
      ctx.strokeStyle = active ? (r.tiltLocked ? "rgba(22,163,74,0.6)" : "rgba(2,132,199,0.7)") : "rgba(15,23,42,0.2)";
      ctx.beginPath(); ctx.arc(gx, gy, rad + 9, Math.PI, 0); ctx.lineTo(gx + rad + 9, gy + 16); ctx.lineTo(gx - rad - 9, gy + 16); ctx.closePath();
      ctx.fill(); ctx.stroke();
      const up = -Math.PI / 2;
      const dz = (DEADZONE_DEG * Math.PI) / 180;
      ctx.strokeStyle = active && r.tiltLocked ? "#16a34a" : "rgba(148,163,184,0.5)";
      ctx.lineWidth = 5;
      ctx.beginPath(); ctx.arc(gx, gy, rad, up - dz, up + dz); ctx.stroke();
      const clamped = Math.max(-75, Math.min(75, r.tiltDeg));
      const na = up + (clamped * Math.PI) / 180;
      ctx.strokeStyle = r.tiltLocked ? "#16a34a" : r.labelCol;
      ctx.lineWidth = 3; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx + Math.cos(na) * (rad - 2), gy + Math.sin(na) * (rad - 2)); ctx.stroke();
      ctx.font = "800 8.5px ui-monospace, monospace";
      ctx.textAlign = "center";
      ctx.fillStyle = r.tiltLocked ? "#15803d" : "#0369a1";
      ctx.fillText(r.tiltLocked ? `LOCK ${Math.round(r.tiltDeg)}°` : `STR ${Math.round(r.tiltDeg)}°`, gx, gy + 12);
    }

    ctx.restore();
  }

  render(ctx, w, h, twoP = this.twoP) {
    if (twoP) {
      const half = Math.floor(w * 0.5);
      this._renderViewport(ctx, this.p1, 0, half, h, true);
      this._renderViewport(ctx, this.p2, half, w - half, h, true);
      ctx.save();
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(half - 2, 0, 4, h);
      ctx.restore();
    } else {
      this._renderViewport(ctx, this.p1, 0, w, h, false);
    }
  }
}

export { RaceGame as Race3D };
