/**
 * Deterministic Virtual Articulated Hand Replay Test Suite
 *
 * Replays every built-in clip from `ui/js/virtual-hands.js` through the real
 * `MotionEvaluator` pipeline with zero webcam required.
 *
 * Run: node tests/test_ui_replay.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MotionEvaluator, assignPlayerHands } from "../ui/js/evaluators.js";
import { DojoTracker } from "../ui/js/dojo.js";
import { VirtualHandPlayer, REPLAY_CLIPS } from "../ui/js/virtual-hands.js";
import { auditCoordinateSystem, DEFAULT_FINGER_POSES } from "../ui/js/bus.js";
import { SpeculativeCoordinator } from "../ui/js/engine.js";

function runClip(clipId, stepDt = 20) {
  const ev = new MotionEvaluator();
  const player = new VirtualHandPlayer();
  player.loop = false;
  player.start(clipId);

  const total = player.totalDuration + 100;
  const fired = [];
  let sealChimes = 0;

  for (let t = 0; t <= total; t += stepDt) {
    const sample = player.sample(stepDt);
    if (!sample) break;
    const res = ev.evaluateHands(sample.hands, {
      appMode: sample.mode,
      coordMode: sample.coord,
      pinchThresh: 0.28,
      zoneGain: 1.8,
      ms: 4,
      now: t,
    });
    if (res.sealChanged) sealChimes++;
    for (const m of res.moves) fired.push(m.id);
  }
  return { fired, sealChimes };
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

console.log("Virtual Articulated Hands Replay Suite:");

test("fireball jutsu fires fireball and edge-triggers seal SFX", () => {
  const { fired, sealChimes } = runClip("fireball");
  assert.ok(fired.includes("fireball"), `Expected fireball in [${fired}]`);
  assert.ok(sealChimes <= 6, `Expected edge-triggered seal SFX (got ${sealChimes} chimes)`);
});

test("chidori jutsu fires chidori", () => {
  const { fired } = runClip("chidori");
  assert.ok(fired.includes("chidori"), `Expected chidori in [${fired}]`);
});

test("two_hand seals fire BOTH chidori (CROSS) and fireball (CLASP)", () => {
  const { fired } = runClip("two_hand");
  assert.ok(fired.includes("chidori"), `Expected chidori from CROSS in [${fired}]`);
  assert.ok(fired.includes("fireball"), `Expected fireball from CLASP in [${fired}]`);
});

test("compass clip fires jab, upper, guard, and fsmash", () => {
  const { fired } = runClip("compass");
  for (const mv of ["jab", "upper", "guard", "fsmash"]) {
    assert.ok(fired.includes(mv), `Expected ${mv} in [${fired}]`);
  }
});

test("im_pair clip fires guard, jab, upper, and fsmash (V-split)", () => {
  const { fired } = runClip("im_pair");
  for (const mv of ["guard", "jab", "upper", "fsmash"]) {
    assert.ok(fired.includes(mv), `Expected ${mv} in [${fired}]`);
  }
});

test("boxing clip fires attack, grab, and special", () => {
  const { fired } = runClip("boxing");
  assert.ok(fired.some((m) => ["jab", "ftilt", "utilt", "dtilt"].includes(m)), `Expected SNAKE attack in [${fired}]`);
  assert.ok(fired.includes("grab"), `Expected FISH grab in [${fired}]`);
  assert.ok(fired.includes("upper"), `Expected TEETH UP+B in [${fired}]`);
});

test("zones clip fires shield, jab, fsmash, and upper", () => {
  const { fired } = runClip("zones");
  for (const mv of ["guard", "jab", "fsmash", "upper"]) {
    assert.ok(fired.includes(mv), `Expected ${mv} in [${fired}]`);
  }
});

test("pinch clip fires jab (index pinch) and upper (middle pinch)", () => {
  const { fired } = runClip("pinch");
  assert.ok(fired.includes("jab"), `Expected index pinch jab in [${fired}]`);
  assert.ok(fired.includes("upper"), `Expected middle pinch upper in [${fired}]`);
});

test("auditCoordinateSystem runs 3D pinch math on depth_trap", () => {
  const trap = DEFAULT_FINGER_POSES.find((p) => p.id === "depth_trap");
  const res = auditCoordinateSystem("pinch", trap.pts, { samples: 60, scale: 70 });
  assert.equal(res.mode, "pinch");
  assert.ok(res.stability >= 0 && res.stability <= 1);
  // In true 3D, thumb (z=-45) and index (z=45) are ~90 units apart (> 0.28 * 70 = 19.6) -> NOT a false pinch!
  assert.equal(res.baseKey, "NONE", `3D pinch should reject Z-separated trap, got ${res.baseKey}`);
});

test("SpeculativeCoordinator recouples via pure physical follow-through", () => {
  const link = {
    link_id: "l1", cue_id: "kiai", pose_id: "jab",
    commit_window_ms: 400, spam_cooldown_ms: 300,
    last_triggered_ms: null, trust: 0.2, decoupled: true,
    trust_gain: 0.15, cancel_penalty: 0.2, fakeout_penalty: 0.25,
    decouple_threshold: 0.35, recouple_streak: 0, recouple_streak_required: 2,
    confirmed_count: 0, cancel_count: 0, fakeout_count: 0,
  };
  const coord = new SpeculativeCoordinator([link]);
  const e1 = coord.onPose("jab", 1000);
  assert.equal(link.decoupled, true);
  const e2 = coord.onPose("jab", 1300);
  assert.equal(link.decoupled, false);
  assert.ok(e2.some((e) => e.kind === "LINK_RECOUPLED"));
  assert.ok(Array.isArray(e1));
});

import { buildArticulatedHand, NAMED_POSES } from "../ui/js/virtual-hands.js";

test("SNAKE/TEETH/FISH stay rotation-invariant across 0..180 deg under 640x480 aspect & 3D edge-on tilt", () => {
  const aspect = 480 / 640; // 0.75 real webcam ratio
  const cases = [
    { name: "SNAKE", pose: NAMED_POSES.snake, expectShape: "SNAKE" },
    { name: "FISH",  pose: NAMED_POSES.fish,  expectShape: "FISH" },
    { name: "TEETH", pose: NAMED_POSES.teeth, expectShape: "TEETH" },
  ];
  for (const c of cases) {
    let baseJaw = null;
    let baseTop = null;
    for (const deg of [0, 45, 90, 135, 180]) {
      const ev = new MotionEvaluator();
      const lmIso = buildArticulatedHand({
        ...c.pose,
        rot: deg * (Math.PI / 180),
        tiltY: 65 * (Math.PI / 180), // sideways edge-on like photo-1..5!
        wx: 0.50,
        wy: 0.48,
      });
      // Simulate raw 640x480 webcam coordinates (divide Y by aspect)
      const lmCam = lmIso.map((p) => ({ x: p.x, y: p.y / aspect, z: p.z }));
      for (let f = 0; f < 4; f++) {
        ev.evaluateHands([lmCam], { appMode: "boxing", coordMode: "compass", aspect, now: f * 20 });
      }
      assert.equal(ev.boxState.shape, c.expectShape, `${c.name} @ ${deg}° edge-on became ${ev.boxState.shape} (jaw=${ev.boxState.jawGap.toFixed(2)}, top=${ev.boxState.topSpread.toFixed(2)})`);
      if (baseJaw === null) {
        baseJaw = ev.boxState.jawGap;
        baseTop = ev.boxState.topSpread;
      } else {
        assert.ok(Math.abs(ev.boxState.jawGap - baseJaw) < 0.03, `${c.name} jawGap drifted at ${deg}°: ${baseJaw.toFixed(3)} -> ${ev.boxState.jawGap.toFixed(3)}`);
        assert.ok(Math.abs(ev.boxState.topSpread - baseTop) < 0.03, `${c.name} topSpread drifted at ${deg}°: ${baseTop.toFixed(3)} -> ${ev.boxState.topSpread.toFixed(3)}`);
      }
    }
  }
});

test("Snapping FISH -> TEETH -> FISH rapidly never fires a false SNAKE ghost-jab", () => {
  const ev = new MotionEvaluator();
  const fired = [];
  let now = 0;
  const runFrames = (pose, count) => {
    const lm = buildArticulatedHand({ ...pose, wx: 0.50, wy: 0.48 });
    for (let i = 0; i < count; i++) {
      now += 16;
      const r = ev.evaluateHands([lm], { appMode: "boxing", coordMode: "compass", aspect: 1, now });
      for (const m of r.moves) fired.push(m.id);
    }
  };
  runFrames(NAMED_POSES.fish, 5);
  // Brief 2-frame pass through the SNAKE middle band during jaw open
  runFrames(NAMED_POSES.snake, 2);
  runFrames(NAMED_POSES.teeth, 5);
  // Brief 2-frame pass through the SNAKE middle band during jaw close
  runFrames(NAMED_POSES.snake, 2);
  runFrames(NAMED_POSES.fish, 5);

  const snakeMoves = fired.filter((m) => ["jab", "ftilt", "utilt", "dtilt", "fsmash"].includes(m));
  assert.equal(snakeMoves.length, 0, `Expected ZERO ghost SNAKE moves during FISH<->TEETH snap, got [${fired}]`);
});

test("3D perturbation & ill-conditioning audit bounds for FIST/SNAKE/FISH/TEETH", () => {
  // Deterministic PRNG so audit bounds are reproducible in CI/local runs
  let seed = 42;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const gauss = () => (rand() + rand() + rand() - 1.5) * 1.15;
  const aspect = 480 / 640;

  const auditBoxing = (pose, expectShape, { samples = 120, tiltYDeg = 20, maxTiltJitter = 15, noiseXY = 0.008, noiseZ = 0.012 }) => {
    let stable = 0, flipped = 0, deg = 0;
    let minMargin = Infinity, maxMargin = 0;
    for (let i = 0; i < samples; i++) {
      const rot = rand() * Math.PI * 2;
      const tiltY = (tiltYDeg + (rand() * 2 - 1) * maxTiltJitter) * (Math.PI / 180);
      const tiltX = (rand() * 2 - 1) * 18 * (Math.PI / 180);
      const lmIso = buildArticulatedHand({ ...pose, rot, tiltY, tiltX, wx: 0.50, wy: 0.48 });
      const lmCam = lmIso.map((p) => ({
        x: p.x + gauss() * noiseXY,
        y: (p.y + gauss() * noiseXY) / aspect,
        z: p.z + gauss() * noiseZ,
      }));
      const ev = new MotionEvaluator();
      for (let f = 0; f < 3; f++) {
        ev.evaluateHands([lmCam], { appMode: "boxing", coordMode: "compass", aspect, now: f * 20 });
      }
      if (ev.degenerate) deg++;
      if (ev.boxState.shape === expectShape) stable++;
      else flipped++;
      const j = ev.boxState.jawGap;
      const margin = expectShape === "FIST"
        ? Math.max(0.005, Math.abs(ev.boxState.ext - 1.24))
        : Math.max(0.005, Math.min(Math.abs(j - 0.34), Math.abs(j - 0.74)));
      if (margin < minMargin) minMargin = margin;
      if (margin > maxMargin) maxMargin = margin;
    }
    const stability = stable / samples;
    const flipRate = flipped / samples;
    const degenRate = deg / samples;
    const condEff = Math.min(99.9, maxMargin / minMargin);
    return { stability, flipRate, degenRate, condEff };
  };

  console.log("\n  Boxing perturbation bounds (aspect=0.75, 0..360° roll):");
  for (const [label, pose, expect] of [
    ["FIST",  NAMED_POSES.fist,  "FIST"],
    ["SNAKE", NAMED_POSES.snake, "SNAKE"],
    ["FISH",  NAMED_POSES.fish,  "FISH"],
    ["TEETH", NAMED_POSES.teeth, "TEETH"],
  ]) {
    const mod = auditBoxing(pose, expect, { tiltYDeg: 25, maxTiltJitter: 20, noiseXY: 0.006, noiseZ: 0.008 });
    const ill = auditBoxing(pose, expect, { tiltYDeg: 84, maxTiltJitter: 5,  noiseXY: 0.018, noiseZ: 0.032 });
    console.log(
      `    ${label.padEnd(5)} | mod: stab=${(mod.stability * 100).toFixed(1)}% flip=${(mod.flipRate * 100).toFixed(1)}% dg=${(mod.degenRate * 100).toFixed(1)}% κ=${mod.condEff.toFixed(1)}` +
      ` | ill(edge 84°): stab=${(ill.stability * 100).toFixed(1)}% flip=${(ill.flipRate * 100).toFixed(1)}% dg=${(ill.degenRate * 100).toFixed(1)}% κ=${ill.condEff.toFixed(1)}`
    );
    assert.ok(mod.stability >= 0.85, `${label} moderate stability too low: ${(mod.stability * 100).toFixed(1)}%`);
    assert.ok(ill.degenRate >= 0.60, `${label} ill-conditioned edge-on should flag degeneracy, got ${(ill.degenRate * 100).toFixed(1)}%`);
  }
});

test("Holding closed FIST fires zero SNAKE/FISH/TEETH moves", () => {
  const ev = new MotionEvaluator();
  const fired = [];
  const lm = buildArticulatedHand({ ...NAMED_POSES.fist, wx: 0.50, wy: 0.48 });
  for (let i = 0; i < 12; i++) {
    const r = ev.evaluateHands([lm], { appMode: "boxing", coordMode: "compass", aspect: 1, now: i * 25 });
    for (const m of r.moves) fired.push(m.id);
  }
  assert.equal(ev.boxState.shape, "FIST");
  assert.equal(fired.length, 0, `Expected ZERO moves while holding FIST, got [${fired}]`);
});

test("Transition instability model sweep across noisy morph trajectories", () => {
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const gauss = () => (rand() + rand() + rand() - 1.5) * 1.15;
  const aspect = 480 / 640;

  const morphLm = (a, b, t) => a.map((p, i) => ({
    x: p.x + (b[i].x - p.x) * t + gauss() * 0.004,
    y: (p.y + (b[i].y - p.y) * t + gauss() * 0.004) / aspect,
    z: p.z + (b[i].z - p.z) * t + gauss() * 0.006,
  }));

  const pairs = [
    ["FISH->TEETH", NAMED_POSES.fish,  NAMED_POSES.teeth, "SNAKE"],
    ["TEETH->FISH", NAMED_POSES.teeth, NAMED_POSES.fish,  "SNAKE"],
    ["FIST->TEETH", NAMED_POSES.fist,  NAMED_POSES.teeth, "SNAKE"],
    ["FIST->FISH",  NAMED_POSES.fist,  NAMED_POSES.fish,  "SNAKE"],
  ];

  console.log("\n  Transition instability sweep (25 noisy morphs/pair, aspect=0.75):");
  for (const [label, fromPose, toPose, ghostShape] of pairs) {
    let ghostFires = 0;
    const trials = 25;
    for (let tr = 0; tr < trials; tr++) {
      const ev = new MotionEvaluator();
      const rot = (rand() * 2 - 1) * Math.PI;
      const tiltY = (rand() * 2 - 1) * 35 * (Math.PI / 180);
      const lmA = buildArticulatedHand({ ...fromPose, rot, tiltY, wx: 0.50, wy: 0.48 });
      const lmB = buildArticulatedHand({ ...toPose,   rot, tiltY, wx: 0.50, wy: 0.48 });
      let now = 0;
      const step = (lm) => {
        now += 16;
        const r = ev.evaluateHands([lm], { appMode: "boxing", coordMode: "compass", aspect, now });
        if (r.moves.some((m) => m.src.startsWith(`box:${ghostShape}`))) ghostFires++;
      };
      for (let i = 0; i < 6; i++) step(morphLm(lmA, lmA, 0));
      for (let i = 1; i <= 6; i++) step(morphLm(lmA, lmB, i / 6)); // ~96ms physical transition
      for (let i = 0; i < 6; i++) step(morphLm(lmB, lmB, 0));
    }
    const rate = (ghostFires / trials) * 100;
    console.log(`    ${label.padEnd(12)} | ghost ${ghostShape} fires: ${ghostFires}/${trials} (${rate.toFixed(1)}%)`);
    assert.ok(rate <= 25, `${label} ghost ${ghostShape} rate too high: ${rate.toFixed(1)}%`);
  }
});

test("FIST rotational flick fires roll_f (forward) and roll_b (backward)", () => {
  const ev = new MotionEvaluator();
  const fired = [];
  let now = 0;
  const pushRot = (rotDeg) => {
    now += 20;
    const lm = buildArticulatedHand({ ...NAMED_POSES.fist, rot: rotDeg * (Math.PI / 180), wx: 0.50, wy: 0.48 });
    const r = ev.evaluateHands([lm], { appMode: "boxing", coordMode: "compass", tier: "standard", aspect: 1, now });
    for (const m of r.moves) fired.push(m.id);
  };
  for (let i = 0; i < 4; i++) pushRot(0);
  // Sharp forward flick
  pushRot(35);
  pushRot(40);
  for (let i = 0; i < 20; i++) pushRot(40); // settle & clear cooldown
  // Sharp backward flick
  pushRot(0);
  pushRot(-5);
  assert.ok(fired.includes("roll_f"), `Expected roll_f in [${fired}]`);
  assert.ok(fired.includes("roll_b"), `Expected roll_b in [${fired}]`);
});

test("Full tier STARFISH open palm is reserved and does not fire JUMP", () => {
  const ev = new MotionEvaluator();
  const fired = [];
  const lm = buildArticulatedHand({ ...NAMED_POSES.spread, wx: 0.50, wy: 0.48 });
  for (let i = 0; i < 6; i++) {
    const r = ev.evaluateHands([lm], { appMode: "boxing", coordMode: "compass", tier: "full", aspect: 1, now: i * 20 });
    for (const m of r.moves) fired.push(m.id);
  }
  assert.equal(ev.boxState.shape, "STARFISH");
  assert.ok(!fired.includes("jump"), `STARFISH should be reserved, got [${fired}]`);
});

test("Full tier L-shape (thumb + index out, middle/ring/pinky curled) fires JUMP and escapes FIST", () => {
  const ev = new MotionEvaluator();
  // Start in closed FIST so fistStay hysteresis (< 1.38) is active!
  const fist = buildArticulatedHand({ ...NAMED_POSES.fist, wx: 0.50, wy: 0.48 });
  for (let i = 0; i < 5; i++) {
    ev.evaluateHands([fist], { appMode: "boxing", coordMode: "compass", tier: "full", aspect: 1, now: i * 20 });
  }
  assert.equal(ev.boxState.shape, "FIST");
  // Now hold the photo-3 L-shape pose: index straight, middle/ring/pinky curled, thumb swung out
  const fired = [];
  const lShape = buildArticulatedHand({
    curls: [0.02, 0.92, 0.95, 0.95],
    splay: 0.25,
    thumbAbduct: 0.95,
    thumbCurl: 0.05,
    rot: 0.25,
    wx: 0.50,
    wy: 0.48,
  });
  for (let i = 0; i < 12; i++) {
    const r = ev.evaluateHands([lShape], { appMode: "boxing", coordMode: "compass", tier: "full", aspect: 0.75, now: 100 + i * 20 });
    for (const m of r.moves) fired.push(m.id);
  }
  assert.equal(ev.boxState.shape, "JUMP", `Expected JUMP shape, got ${ev.boxState.shape} (ext=${ev.boxState.ext.toFixed(2)} jaw=${ev.boxState.jawGap.toFixed(2)} tAng=${ev.boxState.tAng.toFixed(1)})`);
  assert.ok(fired.includes("jump"), `Expected jump from L-shape in [${fired}]`);
});

test("Flat extended SNAKE paddle (thumb parallel, high JAW/EXT like photo-2) stays SNAKE, never TEETH", () => {
  const ev = new MotionEvaluator();
  // Thumb tucked straight along palm (low thumbAbduct, zero pinchBlend -> high JAW distance from pure finger length!)
  const lm = buildArticulatedHand({
    curls: [0.01, 0.01, 0.01, 0.01],
    splay: -0.45,
    thumbAbduct: 0.0,
    thumbCurl: 0.0,
    rot: -Math.PI * 0.48,
    wx: 0.50,
    wy: 0.48,
  });
  for (let i = 0; i < 6; i++) {
    ev.evaluateHands([lm], { appMode: "boxing", coordMode: "compass", tier: "standard", aspect: 1, now: i * 20 });
  }
  assert.ok(ev.boxState.ext >= 1.8, `Expected high EXT, got ${ev.boxState.ext.toFixed(2)}`);
  assert.ok(ev.boxState.tAng < 34, `Expected low thumbAngle, got ${ev.boxState.tAng.toFixed(1)}°`);
  assert.equal(ev.boxState.shape, "SNAKE", `Flat extended SNAKE became ${ev.boxState.shape} (jaw=${ev.boxState.jawGap.toFixed(2)}, tAng=${ev.boxState.tAng.toFixed(1)}°)`);
});

test("FIST roll rebound debounce blocks rapid opposite-direction return roll (<420ms)", () => {
  const ev = new MotionEvaluator();
  const fired = [];
  let now = 0;
  const pushRot = (rotDeg, dt = 20) => {
    now += dt;
    const lm = buildArticulatedHand({ ...NAMED_POSES.fist, rot: rotDeg * (Math.PI / 180), wx: 0.50, wy: 0.48 });
    const r = ev.evaluateHands([lm], { appMode: "boxing", coordMode: "compass", tier: "standard", aspect: 1, now });
    for (const m of r.moves) fired.push(m.id);
  };
  for (let i = 0; i < 4; i++) pushRot(0);
  pushRot(35);
  pushRot(40);
  // Rapid wrist return ONLY 100ms later -> must NOT fire roll_b!
  for (let i = 0; i < 3; i++) pushRot(40, 20);
  pushRot(5, 20);
  pushRot(0, 20);
  assert.equal(fired.length, 1, `Expected single roll with rapid opposite return debounced, got [${fired}]`);
});

test("Ground-tap jiggle (full tier) fires WALK (pinch) and DASH (open starfish)", () => {
  const ev = new MotionEvaluator();
  const fired = [];
  let now = 0;
  const step = (pose, wy) => {
    now += 20;
    const lm = buildArticulatedHand({ ...pose, wx: 0.50, wy });
    const r = ev.evaluateHands([lm], { appMode: "boxing", coordMode: "compass", tier: "full", aspect: 1, now });
    for (const m of r.moves) fired.push(m.id);
  };
  // Pinch tap down into ground (wy=0.68 -> tips dip >= 0.72) -> WALK
  step(NAMED_POSES.fish, 0.50);
  step(NAMED_POSES.fish, 0.78);
  step(NAMED_POSES.fish, 0.50);
  // Open starfish tap down into ground -> DASH
  step({ ...NAMED_POSES.spread, rot: Math.PI }, 0.36);
  step({ ...NAMED_POSES.spread, rot: Math.PI }, 0.62);
  assert.ok(fired.some((m) => m === "walk_r" || m === "walk_l"), `Expected walk on pinch ground tap in [${fired}]`);
  assert.ok(fired.some((m) => m === "dash_r" || m === "dash_l"), `Expected dash on open ground tap in [${fired}]`);
});

test("Piano-tap finger vibration on ground emits continuous WALK steps without exiting ground", () => {
  const ev = new MotionEvaluator();
  let steps = 0;
  let now = 0;
  // Stay continuously in the ground zone (wy = 0.72..0.75) vibrating fingertips!
  for (let i = 0; i < 16; i++) {
    now += 40;
    const wy = 0.72 + (i % 2 === 0 ? 0.0 : 0.03);
    const lm = buildArticulatedHand({ ...NAMED_POSES.fish, wx: 0.50, wy });
    const r = ev.evaluateHands([lm], { appMode: "boxing", coordMode: "compass", tier: "full", aspect: 1, now });
    steps += r.moves.filter((m) => m.id === "walk_r" || m.id === "walk_l" || m.id === "dash_r" || m.id === "dash_l").length;
  }
  assert.ok(steps >= 3, `Expected >= 3 continuous piano-tap movement steps, got ${steps}`);
});

test("Y gain and offset shift hand downward for easier ground contact", () => {
  const ev = new MotionEvaluator();
  const lm = buildArticulatedHand({ ...NAMED_POSES.snake, wx: 0.50, wy: 0.55 });
  const base = ev.mapZonePoint(lm[8], lm[0], 1.8, 1.0, 0.0);
  const shifted = ev.mapZonePoint(lm[8], lm[0], 1.8, 1.35, 0.08);
  assert.ok(shifted[1] > base[1] + 20, `Expected downward shift > 20px, got base=${base[1].toFixed(1)} shifted=${shifted[1].toFixed(1)}`);
});

test("Two independent evaluators drive P1 and P2 simultaneously with zero cross-talk", () => {
  const p1 = new MotionEvaluator();
  const p2 = new MotionEvaluator();
  const lmP1 = buildArticulatedHand({ ...NAMED_POSES.fist, wx: 0.30, wy: 0.50 });
  const lmP2 = buildArticulatedHand({ ...NAMED_POSES.teeth, wx: 0.70, wy: 0.50 });
  const p1Moves = [], p2Moves = [];
  for (let i = 0; i < 6; i++) {
    const r1 = p1.evaluateHands([lmP1], { appMode: "boxing", coordMode: "compass", tier: "standard", aspect: 1, now: i * 20 });
    const r2 = p2.evaluateHands([lmP2], { appMode: "boxing", coordMode: "compass", tier: "standard", aspect: 1, now: i * 20 });
    p1Moves.push(...r1.moves.map((m) => m.id));
    p2Moves.push(...r2.moves.map((m) => m.id));
  }
  assert.equal(p1.boxState.shape, "FIST");
  assert.equal(p2.boxState.shape, "TEETH");
  assert.equal(p1Moves.length, 0, `Expected P1 holding FIST to fire 0 moves, got [${p1Moves}]`);
  assert.ok(p2Moves.length >= 1, `Expected P2 TEETH to fire a B special, got [${p2Moves}]`);
});

test("assignPlayerHands debounces 2P, drops duplicate boxes, and prevents left-hand midline drift to P2", () => {
  const hLeft = [{ x: 0.72, y: 0.5 }];    // mirrored X = 0.28 (left side of selfie)
  const hDrift = [{ x: 0.36, y: 0.5 }];   // mirrored X = 0.64 (left hand drifting slightly right of center)
  const hRight = [{ x: 0.22, y: 0.5 }];   // mirrored X = 0.78 (clearly right side of selfie)
  const hDup = [{ x: 0.70, y: 0.52 }];    // duplicate box ~0.03 away from hLeft
  const hMidP2 = [{ x: 0.44, y: 0.5 }];   // mirrored X = 0.56 (stays P2 once in P2)
  const hMid1P = [{ x: 0.52, y: 0.5 }];   // mirrored X = 0.48 (exits P2 back to 1P)

  // Empty
  const empty = assignPlayerHands([], "1P");
  assert.equal(empty.p1, null);
  assert.equal(empty.p2, null);
  assert.equal(empty.modeLabel, "1P");

  // Duplicate 2nd box on same hand is dropped -> stays 1P
  const dup = assignPlayerHands([hLeft, hDup], "1P", { twoPStreak: 10 });
  assert.equal(dup.dupDropped, true);
  assert.equal(dup.p1, hLeft);
  assert.equal(dup.p2, null);
  assert.equal(dup.modeLabel, "1P");

  // Distinct 2nd hand < 4 consecutive frames stays 1P (kills 1-frame phantom ghosts)
  const ghost = assignPlayerHands([hRight, hLeft], "1P", { twoPStreak: 2 });
  assert.equal(ghost.p1, hLeft);
  assert.equal(ghost.p2, null);
  assert.equal(ghost.modeLabel, "1P");

  // Distinct 2nd hand >= 4 consecutive frames enters 2P (left = P1, right = P2)
  const both = assignPlayerHands([hRight, hLeft], "1P", { twoPStreak: 4 });
  assert.equal(both.p1, hLeft);
  assert.equal(both.p2, hRight);
  assert.equal(both.autoTwoP, true);
  assert.equal(both.modeLabel, "2P");

  // Left hand drifting slightly past center (mx=0.64 <= 0.72) stays 1P!
  assert.equal(assignPlayerHands([hDrift], "1P").modeLabel, "1P");

  // Single hand clearly on RIGHT side (mx=0.78 > 0.72) enters P2 solo
  const soloRight = assignPlayerHands([hRight], "1P");
  assert.equal(soloRight.p1, null);
  assert.equal(soloRight.p2, hRight);
  assert.equal(soloRight.modeLabel, "P2");

  // Hysteresis in solo P2: stays P2 at mx=0.56 (>= 0.52), returns to 1P at mx=0.48
  assert.equal(assignPlayerHands([hMidP2], "P2").modeLabel, "P2");
  assert.equal(assignPlayerHands([hMid1P], "P2").modeLabel, "1P");
  assert.equal(assignPlayerHands([hLeft], "P2").modeLabel, "1P");
});

test("app.js decrements state.p.hit and uses screen-space P2 velocity (no stuck hurt / inverted walk)", () => {
  const src = readFileSync(new URL("../ui/js/app.js", import.meta.url), "utf8");
  assert.ok(src.includes("if (state.p.hit > 0) state.p.hit--;"), "state.p.hit must decrement in stepPhysics()");
  assert.ok(src.includes("if (state.p.dodge > 0) state.p.dodge--;"), "state.p.dodge must decrement in stepPhysics()");
  assert.ok(src.includes("if (state.c.shield > 0) state.c.shield--;"), "state.c.shield must decrement in stepPhysics()");
  assert.ok(!src.includes("state.c.vx = -m.walkDir"), "P2 walk must not invert screen-space direction");
  assert.ok(!src.includes("state.c.vx = -m.dashDir"), "P2 dash must not invert screen-space direction");
  assert.ok(!src.includes("state.c.vx = -m.rollDir"), "P2 roll must not invert screen-space direction");
});

test("Ground-walk pitch rule: flatter hand walks forward (walk_r), vertical hand walks backward (walk_l)", () => {
  const ev = new MotionEvaluator();
  let now = 0;
  const tapAtRot = (rotDeg, wy = 0.72) => {
    // Lift out of ground first
    now += 150;
    const up = buildArticulatedHand({ ...NAMED_POSES.fish, wx: 0.50, wy: 0.35, rot: (rotDeg * Math.PI) / 180 });
    ev.evaluateHands([up], { appMode: "boxing", coordMode: "compass", tier: "full", aspect: 1, now });
    // Tap down into ground
    now += 40;
    const dn = buildArticulatedHand({ ...NAMED_POSES.fish, wx: 0.50, wy, rot: (rotDeg * Math.PI) / 180 });
    return ev.evaluateHands([dn], { appMode: "boxing", coordMode: "compass", tier: "full", aspect: 1, now });
  };
  // Flatter slanted hand (e.g. rot = 125°, pointing right-and-down shallowly) -> walk_r
  const flatRes = tapAtRot(125, 0.72);
  assert.ok(
    flatRes.moves.some((m) => m.id === "walk_r"),
    `Expected walk_r on flatter ground pitch (pitchDeg=${ev.boxState.pitchDeg?.toFixed(1)}°), got [${flatRes.moves.map((m) => m.id)}]`
  );
  // Vertical hand (rot = 180°, straight down into ground) -> walk_l
  const vertRes = tapAtRot(180, 0.70);
  assert.ok(
    vertRes.moves.some((m) => m.id === "walk_l"),
    `Expected walk_l on vertical ground pitch (pitchDeg=${ev.boxState.pitchDeg?.toFixed(1)}°), got [${vertRes.moves.map((m) => m.id)}]`
  );
});

test("Mid-air fingers (clearly above blue FLOOR_Y=366) NEVER trigger walk via GTAP or CRAWL", () => {
  const ev = new MotionEvaluator();
  let walks = 0;
  let now = 0;
  // Hand floating high above the blue floor (wy = 0.25..0.28) vibrating fingers
  for (let i = 0; i < 16; i++) {
    now += 40;
    const wy = 0.25 + (i % 2 === 0 ? 0.0 : 0.03);
    const lm = buildArticulatedHand({ ...NAMED_POSES.fish, wx: 0.50, wy, rot: (125 * Math.PI) / 180 });
    const r = ev.evaluateHands([lm], { appMode: "boxing", coordMode: "compass", tier: "full", aspect: 1, now });
    assert.equal(ev.boxState.inGround, false, `Expected inGround=false when tips are at y=${ev.boxState.tipMaxScreenY?.toFixed(1)}px`);
    walks += r.moves.filter((m) => m.id === "walk_r" || m.id === "walk_l" || m.id === "dash_r" || m.id === "dash_l").length;
  }
  assert.equal(walks, 0, `Expected 0 mid-air walks, got ${walks}`);
});

test("DojoTracker cleanly distinguishes JUMP, PEACE, ROCK, SHAKA, and STARFISH with telemetry", () => {
  const tracker = new DojoTracker();
  const cases = [
    ["JUMP",     { curls: [0.02, 0.92, 0.95, 0.95], splay: 0.25, thumbAbduct: 0.95, thumbCurl: 0.05 }],
    ["PEACE",    { curls: [0.02, 0.02, 0.95, 0.95], splay: 0.70, thumbAbduct: 0.15, thumbCurl: 0.75 }],
    ["ROCK",     { curls: [0.02, 0.95, 0.95, 0.04], splay: 0.45, thumbAbduct: 0.15, thumbCurl: 0.75 }],
    ["SHAKA",    { curls: [0.95, 0.95, 0.95, 0.02], splay: 0.35, thumbAbduct: 0.98, thumbCurl: 0.05 }],
    ["STARFISH", { ...NAMED_POSES.spread }],
  ];
  let now = 0;
  for (const [id, pose] of cases) {
    tracker.setTarget(id);
    tracker.smooth = null;
    const lm = buildArticulatedHand({ ...pose, wx: 0.50, wy: 0.48 });
    let snap = null;
    for (let i = 0; i < 6; i++) {
      now += 20;
      snap = tracker.update(lm, now, 20);
    }
    assert.ok(snap.matched, `Expected Dojo gesture ${id} to match (metrics=${JSON.stringify(snap.metrics)})`);
  }
  const rep = tracker.exportReport();
  assert.ok(rep.includes("DOJO REPORT") && rep.includes("PEACE[rot_safe]:") && rep.includes("ROCK[rot_safe]:") && rep.includes("SHAKA[rot_safe]:"), rep);
});

console.log(`\nRan ${passed} JS replay tests — ALL OK (clips available: ${Object.keys(REPLAY_CLIPS).length})`);
