// Pure 3D-invariant gesture lab & diagnostics engine for the Dojo tab.
// Organized into robustness categories for systematic real-hand profiling & simulation:
//   core     - Baked-in Arena gestures
//   rot_safe - Binary 4-finger masks & huge thumb margins (robust to X/Y/Z tilt)
//   z_risk   - Pairwise 3D contacts & fine splays (crisp front-on, sensitive to Z-axis degeneracy)
//   orient   - Orthogonal palm orientation modifiers (multiplies any finger shape)

const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));

const quantile = (arr, q) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const idx = Math.max(0, Math.min(s.length - 1, Math.round(q * (s.length - 1))));
  return s[idx];
};

// Shared sub-predicates so mutually exclusive shapes never collide.
const isJumpShape = (m) => m.idxExt >= 1.50 && m.midExt <= 1.28 && m.pinkyExt <= 1.15 && m.otherExt <= 1.35 && m.idxLead >= 0.35 && m.tAng >= 32 && m.jawGap >= 0.70;
const isPeaceShape = (m) => m.idxExt >= 1.48 && m.midExt >= 1.48 && m.ringExt <= 1.15 && m.pinkyExt <= 1.15 && m.imSpread >= 0.32;
const isUBladeShape = (m) => m.idxExt >= 1.48 && m.midExt >= 1.48 && m.ringExt <= 1.15 && m.pinkyExt <= 1.15 && m.imSpread < 0.28;
const isIndexOnlyShape = (m) => m.idxExt >= 1.50 && m.midExt <= 1.28 && m.ringExt <= 1.25 && m.pinkyExt <= 1.25 && m.tAng < 32;
const isMiddleOnlyShape = (m) => m.midExt >= 1.50 && m.idxExt <= 1.28 && m.ringExt <= 1.25 && m.pinkyExt <= 1.25;
const isPinkyOnlyShape = (m) => m.pinkyExt >= 1.40 && m.idxExt <= 1.28 && m.midExt <= 1.28 && m.ringExt <= 1.35 && m.tAng < 34;
const isStarfishShape = (m) => m.ext >= 1.68 && m.topSpread >= 0.50 && m.jawGap >= 1.05 && !isVulcanShape(m) && !isThreeWShape(m);
const isThreeWShape = (m) => m.idxExt >= 1.46 && m.midExt >= 1.48 && m.ringExt >= 1.42 && m.pinkyExt <= 0.95;
const isThreeBackShape = (m) => m.idxExt <= 1.28 && m.midExt >= 1.46 && m.ringExt >= 1.42 && m.pinkyExt >= 1.38 && m.tiDist > 0.32;
const isRingDropShape = (m) => m.idxExt >= 1.46 && m.midExt >= 1.46 && m.ringExt <= 1.26 && m.pinkyExt >= 1.38 && !isRingOkShape(m);
const isRockShape = (m) => m.idxExt >= 1.48 && m.pinkyExt >= 1.40 && m.midExt <= 1.32 && m.ringExt <= 1.32 && m.tAng < 46;
const isIlyShape = (m) => m.idxExt >= 1.48 && m.pinkyExt >= 1.40 && m.midExt <= 1.32 && m.ringExt <= 1.32 && m.tAng >= 46;
const isShakaShape = (m) => m.tAng >= 34 && m.pinkyExt >= 1.40 && m.idxExt <= 1.28 && m.midExt <= 1.28 && m.ringExt <= 1.45;
const isThumbsUpShape = (m) => m.ext < 1.24 && m.idxExt <= 1.32 && m.midExt <= 1.32 && m.ringExt <= 1.32 && m.pinkyExt <= 1.32 && m.tAng >= 36 && m.thumbDy < -0.10;
const isThumbsDownShape = (m) => m.ext < 1.24 && m.idxExt <= 1.32 && m.midExt <= 1.32 && m.ringExt <= 1.32 && m.pinkyExt <= 1.32 && m.tAng >= 36 && m.thumbDy >= 0.10;

// Winner-take-all closest fingertip to thumb (eliminates OK_RING/MIDDLE_OK/RING_OK/PINKY_OK overlap)
const closestThumbTip = (m) => {
  const entries = [["i", m.tiDist], ["m", m.tmDist], ["r", m.trDist], ["p", m.tpDist]];
  entries.sort((a, b) => a[1] - b[1]);
  return entries[0];
};
const isOkRingShape = (m) => { const [k, d] = closestThumbTip(m); return k === "i" && d <= 0.30 && m.other3Avg >= 1.42; };
const isMidOkShape = (m) => { const [k, d] = closestThumbTip(m); return k === "m" && d <= 0.32 && m.idxExt >= 1.42 && m.ringExt >= 1.38 && m.pinkyExt >= 1.34; };
const isRingOkShape = (m) => { const [k, d] = closestThumbTip(m); return k === "r" && d <= 0.32 && m.idxExt >= 1.42 && m.midExt >= 1.42 && m.pinkyExt >= 1.34; };
const isPinkyOkShape = (m) => { const [k, d] = closestThumbTip(m); return k === "p" && d <= 0.32 && m.idxExt >= 1.42 && m.midExt >= 1.42 && m.ringExt >= 1.38 && !isThreeWShape(m); };
const isVulcanShape = (m) => m.idxExt >= 1.48 && m.midExt >= 1.50 && m.ringExt >= 1.44 && m.pinkyExt >= 1.36 && m.mrSpread >= 0.42 && m.mrRatio >= 1.35;

// Visual 5-finger diagram helper: renders crisp mini hand silhouettes (no guessing what "Scout 3" means!)
export const DOJO_POSE_SPEC = {
  FIST:        { t: 0, i: 0, m: 0, r: 0, p: 0 },
  SNAKE:       { t: 0, i: 1, m: 1, r: 1, p: 1, tight: true },
  FISH:        { t: 1, i: 1, m: 1, r: 1, p: 1, touch: "im" },
  TEETH:       { t: 2, i: 1, m: 1, r: 1, p: 1, tight: true },
  JUMP:        { t: 2, i: 1, m: 0, r: 0, p: 0 },
  STARFISH:    { t: 2, i: 1, m: 1, r: 1, p: 1, splay: true },
  PEACE:       { t: 0, i: 1, m: 1, r: 0, p: 0, split: "im" },
  U_BLADE:     { t: 0, i: 1, m: 1, r: 0, p: 0, tight: true },
  INDEX_ONLY:  { t: 0, i: 1, m: 0, r: 0, p: 0 },
  MIDDLE_ONLY: { t: 0, i: 0, m: 1, r: 0, p: 0 },
  PINKY_ONLY:  { t: 0, i: 0, m: 0, r: 0, p: 1 },
  THREE_W:     { t: 0, i: 1, m: 1, r: 1, p: 0 },
  THREE_BACK:  { t: 0, i: 0, m: 1, r: 1, p: 1 },
  RING_DROP:   { t: 0, i: 1, m: 1, r: 0, p: 1 },
  ROCK:        { t: 0, i: 1, m: 0, r: 0, p: 1 },
  ILY:         { t: 2, i: 1, m: 0, r: 0, p: 1 },
  SHAKA:       { t: 2, i: 0, m: 0, r: 0, p: 1 },
  THUMBS_UP:   { t: 3, i: 0, m: 0, r: 0, p: 0 },
  THUMBS_DOWN: { t: -1, i: 0, m: 0, r: 0, p: 0 },
  OK_RING:     { t: 1, i: 0, m: 1, r: 1, p: 1, touch: "i" },
  MIDDLE_OK:   { t: 1, i: 1, m: 0, r: 1, p: 1, touch: "m" },
  RING_OK:     { t: 1, i: 1, m: 1, r: 0, p: 1, touch: "r" },
  PINKY_OK:    { t: 1, i: 1, m: 1, r: 1, p: 0, touch: "p" },
  VULCAN:      { t: 1, i: 1, m: 1, r: 1, p: 1, split: "mr" },
  PALM_BACK:   { t: 1, i: 1, m: 1, r: 1, p: 1, back: true },
};

export function renderHandDiagramSvg(id, size = 34) {
  const s = DOJO_POSE_SPEC[id] || DOJO_POSE_SPEC.FIST;
  const fg = s.back ? "#c084fc" : "#4ade80";
  const off = "rgba(148,163,184,0.28)";
  const imGap = s.split === "im" ? 3 : 0;
  const mrGap = s.split === "mr" ? 5 : 0;
  const xs = [18 - imGap, 26 + imGap - mrGap * 0.5, 34 + mrGap * 0.5, 42 + mrGap * 0.8];
  const lens = [21, 24, 21, 16];
  const keys = ["i", "m", "r", "p"];
  const palmCol = s.back ? "rgba(168,85,247,0.28)" : "rgba(56,189,248,0.20)";
  const palmStroke = s.back ? "#c084fc" : "rgba(148,163,184,0.45)";
  const fingers = keys.map((k, idx) => {
    const up = s[k] === 1;
    const h = up ? lens[idx] : 7;
    const x = xs[idx];
    const y = 30 - h;
    const touchThis = s.touch === k || (s.touch === "im" && (k === "i" || k === "m"));
    return `<rect x="${x - 2.6}" y="${y}" width="5.2" height="${h}" rx="2.6" fill="${up ? fg : off}" />`
      + (touchThis ? `<circle cx="${x}" cy="${y + 2}" r="4" fill="none" stroke="#fbbf24" stroke-width="1.8" />` : "");
  }).join("");
  // Thumb: 0 tucked, 1 inward/pinch, 2 swung out, 3 UP, -1 DOWN
  let thumb = `<rect x="8" y="29" width="7" height="5" rx="2.5" fill="${off}" />`;
  if (s.t === 1) thumb = `<line x1="13" y1="36" x2="18" y2="21" stroke="#fbbf24" stroke-width="4.5" stroke-linecap="round" />`;
  else if (s.t === 2) thumb = `<line x1="13" y1="36" x2="4" y2="25" stroke="${fg}" stroke-width="4.5" stroke-linecap="round" />`;
  else if (s.t === 3) thumb = `<line x1="13" y1="35" x2="9" y2="11" stroke="${fg}" stroke-width="4.8" stroke-linecap="round" />`;
  else if (s.t === -1) thumb = `<line x1="13" y1="36" x2="9" y2="49" stroke="${fg}" stroke-width="4.8" stroke-linecap="round" />`;
  const backLabel = s.back ? `<text x="30" y="42" text-anchor="middle" font-size="8" font-weight="900" fill="#e9d5ff">BACK</text>` : "";
  const w = Math.round(size * 1.15);
  return `<svg width="${w}" height="${size}" viewBox="0 0 58 52" aria-hidden="true" style="flex:0 0 auto;">
    <rect x="13" y="28" width="32" height="19" rx="7" fill="${palmCol}" stroke="${palmStroke}" stroke-width="1.6" />
    ${fingers}${thumb}${backLabel}
  </svg>`;
}

export const DOJO_GESTURES = [
  // --- Core: Baked-in Arena Gestures ---
  {
    id: "FIST",
    group: "core",
    icon: "👊",
    name: "Fist",
    role: "Core · Roll",
    tip: "Curl all 4 fingers tight, thumb tucked. Twist wrist ←/→ to roll.",
    checks: [
      { key: "ext",      op: "<=", val: 1.24, label: "EXT" },
      { key: "idxExt",   op: "<=", val: 1.38, label: "IDX" },
      { key: "midExt",   op: "<=", val: 1.38, label: "MID" },
      { key: "pinkyExt", op: "<=", val: 1.38, label: "PNK" },
      { key: "tAng",     op: "<=", val: 36,   label: "ANG°" },
    ],
    classify: (m) => m.ext < 1.24 && m.idxExt <= 1.38 && m.midExt <= 1.38 && m.pinkyExt <= 1.38 && m.tAng < 36,
  },
  {
    id: "SNAKE",
    group: "core",
    icon: "🐍",
    name: "Snake",
    role: "Core · A",
    tip: "Extend all 4 fingers flat with thumb tucked parallel along palm.",
    checks: [
      { key: "ext",       op: ">=", val: 1.24, label: "EXT" },
      { key: "tAng",      op: "<=", val: 36,   label: "ANG°" },
      { key: "topSpread", op: "<=", val: 0.42, label: "TOP" },
      { key: "tiDist",    op: ">=", val: 0.30, label: "T-I" },
    ],
    classify: (m) => m.ext >= 1.24 && m.jawGap >= 0.30 && m.tAng < 36 && m.topSpread < 0.42 && !isOkRingShape(m) && !isMidOkShape(m) && !isRingOkShape(m) && !isPinkyOkShape(m) && !isVulcanShape(m),
  },
  {
    id: "FISH",
    group: "core",
    icon: "🐟",
    name: "Fish",
    role: "Core · Z Grab",
    tip: "Close thumb tip onto index+middle fingertips (beak pinch).",
    checks: [
      { key: "ext",       op: ">=", val: 1.24, label: "EXT" },
      { key: "jawGap",    op: "<=", val: 0.30, label: "JAW" },
      { key: "topSpread", op: "<=", val: 0.48, label: "TOP" },
    ],
    classify: (m) => m.ext >= 1.24 && m.jawGap < 0.30 && m.topSpread < 0.48 && !isOkRingShape(m) && !isMidOkShape(m) && !isRingOkShape(m) && !isPinkyOkShape(m),
  },
  {
    id: "TEETH",
    group: "core",
    icon: "🦷",
    name: "Teeth",
    role: "Core · B",
    tip: "Open thumb wide AWAY from extended fingers (mouth open).",
    checks: [
      { key: "ext",    op: ">=", val: 1.24, label: "EXT" },
      { key: "tAng",   op: ">=", val: 34,   label: "ANG°" },
      { key: "jawGap", op: ">=", val: 0.72, label: "JAW" },
    ],
    classify: (m) => m.ext >= 1.24 && m.tAng >= 34 && m.jawGap >= 0.72 && !isJumpShape(m) && !isShakaShape(m) && !isIlyShape(m) && !isPeaceShape(m) && !isUBladeShape(m) && !isStarfishShape(m) && !isThreeWShape(m) && !isThreeBackShape(m) && !isRingDropShape(m) && !isVulcanShape(m),
  },
  {
    id: "JUMP",
    group: "core",
    icon: "👆",
    name: "L-Shape / Gun",
    role: "Core · Jump",
    tip: "Thumb out + index up, curl middle, ring, pinky.",
    checks: [
      { key: "idxExt",   op: ">=", val: 1.50, label: "IDX" },
      { key: "midExt",   op: "<=", val: 1.28, label: "MID" },
      { key: "pinkyExt", op: "<=", val: 1.15, label: "PNK" },
      { key: "otherExt", op: "<=", val: 1.35, label: "OTH" },
      { key: "idxLead",  op: ">=", val: 0.35, label: "LEAD" },
      { key: "tAng",     op: ">=", val: 32,   label: "ANG°" },
      { key: "jawGap",   op: ">=", val: 0.70, label: "JAW" },
    ],
    classify: isJumpShape,
  },
  {
    id: "STARFISH",
    group: "core",
    icon: "⭐",
    name: "Starfish",
    role: "Core · Reserved",
    tip: "Spread all 5 fingers wide apart.",
    checks: [
      { key: "ext",       op: ">=", val: 1.68, label: "EXT" },
      { key: "topSpread", op: ">=", val: 0.50, label: "TOP" },
      { key: "jawGap",    op: ">=", val: 1.05, label: "JAW" },
    ],
    classify: isStarfishShape,
  },

  // --- Rotation-Safe (3D-Robust Binary Masks & Huge Margins) ---
  {
    id: "PEACE",
    group: "rot_safe",
    icon: "✌️",
    name: "Peace / V",
    role: "3D-Safe · [1100]",
    tip: "Extend & spread index + middle, curl ring + pinky.",
    checks: [
      { key: "idxExt",   op: ">=", val: 1.48, label: "IDX" },
      { key: "midExt",   op: ">=", val: 1.48, label: "MID" },
      { key: "ringExt",  op: "<=", val: 1.15, label: "RNG" },
      { key: "pinkyExt", op: "<=", val: 1.15, label: "PNK" },
      { key: "imSpread", op: ">=", val: 0.32, label: "I-M" },
    ],
    classify: isPeaceShape,
  },
  {
    id: "U_BLADE",
    group: "rot_safe",
    icon: "🤞",
    name: "U-Blade",
    role: "3D-Safe · [1100]t",
    tip: "Index + middle pressed tight together, ring + pinky curled.",
    checks: [
      { key: "idxExt",   op: ">=", val: 1.48, label: "IDX" },
      { key: "midExt",   op: ">=", val: 1.48, label: "MID" },
      { key: "ringExt",  op: "<=", val: 1.15, label: "RNG" },
      { key: "pinkyExt", op: "<=", val: 1.15, label: "PNK" },
      { key: "imSpread", op: "<=", val: 0.28, label: "I-M" },
    ],
    classify: isUBladeShape,
  },
  {
    id: "INDEX_ONLY",
    group: "rot_safe",
    icon: "☝️",
    name: "Index #1",
    role: "3D-Safe · [1000]",
    tip: "Index straight up, thumb tucked in, other 3 curled.",
    checks: [
      { key: "idxExt",   op: ">=", val: 1.50, label: "IDX" },
      { key: "midExt",   op: "<=", val: 1.28, label: "MID" },
      { key: "ringExt",  op: "<=", val: 1.25, label: "RNG" },
      { key: "pinkyExt", op: "<=", val: 1.25, label: "PNK" },
      { key: "tAng",     op: "<=", val: 32,   label: "ANG°" },
    ],
    classify: isIndexOnlyShape,
  },
  {
    id: "MIDDLE_ONLY",
    group: "rot_safe",
    icon: "🖕",
    name: "Middle Only",
    role: "3D-Safe · [0100]",
    tip: "Pure binary mask test: middle up, other 3 curled.",
    checks: [
      { key: "midExt",   op: ">=", val: 1.50, label: "MID" },
      { key: "idxExt",   op: "<=", val: 1.28, label: "IDX" },
      { key: "ringExt",  op: "<=", val: 1.25, label: "RNG" },
      { key: "pinkyExt", op: "<=", val: 1.25, label: "PNK" },
    ],
    classify: isMiddleOnlyShape,
  },
  {
    id: "PINKY_ONLY",
    group: "rot_safe",
    icon: "🧷",
    name: "Pinky Only",
    role: "3D-Safe · [0001]",
    tip: "Pinky extended, thumb tucked in, other 3 curled.",
    checks: [
      { key: "pinkyExt", op: ">=", val: 1.40, label: "PNK" },
      { key: "idxExt",   op: "<=", val: 1.28, label: "IDX" },
      { key: "midExt",   op: "<=", val: 1.28, label: "MID" },
      { key: "ringExt",  op: "<=", val: 1.35, label: "RNG" },
      { key: "tAng",     op: "<=", val: 34,   label: "ANG°" },
    ],
    classify: isPinkyOnlyShape,
  },
  {
    id: "THREE_W",
    group: "rot_safe",
    icon: "3️⃣",
    name: "Scout Three",
    role: "3D-Safe · [1110]",
    tip: "Index + middle + ring up, pinky curled.",
    checks: [
      { key: "idxExt",   op: ">=", val: 1.46, label: "IDX" },
      { key: "midExt",   op: ">=", val: 1.48, label: "MID" },
      { key: "ringExt",  op: ">=", val: 1.42, label: "RNG" },
      { key: "pinkyExt", op: "<=", val: 1.22, label: "PNK" },
    ],
    classify: isThreeWShape,
  },
  {
    id: "THREE_BACK",
    group: "rot_safe",
    icon: "🫳",
    name: "Back Three",
    role: "3D-Safe · [0111]",
    tip: "Index curled down (no thumb touch), middle+ring+pinky up.",
    checks: [
      { key: "idxExt",   op: "<=", val: 1.28, label: "IDX" },
      { key: "midExt",   op: ">=", val: 1.46, label: "MID" },
      { key: "ringExt",  op: ">=", val: 1.42, label: "RNG" },
      { key: "pinkyExt", op: ">=", val: 1.38, label: "PNK" },
      { key: "tiDist",   op: ">=", val: 0.32, label: "T-I" },
    ],
    classify: isThreeBackShape,
  },
  {
    id: "RING_DROP",
    group: "rot_safe",
    icon: "🕸",
    name: "Ring Drop",
    role: "3D-Safe · [1101]",
    tip: "Ring curled down, index + middle + pinky up. Hard to misfire!",
    checks: [
      { key: "idxExt",   op: ">=", val: 1.46, label: "IDX" },
      { key: "midExt",   op: ">=", val: 1.46, label: "MID" },
      { key: "ringExt",  op: "<=", val: 1.26, label: "RNG" },
      { key: "pinkyExt", op: ">=", val: 1.38, label: "PNK" },
    ],
    classify: isRingDropShape,
  },
  {
    id: "ROCK",
    group: "rot_safe",
    icon: "🤘",
    name: "Rock / Horns",
    role: "3D-Safe · Ult",
    tip: "Index + pinky up, middle + ring curled, thumb tucked.",
    checks: [
      { key: "idxExt",   op: ">=", val: 1.48, label: "IDX" },
      { key: "pinkyExt", op: ">=", val: 1.40, label: "PNK" },
      { key: "midExt",   op: "<=", val: 1.32, label: "MID" },
      { key: "ringExt",  op: "<=", val: 1.32, label: "RNG" },
      { key: "tAng",     op: "<=", val: 46,   label: "ANG°" },
    ],
    classify: isRockShape,
  },
  {
    id: "ILY",
    group: "rot_safe",
    icon: "🤟",
    name: "I Love You",
    role: "3D-Safe · +Thumb",
    tip: "ROCK horns + thumb swung wide out.",
    checks: [
      { key: "idxExt",   op: ">=", val: 1.48, label: "IDX" },
      { key: "pinkyExt", op: ">=", val: 1.40, label: "PNK" },
      { key: "midExt",   op: "<=", val: 1.32, label: "MID" },
      { key: "ringExt",  op: "<=", val: 1.32, label: "RNG" },
      { key: "tAng",     op: ">=", val: 46,   label: "ANG°" },
    ],
    classify: isIlyShape,
  },
  {
    id: "SHAKA",
    group: "rot_safe",
    icon: "🤙",
    name: "Shaka",
    role: "3D-Safe · Special",
    tip: "Thumb out + pinky extended, curl index + middle.",
    checks: [
      { key: "tAng",     op: ">=", val: 34,   label: "ANG°" },
      { key: "pinkyExt", op: ">=", val: 1.40, label: "PNK" },
      { key: "idxExt",   op: "<=", val: 1.28, label: "IDX" },
      { key: "midExt",   op: "<=", val: 1.28, label: "MID" },
      { key: "ringExt",  op: "<=", val: 1.45, label: "RNG" },
    ],
    classify: isShakaShape,
  },
  {
    id: "THUMBS_UP",
    group: "rot_safe",
    icon: "👍",
    name: "Thumbs Up",
    role: "3D-Safe · [0000]+",
    tip: "Closed fist with thumb pointing UP.",
    checks: [
      { key: "ext",     op: "<=", val: 1.24,  label: "EXT" },
      { key: "tAng",    op: ">=", val: 36,    label: "ANG°" },
      { key: "thumbDy", op: "<=", val: -0.10, label: "TDY" },
    ],
    classify: isThumbsUpShape,
  },
  {
    id: "THUMBS_DOWN",
    group: "rot_safe",
    icon: "👎",
    name: "Thumbs Down",
    role: "3D-Safe · [0000]-",
    tip: "Closed fist with thumb pointing DOWN.",
    checks: [
      { key: "ext",     op: "<=", val: 1.24, label: "EXT" },
      { key: "tAng",    op: ">=", val: 36,   label: "ANG°" },
      { key: "thumbDy", op: ">=", val: 0.10, label: "TDY" },
    ],
    classify: isThumbsDownShape,
  },

  // --- Z-Axis Sensitive (Front-Facing Best; monitor pnx/pnz tilt!) ---
  {
    id: "OK_RING",
    group: "z_risk",
    icon: "👌",
    name: "OK Ring",
    role: "Z-Sens · ★ Easy",
    tip: "Touch thumb tip to index tip, keep 3 back fingers open.",
    checks: [
      { key: "tiDist",    op: "<=", val: 0.30, label: "T-I" },
      { key: "other3Avg", op: ">=", val: 1.42, label: "M+R+P" },
    ],
    classify: isOkRingShape,
  },
  {
    id: "MIDDLE_OK",
    group: "z_risk",
    icon: "🫰",
    name: "Middle OK",
    role: "Z-Sens · T-M",
    tip: "Touch thumb tip to middle tip, keep index/ring/pinky open.",
    checks: [
      { key: "tmDist",  op: "<=", val: 0.32, label: "T-M" },
      { key: "idxExt",  op: ">=", val: 1.42, label: "IDX" },
      { key: "ringExt", op: ">=", val: 1.38, label: "RNG" },
    ],
    classify: isMidOkShape,
  },
  {
    id: "RING_OK",
    group: "z_risk",
    icon: "🧘",
    name: "Ring OK",
    role: "Z-Sens · T-R",
    tip: "Touch thumb tip to ring tip, keep index/middle/pinky open.",
    checks: [
      { key: "trDist", op: "<=", val: 0.32, label: "T-R" },
      { key: "idxExt", op: ">=", val: 1.42, label: "IDX" },
      { key: "midExt", op: ">=", val: 1.42, label: "MID" },
    ],
    classify: isRingOkShape,
  },
  {
    id: "PINKY_OK",
    group: "z_risk",
    icon: "🫖",
    name: "Pinky OK",
    role: "Z-Sens · T-P",
    tip: "Touch thumb tip to pinky tip, keep index/middle/ring open.",
    checks: [
      { key: "tpDist", op: "<=", val: 0.32, label: "T-P" },
      { key: "idxExt", op: ">=", val: 1.42, label: "IDX" },
      { key: "midExt", op: ">=", val: 1.42, label: "MID" },
    ],
    classify: isPinkyOkShape,
  },
  {
    id: "VULCAN",
    group: "z_risk",
    icon: "🖖",
    name: "Vulcan / Spock",
    role: "Z-Sens · Gap",
    tip: "All 4 extended, split wide between middle & ring fingers.",
    checks: [
      { key: "mrSpread", op: ">=", val: 0.42, label: "M-R" },
      { key: "mrRatio",  op: ">=", val: 1.35, label: "MR/S" },
    ],
    classify: isVulcanShape,
  },

  // --- Orthogonal Orientation Modifiers ---
  {
    id: "PALM_BACK",
    group: "orient",
    icon: "🤚",
    name: "Back of Hand",
    role: "Orient · ★ 0 flk",
    tip: "Flip palm away from camera (orthogonal stance toggle!).",
    checks: [
      { key: "palmNz", op: "<=", val: -0.22, label: "PNZ" },
    ],
    classify: (m) => m.palmNz <= -0.22,
  },
];

export function computeDojoMetrics(lmIso) {
  const w = lmIso[0];
  const sc = Math.max(0.05, dist3(lmIso[9], w));
  const idxExt = dist3(lmIso[8], w) / sc;
  const midExt = dist3(lmIso[12], w) / sc;
  const ringExt = dist3(lmIso[16], w) / sc;
  const pinkyExt = dist3(lmIso[20], w) / sc;
  const ext = (idxExt + midExt + ringExt + pinkyExt) * 0.25;
  const otherExt = (midExt + ringExt + pinkyExt) / 3;
  const other3Avg = otherExt;
  const idxLead = idxExt - otherExt;

  const tx = (lmIso[8].x + lmIso[12].x) * 0.5;
  const ty = (lmIso[8].y + lmIso[12].y) * 0.5;
  const tz = ((lmIso[8].z || 0) + (lmIso[12].z || 0)) * 0.5;
  const jawGap = dist3(lmIso[4], { x: tx, y: ty, z: tz }) / sc;

  // Pairwise 3D thumb-to-tip distances
  const tiDist = dist3(lmIso[4], lmIso[8]) / sc;
  const tmDist = dist3(lmIso[4], lmIso[12]) / sc;
  const trDist = dist3(lmIso[4], lmIso[16]) / sc;
  const tpDist = dist3(lmIso[4], lmIso[20]) / sc;

  // Adjacent finger splays (for Peace, U-Blade, Vulcan)
  const imSpread = dist3(lmIso[8], lmIso[12]) / sc;
  const mrSpread = dist3(lmIso[12], lmIso[16]) / sc;
  const rpSpread = dist3(lmIso[16], lmIso[20]) / sc;
  const topSpread = (imSpread + mrSpread + rpSpread) / 3;
  const mrRatio = mrSpread / Math.max(0.05, (imSpread + rpSpread) * 0.5);

  // 3D thumb abduction angle & vertical direction (for Thumbs Up / Down)
  const pv = [lmIso[9].x - w.x, lmIso[9].y - w.y, (lmIso[9].z || 0) - (w.z || 0)];
  const tv = [lmIso[4].x - lmIso[2].x, lmIso[4].y - lmIso[2].y, (lmIso[4].z || 0) - (lmIso[2].z || 0)];
  const pLen = Math.hypot(pv[0], pv[1], pv[2]);
  const tLen = Math.hypot(tv[0], tv[1], tv[2]);
  const tDot = (pv[0] * tv[0] + pv[1] * tv[1] + pv[2] * tv[2]) / Math.max(1e-6, pLen * tLen);
  const tAng = Math.acos(Math.max(-1, Math.min(1, tDot))) * (180 / Math.PI);
  const thumbDy = tv[1] / Math.max(1e-6, tLen); // negative = pointing UP on screen

  // Palm normal (front vs back + edge-on tilt X)
  const ax = lmIso[5].x - w.x, ay = lmIso[5].y - w.y, az = (lmIso[5].z || 0) - (w.z || 0);
  const bx = lmIso[17].x - w.x, by = lmIso[17].y - w.y, bz = (lmIso[17].z || 0) - (w.z || 0);
  const nx = ay * bz - az * by;
  const ny = az * bx - ax * bz;
  const nz = ax * by - ay * bx;
  const nLen = Math.max(1e-6, Math.hypot(nx, ny, nz));
  const palmNz = nz / nLen;
  const palmNx = nx / nLen;

  return {
    idxExt, midExt, ringExt, pinkyExt,
    ext, otherExt, other3Avg, idxLead,
    jawGap, tiDist, tmDist, trDist, tpDist,
    imSpread, mrSpread, rpSpread, topSpread, mrRatio,
    tAng, thumbDy, palmNz, palmNx,
  };
}

function emptyStats() {
  return {
    samples: 0,
    matches: 0,
    attempts: 0,
    scored: 0,
    flickers: 0,
    curHoldMs: 0,
    peakHoldMs: 0,
    curStreak: 0,
    bestStreak: 0,
    wasMatch: false,
    lastTransitionAt: -Infinity,
    hist: [],
    collisions: {},
    dists: {
      idxExt: [], midExt: [], ringExt: [], pinkyExt: [],
      tAng: [], jawGap: [], tiDist: [], tmDist: [], trDist: [], tpDist: [],
      imSpread: [], mrSpread: [], rpSpread: [], palmNz: [], palmNx: [],
    },
  };
}

export class DojoTracker {
  constructor() {
    this.targetId = "OK_RING";
    this.selectedIds = new Set(["OK_RING", "PALM_BACK", "PEACE", "JUMP", "FIST", "SNAKE"]);
    this.holdGoalMs = 450;
    this.scoredCurrentHold = false;
    this.smooth = null;
    this.lastMetrics = null;
    this.lastMatched = [];
    this.stats = Object.fromEntries(DOJO_GESTURES.map((g) => [g.id, emptyStats()]));
    this.transEdges = {};
    this.lastStableId = null;
    this.lastStableAt = -Infinity;
    this.lastStableExitAt = -Infinity;
    this.lastStablePrevId = null;
    this.pendingGhosts = {};
    this.activeCandId = null;
    this.activeCandFrames = 0;
  }

  setTarget(id) {
    if (!this.stats[id]) return;
    this.targetId = id;
    this.selectedIds.add(id);
    this.scoredCurrentHold = false;
  }

  toggleSelected(id) {
    if (!this.stats[id]) return;
    if (this.selectedIds.has(id)) {
      if (this.selectedIds.size > 1) {
        this.selectedIds.delete(id);
        if (this.targetId === id) this.targetId = [...this.selectedIds][0];
      }
    } else {
      this.selectedIds.add(id);
      this.targetId = id;
    }
    this.scoredCurrentHold = false;
  }

  selectPreset(group) {
    const ids = group === "all"
      ? DOJO_GESTURES.map((g) => g.id)
      : DOJO_GESTURES.filter((g) => g.group === group).map((g) => g.id);
    if (!ids.length) return;
    this.selectedIds = new Set(ids);
    if (!this.selectedIds.has(this.targetId)) this.targetId = ids[0];
    this.scoredCurrentHold = false;
  }

  nextTarget() {
    const list = DOJO_GESTURES.map((g) => g.id).filter((id) => this.selectedIds.has(id));
    if (!list.length) return this.getTarget();
    const idx = Math.max(0, list.indexOf(this.targetId));
    this.targetId = list[(idx + 1) % list.length];
    this.scoredCurrentHold = false;
    return this.getTarget();
  }

  getTarget() {
    return DOJO_GESTURES.find((g) => g.id === this.targetId) || DOJO_GESTURES[0];
  }

  resetTarget(id = this.targetId) {
    if (this.stats[id]) this.stats[id] = emptyStats();
    this.scoredCurrentHold = false;
  }

  resetAll() {
    this.smooth = null;
    this.lastMetrics = null;
    this.lastMatched = [];
    this.scoredCurrentHold = false;
    this.stats = Object.fromEntries(DOJO_GESTURES.map((g) => [g.id, emptyStats()]));
    this.transEdges = {};
    this.lastStableId = null;
    this.lastStableAt = -Infinity;
    this.lastStableExitAt = -Infinity;
    this.lastStablePrevId = null;
    this.pendingGhosts = {};
    this.activeCandId = null;
    this.activeCandFrames = 0;
  }

  update(lmIso, now = performance.now(), dtMs = 16.67) {
    if (!lmIso) {
      return {
        target: this.getTarget(),
        matched: false,
        justHit: false,
        scoredAdvance: false,
        holdProgress: 0,
        metrics: this.lastMetrics,
        stats: this.stats[this.targetId],
        allMatched: [],
      };
    }
    const raw = computeDojoMetrics(lmIso);
    const alpha = 0.35;
    if (!this.smooth) {
      this.smooth = { ...raw };
    } else {
      for (const k of Object.keys(raw)) this.smooth[k] += alpha * (raw[k] - this.smooth[k]);
    }
    const m = this.smooth;
    this.lastMetrics = m;

    const allMatched = [];
    for (const g of DOJO_GESTURES) {
      if (g.classify(m)) allMatched.push(g.id);
    }
    this.lastMatched = allMatched;

    // --- Transition telemetry (tracks stable A -> [ghosts] -> B edges) ---
    const shapeMatches = allMatched.filter((id) => id !== "PALM_BACK");
    const primary = shapeMatches.length ? shapeMatches[0] : null;
    if (primary === this.activeCandId) {
      this.activeCandFrames++;
    } else {
      if (this.activeCandId && this.activeCandId !== this.lastStableId && this.activeCandFrames < 4) {
        this.pendingGhosts[this.activeCandId] = (this.pendingGhosts[this.activeCandId] || 0) + this.activeCandFrames;
      }
      this.activeCandId = primary;
      this.activeCandFrames = 1;
    }
    if (primary && this.activeCandFrames === 4) {
      if (this.lastStableId && this.lastStableId !== primary) {
        const key = `${this.lastStableId}->${primary}`;
        if (!this.transEdges[key]) {
          this.transEdges[key] = { from: this.lastStableId, to: primary, count: 0, clean: 0, osc: 0, durMs: [], ghosts: {} };
        }
        const edge = this.transEdges[key];
        edge.count++;
        const dtTrans = Math.max(0, Math.round(now - this.lastStableExitAt));
        if (edge.durMs.length < 120) edge.durMs.push(dtTrans);
        const ghostKeys = Object.keys(this.pendingGhosts).filter((k) => k !== this.lastStableId && k !== primary);
        if (!ghostKeys.length) edge.clean++;
        for (const gk of ghostKeys) edge.ghosts[gk] = (edge.ghosts[gk] || 0) + this.pendingGhosts[gk];
        if (this.lastStablePrevId === primary && (now - this.lastStableAt) < 400) edge.osc++;
      }
      this.lastStablePrevId = this.lastStableId;
      this.lastStableId = primary;
      this.lastStableAt = now;
      this.lastStableExitAt = now;
      this.pendingGhosts = {};
    } else if (primary && primary === this.lastStableId) {
      this.lastStableExitAt = now;
    }

    const target = this.getTarget();
    const st = this.stats[target.id];
    const matched = allMatched.includes(target.id);
    let justHit = false;
    let scoredAdvance = false;

    st.samples++;
    if (matched) {
      st.matches++;
      st.curHoldMs += dtMs;
      st.curStreak++;
      if (st.curHoldMs > st.peakHoldMs) st.peakHoldMs = st.curHoldMs;
      if (st.curStreak > st.bestStreak) st.bestStreak = st.curStreak;
      if (!st.wasMatch) {
        st.attempts++;
        justHit = true;
        this.scoredCurrentHold = false;
        if (now - st.lastTransitionAt < 180) st.flickers++;
        st.lastTransitionAt = now;
      }
      if (target.id !== "PALM_BACK") {
        for (const other of allMatched) {
          if (other !== target.id && other !== "PALM_BACK") {
            st.collisions[other] = (st.collisions[other] || 0) + 1;
          }
        }
      }
      for (const k of Object.keys(st.dists)) {
        const arr = st.dists[k];
        if (arr.length < 300) arr.push(m[k]);
        else arr[st.matches % 300] = m[k];
      }
      if (!this.scoredCurrentHold && st.curHoldMs >= this.holdGoalMs) {
        this.scoredCurrentHold = true;
        st.scored++;
        st.curHoldMs = 0;
        if (this.selectedIds.size > 1) {
          scoredAdvance = true;
          this.nextTarget();
        }
      }
    } else {
      if (st.wasMatch) {
        if (now - st.lastTransitionAt < 180) st.flickers++;
        st.lastTransitionAt = now;
      }
      st.curHoldMs = 0;
      st.curStreak = 0;
      this.scoredCurrentHold = false;
    }
    st.wasMatch = matched;
    st.hist.push(matched ? 1 : 0);
    if (st.hist.length > 80) st.hist.shift();

    return {
      target: this.getTarget(),
      matched,
      justHit,
      scoredAdvance,
      holdProgress: Math.min(1, st.curHoldMs / this.holdGoalMs),
      metrics: m,
      stats: this.stats[this.targetId],
      allMatched,
    };
  }

  recommendNextSigns(selected = [...this.selectedIds], limit = 5) {
    const selSet = new Set(selected);
    const edges = Object.values(this.transEdges);
    return DOJO_GESTURES
      .filter((g) => !selSet.has(g.id))
      .map((g) => {
        const st = this.stats[g.id];
        const staticBonus = st.samples > 0 ? (st.matches / st.samples) * 40 : (g.group === "rot_safe" ? 28 : g.group === "orient" ? 32 : 16);
        const flickerPenalty = st.flickers * 2.5;
        let ghostPenalty = 0;
        let colPenalty = 0;
        for (const e of edges) {
          if (selSet.has(e.from) && selSet.has(e.to) && e.ghosts[g.id]) ghostPenalty += e.ghosts[g.id] * 1.5;
          if ((e.from === g.id && selSet.has(e.to)) || (e.to === g.id && selSet.has(e.from))) {
            ghostPenalty += Object.values(e.ghosts).reduce((a, b) => a + b, 0) * 0.4;
          }
        }
        for (const s of selected) {
          colPenalty += (this.stats[s]?.collisions[g.id] || 0) * 0.5 + (st.collisions[s] || 0) * 0.5;
        }
        const score = Math.round(Math.max(0, 50 + staticBonus - flickerPenalty - ghostPenalty - colPenalty));
        return { id: g.id, name: g.name, group: g.group, score, flk: st.flickers, ghostPenalty: Math.round(ghostPenalty) };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  exportTransitionReport() {
    const edges = Object.values(this.transEdges).sort((a, b) => b.count - a.count);
    const lines = [`DOJO TRANSITION REPORT v5.8 edges=${edges.length} selected=[${[...this.selectedIds].join(",")}]`];
    for (const e of edges) {
      const cleanPct = Math.round((e.clean / Math.max(1, e.count)) * 100);
      const p10 = Math.round(quantile(e.durMs, 0.1));
      const p50 = Math.round(quantile(e.durMs, 0.5));
      const p90 = Math.round(quantile(e.durMs, 0.9));
      const ghosts = Object.entries(e.ghosts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(",") || "none";
      lines.push(`  ${e.from}->${e.to}: n=${e.count} clean=${cleanPct}% dur=[${p10}/${p50}/${p90}]ms osc=${e.osc} ghosts=[${ghosts}]`);
    }
    const recs = this.recommendNextSigns([...this.selectedIds], 5);
    lines.push(`RECOMMENDED_NEXT: ${recs.map((r) => `${r.id}(${r.score},${r.group},flk=${r.flk},gPen=${r.ghostPenalty})`).join(" ")}`);
    return lines.join("\n");
  }

  exportReport() {
    const lines = [`DOJO REPORT v5.8 target=${this.targetId} selected=[${[...this.selectedIds].join(",")}]`];
    for (const g of DOJO_GESTURES) {
      const st = this.stats[g.id];
      if (!st.samples) continue;
      const rate = ((st.matches / Math.max(1, st.samples)) * 100).toFixed(1);
      const cols = Object.entries(st.collisions).map(([k, v]) => `${k}:${v}`).join(",") || "none";
      const fmtDist = (k, dec = 2) => {
        const a = st.dists[k];
        if (!a.length) return "-";
        return `${quantile(a, 0.1).toFixed(dec)}/${quantile(a, 0.5).toFixed(dec)}/${quantile(a, 0.9).toFixed(dec)}`;
      };
      lines.push(
        `${g.id}[${g.group}]: n=${st.samples} match=${st.matches}(${rate}%) att=${st.attempts} ok=${st.scored} peak=${Math.round(st.peakHoldMs)}ms flk=${st.flickers} col=[${cols}]`
      );
      if (st.matches > 0) {
        lines.push(
          `  ext: idx=${fmtDist("idxExt")} mid=${fmtDist("midExt")} rng=${fmtDist("ringExt")} pnk=${fmtDist("pinkyExt")} tAng=${fmtDist("tAng", 0)} jaw=${fmtDist("jawGap")}`
        );
        lines.push(
          `  con/spl/ori: ti=${fmtDist("tiDist")} tm=${fmtDist("tmDist")} tr=${fmtDist("trDist")} tp=${fmtDist("tpDist")} im=${fmtDist("imSpread")} mr=${fmtDist("mrSpread")} rp=${fmtDist("rpSpread")} pnz=${fmtDist("palmNz")} pnx=${fmtDist("palmNx")}`
        );
      }
    }
    return lines.join("\n");
  }
}
