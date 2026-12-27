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
  return (typeof window !== "undefined" && window.SMASH_VERSION) || "5.1.0";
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

  totalFires() {
    return Object.values(this.data.triggers).reduce((a, b) => a + b, 0);
  }

  reset() {
    this.data = emptyStore();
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
