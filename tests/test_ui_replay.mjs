/**
 * Deterministic Virtual Articulated Hand Replay Test Suite
 *
 * Replays every built-in clip from `ui/js/virtual-hands.js` through the real
 * `MotionEvaluator` pipeline with zero webcam required.
 *
 * Run: node tests/test_ui_replay.mjs
 */
import assert from "node:assert/strict";
import { MotionEvaluator } from "../ui/js/evaluators.js";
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

test("boxing clip fires attack, grab, special, and shield", () => {
  const { fired } = runClip("boxing");
  assert.ok(fired.some((m) => ["jab", "ftilt", "utilt", "dtilt"].includes(m)), `Expected SNAKE attack in [${fired}]`);
  assert.ok(fired.includes("grab"), `Expected FISH grab in [${fired}]`);
  assert.ok(fired.includes("upper"), `Expected TEETH UP+B in [${fired}]`);
  assert.ok(fired.includes("guard"), `Expected FLAT shield in [${fired}]`);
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

console.log(`\nRan ${passed} JS replay tests — ALL OK (clips available: ${Object.keys(REPLAY_CLIPS).length})`);
