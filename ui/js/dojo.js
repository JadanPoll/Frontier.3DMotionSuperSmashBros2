// Pure 3D-invariant gesture lab & diagnostics engine for the Dojo tab.
// Every metric is rotation-, scale-, and aspect-invariant (computed on isotropic 3D landmarks).

const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));

const quantile = (arr, q) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const idx = Math.max(0, Math.min(s.length - 1, Math.round(q * (s.length - 1))));
  return s[idx];
};

export const DOJO_GESTURES = [
  {
    id: "JUMP",
    icon: "👆",
    name: "L-Shape / Gun",
    role: "Jump",
    tip: "Thumb out + index up, curl middle, ring, pinky.",
    checks: [
      { key: "idxExt",   op: ">=", val: 1.50, label: "IDX" },
      { key: "otherExt", op: "<=", val: 1.35, label: "OTH" },
      { key: "idxLead",  op: ">=", val: 0.35, label: "LEAD" },
      { key: "tAng",     op: ">=", val: 32,   label: "ANG°" },
      { key: "jawGap",   op: ">=", val: 0.70, label: "JAW" },
    ],
    classify: (m) => m.idxExt >= 1.50 && m.otherExt <= 1.35 && m.idxLead >= 0.35 && m.tAng >= 32 && m.jawGap >= 0.70,
  },
  {
    id: "PEACE",
    icon: "✌️",
    name: "Peace / V-Split",
    role: "Dash / 2nd Jump",
    tip: "Extend & spread index + middle, curl ring + pinky.",
    checks: [
      { key: "idxExt",       op: ">=", val: 1.48, label: "IDX" },
      { key: "midExt",       op: ">=", val: 1.48, label: "MID" },
      { key: "ringPinkyAvg", op: "<=", val: 1.32, label: "R+P" },
      { key: "imSpread",     op: ">=", val: 0.28, label: "I-M" },
    ],
    classify: (m) => m.idxExt >= 1.48 && m.midExt >= 1.48 && m.ringPinkyAvg <= 1.32 && m.imSpread >= 0.28,
  },
  {
    id: "ROCK",
    icon: "🤘",
    name: "Rock / Horns",
    role: "Ultimate / Super",
    tip: "Extend index + pinky, curl middle + ring.",
    checks: [
      { key: "idxExt",     op: ">=", val: 1.48, label: "IDX" },
      { key: "pinkyExt",   op: ">=", val: 1.38, label: "PNK" },
      { key: "midRingAvg", op: "<=", val: 1.32, label: "M+R" },
    ],
    classify: (m) => m.idxExt >= 1.48 && m.pinkyExt >= 1.38 && m.midRingAvg <= 1.32,
  },
  {
    id: "SHAKA",
    icon: "🤙",
    name: "Shaka / Call Me",
    role: "Counter / Parry",
    tip: "Thumb out + pinky extended, curl index/middle/ring.",
    checks: [
      { key: "tAng",     op: ">=", val: 36,   label: "ANG°" },
      { key: "pinkyExt", op: ">=", val: 1.38, label: "PNK" },
      { key: "mid3Avg",  op: "<=", val: 1.34, label: "I+M+R" },
    ],
    classify: (m) => m.tAng >= 36 && m.pinkyExt >= 1.38 && m.mid3Avg <= 1.34,
  },
  {
    id: "OK_RING",
    icon: "👌",
    name: "OK Ring",
    role: "Charge / Cancel",
    tip: "Touch thumb tip to index tip, keep 3 back fingers open.",
    checks: [
      { key: "tiDist",    op: "<=", val: 0.34, label: "T-I" },
      { key: "other3Avg", op: ">=", val: 1.45, label: "M+R+P" },
    ],
    classify: (m) => m.tiDist <= 0.34 && m.other3Avg >= 1.45,
  },
  {
    id: "PALM_BACK",
    icon: "🤚",
    name: "Back of Hand",
    role: "Stance Toggle",
    tip: "Flip your palm away from the camera (flips normal z).",
    checks: [
      { key: "palmNz", op: "<=", val: -0.18, label: "PNZ" },
    ],
    classify: (m) => m.palmNz <= -0.18,
  },
  {
    id: "STARFISH",
    icon: "⭐",
    name: "Starfish",
    role: "Reserved",
    tip: "Spread all 5 fingers wide apart.",
    checks: [
      { key: "ext",       op: ">=", val: 1.68, label: "EXT" },
      { key: "topSpread", op: ">=", val: 0.50, label: "TOP" },
      { key: "jawGap",    op: ">=", val: 1.05, label: "JAW" },
    ],
    classify: (m) => m.ext >= 1.68 && m.topSpread >= 0.50 && m.jawGap >= 1.05,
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
  const ringPinkyAvg = (ringExt + pinkyExt) * 0.5;
  const midRingAvg = (midExt + ringExt) * 0.5;
  const mid3Avg = (idxExt + midExt + ringExt) / 3;
  const other3Avg = otherExt;
  const idxLead = idxExt - otherExt;

  const tx = (lmIso[8].x + lmIso[12].x) * 0.5;
  const ty = (lmIso[8].y + lmIso[12].y) * 0.5;
  const tz = ((lmIso[8].z || 0) + (lmIso[12].z || 0)) * 0.5;
  const jawGap = dist3(lmIso[4], { x: tx, y: ty, z: tz }) / sc;

  const tiDist = dist3(lmIso[4], lmIso[8]) / sc;
  const imSpread = dist3(lmIso[8], lmIso[12]) / sc;
  const topSpread = (dist3(lmIso[8], lmIso[12]) + dist3(lmIso[12], lmIso[16]) + dist3(lmIso[16], lmIso[20])) / (3 * sc);

  // 3D thumb abduction angle relative to palm axis [0->9]
  const pv = [lmIso[9].x - w.x, lmIso[9].y - w.y, (lmIso[9].z || 0) - (w.z || 0)];
  const tv = [lmIso[4].x - lmIso[2].x, lmIso[4].y - lmIso[2].y, (lmIso[4].z || 0) - (lmIso[2].z || 0)];
  const pLen = Math.hypot(pv[0], pv[1], pv[2]);
  const tLen = Math.hypot(tv[0], tv[1], tv[2]);
  const tDot = (pv[0] * tv[0] + pv[1] * tv[1] + pv[2] * tv[2]) / Math.max(1e-6, pLen * tLen);
  const tAng = Math.acos(Math.max(-1, Math.min(1, tDot))) * (180 / Math.PI);

  // Palm normal z-component from cross product (lm[5]-lm[0]) x (lm[17]-lm[0])
  const ax = lmIso[5].x - w.x, ay = lmIso[5].y - w.y, az = (lmIso[5].z || 0) - (w.z || 0);
  const bx = lmIso[17].x - w.x, by = lmIso[17].y - w.y, bz = (lmIso[17].z || 0) - (w.z || 0);
  const nx = ay * bz - az * by;
  const ny = az * bx - ax * bz;
  const nz = ax * by - ay * bx;
  const nLen = Math.max(1e-6, Math.hypot(nx, ny, nz));
  const palmNz = nz / nLen;

  return {
    idxExt, midExt, ringExt, pinkyExt,
    ext, otherExt, ringPinkyAvg, midRingAvg, mid3Avg, other3Avg, idxLead,
    jawGap, tiDist, imSpread, topSpread, tAng, palmNz,
  };
}

function emptyStats() {
  return {
    samples: 0,
    matches: 0,
    attempts: 0,
    flickers: 0,
    curHoldMs: 0,
    peakHoldMs: 0,
    curStreak: 0,
    bestStreak: 0,
    wasMatch: false,
    lastTransitionAt: -Infinity,
    hist: [],
    collisions: {},
    dists: { idxExt: [], midExt: [], ringExt: [], pinkyExt: [], tAng: [], jawGap: [], tiDist: [], imSpread: [], palmNz: [] },
  };
}

export class DojoTracker {
  constructor() {
    this.targetId = DOJO_GESTURES[0].id;
    this.smooth = null;
    this.lastMetrics = null;
    this.lastMatched = [];
    this.stats = Object.fromEntries(DOJO_GESTURES.map((g) => [g.id, emptyStats()]));
  }

  setTarget(id) {
    if (this.stats[id]) this.targetId = id;
  }

  getTarget() {
    return DOJO_GESTURES.find((g) => g.id === this.targetId) || DOJO_GESTURES[0];
  }

  resetTarget(id = this.targetId) {
    if (this.stats[id]) this.stats[id] = emptyStats();
  }

  resetAll() {
    this.smooth = null;
    this.lastMetrics = null;
    this.lastMatched = [];
    this.stats = Object.fromEntries(DOJO_GESTURES.map((g) => [g.id, emptyStats()]));
  }

  update(lmIso, now = performance.now(), dtMs = 16.67) {
    if (!lmIso) {
      return { target: this.getTarget(), matched: false, metrics: this.lastMetrics, stats: this.stats[this.targetId], allMatched: [] };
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

    const target = this.getTarget();
    const st = this.stats[target.id];
    const matched = allMatched.includes(target.id);
    let justHit = false;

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
        if (now - st.lastTransitionAt < 180) st.flickers++;
        st.lastTransitionAt = now;
      }
      // Track collisions with other gestures while target is matched
      for (const other of allMatched) {
        if (other !== target.id) st.collisions[other] = (st.collisions[other] || 0) + 1;
      }
      // Keep bounded distribution samples for p10/p50/p90 export
      for (const k of Object.keys(st.dists)) {
        const arr = st.dists[k];
        if (arr.length < 300) arr.push(m[k]);
        else arr[st.matches % 300] = m[k];
      }
    } else {
      if (st.wasMatch) {
        if (now - st.lastTransitionAt < 180) st.flickers++;
        st.lastTransitionAt = now;
      }
      st.curHoldMs = 0;
      st.curStreak = 0;
    }
    st.wasMatch = matched;
    st.hist.push(matched ? 1 : 0);
    if (st.hist.length > 80) st.hist.shift();

    return { target, matched, justHit, metrics: m, stats: st, allMatched };
  }

  exportReport() {
    const lines = [`DOJO REPORT target=${this.targetId}`];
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
        `${g.id}: n=${st.samples} match=${st.matches}(${rate}%) att=${st.attempts} peak=${Math.round(st.peakHoldMs)}ms flk=${st.flickers} col=[${cols}]`
      );
      if (st.matches > 0) {
        lines.push(
          `  p10/50/90: idx=${fmtDist("idxExt")} mid=${fmtDist("midExt")} rng=${fmtDist("ringExt")} pnk=${fmtDist("pinkyExt")} tAng=${fmtDist("tAng", 0)} jaw=${fmtDist("jawGap")} ti=${fmtDist("tiDist")} im=${fmtDist("imSpread")} pnz=${fmtDist("palmNz")}`
        );
      }
    }
    return lines.join("\n");
  }
}
