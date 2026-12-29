/**
 * Frontier Motion Smash v3.6 — Windowed & Compressed Persistent Telemetry Store
 *
 * - Rolls over old version data into a single compact `prevSummary` on version bump
 *   so stale degen/error counts from earlier versions never pollute new tests.
 * - Uses sliding EMA/window stats for latency (no endless accumulation or stale spikes).
 * - Deduplicates logs globally across the whole buffer (not just adjacent lines).
 * - Tracks per-source stability counts (`bySource`) so we can compare invariants directly.
 */

const STORAGE_KEY = "smash.telemetry.v1";
const MAX_EVENTS = 15;
const MAX_LOGS = 12;
const MAX_SOURCES = 20;
const WINDOW_ALPHA = 0.02; // ~50-frame exponential moving average

const mkWin = () => ({ n: 0, ema: 0, min: Infinity, max: -Infinity });
const pushWin = (st, v) => {
  if (!Number.isFinite(v)) return;
  if (st.n === 0) {
    st.ema = v;
    st.min = v;
    st.max = v;
  } else {
    st.ema = st.ema + WINDOW_ALPHA * (v - st.ema);
    if (v < st.min) st.min = v;
    if (v > st.max) st.max = v;
    // Periodically pull extreme min/max gently toward the recent window
    if (st.n % 500 === 0) {
      st.min = st.min + 0.1 * (st.ema - st.min);
      st.max = st.max - 0.1 * (st.max - st.ema);
    }
  }
  st.n++;
};

function curVersion() {
  return (typeof window !== "undefined" && window.SMASH_VERSION) || "6.3.1";
}

function emptyBoxing() {
  return {
    shapes: {},       // per shape: { n, jaw: [], top: [], ext: [], fac: [] } (capped ring)
    transitions: {},  // "A->B": count
    unstable: {},     // "A->B": count where dwell in A < 180ms
    dwellMs: {},      // per shape: { n, ema, min, max }
    jitter: { n: 0, jaw: 0, top: 0, ext: 0 }, // steady-hold |Δ| EMA
    realFrames: [],   // bounded raw scalar frames (max 1200) for offline modeling
  };
}

function emptyHandModes() {
  return { "1P": 0, P2: 0, "2P": 0, multi: 0, dupDrop: 0, switches: 0 };
}

function emptyStore(prevSummary = null) {
  return {
    version: curVersion(),
    updatedAt: new Date().toISOString(),
    sessions: 1,
    prevSummary,
    totalTicks: 0,
    mpFrames: 0,
    mpDetections: 0,
    noHandFrames: 0,
    degenFrames: 0,
    errors: 0,
    lastError: null,
    bestHitMs: null,
    triggers: {},
    heldBlocked: {},
    byMode: {},
    bySource: {},
    mpMs: mkWin(),
    trackMs: mkWin(),
    facing: mkWin(),
    handModes: emptyHandModes(),
    boxing: emptyBoxing(),
    discs: {
      race: { frames: 0, twoP: 0, maxMph: 0, lap: 1, bestLap: null, overtakes: 0, boostFrames: 0, signs: {} },
      explore: { frames: 0, twoP: 0, maxSpd: 0, pals: 0, sprintFrames: 0, signs: {} },
      pong: { frames: 0, twoP: 0, p1Pts: 0, p2Pts: 0, maxRally: 0, smashes: 0, slices: 0, drives: 0 },
    },
    events: [],
    logs: [],
  };
}

function summarize(d) {
  const fires = Object.values(d.triggers || {}).reduce((a, b) => a + b, 0);
  const degenRate = d.totalTicks ? Number((d.degenFrames / d.totalTicks).toFixed(3)) : 0;
  return {
    version: d.version || "old",
    sessions: d.sessions || 1,
    ticks: d.totalTicks || 0,
    fires,
    degenRate,
    avgMpMs: d.mpMs && d.mpMs.n ? Number((d.mpMs.ema ?? d.mpMs.sum / d.mpMs.n).toFixed(1)) : null,
  };
}

function dedupeLogs(logs) {
  const map = new Map();
  for (const entry of logs) {
    if (!entry || !entry.msg) continue;
    const key = `${entry.level || "info"}|${entry.msg}`;
    const prev = map.get(key);
    if (prev) {
      prev.count += entry.count || 1;
      prev.lastT = entry.lastT ?? prev.lastT;
    } else {
      map.set(key, {
        level: entry.level || "info",
        msg: String(entry.msg),
        count: entry.count || 1,
        lastT: entry.lastT ?? 0,
      });
    }
  }
  return Array.from(map.values()).slice(-MAX_LOGS);
}

function hydrate(raw) {
  if (!raw || typeof raw !== "object") return emptyStore();
  // Auto-compress old version telemetry into a 1-line summary when upgrading
  if (raw.version && raw.version !== curVersion()) {
    return emptyStore(summarize(raw));
  }
  const base = emptyStore(raw.prevSummary || null);
  return {
    ...base,
    ...raw,
    mpMs: raw.mpMs && Number.isFinite(raw.mpMs.ema) ? { ...mkWin(), ...raw.mpMs } : mkWin(),
    trackMs: raw.trackMs && Number.isFinite(raw.trackMs.ema) ? { ...mkWin(), ...raw.trackMs } : mkWin(),
    facing: raw.facing && Number.isFinite(raw.facing.ema) ? { ...mkWin(), ...raw.facing } : mkWin(),
    boxing: raw.boxing && typeof raw.boxing === "object" ? { ...emptyBoxing(), ...raw.boxing } : emptyBoxing(),
    triggers: { ...(raw.triggers || {}) },
    heldBlocked: { ...(raw.heldBlocked || {}) },
    byMode: { ...(raw.byMode || {}) },
    bySource: { ...(raw.bySource || {}) },
    events: Array.isArray(raw.events) ? raw.events.slice(-MAX_EVENTS) : [],
    logs: Array.isArray(raw.logs) ? dedupeLogs(raw.logs) : [],
  };
}

class TelemetryStore {
  constructor() {
    this._saveTimer = null;
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      this.data = hydrate(saved);
      if (saved && saved.version === curVersion()) {
        this.data.sessions = (this.data.sessions || 0) + 1;
      }
    } catch {
      this.data = emptyStore();
    }
    this._flush();
  }

  _scheduleSave() {
    if (this._saveTimer) return;
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this._flush();
    }, 1000);
  }

  _flush() {
    try {
      this.data.updatedAt = new Date().toISOString();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch {
      // Ignore quota / private-mode storage errors silently.
    }
  }

  _modeBucket(mode) {
    if (!this.data.byMode[mode]) {
      this.data.byMode[mode] = { frames: 0, fires: 0, degen: 0, heldBlocked: 0 };
    }
    return this.data.byMode[mode];
  }

  _recordSource(detail) {
    if (!detail) return;
    const key = String(detail).slice(0, 32);
    this.data.bySource[key] = (this.data.bySource[key] || 0) + 1;
    const keys = Object.keys(this.data.bySource);
    if (keys.length > MAX_SOURCES) {
      // Prune lowest-count source to keep map strictly bounded
      keys.sort((a, b) => this.data.bySource[a] - this.data.bySource[b]);
      delete this.data.bySource[keys[0]];
    }
  }

  tick(mode, trackMs, { degenerate = false } = {}) {
    this.data.totalTicks++;
    pushWin(this.data.trackMs, trackMs);
    const b = this._modeBucket(mode);
    b.frames++;
    if (degenerate) {
      this.data.degenFrames++;
      b.degen++;
    }
    this._scheduleSave();
  }

  mpFrame(ms, detected, facing = null) {
    this.data.mpFrames++;
    pushWin(this.data.mpMs, ms);
    if (detected) {
      this.data.mpDetections++;
      if (facing !== null) pushWin(this.data.facing, facing);
    } else {
      this.data.noHandFrames++;
    }
    this._scheduleSave();
  }

  fire(mode, action, detail = "", latencyMs = null) {
    this.data.triggers[action] = (this.data.triggers[action] || 0) + 1;
    this._modeBucket(mode).fires++;
    this._recordSource(detail || action);
    if (Number.isFinite(latencyMs) && (this.data.bestHitMs === null || latencyMs < this.data.bestHitMs)) {
      this.data.bestHitMs = Math.round(latencyMs);
    }
    this.event(mode, "FIRE", `${action}${detail ? " · " + detail : ""}`);
    this._scheduleSave();
  }

  heldBlock(mode, action) {
    this.data.heldBlocked[action] = (this.data.heldBlocked[action] || 0) + 1;
    this._modeBucket(mode).heldBlocked++;
    this._scheduleSave();
  }

  event(mode, kind, detail) {
    this.data.events.push({ t: Math.round(performance.now()), mode, kind, detail: String(detail) });
    if (this.data.events.length > MAX_EVENTS) this.data.events.shift();
    this._scheduleSave();
  }

  log(level, msg) {
    const m = String(msg);
    const t = Math.round(performance.now());
    // Global deduplication across the entire log window (no 16x repeated cam-started spam)
    const existing = this.data.logs.find((l) => l.level === level && l.msg === m);
    if (existing) {
      existing.count++;
      existing.lastT = t;
    } else {
      this.data.logs.push({ level, msg: m, count: 1, lastT: t });
      if (this.data.logs.length > MAX_LOGS) this.data.logs.shift();
    }
    if (level === "error") {
      this.data.errors++;
      this.data.lastError = m;
    }
    this._scheduleSave();
  }

  recordBoxingSample(boxState, facing, nowMs = performance.now()) {
    if (!boxState || !boxState.shape) return;
    if (!this.data.boxing) this.data.boxing = emptyBoxing();
    const b = this.data.boxing;
    const shape = boxState.shape;
    const j = boxState.jawGap, tp = boxState.topSpread, ex = boxState.ext ?? 1.7;
    if (!Number.isFinite(j) || !Number.isFinite(tp) || !Number.isFinite(ex)) return;

    // 1. Track transitions & short-dwell instability (< 180ms bounce/pass-through)
    if (this._lastBoxShape && this._lastBoxShape !== shape) {
      const dwell = Math.max(0, nowMs - (this._lastBoxChangeAt ?? nowMs));
      const key = `${this._lastBoxShape}->${shape}`;
      b.transitions[key] = (b.transitions[key] || 0) + 1;
      if (dwell < 180) b.unstable[key] = (b.unstable[key] || 0) + 1;
      if (!b.dwellMs[this._lastBoxShape]) b.dwellMs[this._lastBoxShape] = mkWin();
      pushWin(b.dwellMs[this._lastBoxShape], dwell);
      this._lastBoxChangeAt = nowMs;
    } else if (!this._lastBoxShape) {
      this._lastBoxChangeAt = nowMs;
    } else if (this._prevBoxVals) {
      // 2. Steady-hold empirical jitter EMA (|Δjaw|, |Δtop|, |Δext|)
      const a = 0.05;
      const dj = Math.abs(j - this._prevBoxVals.j);
      const dt = Math.abs(tp - this._prevBoxVals.tp);
      const de = Math.abs(ex - this._prevBoxVals.ex);
      if (b.jitter.n === 0) {
        b.jitter.jaw = dj; b.jitter.top = dt; b.jitter.ext = de;
      } else {
        b.jitter.jaw += a * (dj - b.jitter.jaw);
        b.jitter.top += a * (dt - b.jitter.top);
        b.jitter.ext += a * (de - b.jitter.ext);
      }
      b.jitter.n++;
    }
    this._lastBoxShape = shape;
    this._prevBoxVals = { j, tp, ex };

    // 3. Downsampled bounded ring per shape (every 4th frame, max 60 samples/shape)
    this._boxSampleTick = (this._boxSampleTick || 0) + 1;
    if (this._boxSampleTick % 4 === 0) {
      if (!b.shapes[shape]) b.shapes[shape] = { n: 0, jaw: [], top: [], ext: [], fac: [] };
      const s = b.shapes[shape];
      const pushCap = (arr, v) => { arr.push(Number(v.toFixed(3))); if (arr.length > 60) arr.shift(); };
      pushCap(s.jaw, j);
      pushCap(s.top, tp);
      pushCap(s.ext, ex);
      if (Number.isFinite(facing)) pushCap(s.fac, facing);
      s.n++;

      // Rich offline-modeling ring (max 1200 frames, compact tuples)
      if (!Array.isArray(b.realFrames)) b.realFrames = [];
      b.realFrames.push([
        Math.round(nowMs),
        shape,
        Number(j.toFixed(3)),
        Number(tp.toFixed(3)),
        Number(ex.toFixed(3)),
        Number((facing ?? 0).toFixed(2)),
        Number((boxState.ang ?? 0).toFixed(2)),
        Number((boxState.dAng ?? 0).toFixed(2)),
        boxState.dir || "CENTER",
      ]);
      if (b.realFrames.length > 1200) b.realFrames.shift();
    }
    this._scheduleSave();
  }

  exportDataset(extra = {}) {
    this._flush();
    return JSON.stringify({
      version: curVersion(),
      exportedAt: new Date().toISOString(),
      viewport: typeof window !== "undefined" ? `${window.innerWidth}x${window.innerHeight}` : "-",
      meta: extra,
      schema: ["tMs", "shape", "jaw", "top", "ext", "facing", "ang", "dAng", "dir"],
      boxing: this.data.boxing,
      mpMs: this.data.mpMs,
      triggers: this.data.triggers,
    }, null, 2);
  }

  recordHandMode(modeLabel, rawHands = 0, dupDropped = false, mx = null) {
    if (!this.data.handModes) this.data.handModes = emptyHandModes();
    const hm = this.data.handModes;
    const mode = modeLabel === "2P" ? "2P" : modeLabel === "P2" ? "P2" : "1P";
    hm[mode] = (hm[mode] || 0) + 1;
    if (rawHands >= 2) hm.multi = (hm.multi || 0) + 1;
    if (dupDropped) hm.dupDrop = (hm.dupDrop || 0) + 1;
    if (this._lastHandMode && this._lastHandMode !== mode) {
      hm.switches = (hm.switches || 0) + 1;
      const mxStr = Number.isFinite(mx) ? mx.toFixed(2) : "-";
      this.event("hands", "ROLE", `${this._lastHandMode}->${mode} n=${rawHands} mx=${mxStr}${dupDropped ? " dup" : ""}`);
    }
    this._lastHandMode = mode;
    this._scheduleSave();
  }

  recordDiscFrame(disc, snap = {}) {
    if (!this.data.discs) {
      this.data.discs = {
        race: { frames: 0, twoP: 0, maxMph: 0, lap: 1, bestLap: null, overtakes: 0, boostFrames: 0, signs: {} },
        explore: { frames: 0, twoP: 0, maxSpd: 0, pals: 0, sprintFrames: 0, signs: {} },
      };
    }
    const sign = snap.sign && snap.sign !== "KEYS" && snap.sign !== "WAIT P2" ? snap.sign : null;
    if (disc === "race") {
      const r = this.data.discs.race;
      r.frames++;
      if (snap.twoP) r.twoP++;
      const mph = Math.round((snap.speed || 0) * 0.012);
      if (mph > r.maxMph) r.maxMph = mph;
      if ((snap.lap || 1) > r.lap) r.lap = snap.lap;
      if (Number.isFinite(snap.bestLap) && (r.bestLap === null || snap.bestLap < r.bestLap)) r.bestLap = Number(snap.bestLap.toFixed(2));
      if ((snap.overtakes || 0) > r.overtakes) r.overtakes = snap.overtakes;
      if (snap.boost) r.boostFrames++;
      if (sign) r.signs[sign] = (r.signs[sign] || 0) + 1;
    } else if (disc === "explore") {
      const e = this.data.discs.explore;
      e.frames++;
      if (snap.twoP) e.twoP++;
      if ((snap.speed || 0) > e.maxSpd) e.maxSpd = Number(snap.speed.toFixed(1));
      if ((snap.pals || 0) > e.pals) e.pals = snap.pals;
      if (snap.sprint) e.sprintFrames++;
      if (sign) e.signs[sign] = (e.signs[sign] || 0) + 1;
    } else if (disc === "pong") {
      if (!this.data.discs.pong) {
        this.data.discs.pong = { frames: 0, twoP: 0, p1Pts: 0, p2Pts: 0, maxRally: 0, smashes: 0, slices: 0, drives: 0 };
      }
      const p = this.data.discs.pong;
      p.frames++;
      if (snap.twoP) p.twoP++;
      if ((snap.p1Pts || 0) > p.p1Pts) p.p1Pts = snap.p1Pts;
      if ((snap.p2Pts || 0) > p.p2Pts) p.p2Pts = snap.p2Pts;
      if ((snap.maxRally || 0) > p.maxRally) p.maxRally = snap.maxRally;
      if ((snap.smashes || 0) > p.smashes) p.smashes = snap.smashes;
      if ((snap.slices || 0) > p.slices) p.slices = snap.slices;
      if ((snap.drives || 0) > p.drives) p.drives = snap.drives;
      if (snap.assist) p.assist = snap.assist;
      if (snap.timing) {
        p.early = Math.max(p.early || 0, snap.timing.early || 0);
        p.perfect = Math.max(p.perfect || 0, snap.timing.perfect || 0);
        p.late = Math.max(p.late || 0, snap.timing.late || 0);
      }
    }
    this._scheduleSave();
  }

  totalFires() {
    return Object.values(this.data.triggers).reduce((a, b) => a + b, 0);
  }

  reset() {
    this.data = emptyStore();
    this._lastBoxShape = null;
    this._lastBoxChangeAt = null;
    this._prevBoxVals = null;
    this._lastHandMode = null;
    this._flush();
  }

  report(extra = {}) {
    this._flush();
    const d = this.data;
    const fmtW = (st) => (st && st.n ? `${st.ema.toFixed(1)}[${st.min.toFixed(0)}..${st.max.toFixed(0)}]` : "-");
    const fmtMap = (obj) =>
      Object.entries(obj || {})
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => `${k}=${v}`)
        .join(" ") || "-";
    const shortTag = (s) =>
      String(s)
        .replace(/^fingers$/, "f").replace(/^body$/, "b").replace(/^zones$/, "z").replace(/^jutsu$/, "j")
        .replaceAll("compass:", "c:").replaceAll("zone:", "z:").replaceAll("radial:", "r:")
        .replaceAll(" · ", "/");

    const pct = (arr, q) => {
      if (!arr || !arr.length) return "-";
      const s = [...arr].sort((a, b) => a - b);
      return s[Math.min(s.length - 1, Math.floor(q * s.length))].toFixed(2);
    };

    const dr = d.totalTicks ? ((d.degenFrames / d.totalTicks) * 100).toFixed(1) : "0";
    const detR = d.mpFrames ? Math.round((d.mpDetections / d.mpFrames) * 100) : 0;
    const lines = [
      `SMASH v${curVersion()} | vp=${window.innerWidth}x${window.innerHeight} m=${extra.appMode || "-"} cm=${extra.coordMode || "-"} cam=${extra.camActive ? 1 : 0}/${extra.mpDelegate || "-"} ses=${d.sessions} t=${d.totalTicks} f=${this.totalFires()} best=${d.bestHitMs ?? "-"}ms dg=${d.degenFrames}(${dr}%) err=${d.errors}`,
    ];
    if (d.prevSummary) {
      const p = d.prevSummary;
      lines.push(`PREV: v${p.version} s=${p.sessions} t=${p.ticks} f=${p.fires} dg=${p.degenRate} ms=${p.avgMpMs ?? "-"}`);
    }
    lines.push(
      `MP: n=${d.mpFrames} det=${d.mpDetections}(${detR}%) miss=${d.noHandFrames} ms=${fmtW(d.mpMs)} fac=${fmtW(d.facing)} trk=${fmtW(d.trackMs)}`,
      `TRIG: ${fmtMap(d.triggers)}`,
      `HELD: ${fmtMap(d.heldBlocked)}`,
      `MODE(fr/f/dg/hb): ${Object.entries(d.byMode).map(([k, v]) => `${shortTag(k)}:${v.frames}/${v.fires}/${v.degen}/${v.heldBlocked}`).join(" ") || "-"}`,
      `SRC: ${fmtMap(d.bySource)}`
    );
    const hm = d.handModes;
    if (hm && ((hm["1P"] || 0) + (hm.P2 || 0) + (hm["2P"] || 0)) > 0) {
      lines.push(`HANDS: 1P=${hm["1P"] || 0} P2=${hm.P2 || 0} 2P=${hm["2P"] || 0} n>=2=${hm.multi || 0} dup=${hm.dupDrop || 0} sw=${hm.switches || 0}`);
    }
    if (d.discs?.race?.frames) {
      const r = d.discs.race;
      const topS = Object.entries(r.signs || {}).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k}=${v}`).join(" ") || "-";
      lines.push(`RACE: fr=${r.frames} 2P=${r.twoP} lap=${r.lap} best=${r.bestLap ?? "-"}s max=${r.maxMph}mph pass=${r.overtakes} boost=${r.boostFrames} signs=[${topS}]`);
    }
    if (d.discs?.explore?.frames) {
      const e = d.discs.explore;
      const topS = Object.entries(e.signs || {}).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k}=${v}`).join(" ") || "-";
      lines.push(`EXPLORE: fr=${e.frames} 2P=${e.twoP} pals=${e.pals} max=${e.maxSpd} spr=${e.sprintFrames} signs=[${topS}]`);
    }
    if (d.discs?.pong?.frames) {
      const p = d.discs.pong;
      lines.push(`PONG: fr=${p.frames} 2P=${p.twoP} mode=${p.assist || "assist"} pts=${p.p1Pts}-${p.p2Pts} bestRally=${p.maxRally} smash=${p.smashes} slice=${p.slices} drive=${p.drives} E/P/L=${p.early || 0}/${p.perfect || 0}/${p.late || 0}`);
    }
    const bx = d.boxing;
    if (bx && Object.keys(bx.shapes || {}).length) {
      const dist = Object.entries(bx.shapes).map(([k, s]) =>
        `${k}(n=${s.n}):j[${pct(s.jaw, 0.1)}/${pct(s.jaw, 0.5)}/${pct(s.jaw, 0.9)}] t[${pct(s.top, 0.5)}] e[${pct(s.ext, 0.1)}/${pct(s.ext, 0.5)}/${pct(s.ext, 0.9)}] f[${pct(s.fac, 0.5)}]`
      );
      lines.push(`BOX-DIST(p10/p50/p90): ${dist.join(" | ")}`);
      if (bx.jitter && bx.jitter.n) {
        lines.push(`JITTER(|Δ|): n=${bx.jitter.n} jaw=${bx.jitter.jaw.toFixed(3)} top=${bx.jitter.top.toFixed(3)} ext=${bx.jitter.ext.toFixed(3)}`);
      }
      if (Object.keys(bx.transitions || {}).length) {
        lines.push(`TRANS: ${fmtMap(bx.transitions)}`);
      }
      if (Object.keys(bx.unstable || {}).length) {
        lines.push(`INSTAB(<180ms): ${fmtMap(bx.unstable)}`);
      }
    }
    if (d.events.length) {
      let prevT = d.events[0].t;
      const evs = d.events.map((e, i) => {
        const ts = i === 0 ? `@${e.t}` : `+${Math.max(0, e.t - prevT)}`;
        prevT = e.t;
        return `${ts}:${shortTag(e.mode)}:${shortTag(e.detail)}`;
      });
      lines.push(`EVT(Δms): ${evs.join(" ")}`);
    }
    if (d.lastError) lines.push(`ERR: ${d.lastError}`);
    if (d.logs.length) {
      lines.push(`LOG: ${d.logs.map((l) => `${l.level[0]}:${l.msg}${l.count > 1 ? `×${l.count}` : ""}`).join("; ")}`);
    }
    return lines.join("\n");
  }
}

export const telemetry = new TelemetryStore();
