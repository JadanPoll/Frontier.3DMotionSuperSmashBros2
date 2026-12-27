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

export function drawBoxingHud(ctx, boxState) {
  const activeShape = boxState.shape;
  const cx = 360, cy = 236;

  ctx.save();
  const dirs = [
    { k: "UP",     x: cx,       y: cy - 78, lbl: "↑ U-TILT / UP-B" },
    { k: "DOWN",   x: cx,       y: cy + 56, lbl: "↓ D-TILT / DN-B" },
    { k: "LEFT",   x: cx - 122, y: cy - 10, lbl: "← BACK" },
    { k: "RIGHT",  x: cx + 122, y: cy - 10, lbl: "→ F-TILT / SIDE-B" },
    { k: "CENTER", x: cx,       y: cy - 10, lbl: "JAB / NEUT-B" },
  ];
  for (const d of dirs) {
    const on = boxState.dir === d.k && activeShape !== "FLAT_SHIELD";
    const col = activeShape === "TEETH" ? "#c084fc" : "#4ade80";
    const w = d.k === "CENTER" ? 96 : 112, h = 28;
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

  const shOn = activeShape === "FLAT_SHIELD";
  ctx.fillStyle = shOn ? "rgba(56,189,248,0.55)" : "rgba(56,189,248,0.12)";
  ctx.fillRect(140, FLOOR_Y - 24, 440, 22);
  ctx.strokeStyle = shOn ? "#e0f2fe" : "rgba(56,189,248,0.5)";
  ctx.lineWidth = shOn ? 3 : 1.5;
  ctx.strokeRect(140, FLOOR_Y - 24, 440, 22);
  ctx.font = "800 11px ui-monospace, monospace"; ctx.textAlign = "center";
  ctx.fillStyle = shOn ? "#e0f2fe" : "#7dd3fc";
  ctx.fillText(shOn ? "🛡 SHIELD ACTIVE (flick ←/→ to ROLL!)" : "▼ FLAT HAND HERE = SHIELD (L) · flick ←/→ = ROLL", 360, FLOOR_Y - 9);

  const pills = [
    { id: "FIST",        lbl: "👊 FIST",      col: "#94a3b8" },
    { id: "SNAKE",       lbl: "🐍 SNAKE · A", col: "#4ade80" },
    { id: "FISH",        lbl: "🐟 FISH · Z",  col: "#2dd4bf" },
    { id: "TEETH",       lbl: "🦷 TEETH · B", col: "#c084fc" },
    { id: "FLAT_SHIELD", lbl: "🛡 FLAT · L",  col: "#38bdf8" },
  ];
  pills.forEach((p, idx) => {
    const px = 140 + idx * 96, py = 62, pw = 90, ph = 28;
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
  const jawCol = boxState.jawGap < 0.34 ? "#2dd4bf" : boxState.jawGap >= 0.74 ? "#c084fc" : "#4ade80";
  const topCol = boxState.topSpread < 0.42 ? "#4ade80" : "#f59e0b";
  const extVal = boxState.ext ?? 1.7;
  const extCol = extVal < 1.24 ? "#94a3b8" : "#4ade80";
  drawMeter(140, 98, 152, "JAW", boxState.jawGap, 1.2, [0.34, 0.74], jawCol);
  drawMeter(301, 98, 152, "TOP", boxState.topSpread, 0.9, [0.42], topCol);
  drawMeter(462, 98, 152, "EXT", extVal, 2.2, [1.24], extCol);
  ctx.restore();
}

export function drawPlayerVisual(ctx, x, y, col, shield, {
  appMode, coordMode, gain, liveBodyLm, liveHandsLm, evaluator, wireframe = false, isVirtual = false,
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
    ? (i) => evaluator.mapZonePoint(liveHandLm[i], liveHandLm[0], gain)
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

export function drawDummy(ctx, x, y, col, o) {
  ctx.save(); ctx.translate(x, y);
  if (o.shield > 0) {
    ctx.beginPath(); ctx.arc(0, -68, 66, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(56,189,248,0.22)"; ctx.fill();
    ctx.strokeStyle = "#38bdf8"; ctx.lineWidth = 3; ctx.stroke();
  }
  if (o.dodge > 0) ctx.globalAlpha = 0.35;
  ctx.strokeStyle = o.hit > 0 ? "#ffffff" : col; ctx.lineWidth = 8; ctx.lineCap = "round";
  ctx.beginPath(); ctx.arc(0, -112, 18, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, -94); ctx.lineTo(0, -40);
  ctx.moveTo(0, -40); ctx.lineTo(-22, 0); ctx.moveTo(0, -40); ctx.lineTo(22, 0); ctx.stroke();
  ctx.beginPath();
  if (o.pose === "jab" || o.pose === "fsmash") { ctx.moveTo(0, -80); ctx.lineTo(66, -80); ctx.moveTo(0, -80); ctx.lineTo(-20, -56); }
  else if (o.pose === "upper") { ctx.moveTo(0, -80); ctx.lineTo(34, -138); ctx.moveTo(0, -80); ctx.lineTo(-20, -56); }
  else { ctx.moveTo(0, -80); ctx.lineTo(28, -56); ctx.moveTo(0, -80); ctx.lineTo(-26, -56); }
  ctx.stroke(); ctx.restore();
}
