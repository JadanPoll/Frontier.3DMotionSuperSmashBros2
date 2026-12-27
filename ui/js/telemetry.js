/**
 * Frontier Motion Smash v3 — Persistent Cross-Page Telemetry Store
 *
 * Persists compressed, deduplicated diagnostics and pose/gameplay telemetry in
 * localStorage so switching modes/tabs or reloading NEVER wipes your data.
 */

const STORAGE_KEY = "smash.telemetry.v1";
const MAX_EVENTS = 30;
const MAX_LOGS = 25;

const mkStat = () => ({ n: 0, sum: 0, min: Infinity, max: -Infinity });
const pushStat = (st, v) => {
  if (!Number.isFinite(v)) return;
  st.n++;
  st.sum += v;
  if (v < st.min) st.min = v;
  if (v > st.max) st.max = v;
};
const fmtStat = (st) =>
  st && st.n
    ? { n: st.n, avg: Number((st.sum / st.n).toFixed(2)), min: Number(st.min.toFixed(2)), max: Number(st.max.toFixed(2)) }
    : null;

function emptyStore() {
  return {
    version: "3.0.0",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    sessions: 1,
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
    mpMs: mkStat(),
    trackMs: mkStat(),
    facing: mkStat(),
    events: [],
    logs: [],
  };
}

function hydrate(raw) {
  const base = emptyStore();
  if (!raw || typeof raw !== "object") return base;
  return {
    ...base,
    ...raw,
    mpMs: { ...mkStat(), ...(raw.mpMs || {}) },
    trackMs: { ...mkStat(), ...(raw.trackMs || {}) },
    facing: { ...mkStat(), ...(raw.facing || {}) },
    triggers: { ...(raw.triggers || {}) },
    heldBlocked: { ...(raw.heldBlocked || {}) },
    byMode: { ...(raw.byMode || {}) },
    events: Array.isArray(raw.events) ? raw.events.slice(-MAX_EVENTS) : [],
    logs: Array.isArray(raw.logs) ? raw.logs.slice(-MAX_LOGS) : [],
  };
}

class TelemetryStore {
  constructor() {
    this._saveTimer = null;
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      this.data = hydrate(saved);
      if (saved) this.data.sessions = (this.data.sessions || 0) + 1;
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
    }, 800);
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

  tick(mode, trackMs, { degenerate = false } = {}) {
    this.data.totalTicks++;
    pushStat(this.data.trackMs, trackMs);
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
    pushStat(this.data.mpMs, ms);
    if (detected) {
      this.data.mpDetections++;
      if (facing !== null) pushStat(this.data.facing, facing);
    } else {
      this.data.noHandFrames++;
    }
    this._scheduleSave();
  }

  fire(mode, action, detail = "", latencyMs = null) {
    this.data.triggers[action] = (this.data.triggers[action] || 0) + 1;
    this._modeBucket(mode).fires++;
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
    const prev = this.data.logs[this.data.logs.length - 1];
    if (prev && prev.level === level && prev.msg === m) {
      prev.count++;
      prev.lastT = t;
    } else {
      this.data.logs.push({ level, msg: m, count: 1, firstT: t, lastT: t });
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
    return JSON.stringify(
      {
        version: window.SMASH_VERSION || "3.0.0",
        url: location.href,
        viewport: `${window.innerWidth}x${window.innerHeight}`,
        ...extra,
        telemetry: {
          sessions: this.data.sessions,
          updatedAt: this.data.updatedAt,
          totalTicks: this.data.totalTicks,
          totalFires: this.totalFires(),
          bestHitMs: this.data.bestHitMs,
          degenFrames: this.data.degenFrames,
          degenRate: this.data.totalTicks ? Number((this.data.degenFrames / this.data.totalTicks).toFixed(3)) : 0,
          mp: {
            frames: this.data.mpFrames,
            detections: this.data.mpDetections,
            noHandFrames: this.data.noHandFrames,
            detectRate: this.data.mpFrames ? Number((this.data.mpDetections / this.data.mpFrames).toFixed(2)) : null,
            mpMs: fmtStat(this.data.mpMs),
            palmFacing: fmtStat(this.data.facing),
          },
          trackMs: fmtStat(this.data.trackMs),
          triggers: this.data.triggers,
          heldBlocked: this.data.heldBlocked,
          byMode: this.data.byMode,
          recentEvents: this.data.events,
        },
        errors: this.data.errors,
        lastError: this.data.lastError,
        recentLogs: this.data.logs,
      },
      null,
      2
    );
  }
}

export const telemetry = new TelemetryStore();
