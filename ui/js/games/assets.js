// Self-contained procedural sprite assets (MIT-clean, zero external network dependencies).
// Gives our Explore (creature-catch) and Race (arcade kart) discs instant Nintendo/SEGA charm at 60 FPS!

export function drawCreatureSprite(ctx, cx, cy, r, kind = 0, bob = 0) {
  const palette = [
    { body: "#38bdf8", belly: "#e0f2fe", ear: "#0284c7", eye: "#0f172a" }, // Sky Puff
    { body: "#4ade80", belly: "#dcfce7", ear: "#15803d", eye: "#0f172a" }, // Leaf Sprout
    { body: "#fbbf24", belly: "#fef3c7", ear: "#d97706", eye: "#0f172a" }, // Volt Chick
    { body: "#c084fc", belly: "#f3e8ff", ear: "#7e22ce", eye: "#0f172a" }, // Star Kit
  ];
  const p = palette[Math.abs(kind) % palette.length];
  ctx.save();
  ctx.translate(cx, cy + bob);
  // Ears / crest
  ctx.fillStyle = p.ear;
  ctx.beginPath(); ctx.ellipse(-r * 0.48, -r * 0.72, r * 0.24, r * 0.44, -0.35, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(r * 0.48, -r * 0.72, r * 0.24, r * 0.44, 0.35, 0, Math.PI * 2); ctx.fill();
  // Round plush body
  ctx.fillStyle = p.body;
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = Math.max(1.5, r * 0.10);
  ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  // Soft belly patch
  ctx.fillStyle = p.belly;
  ctx.beginPath(); ctx.ellipse(0, r * 0.30, r * 0.56, r * 0.44, 0, 0, Math.PI * 2); ctx.fill();
  // Expressive eyes + blush
  ctx.fillStyle = p.eye;
  ctx.beginPath(); ctx.arc(-r * 0.30, -r * 0.12, Math.max(1.8, r * 0.14), 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(r * 0.30, -r * 0.12, Math.max(1.8, r * 0.14), 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.beginPath(); ctx.arc(-r * 0.34, -r * 0.17, Math.max(0.9, r * 0.05), 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(r * 0.26, -r * 0.17, Math.max(0.9, r * 0.05), 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "rgba(251,113,133,0.65)";
  ctx.beginPath(); ctx.ellipse(-r * 0.52, r * 0.08, r * 0.16, r * 0.09, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(r * 0.52, r * 0.08, r * 0.16, r * 0.09, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

export function drawKartSprite(ctx, cx, cy, cw, col, { isPlayer = false, steer = 0, braking = false, nitro = false, hopY = 0 } = {}) {
  const ch = cw * 0.48;
  ctx.save();
  ctx.translate(cx, cy);
  if (isPlayer) ctx.rotate(steer * 0.11);
  // Ground shadow
  ctx.fillStyle = "rgba(15,23,42,0.28)";
  ctx.beginPath(); ctx.ellipse(0, isPlayer ? hopY * 0.30 : 2, cw * 0.58, ch * 0.22, 0, 0, Math.PI * 2); ctx.fill();
  // Chunky kart tires
  ctx.fillStyle = "#0f172a";
  ctx.beginPath(); ctx.roundRect(-cw * 0.52, -ch * 0.38, cw * 0.20, ch * 0.38, cw * 0.05); ctx.fill();
  ctx.beginPath(); ctx.roundRect(cw * 0.32, -ch * 0.38, cw * 0.20, ch * 0.38, cw * 0.05); ctx.fill();
  // Chassis body with racing stripe
  ctx.fillStyle = col;
  ctx.beginPath(); ctx.roundRect(-cw * 0.50, -ch * 0.74, cw, ch * 0.56, cw * 0.14); ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.fillRect(-cw * 0.08, -ch * 0.74, cw * 0.16, ch * 0.54);
  // Rear spoiler wing
  ctx.fillStyle = "#0f172a";
  ctx.beginPath(); ctx.roundRect(-cw * 0.46, -ch * 0.90, cw * 0.92, ch * 0.16, cw * 0.06); ctx.fill();
  // Helmeted driver head + visor
  ctx.fillStyle = "#f8fafc";
  ctx.strokeStyle = "#0f172a"; ctx.lineWidth = Math.max(1.2, cw * 0.025);
  ctx.beginPath(); ctx.arc(0, -ch * 1.06, cw * 0.19, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = col;
  ctx.beginPath(); ctx.arc(0, -ch * 1.12, cw * 0.14, Math.PI, 0); ctx.fill();
  // Taillights
  ctx.fillStyle = isPlayer && braking ? "#ff2a2a" : "#991b1b";
  ctx.fillRect(-cw * 0.44, -ch * 0.52, cw * 0.18, ch * 0.14);
  ctx.fillRect(cw * 0.26, -ch * 0.52, cw * 0.18, ch * 0.14);
  // Twin nitro jets when PEACE turbo is active
  if (isPlayer && nitro) {
    const fLen = ch * (0.48 + Math.random() * 0.36);
    ctx.fillStyle = "#38bdf8";
    ctx.beginPath(); ctx.ellipse(-cw * 0.22, -ch * 0.08, cw * 0.09, fLen * 0.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(cw * 0.22, -ch * 0.08, cw * 0.09, fLen * 0.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath(); ctx.ellipse(-cw * 0.22, -ch * 0.12, cw * 0.04, fLen * 0.25, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(cw * 0.22, -ch * 0.12, cw * 0.04, fLen * 0.25, 0, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

export function drawSplitBadge(ctx, x, y, label, col) {
  ctx.save();
  ctx.fillStyle = col;
  ctx.beginPath(); ctx.roundRect(x, y, 36, 20, 6); ctx.fill();
  ctx.font = "900 11px ui-monospace, monospace";
  ctx.textAlign = "center";
  ctx.fillStyle = "#ffffff";
  ctx.fillText(label, x + 18, y + 14);
  ctx.restore();
}
