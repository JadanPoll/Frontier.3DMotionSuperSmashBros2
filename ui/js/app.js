/**
 * Frontier Motion Smash Arena — Unified App Controller (v5.0.0)
 *
 * One brain, one stage, multiple pluggable input sources:
 *   - Live Webcam (MediaPipe Pose / Hands via VisionManager)
 *   - Virtual Articulated Hands Replay Studio (no webcam needed!)
 *   - BroadcastChannel Bus (receives live events from Pose Studio & HSV Lab)
 *   - Tactile Dock Pads / Keyboard shortcuts
 */
import { onBusEvent } from "./bus.js";
import { telemetry } from "./telemetry.js";
import { FLOOR_Y, MOVES, JUTSU_RECIPES } from "./constants.js";
import { SoundEngine } from "./audio.js";
import { VisionManager } from "./vision.js";
import { MotionEvaluator, isLmVis, assignPlayerHands } from "./evaluators.js";
import { REPLAY_CLIPS, VirtualHandPlayer } from "./virtual-hands.js";
import {
  drawStageZones, drawBoxingHud, drawPlayerVisual, drawSecondPlayerHand, drawDummy, getBodyTransform,
} from "./renderer.js";
import { DOJO_GESTURES, DojoTracker, renderHandDiagramSvg, computeDojoMetrics } from "./dojo.js";
import { Locomotion3D } from "./games/explore/disc.js";
import { Race3D } from "./games/race/disc.js";
import { Pong3D } from "./games/pong/disc.js";

const $ = (id) => document.getElementById(id);
const canvas = $("arena");
const ctx = canvas.getContext("2d");
const video = $("video");

const sfx = new SoundEngine();
const vision = new VisionManager(video);
const evaluator = new MotionEvaluator();
const evaluatorP2 = new MotionEvaluator();
evaluatorP2.restCenter.x = 0.28; // right side of mirrored selfie preview
const replay = new VirtualHandPlayer();
const dojo = new DojoTracker();
const loco3d = new Locomotion3D();
const race3d = new Race3D();
const pong3d = new Pong3D();
const locoKeys = new Set();
const shockwaves = [];
let impactFlash = 0;
// Timings in milliseconds: startup and active duration.
const COMBAT_TIMING = {
  jab: [60, 120], ftilt: [85, 130], utilt: [85, 130], dtilt: [80, 130],
  grab: [90, 120], fsmash: [130, 140], upper: [90, 150],
  nspec: [100, 130], sideb: [110, 150], downb: [110, 150], chidori: [130, 150],
};
const combatDebug = { p1: "—", p2: "—", outcome: "—" };
const pendingAttackIntents = new Set();

let appMode = "boxing";
let zonesInput = "hands";
let botMs = 220;
let combo = 0;
let comboTimer = null;
let hitstop = 0;
let combatTime = 0;
let physicsAccumulator = 0;
let shake = 0;
let lastLoopMs = performance.now();
let liveHandsLm = [];
let liveP1Hand = null;
let liveP2Hand = null;
let autoTwoP = false;
let playerModeLabel = "1P";
let twoPStreak = 0;
let missStreak = 0;
let liveBodyLm = null;
let lastSeenAt = 0;
let isVirtualFrame = false;

const state = {
  p: { x: 280, y: 365, vx: 0, vy: 0, pct: 0, shield: 0, dodge: 0, hit: 0, pose: "idle", timer: 0, color: "#38bdf8", hasScarf: true },
  c: { x: 740, y: 365, vx: 0, vy: 0, pct: 0, shield: 0, dodge: 0, hit: 0, pose: "idle", timer: 0, color: "#ef4444", hasScarf: false },
  projs: [],
  sparks: [],
  callout: "",
  cColor: "#38bdf8",
  cTimer: 0,
};

function callout(text, col = "#38bdf8", frames = 55) {
  state.callout = text;
  state.cColor = col;
  state.cTimer = frames;
}

function flashPad(padId) {
  const el = $(padId);
  if (!el) return;
  el.classList.add("fired");
  setTimeout(() => el.classList.remove("fired"), 160);
}

function updateLatBar(name, ms) {
  const max = 400;
  $("latLabel").textContent = name;
  $("latVal").textContent = `${Math.round(ms)}ms`;
  $("latVal").style.color = ms < botMs ? "var(--ok)" : "var(--bad)";
  $("latFill").style.width = `${Math.min(100, (ms / max) * 100)}%`;
  $("latFill").style.background = ms < botMs ? "var(--ok)" : "var(--bad)";
  $("latNeedle").style.left = `${Math.min(98, (botMs / max) * 100)}%`;
}

function spawnSparks(x, y, col, count = 16) {
  for (let i = 0; i < count; i++) {
    state.sparks.push({ x, y, vx: (Math.random() - 0.5) * 11, vy: (Math.random() - 0.5) * 11, life: 24, col });
  }
}

// Resolve both attacks from the same snapshot so neither player wins by update order.
function queueAttackIntent(side, resolve, minimumDelayMs = 0) {
  if (!(appMode === "boxing" && autoTwoP)) {
    if (minimumDelayMs > 0) setTimeout(resolve, minimumDelayMs); else resolve();
    return true;
  }
  const fighter = side === "p1" ? state.p : state.c;
  const move = MOVES[fighter.pose];
  const now = combatTime;
  const [startup, active] = COMBAT_TIMING[move?.id] || [90, 130];
  for (const old of pendingAttackIntents) if (old.side === side) pendingAttackIntents.delete(old);
  const intent = { side, resolve, move, start: now + startup,
    end: now + startup + active, done: false };
  fighter.attackTiming = { start: now, activeAt: intent.start, end: intent.end, recoveryEnd: intent.end + 120 };
  pendingAttackIntents.add(intent);
  return true;
}

function attackBox(intent) {
  const f = intent.side === "p1" ? state.p : state.c;
  const dir = intent.side === "p1" ? 1 : -1;
  const id = intent.move?.id;
  const reach = id === "fsmash" ? 100 : 78;
  const y1 = id === "upper" || id === "utilt" ? f.y - 128 : id === "dtilt" || id === "downb" ? f.y - 68 : f.y - 100;
  const y2 = id === "upper" || id === "utilt" ? f.y - 52 : id === "dtilt" || id === "downb" ? f.y - 8 : f.y - 38;
  return { x1: dir > 0 ? f.x + 12 : f.x - reach,
    x2: dir > 0 ? f.x + reach : f.x - 12, y1, y2 };
}
function overlaps(a, b) {
  return a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;
}
function tickAttacks(now) {
  const active = [...pendingAttackIntents].filter(i => !i.done && now >= i.start && now <= i.end);
  const p = active.find(i => i.side === "p1"), c = active.find(i => i.side === "p2");
  if (p && c && overlaps(attackBox(p), attackBox(c))) {
    p.done = c.done = true;
    state.p.attackTiming = state.c.attackTiming = null;
    combatDebug.outcome = "CLASH";
    sfx.play("shield");
    shockwaves.push({ x: (state.p.x + state.c.x) / 2, y: (state.p.y + state.c.y) / 2 - 70, r: 12, maxR: 130, col: "#fef08a" });
    impactFlash = 0.45;
    spawnSparks((state.p.x + state.c.x) / 2, (state.p.y + state.c.y) / 2 - 70, "#fef08a", 20);
    callout("CLASH!", "#fef08a", 32);
  }
  // Gather contacts before applying damage so simultaneous hits can trade.
  const contacts = active.filter(i => !i.done && overlaps(attackBox(i), (() => {
    const target = i.side === "p1" ? state.c : state.p;
    return { x1: target.x - 24, x2: target.x + 24, y1: target.y - 115, y2: target.y };
  })()));
  if (contacts.length) combatDebug.outcome = contacts.length > 1 ? "TRADE" : `${contacts[0].side.toUpperCase()} HIT`;
  for (const i of contacts) { i.done = true; i.resolve(); }
  if (contacts.length === 1) {
    for (const other of pendingAttackIntents)
      if (other.side !== contacts[0].side) {
        other.done = true;
        (other.side === "p1" ? state.p : state.c).attackTiming = null;
      }
  }
  for (const i of pendingAttackIntents) if (i.done || now > i.end) pendingAttackIntents.delete(i);
}

// Movement directions are screen coordinates after the gesture mapping step.
function applyMovement(fighter, move) {
  if (move.shield) { fighter.shield = 42; sfx.play("shield"); return true; }
  if (move.rollDir) { fighter.vx = move.rollDir * 19; sfx.play("shield"); return true; }
  if (move.jump) {
    if (fighter.y >= FLOOR_Y - 4) { fighter.vy = -15; spawnSparks(fighter.x, FLOOR_Y - 4, "#fde047", 10); }
    sfx.play("seal"); return true;
  }
  if (move.walkDir) { fighter.vx = move.walkDir * 12; fighter.timer = 14; return true; }
  if (move.dashDir) { fighter.vx = move.dashDir * 19; spawnSparks(fighter.x, FLOOR_Y - 6, "#fde047", 8); sfx.play("chidori"); return true; }
  return false;
}
function cancelAttack(side) {
  for (const i of pendingAttackIntents) if (i.side === side) pendingAttackIntents.delete(i);
}

function applyAttackHit(side, move, lat, customCallout, customColor) {
  const target = side === "p1" ? state.c : state.p;
  const direction = side === "p1" ? 1 : -1;
  if (side === "p1" && !autoTwoP && lat >= botMs) {
    target.dodge = 20; target.vx = 5;
    callout(`DODGED (${Math.round(lat)}ms)`, "#ef4444", 50); return;
  }
  if (target.dodge > 0) return;
  if (target.shield > 0) {
    sfx.play("shield");
    target.pct += Math.max(1, Math.round(move.dmg * 0.2));
    target.vx = direction * move.kb * 0.35;
    $(side === "p1" ? "cPct" : "pPct").textContent = `${target.pct}%`;
    spawnSparks(target.x - direction * 16, target.y - 68, "#38bdf8", 8);
    callout("BLOCKED!", "#38bdf8", 28); return;
  }
  sfx.play("hit"); hitstop = move.dmg >= 22 ? 5 : 3; shake = move.dmg >= 22 ? 12 : 6;
  if (side === "p1") {
    combo++; $("comboHud").textContent = combo;
    clearTimeout(comboTimer);
    comboTimer = setTimeout(() => { combo = 0; $("comboHud").textContent = 0; }, 1600);
  } else {
    combo = 0; $("comboHud").textContent = 0; clearTimeout(comboTimer);
  }
  const kbScale = 1 + Math.min(1.5, target.pct / 160);
  target.hit = 18; target.pct += move.dmg; target.vx = direction * move.kb * kbScale;
  if (move.dmg >= 22) {
    shockwaves.push({ x: target.x - direction * 12, y: target.y - 68, r: 10, maxR: 115, col: customColor || move.color });
    impactFlash = 0.35;
  }
  $(side === "p1" ? "cPct" : "pPct").textContent = `${target.pct}%`;
  spawnSparks(target.x - direction * 18, target.y - 68, customColor || move.color, move.dmg >= 22 ? 22 : 12);
  callout(customCallout || `${side === "p2" ? "P2 " : ""}${move.name} +${move.dmg}%`, customColor || move.color, 50);
}

function triggerMove(id, src = "tap", latencyOverride = null, customCallout = null, customColor = null) {
  const m = MOVES[id];
  if (!m) return;
  const lat = latencyOverride ?? m.ms;
  updateLatBar(m.name, lat);
  flashPad(m.pad);
  telemetry.fire(appMode, m.id, src, lat);
  $("statChip").textContent = `${telemetry.totalFires()} fires`;

  state.p.pose = m.id;
  state.p.attackTiming = null;
  state.p.timer = 24;
  state.p.color = customColor || m.color;
  cancelAttack("p1");
  if (applyMovement(state.p, m)) return;
  if (m.id === "upper" && state.p.y >= FLOOR_Y - 6) state.p.vy = -13;
  if (m.id === "downb" && state.p.y < FLOOR_Y - 6) state.p.vy = 16;
  if (m.dashHit) {
    sfx.play("chidori");
    state.p.vx = 18;
  }
  if (m.proj) {
    sfx.play("fire");
    state.projs.push({ x: state.p.x + 48, y: state.p.y - 72, vx: 15, col: m.color, dmg: m.dmg, kb: m.kb, glyph: m.proj, side: "p1" });
    callout(customCallout || m.name, customColor || m.color, 60);
    return;
  }
  const delay = Math.min(260, Math.round(lat));
  queueAttackIntent("p1", () => applyAttackHit("p1", m, lat, customCallout, customColor), delay);
}

function applyEvalResult(res) {
  if (res.holdShield) state.p.shield = Math.max(state.p.shield, 12);
  if (res.sealChanged) sfx.play("seal");
  for (const hb of res.heldBlocks) telemetry.heldBlock(appMode, hb);
  for (const mv of res.moves) {
    combatDebug.p1 = `${mv.src} → ${mv.id}`;
    triggerMove(mv.id, mv.src, mv.latencyMs, mv.callout, mv.color);
  }
}

function triggerP2Move(id) {
  const m = MOVES[id];
  if (!m) return;
  state.c.pose = m.id;
  state.c.attackTiming = null;
  state.c.timer = 24;
  state.c.color = "#ef4444";
  cancelAttack("p2");
  if (applyMovement(state.c, m)) return;
  if (m.proj) {
    sfx.play("fire");
    state.projs.push({ x: state.c.x - 48, y: state.c.y - 72, vx: -15, col: m.color, dmg: m.dmg, kb: m.kb, glyph: m.proj, side: "p2" });
    return;
  }
  if (m.dashHit) state.c.vx = -18;
  if (m.id === "upper" && state.c.y >= FLOOR_Y - 6) state.c.vy = -13;
  if (m.id === "downb" && state.c.y < FLOOR_Y - 6) state.c.vy = 16;
  if (m.dmg > 0) queueAttackIntent("p2", () => applyAttackHit("p2", m, 0));
}

function applyEvalResultP2(res) {
  const mirrored = { walk_r: "walk_l", walk_l: "walk_r", dash_r: "dash_l", dash_l: "dash_r" };
  for (const mv of res.moves) {
    // Resolve P2's left-facing direction once, so move ID, animation, and travel agree.
    let id = mirrored[mv.id] || mv.id;
    if (mv.src === "box:SNAKE_RIGHT") id = "jab";
    else if (mv.src === "box:SNAKE_LEFT") id = "ftilt";
    else if (mv.src === "box:TEETH_RIGHT") id = "nspec";
    else if (mv.src === "box:TEETH_LEFT") id = "sideb";
    combatDebug.p2 = `${mv.src} → ${id}`;
    triggerP2Move(id);
  }
}

function updateSealHud() {
  const k = evaluator.sealChain.progress(JUTSU_RECIPES[0].seq);
  for (let i = 0; i < 3; i++) {
    const el = $(`s${i}`);
    if (el) el.classList.toggle("lit", i < k);
  }
}

function needPoseForMode() {
  return appMode === "body" || (appMode === "zones" && zonesInput === "body");
}

function setModeUI(mode) {
  if (mode === appMode) return;
  appMode = mode;
  document.querySelectorAll(".btn.mode").forEach((b) => b.classList.toggle("on", b.dataset.mode === mode));
  evaluator.resetModeState();
  updateSealHud();
  updateModeHud();
}

function updateModeHud() {
  $("sealHud").classList.toggle("hidden", appMode !== "jutsu");
  $("zoneSrcBtn").classList.toggle("hidden", appMode !== "zones");
  $("dojoPanel")?.classList.toggle("hidden", appMode !== "dojo");
  $("zoneSrcBtn").textContent = zonesInput === "body" ? "🧍 Body" : "🤏 Hand";
}

function updateReplayUI(sample) {
  const bar = $("replayBar");
  bar.classList.toggle("hidden", !replay.active);
  $("replayBtn").classList.toggle("on", replay.active);
  if (!replay.active) return;
  $("replayPlayBtn").textContent = replay.paused ? "▶" : "⏸";
  if (sample) {
    $("replayLabel").textContent = sample.label;
    $("replayScrub").value = Math.round(sample.progress * 100);
    $("replayStep").textContent = `${sample.stepIndex + 1}/${sample.stepCount}`;
  }
}

function processInput(now, dtMs) {
  const gain = Number($("gainSlider").value) / 10;
  const pinchThresh = Number($("pinchSlider").value) / 100;
  const tier = $("tierSel")?.value || "standard";

  if (replay.active) {
    const sample = replay.sample(dtMs);
    if (sample) {
      isVirtualFrame = true;
      if (sample.mode && sample.mode !== appMode) setModeUI(sample.mode);
      if (sample.coord && $("coordSel").value !== sample.coord) $("coordSel").value = sample.coord;
      liveHandsLm = sample.hands;
      liveBodyLm = null;
      lastSeenAt = now;
      const res = evaluator.evaluateHands(sample.hands, {
        appMode, coordMode: $("coordSel").value, pinchThresh, zoneGain: gain, tier, ms: 4, now,
      });
      applyEvalResult(res);
      updateSealHud();
      updateReplayUI(sample);
      $("camChip").textContent = `VIRTUAL · ${appMode.toUpperCase()}`;
      $("camChip").style.color = "var(--accent)";
    }
    return;
  }

  if (!vision.active) return;
  isVirtualFrame = false;
  const kind = needPoseForMode() ? "pose" : "hands";
  const det = vision.detectFrame(kind, now);
  if (!det) return;

  if (det.kind === "pose") {
    const ok = !!det.landmarks;
    telemetry.mpFrame(det.ms, ok, null);
    if (!ok) return;
    liveBodyLm = det.landmarks;
    liveHandsLm = [];
    lastSeenAt = now;
    const bodyProbes = [];
    if (appMode === "zones") {
      const { pt } = getBodyTransform(state.p.x, liveBodyLm);
      for (const wi of [15, 16]) {
        if (isLmVis(liveBodyLm[wi], 0.5)) bodyProbes.push(pt(wi));
      }
    }
    const res = evaluator.evaluateBody(liveBodyLm, { appMode, bodyProbes, ms: det.ms, now });
    applyEvalResult(res);
    return;
  }

  const ok = !!det.hands[0];
  let res = null;
  if (ok) {
    missStreak = 0;
    const isDistinctPair = det.hands.length >= 2 &&
      Math.hypot(det.hands[0][0].x - det.hands[1][0].x, det.hands[0][0].y - det.hands[1][0].y) >= 0.14;
    twoPStreak = isDistinctPair ? twoPStreak + 1 : 0;

    const forceTwoP = !!$("twoPlayerToggle")?.checked;
    const assigned = assignPlayerHands(det.hands, playerModeLabel, { twoPStreak });
    const { p1, p2 } = assigned;
    autoTwoP = forceTwoP || assigned.autoTwoP;
    playerModeLabel = assigned.modeLabel;
    telemetry.recordHandMode(assigned.modeLabel, assigned.rawHands, assigned.dupDropped, assigned.mx);
    liveP1Hand = p1;
    liveP2Hand = p2;
    liveHandsLm = [p1, p2].filter(Boolean);
    liveBodyLm = null;
    lastSeenAt = now;
    const aspect = (video.videoWidth > 0 && video.videoHeight > 0)
      ? video.videoHeight / video.videoWidth
      : 0.75;
    const yGain = Number($("yGainSlider")?.value || 135) / 100;
    const yOffset = Number($("yOffSlider")?.value || 8) / 100;
    let res2 = null;
    const runFightEval = appMode !== "dojo" && appMode !== "loco3d" && appMode !== "race" && appMode !== "pong";
    if (runFightEval) {
      if (p1) {
        res = evaluator.evaluateHands([p1], {
          appMode, coordMode: $("coordSel").value, pinchThresh, zoneGain: gain, yGain, yOffset, aspect, tier, ms: det.ms, now,
        });
      } else {
        evaluator.resetHandPresence();
      }
      if (p2) {
        res2 = evaluatorP2.evaluateHands([p2], {
          appMode: "boxing", coordMode: "compass", pinchThresh, zoneGain: gain, yGain, yOffset, aspect, tier, ms: det.ms, now,
        });
      } else {
        evaluatorP2.resetHandPresence();
      }
      if (p1) applyEvalResult(res);
      if (p2) applyEvalResultP2(res2);
      if (!res) res = res2;
    }
    if ($("cLabel")) $("cLabel").textContent = autoTwoP ? "P2" : "CPU";
    if (!replay.active) {
      const tag = playerModeLabel === "1P" ? (vision.delegate || "SIM") : playerModeLabel;
      $("camChip").textContent = `${appMode.toUpperCase()} · ${tag}`;
    }
    if (appMode === "jutsu") updateSealHud();
    if (appMode === "boxing" && res) telemetry.recordBoxingSample((p1 ? evaluator : evaluatorP2).boxState, res.facing, now);
  } else {
    twoPStreak = 0;
    missStreak++;
    liveHandsLm = [];
    liveP1Hand = null;
    liveP2Hand = null;
    if (missStreak >= 6) {
      autoTwoP = !!$("twoPlayerToggle")?.checked;
      playerModeLabel = "1P";
    }
    evaluator.resetHandPresence();
    evaluatorP2.resetHandPresence();
  }
  telemetry.mpFrame(det.ms, ok, res ? res.facing : null);
}

function renderStage(now) {
  ctx.save();
  if (shake > 0) {
    ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    shake *= 0.78;
    if (shake < 0.4) shake = 0;
  }
  ctx.clearRect(-24, -24, canvas.width + 48, canvas.height + 48);

  const readGameHand = (srcHand, fallback = {}) => {
    const out = {
      move: fallback.move || 0,
      turn: fallback.turn || 0,
      steer: fallback.steer || 0,
      gas: !!fallback.gas,
      nitro: !!fallback.nitro,
      hop: !!fallback.hop,
      jump: !!fallback.jump,
      sprint: !!fallback.sprint,
      brake: !!fallback.brake,
      crouch: !!fallback.crouch,
      pulse: !!fallback.pulse,
      dash: !!fallback.dash,
      okActive: false,
      tiltDeg: 0,
      hasHand: false,
      matchedList: [],
      sign: fallback.sign || "KEYS",
      srcHand: null,
    };
    if (srcHand && now - lastSeenAt < 1200) {
      out.hasHand = true;
      out.srcHand = srcHand;
      const aspect = (video.videoWidth > 0 && video.videoHeight > 0) ? video.videoHeight / video.videoWidth : 0.75;
      const lmIso = srcHand.map((lm) => ({ x: lm.x, y: lm.y * aspect, z: (lm.z || 0) * aspect }));
      const m = computeDojoMetrics(lmIso);
      const matched = DOJO_GESTURES.filter((g) => g.classify(m)).map((g) => g.id);
      out.matchedList = matched;
      const w = srcHand[0];
      const dy = (0.55 - w.y) * 2.6;
      if (Math.abs(dy) > 0.20) out.move = Math.max(-1, Math.min(1, dy));
      // Z-axis wrist roll/tilt in mirrored camera plane (0° = upright, + = right, - = left)
      out.tiltDeg = Math.atan2(-(lmIso[9].x - lmIso[0].x), -(lmIso[9].y - lmIso[0].y)) * (180 / Math.PI);
      if (matched.includes("PALM_BACK")) out.crouch = true;
      if (matched.includes("FIST")) out.brake = true;
      if (matched.includes("PEACE")) { out.sprint = true; out.nitro = true; }
      if (matched.includes("JUMP")) { out.jump = true; out.hop = true; }
      if (matched.includes("OK_RING")) { out.pulse = true; out.okActive = true; out.gas = true; }
      if (matched.includes("ROCK") || matched.includes("SHAKA")) out.dash = true;
      out.sign = matched.join("+") || "NEUTRAL";
    }
    return out;
  };

  const drawGamePip = (p1Inp, p2Inp, borderCol) => {
    if (!(vision.active && !replay.active && $("pipToggle").checked && video.readyState >= 2 && video.videoWidth > 0)) return;
    ctx.save();
    ctx.globalAlpha = 0.88;
    ctx.translate(154, 68);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, 140, 105);
    ctx.restore();
    const drawVec = (inp, col) => {
      if (!inp?.srcHand || !inp.hasHand) return;
      ctx.save();
      const px = (i) => 14 + (1 - inp.srcHand[i].x) * 140;
      const py = (i) => 68 + inp.srcHand[i].y * 105;
      ctx.strokeStyle = col;
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(px(0), py(0)); ctx.lineTo(px(9), py(9)); ctx.stroke();
      ctx.fillStyle = "#facc15";
      ctx.beginPath(); ctx.arc(px(0), py(0), 4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath(); ctx.arc(px(9), py(9), 3.5, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    };
    drawVec(p1Inp, borderCol);
    drawVec(p2Inp, "#e11d48");
    ctx.strokeStyle = borderCol;
    ctx.lineWidth = 2;
    ctx.strokeRect(14, 68, 140, 105);
  };

  const pickGamePlayers = () => {
    const forceTwoP = !!$("twoPlayerToggle")?.checked;
    const bothPresent = !!(liveP1Hand && liveP2Hand);
    const twoP = forceTwoP || bothPresent;
    const p1Src = liveP1Hand || liveP2Hand || liveHandsLm[0] || null;
    const p2Src = bothPresent ? liveP2Hand : null;
    return { p1Src, p2Src, twoP };
  };

  if (appMode === "race") {
    const { p1Src, p2Src, twoP } = pickGamePlayers();
    const p1Inp = readGameHand(p1Src, {
      steer: (locoKeys.has("d") || locoKeys.has("arrowright") ? 1 : 0) - (locoKeys.has("a") || locoKeys.has("arrowleft") ? 1 : 0),
      gas: locoKeys.has("w") || locoKeys.has("arrowup"),
      brake: locoKeys.has("s") || locoKeys.has("arrowdown"),
      nitro: locoKeys.has("shift"),
      hop: locoKeys.has(" "),
      sign: "KEYS",
    });
    const p2Inp = readGameHand(p2Src, { sign: p2Src ? "P2 HAND" : "WAIT P2" });
    race3d.stepTwo({ dt: 1 / 60, ...p1Inp }, { dt: 1 / 60, ...p2Inp }, twoP);
    race3d.render(ctx, canvas.width, canvas.height, twoP);
    telemetry.recordDiscFrame("race", {
      twoP,
      speed: race3d.p1.speed,
      lap: Math.max(race3d.p1.lap, twoP ? race3d.p2.lap : 1),
      bestLap: race3d.p1.bestLap,
      overtakes: race3d.p1.overtakes + (twoP ? race3d.p2.overtakes : 0),
      boost: race3d.p1.boostTimer > 0 || race3d.p1.nitro,
      sign: p1Inp.sign,
    });
    drawGamePip(p1Inp, twoP ? p2Inp : null, p1Inp.nitro ? "#0284c7" : "#38bdf8");
    ctx.restore();
    return;
  }

  if (appMode === "loco3d") {
    const { p1Src, p2Src, twoP } = pickGamePlayers();
    const p1Inp = readGameHand(p1Src, {
      move: (locoKeys.has("w") || locoKeys.has("arrowup") ? 1 : 0) - (locoKeys.has("s") || locoKeys.has("arrowdown") ? 1 : 0),
      turn: (locoKeys.has("d") || locoKeys.has("arrowright") ? 1 : 0) - (locoKeys.has("a") || locoKeys.has("arrowleft") ? 1 : 0),
      jump: locoKeys.has(" "),
      sprint: locoKeys.has("shift"),
      crouch: locoKeys.has("c"),
      pulse: locoKeys.has("e"),
      dash: locoKeys.has("q"),
      sign: "KEYS",
    });
    const p2Inp = readGameHand(p2Src, { sign: p2Src ? "P2 HAND" : "WAIT P2" });
    loco3d.stepTwo({ dt: 1 / 60, ...p1Inp }, { dt: 1 / 60, ...p2Inp }, twoP);
    loco3d.render(ctx, canvas.width, canvas.height, now, twoP);
    telemetry.recordDiscFrame("explore", {
      twoP,
      speed: loco3d.p1.speed,
      pals: loco3d.p1.score + (twoP ? loco3d.p2.score : 0),
      sprint: loco3d.p1.sprinting,
      sign: p1Inp.sign,
    });
    drawGamePip(p1Inp, twoP ? p2Inp : null, p1Inp.okActive ? "#22c55e" : "#38bdf8");
    ctx.restore();
    return;
  }

  if (appMode === "pong") {
    const { p1Src, p2Src, twoP } = pickGamePlayers();
    const p1Base = readGameHand(p1Src, { sign: "KEYS" });
    const p2Base = readGameHand(p2Src, { sign: p2Src ? "P2 HAND" : "WAIT P2" });
    const keyTilt = (locoKeys.has("e") ? 28 : 0) - (locoKeys.has("q") ? 28 : 0);
    const isTiltFrozen = (inp) => {
      if (!inp?.srcHand) return false;
      const w = inp.srcHand[0], m = inp.srcHand[9];
      return Math.hypot((m.x - w.x), (m.y - w.y)) < 0.032;
    };
    const p1Inp = {
      dt: 1 / 60,
      hasHand: p1Base.hasHand,
      hx: p1Base.srcHand ? (1 - p1Base.srcHand[9].x) : undefined, // mirrored selfie X
      hy: p1Base.srcHand ? p1Base.srcHand[9].y : undefined,
      moveX: (locoKeys.has("d") || locoKeys.has("arrowright") ? 1 : 0) - (locoKeys.has("a") || locoKeys.has("arrowleft") ? 1 : 0),
      moveY: (locoKeys.has("w") || locoKeys.has("arrowup") ? 1 : 0) - (locoKeys.has("s") || locoKeys.has("arrowdown") ? 1 : 0),
      tiltDeg: p1Base.hasHand ? p1Base.tiltDeg : keyTilt,
      tiltFrozen: isTiltFrozen(p1Base),
      smash: p1Base.brake || locoKeys.has(" "),
      slice: p1Base.crouch || locoKeys.has("shift"),
      serve: p1Base.jump || locoKeys.has(" "),
      sign: p1Base.sign,
    };
    const p2Inp = {
      dt: 1 / 60,
      hasHand: p2Base.hasHand,
      hx: p2Base.srcHand ? (1 - p2Base.srcHand[9].x) : undefined,
      hy: p2Base.srcHand ? p2Base.srcHand[9].y : undefined,
      tiltDeg: p2Base.tiltDeg,
      tiltFrozen: isTiltFrozen(p2Base),
      smash: p2Base.brake,
      slice: p2Base.crouch,
      serve: p2Base.jump,
      sign: p2Base.sign,
    };
    pong3d.stepTwo(p1Inp, p2Inp, twoP);
    pong3d.render(ctx, canvas.width, canvas.height, twoP);
    telemetry.recordDiscFrame("pong", {
      twoP,
      p1Pts: pong3d.p1.score,
      p2Pts: pong3d.p2.score,
      maxRally: pong3d.maxRally,
      smashes: pong3d.smashes,
      slices: pong3d.slices,
      drives: pong3d.drives,
      timing: pong3d.timingCounts,
      assist: pong3d.assistLevel,
    });
    drawGamePip(p1Base, twoP ? p2Base : null, "#f472b6");
    ctx.restore();
    return;
  }

  // Subtle fighter-midpoint stage parallax horizon grid
  const midOff = ((state.p.x + state.c.x) * 0.5 - 510) * 0.06;
  ctx.save();
  ctx.strokeStyle = "rgba(56, 189, 248, 0.08)";
  ctx.lineWidth = 1;
  for (let gx = -80; gx <= canvas.width + 80; gx += 72) {
    ctx.beginPath();
    ctx.moveTo(gx - midOff, FLOOR_Y);
    ctx.lineTo(gx - midOff * 0.35, 0);
    ctx.stroke();
  }
  ctx.restore();

  // Stage platform
  ctx.fillStyle = "#1e293b";
  ctx.fillRect(110, FLOOR_Y, 860, 22);
  ctx.fillStyle = "#38bdf8";
  ctx.fillRect(110, FLOOR_Y, 860, 4);

  if (appMode === "zones") drawStageZones(ctx, evaluator, now);
  else if (appMode === "dojo") {
    const srcHand = liveP1Hand || liveHandsLm[0] || null;
    if (srcHand && now - lastSeenAt < 1200) {
      const aspect = (video.videoWidth > 0 && video.videoHeight > 0) ? video.videoHeight / video.videoWidth : 0.75;
      const lmIso = srcHand.map((lm) => ({ x: lm.x, y: lm.y * aspect, z: (lm.z || 0) * aspect }));
      const snap = dojo.update(lmIso, now, 16.67);
      renderDojoPanel(snap);
    } else {
      renderDojoPanel({ target: dojo.getTarget(), matched: false, metrics: dojo.lastMetrics, stats: dojo.stats[dojo.targetId], allMatched: [] });
    }
  } else if (appMode === "boxing") {
    const activeBox = (!liveP1Hand && liveP2Hand) ? evaluatorP2.boxState : evaluator.boxState;
    drawBoxingHud(ctx, activeBox, $("tierSel")?.value || "full");
  }

  // Optional PiP webcam corner
  if (vision.active && !replay.active && $("pipToggle").checked && video.readyState >= 2 && video.videoWidth > 0) {
    ctx.save();
    ctx.globalAlpha = 0.85;
    ctx.translate(154, 62);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, 140, 105);
    ctx.restore();
    ctx.strokeStyle = "#26344d"; ctx.lineWidth = 2; ctx.strokeRect(14, 62, 140, 105);
  }

  const gain = Number($("gainSlider").value) / 10;
  const yGain = Number($("yGainSlider")?.value || 135) / 100;
  const yOffset = Number($("yOffSlider")?.value || 8) / 100;
  const showTwoP = autoTwoP || !!$("twoPlayerToggle")?.checked;

  // Fighters — always show our megacooked Smash fighter in Box mode alongside live hand!
  const hasLive = (liveHandsLm.length > 0 || liveBodyLm) && (now - lastSeenAt < 1200);
  if (hasLive) {
    const p1Source = replay.active ? liveHandsLm : (liveP1Hand ? [liveP1Hand] : []);
    if (p1Source.length > 0 || liveBodyLm) {
      drawPlayerVisual(ctx, state.p.x, state.p.y, state.p.color, state.p.shield, {
        appMode,
        coordMode: $("coordSel").value,
        gain,
        yGain,
        yOffset,
        liveBodyLm,
        liveHandsLm: showTwoP && !replay.active ? p1Source : (replay.active ? liveHandsLm : p1Source),
        evaluator,
        wireframe: $("wireToggle").checked,
        isVirtual: isVirtualFrame,
      });
    }
    if (!replay.active && liveP2Hand) {
      drawSecondPlayerHand(ctx, liveP2Hand, evaluatorP2, {
        gain, yGain, yOffset, wireframe: $("wireToggle").checked,
      });
    }
  }
  if (!hasLive || appMode === "boxing") {
    drawDummy(ctx, state.p.x, state.p.y, state.p.color, state.p, 1, now);
  }
  drawDummy(ctx, state.c.x, state.c.y, state.c.color, state.c, -1, now);

  if ($("combatDebugToggle")?.checked) {
    ctx.save(); ctx.lineWidth = 2; ctx.font = "bold 13px monospace";
    for (const [side, f] of [["p1", state.p], ["p2", state.c]]) {
      ctx.strokeStyle = side === "p1" ? "#38bdf8" : "#fb7185";
      ctx.strokeRect(f.x - 24, f.y - 115, 48, 115);
    }
    for (const i of pendingAttackIntents) {
      if (combatTime >= i.start && combatTime <= i.end) {
        const b = attackBox(i); ctx.strokeStyle = "#facc15";
        ctx.strokeRect(b.x1, b.y1, b.x2 - b.x1, b.y2 - b.y1);
      }
    }
    ctx.fillStyle = "#fff"; ctx.textAlign = "left";
    ctx.fillText(`P1 ${combatDebug.p1}`, 160, 190);
    ctx.fillText(`P2 ${combatDebug.p2}`, 160, 208);
    const phase = f => !f.attackTiming ? "idle" : combatTime < f.attackTiming.activeAt ? "startup" : combatTime < f.attackTiming.end ? "active" : combatTime < f.attackTiming.recoveryEnd ? "recovery" : "idle";
    ctx.fillText(`P1 ${phase(state.p)} · P2 ${phase(state.c)} · ${combatDebug.outcome}`, 160, 226);
    ctx.restore();
  }

  // Projectiles
  for (const pr of state.projs) {
    ctx.font = "44px system-ui"; ctx.textAlign = "center";
    ctx.fillText(pr.glyph, pr.x, pr.y);
  }

  // Sparks
  for (const s of state.sparks) {
    ctx.fillStyle = s.col; ctx.fillRect(s.x, s.y, 6, 6);
  }

  // Shockwave rings (CLASH / heavy hits)
  for (let i = shockwaves.length - 1; i >= 0; i--) {
    const sw = shockwaves[i];
    sw.r += 10;
    const al = Math.max(0, 1 - sw.r / sw.maxR);
    ctx.save();
    ctx.strokeStyle = sw.col;
    ctx.globalAlpha = al;
    ctx.lineWidth = Math.max(1.5, 8 * al);
    ctx.beginPath();
    ctx.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    if (sw.r >= sw.maxR) shockwaves.splice(i, 1);
  }

  // Brief white impact flash frame
  if (impactFlash > 0) {
    ctx.save();
    ctx.fillStyle = `rgba(255,255,255,${impactFlash.toFixed(2)})`;
    ctx.fillRect(-24, -24, canvas.width + 48, canvas.height + 48);
    ctx.restore();
    impactFlash = Math.max(0, impactFlash - 0.08);
  }

  // Callout
  if (state.cTimer > 0) {
    ctx.font = "900 30px system-ui,sans-serif"; ctx.textAlign = "center"; ctx.fillStyle = state.cColor;
    ctx.fillText(state.callout, canvas.width / 2, 160);
  }
  ctx.restore();
}

function stepPhysics() {
  state.p.x = Math.max(160, Math.min(540, state.p.x + state.p.vx)); state.p.vx *= state.p.pose === "roll_f" || state.p.pose === "roll_b" ? 0.86 : 0.78;
  // Vertical jump / uppercut / downb gravity (P1)
  if (state.p.y < FLOOR_Y || state.p.vy < 0) {
    state.p.vy += 0.92;
    state.p.y += state.p.vy;
    if (state.p.y >= FLOOR_Y) {
      state.p.y = FLOOR_Y;
      if (state.p.vy > 8) spawnSparks(state.p.x, FLOOR_Y - 2, "#94a3b8", 8);
      state.p.vy = 0;
    }
  }
  if (state.p.timer > 0) state.p.timer--; else state.p.pose = "idle";
  if (state.p.shield > 0) state.p.shield--;
  if (state.p.dodge > 0) state.p.dodge--;
  if (state.p.hit > 0) state.p.hit--;

  // P2 / CPU physics + gravity
  state.c.x = Math.max(520, Math.min(930, state.c.x + state.c.vx)); state.c.vx *= state.c.pose === "roll_f" || state.c.pose === "roll_b" ? 0.86 : 0.78;
  if (state.c.y < FLOOR_Y || state.c.vy < 0) {
    state.c.vy += 0.92;
    state.c.y += state.c.vy;
    if (state.c.y >= FLOOR_Y) {
      state.c.y = FLOOR_Y;
      if (state.c.vy > 8) spawnSparks(state.c.x, FLOOR_Y - 2, "#94a3b8", 8);
      state.c.vy = 0;
    }
  }
  if (state.c.timer > 0) state.c.timer--; else state.c.pose = "idle";
  if (state.c.shield > 0) state.c.shield--;
  if (!state.c.hit && !state.c.dodge && !autoTwoP && !$("twoPlayerToggle")?.checked) state.c.x += (740 - state.c.x) * 0.04;
  if (state.c.dodge > 0) state.c.dodge--;
  if (state.c.hit > 0) state.c.hit--;

  state.projs = state.projs.filter((pr) => {
    pr.x += pr.vx;
    const target = pr.side === "p2" ? state.p : state.c;
    const dir = pr.vx < 0 ? -1 : 1;
    if (Math.abs(pr.x - target.x) < 42 && Math.abs(pr.y - (target.y - 72)) < 70) {
      if (target.dodge > 0) return true;
      if (target.shield > 0) {
        sfx.play("shield");
        target.pct += Math.max(1, Math.round(pr.dmg * 0.2));
        target.vx = dir * pr.kb * 0.35;
        $(pr.side === "p2" ? "pPct" : "cPct").textContent = `${target.pct}%`;
        spawnSparks(target.x - dir * 16, target.y - 68, "#38bdf8", 10);
        callout("BLOCKED!", "#38bdf8", 28);
        return false;
      }
      sfx.play("hit"); hitstop = 5; shake = 12;
      if (pr.side === "p2") { combo = 0; $("comboHud").textContent = 0; clearTimeout(comboTimer); }
      target.hit = 20; target.pct += pr.dmg; target.vx = pr.kb * dir;
      $(pr.side === "p2" ? "pPct" : "cPct").textContent = `${target.pct}%`;
      spawnSparks(target.x, target.y - 68, pr.col, 24);
      return false;
    }
    return pr.x < canvas.width + 40 && pr.x > -40;
  });

  state.sparks = state.sparks.filter((s) => {
    s.x += s.vx; s.y += s.vy; s.life--;
    return s.life > 0;
  });
  if (state.cTimer > 0) state.cTimer--;
}

function loop() {
  const t0 = performance.now();
  const dtMs = Math.min(50, Math.max(1, t0 - lastLoopMs));
  lastLoopMs = t0;
  try {
    evaluator.decayVisuals();
    evaluatorP2.decayVisuals();
    processInput(t0, dtMs);
    physicsAccumulator += dtMs;
    while (physicsAccumulator >= 1000 / 60) {
      physicsAccumulator -= 1000 / 60;
      if (hitstop > 0) { hitstop--; continue; }
      combatTime += 1000 / 60;
      stepPhysics();
      tickAttacks(combatTime);
    }
    for (const f of [state.p, state.c]) {
      const a = f.attackTiming;
      f.attackProgress = a && combatTime < a.recoveryEnd
        ? (combatTime < a.activeAt ? 0.5 * (combatTime - a.start) / (a.activeAt - a.start)
          : combatTime < a.end ? 0.5 : 0.5 + 0.5 * (combatTime - a.end) / (a.recoveryEnd - a.end))
        : null;
    }
    renderStage(t0);
    telemetry.tick(appMode, performance.now() - t0, { degenerate: evaluator.degenerate });
  } catch (err) {
    telemetry.log("error", `loop: ${err?.message || err}`);
    $("diagBtn").classList.add("err");
  } finally {
    requestAnimationFrame(loop);
  }
}

// ---- BroadcastChannel Receiver (replaces dojo.html!) ----
onBusEvent((ev) => {
  if (!ev || replay.active || vision.active) return;
  if (ev.type === "move" && ev.moveId) {
    triggerMove(ev.moveId, `bus:${ev.source || "ext"}`, ev.latencyMs ?? null);
  } else if (ev.type === "hand" && ev.landmarks) {
    liveHandsLm = [ev.landmarks];
    liveBodyLm = null;
    lastSeenAt = performance.now();
  } else if (ev.type === "skeleton" && ev.landmarks) {
    liveBodyLm = ev.landmarks;
    liveHandsLm = [];
    lastSeenAt = performance.now();
  }
});

// ---- Populate Replay Clip Selector ----
const clipSel = $("replayClipSel");
for (const clip of Object.values(REPLAY_CLIPS)) {
  const opt = document.createElement("option");
  opt.value = clip.id;
  opt.textContent = clip.name;
  clipSel.appendChild(opt);
}

// ---- UI Wiring ----
$("camBtn").onclick = async () => {
  if (vision.active) {
    vision.stopCamera();
    liveHandsLm = [];
    liveBodyLm = null;
    $("camBtn").classList.remove("live");
    $("camChip").textContent = "SIM";
    $("camChip").style.color = "";
    return;
  }
  replay.stop();
  updateReplayUI();
  callout("STARTING CAMERA...", "#38bdf8", 80);
  try {
    await vision.ensureCamera();
    $("camBtn").classList.add("live");
    telemetry.log("info", `cam started ${video.videoWidth}x${video.videoHeight}`);
    await vision.ensureModel(needPoseForMode() ? "pose" : "hands");
    $("camChip").textContent = `${appMode.toUpperCase()} · ${vision.delegate}`;
    $("camChip").style.color = "var(--ok)";
    callout("LIVE! MOVE TO FIGHT!", "#22c55e", 65);
  } catch (err) {
    telemetry.log("error", `cam/model: ${err?.message || err}`);
    callout("CAM/MODEL ERROR — try 🎬 Replay!", "#ef4444", 80);
  }
};

$("replayBtn").onclick = () => {
  if (replay.active) {
    replay.stop();
    liveHandsLm = [];
    evaluator.resetHandPresence();
    $("camChip").textContent = vision.active ? `${appMode.toUpperCase()} · ${vision.delegate}` : "SIM";
    $("camChip").style.color = vision.active ? "var(--ok)" : "";
  } else {
    if (vision.active) {
      vision.stopCamera();
      $("camBtn").classList.remove("live");
    }
    evaluator.resetModeState();
    replay.start(clipSel.value);
    callout("VIRTUAL HANDS LIVE!", "#38bdf8", 55);
  }
  updateReplayUI();
};

$("replayPlayBtn").onclick = () => {
  replay.paused = !replay.paused;
  updateReplayUI();
};

clipSel.onchange = (e) => {
  evaluator.resetModeState();
  replay.setClip(e.target.value);
  if (!replay.active) replay.start(e.target.value);
  updateReplayUI();
};

$("replaySpeedSel").onchange = (e) => {
  replay.speed = Number(e.target.value);
};

$("replayScrub").oninput = (e) => {
  replay.seekFraction(Number(e.target.value) / 100);
};

$("zoneSrcBtn").onclick = async () => {
  zonesInput = zonesInput === "hands" ? "body" : "hands";
  liveHandsLm = [];
  liveBodyLm = null;
  evaluator.resetModeState();
  updateModeHud();
  telemetry.event("zones", "SRC", `input -> ${zonesInput}`);
  if (vision.active) {
    try {
      await vision.ensureModel(needPoseForMode() ? "pose" : "hands");
      $("camChip").textContent = `ZONES · ${zonesInput.toUpperCase()}`;
    } catch (err) {
      telemetry.log("error", `zone src switch: ${err?.message || err}`);
    }
  }
};

document.querySelectorAll(".btn.mode").forEach((b) => {
  b.onclick = async () => {
    const prev = appMode;
    const next = b.dataset.mode;
    if (next === "zones" && (prev === "body" || prev === "fingers")) {
      zonesInput = prev === "body" ? "body" : "hands";
    }
    setModeUI(next);
    telemetry.event(appMode, "MODE", `switched to ${appMode}`);
    if (vision.active) {
      try {
        await vision.ensureModel(needPoseForMode() ? "pose" : "hands");
        $("camChip").textContent = `${appMode.toUpperCase()} · ${vision.delegate}`;
      } catch (err) {
        telemetry.log("error", `model switch: ${err?.message || err}`);
      }
    }
  };
});

$("padRow").querySelectorAll(".pad-btn").forEach((b) => {
  b.onclick = () => triggerMove(b.dataset.move, "pad");
});

window.addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT" || e.target.tagName === "TEXTAREA") return;
  const k = e.key.toLowerCase();
  if (k === "a" || k === "j") triggerMove("jab", "key");
  else if (k === "b" || k === "k") triggerMove("upper", "key");
  else if (k === "l" || k === "s") triggerMove("guard", "key");
  else if (k === "z") triggerMove("grab", "key");
  else if (k === "f") triggerMove("fireball", "key");
  else if (k === "c") triggerMove("chidori", "key");
  else if (k === " ") { e.preventDefault(); $("replayBtn").click(); }
});

$("sfxBtn").onclick = () => { sfx.enabled = !sfx.enabled; $("sfxBtn").textContent = sfx.enabled ? "🔊" : "🔇"; };
$("gearBtn").onclick = () => $("drawer").classList.toggle("hidden");
$("closeDrawerBtn").onclick = () => $("drawer").classList.add("hidden");
$("pinchSlider").oninput = (e) => { $("pinchVal").textContent = `${(Number(e.target.value) / 100).toFixed(2)} palm`; };
$("gainSlider").oninput = (e) => { $("gainVal").textContent = `${(Number(e.target.value) / 10).toFixed(1)}×`; };
$("yGainSlider").oninput = (e) => { $("yGainVal").textContent = `${(Number(e.target.value) / 100).toFixed(2)}×`; };
$("yOffSlider").oninput = (e) => {
  const v = Number(e.target.value) / 100;
  $("yOffVal").textContent = `${v >= 0 ? "+" : ""}${v.toFixed(2)}`;
};
$("botSel").onchange = (e) => { botMs = Number(e.target.value); };
$("resetMatchBtn").onclick = () => {
  pendingAttackIntents.clear();
  state.p.attackTiming = state.c.attackTiming = null;
  state.p.attackProgress = state.c.attackProgress = null;
  state.projs = [];
  state.p.pct = 0; state.p.hit = 0; state.p.dodge = 0; state.p.shield = 0; state.p.pose = "idle"; state.p.timer = 0; state.p.vx = 0; state.p.vy = 0; state.p.x = 280; state.p.y = FLOOR_Y;
  state.c.pct = 0; state.c.hit = 0; state.c.dodge = 0; state.c.shield = 0; state.c.pose = "idle"; state.c.timer = 0; state.c.vx = 0; state.c.vy = 0; state.c.x = 740; state.c.y = FLOOR_Y;
  combo = 0;
  evaluator.resetMatch();
  evaluatorP2.resetMatch();
  evaluatorP2.restCenter.x = 0.28;
  $("pPct").textContent = "0%"; $("cPct").textContent = "0%"; $("comboHud").textContent = "0";
  callout("RESET!", "#38bdf8", 35);
};
$("exportDataBtn").onclick = () => {
  const json = telemetry.exportDataset({
    appMode,
    tier: $("tierSel")?.value || "standard",
    videoSize: video.videoWidth ? `${video.videoWidth}x${video.videoHeight}` : "sim",
  });
  const blob = new Blob([json], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `smash-dataset-v${window.SMASH_VERSION || "5.3.0"}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  callout("DATASET EXPORTED!", "#22c55e", 45);
};
$("resetTelBtn").onclick = () => {
  telemetry.reset();
  $("statChip").textContent = "0 fires";
  $("diagBtn").classList.remove("err");
  callout("TELEMETRY CLEARED", "#94a3b8", 40);
};

function flashCopyOk() {
  const btn = $("diagBtn");
  btn.classList.remove("err"); btn.classList.add("live"); btn.textContent = "✓";
  setTimeout(() => { btn.classList.remove("live"); btn.textContent = "📋"; if (telemetry.data.errors > 0) btn.classList.add("err"); }, 1600);
}
async function copyDiag() {
  const text = telemetry.report({ appMode, camActive: vision.active, mpDelegate: vision.delegate, coordMode: $("coordSel").value });
  try { await navigator.clipboard.writeText(text); flashCopyOk(); }
  catch { $("diagText").value = text; $("diagModal").classList.remove("hidden"); }
}
$("diagBtn").onclick = copyDiag;
$("closeDiagBtn").onclick = () => $("diagModal").classList.add("hidden");
$("selectDiagBtn").onclick = () => { $("diagText").select(); document.execCommand?.("copy"); flashCopyOk(); $("diagModal").classList.add("hidden"); };

// ---- Dojo Gesture Lab UI ----
const dojoGrid = $("dojoGrid");
if (dojoGrid) {
  for (const g of DOJO_GESTURES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "dojo-card";
    btn.dataset.dojoId = g.id;
    btn.dataset.group = g.group;
    btn.innerHTML = `<div class="d-top" style="align-items:center;">${renderHandDiagramSvg(g.id, 24)}<div style="flex:1;min-width:0;"><div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${g.name}</div><div class="d-role"><span>${g.role}</span><span class="mono" data-rate>—</span></div></div></div><div class="d-role" style="margin-top:2px;"><span>${g.icon}</span><span data-ok>0✓</span></div>`;
    btn.onclick = () => {
      dojo.toggleSelected(g.id);
      renderDojoPanel({
        target: dojo.getTarget(),
        matched: dojo.lastMatched.includes(dojo.targetId),
        holdProgress: 0,
        metrics: dojo.lastMetrics,
        stats: dojo.stats[dojo.targetId],
        allMatched: dojo.lastMatched,
      });
    };
    dojoGrid.appendChild(btn);
  }
}

function renderDojoPanel(snap) {
  const { target, matched, scoredAdvance, holdProgress = 0, metrics, stats, allMatched } = snap;
  if (!$("dojoPanel") || !target || !stats) return;
  if (scoredAdvance) {
    sfx.play("seal");
    callout(`NICE! NEXT → ${target.icon} ${target.name}`, "#4ade80", 38);
  }
  if ($("dojoTargetSvg")) $("dojoTargetSvg").innerHTML = renderHandDiagramSvg(target.id, 44);
  if ($("dojoTargetName")) $("dojoTargetName").textContent = `${target.icon} ${target.name} (${target.role})`;
  if ($("dojoHoldBar")) $("dojoHoldBar").style.width = `${Math.round(holdProgress * 100)}%`;
  const badge = $("dojoBadge");
  if (badge) {
    badge.textContent = matched ? `MATCHED · ${Math.round(stats.curHoldMs)}ms` : (metrics ? "READY" : "NO HAND");
    badge.classList.toggle("on", !!matched);
  }
  if ($("dojoTip")) $("dojoTip").textContent = `${target.tip} · Selected: ${dojo.selectedIds.size}/${DOJO_GESTURES.length}`;
  if (dojoGrid) {
    dojoGrid.querySelectorAll(".dojo-card").forEach((c) => {
      const id = c.dataset.dojoId;
      const st = dojo.stats[id];
      c.classList.toggle("selected", dojo.selectedIds.has(id));
      c.classList.toggle("active", id === target.id);
      c.classList.toggle("matched", allMatched.includes(id));
      const rateEl = c.querySelector("[data-rate]");
      if (rateEl) rateEl.textContent = st?.samples ? `${Math.round((st.matches / st.samples) * 100)}%` : "—";
      const okEl = c.querySelector("[data-ok]");
      if (okEl) okEl.textContent = `${st?.scored || 0}✓`;
    });
  }
  const stab = stats.samples ? ((stats.matches / stats.samples) * 100).toFixed(0) : "0";
  if ($("dojoStats")) {
    $("dojoStats").innerHTML = [
      `<span class="dojo-stat">OK <strong>${stats.scored}</strong></span>`,
      `<span class="dojo-stat">ATT <strong>${stats.attempts}</strong></span>`,
      `<span class="dojo-stat">STAB <strong>${stab}%</strong></span>`,
      `<span class="dojo-stat">PEAK <strong>${Math.round(stats.peakHoldMs)}ms</strong></span>`,
      `<span class="dojo-stat">FLK <strong>${stats.flickers}</strong></span>`,
    ].join("");
  }
  const spark = $("dojoSpark");
  if (spark) {
    const sc = spark.getContext("2d");
    sc.clearRect(0, 0, spark.width, spark.height);
    const h = stats.hist;
    const bw = spark.width / 80;
    for (let i = 0; i < h.length; i++) {
      sc.fillStyle = h[i] ? "#4ade80" : "rgba(148,163,184,0.22)";
      sc.fillRect(i * bw, h[i] ? 3 : 14, Math.max(1.5, bw - 1), h[i] ? 18 : 7);
    }
  }
  if ($("dojoMetrics") && metrics) {
    $("dojoMetrics").innerHTML = target.checks.map((ck) => {
      const v = metrics[ck.key];
      const ok = ck.op === ">=" ? v >= ck.val : v <= ck.val;
      const fmt = ck.key === "tAng" ? `${v.toFixed(0)}°` : v.toFixed(2);
      const tgt = ck.key === "tAng" ? `${ck.val}°` : ck.val.toFixed(2);
      return `<div class="dojo-mrow ${ok ? "pass" : "fail"}"><span>${ck.label} ${ck.op} ${tgt}</span><strong>${fmt}</strong></div>`;
    }).join("");
  }
  if ($("dojoCollision")) {
    const cols = Object.entries(stats.collisions).map(([k, v]) => `${k}(${v})`).join(", ");
    $("dojoCollision").textContent = cols ? `Collisions: ${cols}` : "Collisions: none";
  }
}

const refreshDojo = () => renderDojoPanel({
  target: dojo.getTarget(),
  matched: dojo.lastMatched.includes(dojo.targetId),
  holdProgress: 0,
  metrics: dojo.lastMetrics,
  stats: dojo.stats[dojo.targetId],
  allMatched: dojo.lastMatched,
});
if ($("dojoPresetCore")) $("dojoPresetCore").onclick = () => { dojo.selectPreset("core"); refreshDojo(); };
if ($("dojoPresetSafe")) $("dojoPresetSafe").onclick = () => { dojo.selectPreset("rot_safe"); refreshDojo(); };
if ($("dojoPresetZRisk")) $("dojoPresetZRisk").onclick = () => { dojo.selectPreset("z_risk"); refreshDojo(); };
if ($("dojoPresetOrient")) $("dojoPresetOrient").onclick = () => { dojo.selectPreset("orient"); refreshDojo(); };
if ($("dojoPresetAll")) $("dojoPresetAll").onclick = () => { dojo.selectPreset("all"); refreshDojo(); };
if ($("dojoNextBtn")) $("dojoNextBtn").onclick = () => { dojo.nextTarget(); refreshDojo(); };
if ($("dojoResetBtn")) $("dojoResetBtn").onclick = () => { dojo.resetTarget(); refreshDojo(); };
if ($("dojoResetAllBtn")) $("dojoResetAllBtn").onclick = () => { dojo.resetAll(); refreshDojo(); };
if ($("dojoTransBtn")) $("dojoTransBtn").onclick = async () => {
  const text = dojo.exportTransitionReport();
  try { await navigator.clipboard.writeText(text); callout("TRANS REPORT COPIED!", "#38bdf8", 40); }
  catch { $("diagText").value = text; $("diagModal").classList.remove("hidden"); }
};
if ($("dojoCopyBtn")) $("dojoCopyBtn").onclick = async () => {
  const text = dojo.exportReport();
  try { await navigator.clipboard.writeText(text); callout("DOJO REPORT COPIED!", "#4ade80", 40); }
  catch { $("diagText").value = text; $("diagModal").classList.remove("hidden"); }
};
window.addEventListener("keydown", (e) => {
  if ((appMode !== "loco3d" && appMode !== "race" && appMode !== "pong") || e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
  const k = e.key.toLowerCase();
  if (appMode === "pong" && k === "t" && !e.repeat) {
    pong3d.cycleAssist();
    return;
  }
  locoKeys.add(k);
});
window.addEventListener("keyup", (e) => locoKeys.delete(e.key.toLowerCase()));
canvas.addEventListener("pointerdown", (e) => {
  if (appMode !== "pong") return;
  const r = canvas.getBoundingClientRect();
  const lx = ((e.clientX - r.left) / r.width) * canvas.width;
  const ly = ((e.clientY - r.top) / r.height) * canvas.height;
  if (ly <= 72 && Math.abs(lx - canvas.width * 0.5) <= 270) pong3d.cycleAssist();
});

$("statChip").textContent = `${telemetry.totalFires()} fires`;
updateLatBar("READY", 46);
updateModeHud();
refreshDojo();
updateReplayUI();
loop();
