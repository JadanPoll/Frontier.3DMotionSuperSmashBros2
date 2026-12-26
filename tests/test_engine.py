"""Unit tests & latency benchmark for Smash Motion v2 numeric engine."""

from __future__ import annotations

import math
import tempfile
import time
import unittest
from pathlib import Path

from smash_motion import (
    BindingDispatcher,
    BindingRule,
    Landmark,
    PoseMatcher,
    PoseTemplate,
    TransitionDetector,
    TransitionRule,
    compute_pose_similarity,
    default_smash_profile,
    load_profile,
    normalize_landmarks,
    save_profile,
)
from smash_motion.profiles import _base_body


def _transform(
    landmarks: list[Landmark],
    scale: float = 1.0,
    dx: float = 0.0,
    dy: float = 0.0,
    dz: float = 0.0,
    yaw_deg: float = 0.0,
) -> list[Landmark]:
    theta = math.radians(yaw_deg)
    c, s = math.cos(theta), math.sin(theta)
    out: list[Landmark] = []
    for lm in landmarks:
        # Rotate around center (0.5, 0.5, 0)
        x = lm.x - 0.5
        y = lm.y - 0.5
        z = lm.z
        rx = x * c - z * s
        rz = x * s + z * c
        out.append(
            Landmark(
                x=rx * scale + 0.5 + dx,
                y=y * scale + 0.5 + dy,
                z=rz * scale + dz,
                visibility=lm.visibility,
            )
        )
    return out


class TestPoseMathInvariance(unittest.TestCase):
    def test_scale_translation_and_yaw_invariance(self) -> None:
        raw_jab = _base_body(
            l_elbow=(0.39, 0.36, -0.06),
            l_wrist=(0.44, 0.25, -0.10),
            r_elbow=(0.62, 0.28, -0.16),
            r_wrist=(0.65, 0.27, -0.34),
        )
        tmpl = normalize_landmarks(raw_jab)

        # Far away, shifted off-center, and turned 28 degrees!
        transformed = _transform(raw_jab, scale=0.45, dx=0.22, dy=-0.12, dz=0.4, yaw_deg=28.0)
        live = normalize_landmarks(transformed)

        detail = compute_pose_similarity(live, tmpl, region="full_body")
        self.assertGreater(detail.score, 0.995, f"Expected near-perfect invariant match, got {detail.score}")

    def test_distinct_poses_separate_cleanly(self) -> None:
        profile = default_smash_profile()
        by_id = {t.pose_id: t for t in profile.templates}
        jab = by_id["jab"]
        crouch = by_id["crouch"]
        guard = by_id["guard"]

        self.assertAlmostEqual(
            compute_pose_similarity(jab.canonical, jab.canonical, region=jab.region).score,
            1.0,
            places=5,
        )
        jab_vs_crouch = compute_pose_similarity(jab.canonical, crouch.canonical, region="full_body").score
        jab_vs_guard = compute_pose_similarity(jab.canonical, guard.canonical, region="upper_body").score
        self.assertLess(jab_vs_crouch, 0.78)
        self.assertLess(jab_vs_guard, 0.85)

    def test_visibility_gating_ignores_occluded_legs(self) -> None:
        raw_guard = _base_body(
            l_elbow=(0.39, 0.37, -0.08),
            l_wrist=(0.45, 0.23, -0.14),
            r_elbow=(0.61, 0.37, -0.08),
            r_wrist=(0.55, 0.23, -0.14),
        )
        tmpl = normalize_landmarks(raw_guard)

        # Simulate seated player: knees & ankles hidden (visibility = 0.0)
        seated = [
            Landmark(lm.x, lm.y, lm.z, 0.0 if i >= 25 else lm.visibility)
            for i, lm in enumerate(raw_guard)
        ]
        live = normalize_landmarks(seated)

        detail = compute_pose_similarity(live, tmpl, region="full_body")
        self.assertGreater(detail.score, 0.99)
        self.assertEqual(detail.used_bones, 8)  # 4 torso + 4 arms (4 leg bones gated out)


class TestMatcherHysteresisAndZeroDrift(unittest.TestCase):
    def test_zero_drift_over_10000_frames(self) -> None:
        profile = default_smash_profile()
        matcher = PoseMatcher(profile.templates)
        jab = next(t for t in profile.templates if t.pose_id == "jab")

        first = matcher.update(jab.canonical, timestamp_ms=0.0)
        t0 = time.perf_counter_ns()
        for i in range(1, 10000):
            res = matcher.update(jab.canonical, timestamp_ms=float(i * 16))
        elapsed_ms = (time.perf_counter_ns() - t0) / 1e6

        self.assertAlmostEqual(first.scores["jab"], res.scores["jab"], places=12)
        self.assertLess(elapsed_ms / 10000.0, 0.5, f"Match took {elapsed_ms / 10000.0:.4f} ms/frame")

    def test_schmitt_trigger_prevents_flicker(self) -> None:
        raw = _base_body()
        canonical = normalize_landmarks(raw)
        tmpl = PoseTemplate(
            pose_id="neutral",
            name="Neutral",
            canonical=canonical,
            enter_threshold=0.85,
            exit_threshold=0.70,
            hold_ms=30.0,
        )
        matcher = PoseMatcher([tmpl])

        # Frame at 0ms enters pending (hold_ms not met yet)
        r0 = matcher.update(canonical, timestamp_ms=0.0)
        self.assertEqual(r0.newly_entered, [])
        # Frame at 35ms activates
        r1 = matcher.update(canonical, timestamp_ms=35.0)
        self.assertEqual(r1.newly_entered, ["neutral"])
        # Slightly noisy pose between exit (0.70) and enter (0.85) stays active
        noisy = _base_body(r_wrist=(0.76, 0.30, 0.0), l_wrist=(0.24, 0.30, 0.0))
        r2 = matcher.update(normalize_landmarks(noisy), timestamp_ms=50.0)
        self.assertGreater(r2.scores["neutral"], 0.70)
        self.assertIn("neutral", r2.active_poses)
        self.assertEqual(r2.newly_exited, [])


class TestTransitionsAndBindings(unittest.TestCase):
    def test_guard_to_jab_triggers_fsmash_and_suppresses_plain_jab(self) -> None:
        profile = default_smash_profile()
        matcher = PoseMatcher(profile.templates)
        tr = TransitionDetector(profile.transitions)
        dispatcher = BindingDispatcher(profile.bindings)
        by_id = {t.pose_id: t.canonical for t in profile.templates}

        # Hold guard for 50ms
        matcher.update(by_id["guard"], timestamp_ms=0.0)
        m1 = matcher.update(by_id["guard"], timestamp_ms=40.0)
        t1 = tr.update(m1.newly_entered, m1.timestamp_ms)
        e1 = dispatcher.dispatch(m1, t1)
        self.assertTrue(any(e.action == "down" and e.buttons == ("L",) for e in e1))

        # Explosive jab 200ms later -> triggers Forward Smash (Right+A), suppresses plain A
        m2 = matcher.update(by_id["jab"], timestamp_ms=240.0)
        t2 = tr.update(m2.newly_entered, m2.timestamp_ms)
        self.assertEqual([x.transition_id for x in t2], ["guard_to_jab"])

        e2 = dispatcher.dispatch(m2, t2)
        downs = [e for e in e2 if e.action == "down"]
        self.assertEqual(len(downs), 1)
        self.assertEqual(downs[0].buttons, ("Right", "A"))
        self.assertEqual(downs[0].source, "transition")

        # Auto-release fires after tap_duration_ms
        m3 = matcher.update(by_id["neutral"], timestamp_ms=340.0)
        t3 = tr.update(m3.newly_entered, m3.timestamp_ms)
        e3 = dispatcher.dispatch(m3, t3)
        self.assertTrue(any(e.action == "up" and e.buttons == ("Right", "A") for e in e3))

    def test_too_slow_transition_falls_back_to_plain_jab(self) -> None:
        profile = default_smash_profile()
        matcher = PoseMatcher(profile.templates)
        tr = TransitionDetector(profile.transitions)
        dispatcher = BindingDispatcher(profile.bindings)
        by_id = {t.pose_id: t.canonical for t in profile.templates}

        matcher.update(by_id["guard"], timestamp_ms=0.0)
        m1 = matcher.update(by_id["guard"], timestamp_ms=40.0)
        tr.update(m1.newly_entered, m1.timestamp_ms)
        dispatcher.dispatch(m1, [])

        # Jab 1200ms later (past 420ms window) -> plain A
        m2 = matcher.update(by_id["jab"], timestamp_ms=1240.0)
        t2 = tr.update(m2.newly_entered, m2.timestamp_ms)
        self.assertEqual(t2, [])
        e2 = dispatcher.dispatch(m2, t2)
        downs = [e for e in e2 if e.action == "down"]
        self.assertEqual(downs[0].buttons, ("A",))

    def test_profile_json_roundtrip(self) -> None:
        profile = default_smash_profile()
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "profile.json"
            save_profile(profile, path)
            loaded = load_profile(path)
            self.assertEqual(loaded.name, profile.name)
            self.assertEqual(len(loaded.templates), len(profile.templates))
            self.assertEqual(len(loaded.transitions), len(profile.transitions))
            self.assertEqual(len(loaded.bindings), len(profile.bindings))


if __name__ == "__main__":
    unittest.main()
