/**
 * Frontier Motion Smash — Unified Canvas Stage Renderer
 *
 * Uses `drawArticulatedHand()` for BOTH live webcam hands AND virtual replay hands.
 * Zero duplicated rendering logic, clean separation from physics and evaluation.
 */
import { BODY_CONNECTIONS } from "./bus.js";
import { FLOOR_Y, STAGE_ZONES } from "./constants.js";
import { isLmVis } from "./evaluators.js";
import { drawArticulatedHand } from "./virtual-hands.js";

export function getBodyTransform(x, lm) {
  const hasFullLegs = isLmVis(lm[25], 0.55) && isLmVis(lm[26], 0.55) && isLmVis(lm[27], 0.5) && isLmVis(lm[28], 0.5);
  const lh = lm[23], rh = lm[24];
  const ls = lm[11], rs = lm[12];
  const hasHips = isLmVis(lh, 0.45) && isLmVis(rh, 0.45);
  const ox = hasHips ? (lh.x + rh.x) * 0.5 : (ls.x + rs.x) * 0.5;
  const oy = hasHips ? (lh.y + rh.y) * 0.5 : (ls.y + rs.y) * 0.5;
  const sc = hasFullLegs ? 185 : 195;

  let maxRawY = oy;
  for (const i of [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) {
    if (isLmVis(lm[i], 0.55) && lm[i].y > maxRawY) maxRawY = lm[i].y;
  }
  const anchorY = hasFullLegs ? (FLOOR_Y - (maxRawY - oy) * sc) : (FLOOR_Y - 12 - (maxRawY - oy) * sc);
  const pt = (i) => [x + (ox - lm[i].x) * sc, anchorY + (lm[i].y - oy) * sc];
  return { pt, hasFullLegs, seatedAnchorY: anchorY };
}

export function drawRestZeroAudit(ctx, restCenter) {
  const hx = 120 + (1 - 0.5) * 470, hy = 74 + 0.5 * 316;
  const rx = 120 + (1 - restCenter.x) * 470, ry = 74 + restCenter.y * 316;
  const offX = restCenter.x - 0.5, offY = restCenter.y - 0.5;
  const drift = Math.hypot(offX, offY);
  const col = drift > 0.05 ? "#f59e0b" : "#94a3b8";

  ctx.save();
  ctx.fillStyle = "rgba(148,163,184,0.45)";
  ctx.beginPath(); ctx.arc(hx, hy, 4, 0, Math.PI * 2); ctx.fill();
  ctx.font = "700 9px ui-monospace, monospace"; ctx.textAlign = "center";
  ctx.fillStyle = "rgba(148,163,184,0.55)";
  ctx.fillText("HOME", hx, hy + 13);

  if (drift > 0.008) {
    ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.setLineDash([5, 4]);
    ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(rx, ry); ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.strokeStyle = col; ctx.lineWidth = drift > 0.05 ? 2.2 : 1.5;
  ctx.beginPath();
  ctx.moveTo(rx - 11, ry); ctx.lineTo(rx + 11, ry);
  ctx.moveTo(rx, ry - 11); ctx.lineTo(rx, ry + 11);
  ctx.stroke();
  ctx.beginPath(); ctx.arc(rx, ry, 7 + (drift > 0.05 ? 3 : 0), 0, Math.PI * 2); ctx.stroke();

  const fmt = (n) => (n >= 0 ? "+" : "") + n.toFixed(2);
  const label = `ZERO ${fmt(-offX)},${fmt(offY)}${drift > 0.05 ? " · DRIFT" : ""}`;
  ctx.font = "800 10px ui-monospace, monospace"; ctx.textAlign = "center";
  ctx.fillStyle = "rgba(8,13,24,0.82)";
  ctx.fillRect(rx - 68, ry + 13, 136, 16);
  ctx.fillStyle = col;
  ctx.fillText(label, rx, ry + 24);
  ctx.restore();
}

export function drawStageZones(ctx, evaluator, nowMs) {
  const z = STAGE_ZONES;
  const s = evaluator.zoneState;

  ctx.save();
  const upGlow = Math.max(s.upper.prox, s.upper.flash);
  ctx.strokeStyle = s.upper.active || s.upper.flash > 0.2 ? "#c084fc" : `rgba(168,85,247,${0.32 + upGlow * 0.65})`;
  ctx.lineWidth = 3 + upGlow * 5;
  ctx.setLineDash([12, 8]);
  ctx.beginPath(); ctx.moveTo(z.upper.x1, z.upper.yLine); ctx.lineTo(z.upper.x2, z.upper.yLine); ctx.stroke();
  ctx.setLineDash([]);
  if (upGlow > 0.08) {
    const grad = ctx.createLinearGradient(0, z.upper.yLine - 36, 0, z.upper.yLine + 6);
    grad.addColorStop(0, `rgba(168,85,247,${upGlow * 0.28})`);
    grad.addColorStop(1, "rgba(168,85,247,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(z.upper.x1, z.upper.yLine - 36, z.upper.x2 - z.upper.x1, 42);
  }
  ctx.font = "800 11px ui-monospace, monospace"; ctx.textAlign = "left";
  ctx.fillStyle = `rgba(192,132,252,${0.65 + upGlow * 0.35})`;
  ctx.fillText("▲ UP+B", z.upper.x1 + 6, z.upper.yLine - 8);
  ctx.restore();

  ctx.save();
  const shGlow = Math.max(s.shield.prox, s.shield.flash);
  const barH = 12 + shGlow * 14;
  ctx.fillStyle = s.shield.active ? "rgba(56,189,248,0.68)" : `rgba(56,189,248,${0.12 + shGlow * 0.42})`;
  ctx.fillRect(z.shield.x1, FLOOR_Y - barH, z.shield.x2 - z.shield.x1, barH);
  ctx.strokeStyle = s.shield.active ? "#e0f2fe" : `rgba(56,189,248,${0.45 + shGlow * 0.5})`;
  ctx.lineWidth = 2 + shGlow * 2;
  ctx.strokeRect(z.shield.x1, FLOOR_Y - barH, z.shield.x2 - z.shield.x1, barH);
  ctx.font = "800 11px ui-monospace, monospace"; ctx.textAlign = "left";
  ctx.fillStyle = s.shield.active ? "#e0f2fe" : `rgba(125,211,252,${0.7 + shGlow * 0.3})`;
  ctx.fillText("▼ SHIELD", z.shield.x1 + 8, FLOOR_Y - barH - 6);
  ctx.restore();

  ctx.save();
  const jbGlow = Math.max(s.jab.prox, s.jab.flash);
  const orbR = z.jab.r * s.jab.scale + s.jab.flash * 14 + s.jab.prox * 5;
  ctx.beginPath(); ctx.arc(z.jab.cx, z.jab.cy, orbR, 0, Math.PI * 2);
  ctx.fillStyle = s.jab.active || s.jab.flash > 0.2 ? "rgba(34,197,94,0.42)" : `rgba(34,197,94,${0.08 + jbGlow * 0.28})`;
  ctx.fill();
  ctx.strokeStyle = s.jab.active || s.jab.flash > 0.2 ? "#bbf7d0" : `rgba(74,222,128,${0.45 + jbGlow * 0.5})`;
  ctx.lineWidth = 2.5 + jbGlow * 3;
  ctx.stroke();
  ctx.font = "800 11px ui-monospace, monospace"; ctx.textAlign = "center";
  ctx.fillStyle = s.jab.active ? "#bbf7d0" : "#4ade80";
  ctx.fillText("JAB", z.jab.cx, z.jab.cy + 4);
  ctx.restore();

  ctx.save();
  const smArmed = s.smash.armedAt > 0 && (nowMs - s.smash.armedAt < 650);
  const smGlow = Math.max(s.smash.prox, s.smash.flash, smArmed ? 0.55 : 0);
  const smashR = z.smash.r * s.smash.scale + s.smash.flash * 16 + s.smash.prox * 5;
  ctx.beginPath(); ctx.arc(z.smash.cx, z.smash.cy, smashR, 0, Math.PI * 2);
  ctx.fillStyle = s.smash.active || s.smash.flash > 0.2 ? "rgba(245,158,11,0.45)" : `rgba(245,158,11,${0.06 + smGlow * 0.22})`;
  ctx.fill();
  if (!smArmed && s.smash.flash < 0.2) ctx.setLineDash([6, 5]);
  ctx.strokeStyle = smArmed || s.smash.flash > 0.2 ? "#fde047" : `rgba(245,158,11,${0.38 + smGlow * 0.45})`;
  ctx.lineWidth = smArmed ? 3.5 : 2 + smGlow * 2;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.font = "800 11px ui-monospace, monospace"; ctx.textAlign = "center";
  ctx.fillStyle = smArmed ? "#fef08a" : "#f59e0b";
  ctx.fillText(smArmed ? "⚡ GO!" : "SMASH", z.smash.cx, z.smash.cy + 4);
  ctx.restore();

  drawRestZeroAudit(ctx, evaluator.restCenter);

  for (const [px, py] of s.probes) {
    ctx.save();
    ctx.beginPath(); ctx.arc(px, py, 12, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255,255,255,0.85)"; ctx.lineWidth = 2; ctx.stroke();
    ctx.beginPath(); ctx.arc(px, py, 4, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff"; ctx.fill();
    ctx.restore();
  }
}

export function drawBoxingHud(ctx, boxState, tier = "standard") {
  const activeShape = boxState.shape;
  const cx = 398, cy = 248;

  ctx.save();
  const dirs = [
    { k: "UP",     x: cx,       y: cy - 78, lbl: "↑ U-TILT / UP-B" },
    { k: "DOWN",   x: cx,       y: cy + 56, lbl: "↓ D-TILT / DN-B" },
    { k: "LEFT",   x: cx - 126, y: cy - 10, lbl: "← BACK" },
    { k: "RIGHT",  x: cx + 126, y: cy - 10, lbl: "→ F-TILT / SIDE-B" },
    { k: "CENTER", x: cx,       y: cy - 10, lbl: "JAB / NEUT-B" },
  ];
  for (const d of dirs) {
    const on = boxState.dir === d.k && activeShape !== "FIST";
    const col = activeShape === "TEETH" ? "#c084fc" : activeShape === "STARFISH" ? "#fde047" : "#4ade80";
    const w = d.k === "CENTER" ? 96 : 114, h = 28;
    ctx.fillStyle = on ? (activeShape === "TEETH" ? "rgba(192,132,252,0.28)" : "rgba(74,222,128,0.25)") : "rgba(15,23,42,0.55)";
    ctx.strokeStyle = on ? col : "rgba(148,163,184,0.28)";
    ctx.lineWidth = on ? 2.5 : 1.2;
    ctx.beginPath();
    ctx.roundRect(d.x - w / 2, d.y - h / 2, w, h, 8);
    ctx.fill(); ctx.stroke();
    ctx.font = "800 10px ui-monospace, monospace"; ctx.textAlign = "center";
    ctx.fillStyle = on ? "#f8fafc" : "#94a3b8";
    ctx.fillText(d.lbl, d.x, d.y + 3);
  }

  // Clean hint bar replacing removed FLAT_SHIELD rail
  ctx.font = "700 10px ui-monospace, monospace"; ctx.textAlign = "center";
  ctx.fillStyle = "rgba(148,163,184,0.72)";
  const hint = tier === "full"
    ? "👊 FIST twist ←/→ = ROLL  ·  👆 L-SHAPE = JUMP  ·  ★ STARFISH reserved  ·  GROUND: FLAT → / VERT ←"
    : tier === "standard"
    ? "👊 FIST twist ←/→ = ROLL  ·  🐍 SNAKE = A  ·  🐟 FISH = GRAB  ·  🦷 TEETH = B"
    : "COMPACT TIER (max stability):  👊 FIST · 🐍 SNAKE · 🐟 FISH · 🦷 TEETH";
  ctx.fillText(hint, 540, FLOOR_Y - 12);

  // Shifted cleanly right of PiP webcam (x >= 168 so "JAW" never clips!)
  const pills = [
    { id: "FIST",     lbl: "👊 FIST",      col: "#94a3b8" },
    { id: "SNAKE",    lbl: "🐍 SNAKE · A", col: "#4ade80" },
    { id: "FISH",     lbl: "🐟 FISH · Z",  col: "#2dd4bf" },
    { id: "TEETH",    lbl: "🦷 TEETH · B", col: "#c084fc" },
    ...(tier === "full" ? [{ id: "JUMP", lbl: "👆 JUMP", col: "#fde047" }] : []),
  ];
  const pw = pills.length === 5 ? 92 : 114;
  const gap = 8;
  pills.forEach((p, idx) => {
    const px = 168 + idx * (pw + gap), py = 62, ph = 28;
    const on = activeShape === p.id;
    ctx.fillStyle = on ? p.col : "rgba(8,13,24,0.84)";
    ctx.strokeStyle = on ? p.col : "rgba(148,163,184,0.35)";
    ctx.lineWidth = on ? 2.5 : 1.2;
    ctx.beginPath(); ctx.roundRect(px, py, pw, ph, 7); ctx.fill(); ctx.stroke();
    ctx.font = "800 10px ui-monospace, monospace"; ctx.textAlign = "center";
    ctx.fillStyle = on ? "#08121e" : p.col;
    ctx.fillText(p.lbl, px + pw / 2, py + 18);
  });

  const drawMeter = (x, y, w, label, val, maxVal, ticks, col) => {
    ctx.fillStyle = "rgba(8,13,24,0.84)";
    ctx.fillRect(x, y, w, 18);
    ctx.fillStyle = col;
    ctx.globalAlpha = 0.48;
    ctx.fillRect(x, y, Math.max(0, Math.min(1, val / maxVal)) * w, 18);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = "rgba(148,163,184,0.4)"; ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w, 18);
    for (const t of ticks) {
      const tx = x + Math.min(1, t / maxVal) * w;
      ctx.strokeStyle = "#f8fafc"; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(tx, y - 2); ctx.lineTo(tx, y + 20); ctx.stroke();
    }
    ctx.font = "800 10px ui-monospace, monospace"; ctx.textAlign = "left";
    ctx.fillStyle = "#f8fafc";
    ctx.fillText(`${label} ${val.toFixed(2)}`, x + 6, y + 12);
  };
  const jawCol = boxState.jawGap < 0.30 ? "#2dd4bf" : boxState.jawGap >= 0.72 ? "#c084fc" : "#4ade80";
  const topCol = boxState.topSpread < 0.42 ? "#4ade80" : "#f59e0b";
  const extVal = boxState.ext ?? 1.7;
  const extCol = extVal < 1.24 ? "#94a3b8" : "#4ade80";
  const tAngVal = boxState.tAng ?? 20;
  const angCol = tAngVal >= 34 ? "#c084fc" : "#4ade80";
  drawMeter(168, 98, 120, "JAW", boxState.jawGap, 1.4, [0.30, 0.72], jawCol);
  drawMeter(294, 98, 114, "TOP", boxState.topSpread, 0.9, [0.42], topCol);
  drawMeter(414, 98, 114, "EXT", extVal, 2.2, [1.24], extCol);
  drawMeter(534, 98, 120, "ANG°", tAngVal, 90, [34], angCol);
  ctx.restore();
}

export function drawSecondPlayerHand(ctx, handLm, evaluatorP2, { gain = 1.8, yGain = 1.35, yOffset = 0.08, wireframe = false } = {}) {
  if (!handLm) return;
  const anchor = handLm[0];
  const rc = evaluatorP2.restCenter;
  const cx2 = 690;
  const ax = 0.5 + (anchor.x - rc.x) * gain;
  const ay = 0.5 + (anchor.y - rc.y) * gain * yGain + yOffset;
  const bx = cx2 + (0.5 - ax) * 420;
  const by = 74 + ay * 316;
  const pt = (i) => {
    const dx = -(handLm[i].x - anchor.x) * 470;
    const dy = (handLm[i].y - anchor.y) * 316 * yGain;
    return [
      Math.max(360, Math.min(1020, bx + dx)),
      Math.max(40, Math.min(410, by + dy)),
    ];
  };
  drawArticulatedHand(ctx, handLm, pt, {
    baseColor: "#ef4444",
    skinTone: "#fb7185",
    skinShade: "#be123c",
    isSecondary: false,
    wireframe,
    label: "P2",
  });
}

export function drawPlayerVisual(ctx, x, y, col, shield, {
  appMode, coordMode, gain, yGain = 1.35, yOffset = 0.08, liveBodyLm, liveHandsLm, evaluator, wireframe = false, isVirtual = false,
}) {
  ctx.save();
  if (shield > 0) {
    ctx.beginPath(); ctx.arc(x, y - 96, 86, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(56,189,248,0.22)"; ctx.fill();
    ctx.strokeStyle = "#38bdf8"; ctx.lineWidth = 3; ctx.stroke();
  }

  if (liveBodyLm) {
    const { pt, hasFullLegs } = getBodyTransform(x, liveBodyLm);
    ctx.strokeStyle = col; ctx.lineWidth = 6.5; ctx.lineCap = "round";
    for (const [a, b] of BODY_CONNECTIONS) {
      if (!isLmVis(liveBodyLm[a], 0.55) || !isLmVis(liveBodyLm[b], 0.55)) continue;
      const [x1, y1] = pt(a), [x2, y2] = pt(b);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }
    if (isLmVis(liveBodyLm[0], 0.5)) {
      const [nx, ny] = pt(0);
      ctx.beginPath(); ctx.arc(nx, ny, 14, 0, Math.PI * 2); ctx.stroke();
    }
    if (!hasFullLegs) {
      ctx.strokeStyle = "rgba(56,189,248,0.55)"; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(x, FLOOR_Y - 2, 40, 5, 0, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
    return;
  }

  const liveHandLm = liveHandsLm && liveHandsLm[0];
  if (!liveHandLm) { ctx.restore(); return; }

  const blowUp = appMode === "fingers" || appMode === "jutsu";
  const pt = (appMode === "zones" || appMode === "boxing")
    ? (i) => evaluator.mapZonePoint(liveHandLm[i], liveHandLm[0], gain, yGain, yOffset)
    : (i) => {
        const p9 = liveHandLm[9];
        const sc = blowUp ? 520 : 360;
        const cy = blowUp ? y - 122 : y - 48;
        return [x + (p9.x - liveHandLm[i].x) * sc, cy + (liveHandLm[i].y - p9.y) * sc];
      };

  const showCompass = appMode === "jutsu" || (appMode === "fingers" && (coordMode === "compass" || coordMode === "im_pair"));
  const [px, py] = pt(9);
  const { compassState, imState, burstState, pairState } = evaluator;

  if (showCompass) {
    const arrows = { UP: "↑", DOWN: "↓", LEFT: "←", RIGHT: "→", CENTER: "●", NONE: "●" };
    const isPairMode = appMode === "fingers" && coordMode === "im_pair";
    const cCol = isPairMode
      ? (imState.locked ? (imState.split ? "#e879f9" : "#4ade80") : "#64748b")
      : (compassState.cohesion === "SPREAD" ? "#fde047"
        : compassState.cohesion === "BUNCHED" ? "#38bdf8" : "#94a3b8");

    if (!isPairMode) {
      const f4 = [8, 12, 16, 20];
      let gx = 0, gy = 0;
      for (const i of f4) { const [tx, ty] = pt(i); gx += tx; gy += ty; }
      gx /= 4; gy /= 4;
      const haloR = Math.max(20, (compassState.spread * 78) + burstState.flash * 22);
      ctx.save();
      ctx.setLineDash(compassState.cohesion === "BUNCHED" ? [5, 4] : [10, 6]);
      ctx.beginPath(); ctx.arc(gx, gy, haloR, 0, Math.PI * 2);
      ctx.strokeStyle = cCol; ctx.lineWidth = compassState.cohesion === "NEUTRAL" ? 1.5 : 3;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    const showDir = isPairMode ? imState.dir : compassState.dir;
    const adx = isPairMode ? imState.dx : compassState.dx;
    const ady = isPairMode ? imState.dy : compassState.dy;
    if (showDir !== "CENTER" && showDir !== "NONE") {
      const ax = px + adx * 112, ay = py + ady * 112;
      ctx.save();
      ctx.strokeStyle = cCol; ctx.lineWidth = 4; ctx.globalAlpha = 0.72;
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(ax, ay); ctx.stroke();
      ctx.beginPath(); ctx.arc(ax, ay, 6, 0, Math.PI * 2); ctx.fillStyle = cCol; ctx.fill();
      ctx.restore();
    }

    const badgeY = Math.max(76, py - 140);
    const label = isPairMode
      ? (imState.locked ? `✌ ${imState.dir} · ${imState.split ? "V-SPLIT" : "TOGETHER"}` : "● LOCKED OFF (FIST)")
      : `${arrows[compassState.dir]} ${compassState.dir} · ${compassState.cohesion} · ${compassState.normal}`;
    ctx.save();
    ctx.font = "800 13px ui-monospace, monospace"; ctx.textAlign = "center";
    ctx.fillStyle = "rgba(8,13,24,0.82)";
    ctx.fillRect(px - 126, badgeY - 16, 252, 24);
    ctx.strokeStyle = cCol; ctx.lineWidth = 1.5;
    ctx.strokeRect(px - 126, badgeY - 16, 252, 24);
    ctx.fillStyle = cCol;
    ctx.fillText(label, px, badgeY + 1);
    ctx.restore();
  } else if (appMode === "fingers" || appMode === "zones") {
    const [wx, wy] = pt(0);
    const palmPx = Math.max(18, Math.hypot(px - wx, py - wy));
    const ringR = palmPx * burstState.ratio + burstState.flash * 26;
    const charge = burstState.outCount / 5;
    const lit = burstState.outCount === 5 || burstState.flash > 0.15;

    ctx.save();
    ctx.setLineDash([7, 6]);
    ctx.beginPath(); ctx.arc(px, py, ringR, 0, Math.PI * 2);
    ctx.strokeStyle = lit ? "#fde047" : `rgba(245,158,11,${0.25 + charge * 0.65})`;
    ctx.lineWidth = lit ? 4 : 1.5 + charge * 2;
    ctx.stroke();
    ctx.setLineDash([]);
    if (burstState.flash > 0.05) {
      ctx.fillStyle = `rgba(245,158,11,${burstState.flash * 0.25})`;
      ctx.fill();
    }
    if (burstState.outCount >= 3 || burstState.flash > 0.15) {
      ctx.font = "800 11px ui-monospace, monospace"; ctx.textAlign = "center";
      ctx.fillStyle = lit ? "#fef08a" : "#fbbf24";
      ctx.fillText(lit ? "5/5 ⚡" : `${burstState.outCount}/5`, px, py - ringR - 8);
    }
    ctx.restore();
  }

  // Secondary hand (drawn behind/paired with energy bridge!)
  if (liveHandsLm.length >= 2 && (appMode === "jutsu" || appMode === "fingers")) {
    const h2 = liveHandsLm[1];
    const p9a = liveHandLm[9];
    const sc2 = blowUp ? 420 : 320;
    const cy2 = blowUp ? y - 122 : y - 48;
    const pt2 = (i) => [x + (p9a.x - h2[i].x) * sc2, cy2 + (h2[i].y - p9a.y) * sc2];
    const [p1x, p1y] = pt(9);
    const [p2x, p2y] = pt2(9);
    const relCol = pairState.rel === "CROSS" ? "#38bdf8"
      : pairState.rel === "CLASP" || pairState.rel === "OPPOSED" ? "#f97316"
      : pairState.rel === "PARALLEL" ? "#4ade80" : "#64748b";

    ctx.save();
    ctx.strokeStyle = relCol;
    ctx.lineWidth = pairState.rel === "APART" ? 2 : 5;
    if (pairState.rel === "APART") ctx.setLineDash([8, 6]);
    ctx.beginPath(); ctx.moveTo(p1x, p1y); ctx.lineTo(p2x, p2y); ctx.stroke();
    ctx.setLineDash([]);

    drawArticulatedHand(ctx, h2, pt2, {
      baseColor: relCol,
      isSecondary: true,
      wireframe,
      alpha: 0.92,
    });

    const mx = (p1x + p2x) * 0.5, my = (p1y + p2y) * 0.5;
    const rGlyph = pairState.rel === "CROSS" ? "⊥ CROSS"
      : pairState.rel === "OPPOSED" ? "↔ OPPOSED"
      : pairState.rel === "PARALLEL" ? "‖ PARALLEL"
      : pairState.rel === "CLASP" ? "✦ CLASP" : "APART";
    ctx.font = "800 12px ui-monospace, monospace"; ctx.textAlign = "center";
    ctx.fillStyle = "rgba(8,13,24,0.88)";
    ctx.fillRect(mx - 58, my - 13, 116, 22);
    ctx.strokeStyle = relCol; ctx.lineWidth = 1.5;
    ctx.strokeRect(mx - 58, my - 13, 116, 22);
    ctx.fillStyle = relCol;
    ctx.fillText(rGlyph, mx, my + 2);
    ctx.restore();
  }

  // Primary articulated hand (NOT sticks!)
  const handColor = evaluator.degenerate && appMode !== "zones" && !showCompass ? "#ef4444" : col;
  drawArticulatedHand(ctx, liveHandLm, pt, {
    baseColor: handColor,
    wireframe,
    highlightTips: !showCompass && (appMode === "fingers" || appMode === "zones") ? burstState.tipOut : null,
    label: isVirtual ? "VIRTUAL" : null,
  });

  ctx.restore();
}

export function drawDummy(ctx, x, y, col, o, facing = 1, tNow = performance.now()) {
  const t = tNow * 0.001;
  const pose = o.pose || "idle";
  const dur = 24;
  const p = o.attackProgress != null ? o.attackProgress : (o.timer > 0 ? Math.max(0, Math.min(1, 1 - o.timer / dur)) : 0); // 0 -> 1 through move
  const isHit = (o.hit || 0) > 0;
  const airH = Math.max(0, FLOOR_Y - y);

  // 1. Grounded contact shadow (scales cleanly with jump height!)
  ctx.save();
  const shScale = Math.max(0.32, 1 - airH / 220);
  ctx.fillStyle = "rgba(0,0,0,0.42)";
  ctx.beginPath();
  ctx.ellipse(x, FLOOR_Y + 2, 28 * shScale, 6.5 * shScale, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(facing, 1);

  if (o.dodge > 0) ctx.globalAlpha = 0.36;

  // Compute articulated joint coordinates relative to feet (0, 0)
  const bob = Math.sin(t * 5.2) * 3.5;
  let hip = [0, -44 + bob];
  let neck = [0, -90 + bob];
  let head = [2, -108 + bob];
  let lEl = [-14, -70 + bob], lHand = [8, -68 + bob];
  let rEl = [16, -70 + bob], rHand = [26, -72 + bob];
  let lKnee = [-12, -22 + bob * 0.4], lFoot = [-20, 0];
  let rKnee = [14, -22 + bob * 0.4], rFoot = [18, 0];
  let spinRad = 0;

  // Move-specific keyframe rigs (high silhouette readability!)
  if (isHit) {
    hip = [-8, -46]; neck = [-24, -84]; head = [-34, -98];
    lEl = [-34, -68]; lHand = [-44, -52];
    rEl = [4, -74]; rHand = [18, -94];
    lKnee = [-2, -28]; lFoot = [12, -10];
    rKnee = [-18, -26]; rFoot = [-26, -4];
  } else if (pose === "roll_f" || pose === "roll_b") {
    const screenDir = pose === "roll_f" ? 1 : -1;
    const localDir = screenDir * facing;
    spinRad = localDir * p * Math.PI * 2;
    // Draw trailing afterimage ghost rings
    for (let g = 1; g <= 2; g++) {
      ctx.save();
      ctx.globalAlpha = 0.22 / g;
      ctx.translate(-localDir * g * 20, -34);
      ctx.strokeStyle = "#38bdf8"; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(0, 0, 26, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
    hip = [0, -28]; neck = [0, -48]; head = [12, -52];
    lEl = [-10, -32]; lHand = [8, -20];
    rEl = [14, -36]; rHand = [18, -18];
    lKnee = [12, -22]; lFoot = [-6, -16];
    rKnee = [16, -26]; rFoot = [-2, -14];
  } else if (pose === "walk_r" || pose === "walk_l") {
    const wPh = Math.sin(t * 14);
    hip = [0, -44 - Math.abs(wPh) * 4];
    neck = [6, -90 - Math.abs(wPh) * 4];
    head = [9, -108 - Math.abs(wPh) * 4];
    lEl = [-8 - wPh * 12, -70]; lHand = [6 - wPh * 16, -62];
    rEl = [8 + wPh * 12, -70]; rHand = [22 + wPh * 16, -62];
    lKnee = [wPh * 16, -22]; lFoot = [wPh * 24, -Math.max(0, wPh) * 10];
    rKnee = [-wPh * 16, -22]; rFoot = [-wPh * 24, -Math.max(0, -wPh) * 10];
  } else if (pose === "jump" || airH > 12) {
    hip = [0, -48]; neck = [4, -92]; head = [8, -110];
    lEl = [-18, -80]; lHand = [-8, -102];
    rEl = [18, -84]; rHand = [28, -108];
    lKnee = [-10, -30]; lFoot = [-24, -14];
    rKnee = [20, -34]; rFoot = [14, -12];
  } else if (pose === "jab") {
    const ext = Math.sin(p * Math.PI);
    hip = [6 * ext, -44]; neck = [14 * ext, -88]; head = [16 * ext, -106];
    lEl = [-16, -72]; lHand = [4, -66];
    rEl = [18 + ext * 16, -80]; rHand = [28 + ext * 44, -80];
    lKnee = [-16, -22]; lFoot = [-26, 0];
    rKnee = [18, -22]; rFoot = [24, 0];
  } else if (pose === "ftilt") {
    const ext = Math.sin(p * Math.PI);
    hip = [6 * ext, -48]; neck = [-12 * ext, -88]; head = [-16 * ext, -106];
    lEl = [-24, -72]; lHand = [-32, -56];
    rEl = [14, -76]; rHand = [34, -72];
    lKnee = [-8, -24]; lFoot = [-14, 0];
    rKnee = [22 + ext * 16, -54]; rFoot = [36 + ext * 48, -62];
  } else if (pose === "utilt") {
    const ext = Math.sin(p * Math.PI);
    hip = [0, -46]; neck = [-10 * ext, -88]; head = [-14 * ext, -106];
    lEl = [-20, -70]; lHand = [-28, -50];
    rEl = [16, -72]; rHand = [26, -54];
    lKnee = [-6, -24]; lFoot = [-12, 0];
    rKnee = [18, -74 - ext * 16]; rFoot = [28, -110 - ext * 28];
  } else if (pose === "dtilt") {
    hip = [0, -24]; neck = [8, -62]; head = [14, -78];
    lEl = [-14, -46]; lHand = [-22, -24];
    rEl = [18, -48]; rHand = [30, -34];
    lKnee = [-14, -12]; lFoot = [-26, 0];
    rKnee = [28, -12]; rFoot = [74, -4];
  } else if (pose === "upper") {
    hip = [6, -54]; neck = [12, -100]; head = [14, -118];
    lEl = [-14, -78]; lHand = [-4, -62];
    rEl = [24, -112]; rHand = [30, -158];
    lKnee = [-12, -26]; lFoot = [-18, -4];
    rKnee = [22, -38]; rFoot = [14, -18];
  } else if (pose === "fsmash") {
    const ext = Math.sin(p * Math.PI);
    hip = [14 * ext, -40]; neck = [28 * ext, -80]; head = [34 * ext, -98];
    lEl = [-18, -70]; lHand = [-28, -58];
    rEl = [28 + ext * 18, -74]; rHand = [42 + ext * 52, -74];
    lKnee = [-18, -22]; lFoot = [-36, 0];
    rKnee = [26, -20]; rFoot = [38, 0];
  } else if (pose === "grab") {
    hip = [8, -42]; neck = [22, -82]; head = [26, -100];
    lEl = [12, -76]; lHand = [46, -72];
    rEl = [20, -70]; rHand = [58, -74];
    lKnee = [-14, -22]; lFoot = [-24, 0];
    rKnee = [18, -22]; rFoot = [30, 0];
  } else if (pose === "sideb" || pose === "chidori") {
    hip = [16, -42]; neck = [36, -76]; head = [48, -88];
    lEl = [-10, -76]; lHand = [-34, -72];
    rEl = [38, -72]; rHand = [72, -72];
    lKnee = [-18, -24]; lFoot = [-42, -6];
    rKnee = [26, -22]; rFoot = [40, 0];
  } else if (pose === "downb") {
    hip = [0, -30]; neck = [4, -68]; head = [6, -86];
    lEl = [-22, -60]; lHand = [-26, -34];
    rEl = [24, -60]; rHand = [28, -34];
    lKnee = [-22, -16]; lFoot = [-26, 0];
    rKnee = [22, -16]; rFoot = [26, 0];
  } else if (pose === "nspec" || pose === "fireball") {
    hip = [2, -40]; neck = [14, -84]; head = [18, -102];
    lEl = [16, -74]; lHand = [48, -72];
    rEl = [18, -70]; rHand = [54, -72];
    lKnee = [-16, -20]; lFoot = [-28, 0];
    rKnee = [20, -20]; rFoot = [32, 0];
  } else if (pose === "guard") {
    hip = [0, -34]; neck = [2, -74]; head = [4, -92];
    lEl = [12, -68]; lHand = [14, -90];
    rEl = [20, -68]; rHand = [22, -92];
    lKnee = [-18, -18]; lFoot = [-24, 0];
    rKnee = [18, -18]; rFoot = [24, 0];
  }

  // Tumble spin on heavy knockback above 100%
  if (isHit && (o.pct || 0) >= 100 && Math.abs(o.vx || 0) > 4) {
    spinRad = Math.sign(o.vx || 1) * facing * (t * 14);
  }

  // Anticipation & overshoot squash/stretch for juicy impact feel!
  let sx = 1, sy = 1;
  if (o.attackTiming && p < 0.45) {
    sx = 0.92; sy = 1.07; // wind-up anticipation coil
  } else if (o.attackTiming && p >= 0.45 && p <= 0.62) {
    sx = 1.14; sy = 0.91; // snappy overshoot stretch on active frame
  } else if (pose === "jump" && (o.vy || 0) < -6) {
    sx = 0.88; sy = 1.14; // takeoff stretch
  } else if (isHit && (o.hit || 0) > 13) {
    sx = 1.18; sy = 0.84; // hit-impact squash
  }
  if (sx !== 1 || sy !== 1) ctx.scale(sx, sy);

  // Apply somersault / tumble spin centered on torso
  if (spinRad !== 0) {
    ctx.translate(0, -34);
    ctx.rotate(spinRad);
    ctx.translate(0, 34);
  }

  // Move VFX behind fighter (impact cones, layered smear arcs, shockwaves, lightning!)
  if (pose === "jab" || pose === "fsmash") {
    ctx.save();
    const reach = pose === "fsmash" ? 148 : 96;
    const g = ctx.createLinearGradient(rHand[0] - 20, rHand[1], rHand[0] + reach * 0.65, rHand[1]);
    g.addColorStop(0, "rgba(255,255,255,0.0)");
    g.addColorStop(0.5, col);
    g.addColorStop(1, "rgba(255,255,255,0.95)");
    ctx.fillStyle = g;
    ctx.globalAlpha = Math.max(0.22, 1 - p * 0.55);
    ctx.beginPath();
    ctx.moveTo(rHand[0] - 12, rHand[1] - (pose === "fsmash" ? 22 : 16));
    ctx.lineTo(rHand[0] + reach * 0.72, rHand[1]);
    ctx.lineTo(rHand[0] - 12, rHand[1] + (pose === "fsmash" ? 22 : 16));
    ctx.closePath();
    ctx.fill();
    if (pose === "fsmash" && p > 0.35 && p < 0.75) {
      ctx.strokeStyle = "rgba(255,255,255,0.9)";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(rHand[0] - 18, rHand[1], 68, -0.7, 0.7);
      ctx.stroke();
    }
    ctx.restore();
  } else if (pose === "ftilt" || pose === "utilt") {
    ctx.save();
    ctx.lineCap = "round";
    for (const [lw, scCol, al] of [[14 * (1 - p * 0.35), col, 0.68], [5 * (1 - p * 0.35), "#ffffff", 0.9]]) {
      ctx.strokeStyle = scCol;
      ctx.lineWidth = lw;
      ctx.globalAlpha = al;
      ctx.beginPath();
      if (pose === "ftilt") ctx.arc(10, -56, 78, -0.82, 0.62);
      else ctx.arc(0, -68, 76, -1.98, -0.30);
      ctx.stroke();
    }
    ctx.restore();
  } else if (pose === "upper") {
    ctx.save();
    ctx.lineCap = "round";
    ctx.strokeStyle = "#c084fc";
    ctx.lineWidth = 12 * (1 - p * 0.3);
    ctx.globalAlpha = 0.78;
    ctx.beginPath();
    ctx.arc(10, -96, 58, 0.25, -1.65, true);
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,255,255,0.88)";
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.restore();
  } else if (pose === "downb") {
    ctx.save();
    ctx.strokeStyle = "#a855f7";
    ctx.lineWidth = 5;
    ctx.globalAlpha = Math.max(0.15, 1 - p);
    ctx.beginPath();
    ctx.ellipse(0, 0, 28 + p * 96, 8 + p * 18, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  } else if (pose === "nspec") {
    ctx.save();
    ctx.shadowColor = col; ctx.shadowBlur = 22;
    ctx.fillStyle = "#e9d5ff";
    ctx.beginPath(); ctx.arc(rHand[0] + 14, rHand[1], 14 + Math.sin(t * 24) * 3, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  } else if (pose === "grab") {
    ctx.save();
    ctx.strokeStyle = "#2dd4bf"; ctx.lineWidth = 4;
    ctx.setLineDash([7, 5]);
    ctx.beginPath(); ctx.moveTo(rHand[0], rHand[1]); ctx.lineTo(rHand[0] + 74, rHand[1]); ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath(); ctx.arc(rHand[0] + 74, rHand[1], 10, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  } else if (pose === "chidori") {
    ctx.save();
    ctx.strokeStyle = "#7dd3fc"; ctx.lineWidth = 3;
    ctx.shadowColor = "#38bdf8"; ctx.shadowBlur = 14;
    for (let k = 0; k < 4; k++) {
      ctx.beginPath();
      ctx.moveTo(rHand[0], rHand[1]);
      ctx.lineTo(rHand[0] + (Math.random() - 0.3) * 44, rHand[1] + (Math.random() - 0.5) * 44);
      ctx.lineTo(rHand[0] + (Math.random() - 0.2) * 66, rHand[1] + (Math.random() - 0.5) * 58);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Flowing fighting-game headband scarf (gives instant personality & motion read!)
  if (o.hasScarf !== false) {
    ctx.save();
    ctx.strokeStyle = "#f97316";
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(head[0] - 12, head[1] - 4);
    const wave1 = Math.sin(t * 10) * 6;
    const wave2 = Math.cos(t * 10) * 9;
    ctx.quadraticCurveTo(head[0] - 32, head[1] - 8 + wave1, head[0] - 54, head[1] + 6 + wave2);
    ctx.stroke();
    ctx.restore();
  }

  // Helper to draw articulated 2-bone limb
  const limb = (a, b, c, w) => {
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.lineTo(c[0], c[1]);
    ctx.lineWidth = w;
    ctx.stroke();
  };

  const mainCol = isHit ? "#ffffff" : col;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // Back limbs (slightly darker for 3D depth!)
  ctx.strokeStyle = isHit ? "#e2e8f0" : "rgba(255,255,255,0.28)";
  limb(hip, lKnee, lFoot, 7.5);
  limb(neck, lEl, lHand, 6.5);

  // Core torso + head + main limbs
  ctx.strokeStyle = mainCol;
  ctx.lineWidth = 9;
  ctx.beginPath(); ctx.moveTo(hip[0], hip[1]); ctx.lineTo(neck[0], neck[1]); ctx.stroke();

  limb(hip, rKnee, rFoot, 8);
  limb(neck, rEl, rHand, 7.5);

  // Head + visor band
  ctx.fillStyle = isHit ? "#ffffff" : "#0b1220";
  ctx.beginPath(); ctx.arc(head[0], head[1], 16, 0, Math.PI * 2); ctx.fill();
  ctx.lineWidth = 6.5;
  ctx.strokeStyle = mainCol;
  ctx.stroke();
  if (!isHit) {
    ctx.fillStyle = mainCol;
    ctx.fillRect(head[0] + 2, head[1] - 4, 12, 5);
  }

  // Glove dot on lead fist for crisp attack tracking
  ctx.fillStyle = pose === "fsmash" ? "#fde047" : isHit ? "#fff" : mainCol;
  ctx.beginPath(); ctx.arc(rHand[0], rHand[1], pose === "fsmash" ? 10 : 7, 0, Math.PI * 2); ctx.fill();

  // Shimmering hexagonal Shield Dome
  if ((o.shield || 0) > 0) {
    ctx.save();
    ctx.translate(0, -56);
    ctx.fillStyle = "rgba(56,189,248,0.20)";
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 + t * 0.8;
      const sx = Math.cos(a) * 68, sy = Math.sin(a) * 68;
      if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
    }
    ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}
