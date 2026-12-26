"""Unit tests for speculative voice pre-warming, feints, and anti-cheese trust decay."""

from __future__ import annotations

import unittest

from smash_motion.voice_speculative import (
    SpeculativeCoordinator,
    VoiceCue,
    VoicePoseLink,
    normalize_envelope,
)


class TestVoiceSpeculativeEngine(unittest.TestCase):
    def test_kiai_prewarm_and_follow_through_boosts_trust(self) -> None:
        link = VoicePoseLink(
            link_id="kiai_kick",
            cue_id="ai_ai",
            pose_id="kick",
            commit_window_ms=420.0,
            trust=0.70,
            trust_gain=0.15,
        )
        coord = SpeculativeCoordinator([link])

        ev1 = coord.on_voice_cue("ai_ai", timestamp_ms=0.0)
        self.assertEqual([e.kind for e in ev1], ["PREWARM"])
        self.assertIn("kick", coord.active_prewarms)

        ev2 = coord.on_poses(["kick"], timestamp_ms=260.0)
        self.assertEqual([e.kind for e in ev2], ["COMMIT_CONFIRMED"])
        self.assertAlmostEqual(link.trust, 0.85, places=6)
        self.assertEqual(link.confirmed_count, 1)
        self.assertEqual(coord.active_prewarms, [])

    def test_fakeout_spam_decouples_then_honest_streak_recouples(self) -> None:
        link = VoicePoseLink(
            link_id="vision_counter",
            cue_id="vision",
            pose_id="guard",
            commit_window_ms=400.0,
            trust=0.70,
            fakeout_penalty=0.25,
            decouple_threshold=0.30,
            spam_cooldown_ms=500.0,
            recouple_streak_required=2,
        )
        coord = SpeculativeCoordinator([link])

        # Fakeout #1: trust 0.70 -> 0.45
        coord.on_voice_cue("vision", timestamp_ms=0.0)
        e1 = coord.tick(timestamp_ms=450.0)
        self.assertEqual([e.kind for e in e1], ["FAKEOUT_PENALTY"])
        self.assertFalse(link.decoupled)

        # Fakeout #2: trust 0.45 -> 0.20 -> auto decoupled!
        coord.on_voice_cue("vision", timestamp_ms=600.0)
        e2 = coord.tick(timestamp_ms=1050.0)
        self.assertEqual([e.kind for e in e2], ["FAKEOUT_PENALTY", "LINK_DECOUPLED"])
        self.assertTrue(link.decoupled)

        # Voice cue alone is now blocked
        e3 = coord.on_voice_cue("vision", timestamp_ms=1600.0)
        self.assertEqual([e.kind for e in e3], ["BLOCKED_DECOUPLED"])

        # Honest follow-through #1 (not yet recoupled)
        coord.on_poses(["guard"], timestamp_ms=1780.0)
        self.assertTrue(link.decoupled)

        # Honest follow-through #2 -> recoupled!
        coord.on_voice_cue("vision", timestamp_ms=2200.0)
        e4 = coord.on_poses(["guard"], timestamp_ms=2380.0)
        self.assertEqual([e.kind for e in e4], ["LINK_RECOUPLED"])
        self.assertFalse(link.decoupled)

    def test_feint_cancel_by_switching_pose(self) -> None:
        link = VoicePoseLink("kiai_kick", "ai_ai", "kick", trust=0.80, cancel_penalty=0.10)
        coord = SpeculativeCoordinator([link])

        coord.on_voice_cue("ai_ai", timestamp_ms=0.0)
        ev = coord.on_poses(["guard"], timestamp_ms=180.0)
        self.assertEqual([e.kind for e in ev], ["CANCELLED_BY_POSE"])
        self.assertAlmostEqual(link.trust, 0.70, places=6)
        self.assertEqual(link.cancel_count, 1)

    def test_shulk_spam_cooldown_blocks_rapid_voice_calls(self) -> None:
        link = VoicePoseLink("vision_counter", "vision", "guard", spam_cooldown_ms=650.0)
        coord = SpeculativeCoordinator([link])

        e1 = coord.on_voice_cue("vision", timestamp_ms=0.0)
        self.assertEqual(e1[0].kind, "PREWARM")
        e2 = coord.on_voice_cue("vision", timestamp_ms=200.0)
        self.assertEqual(e2[0].kind, "BLOCKED_COOLDOWN")

    def test_voice_cue_volume_invariance(self) -> None:
        sig = tuple(normalize_envelope([0.2, 0.8, 0.5, 0.1]))
        cue = VoiceCue(cue_id="kiai", label="AI!", signature=sig, threshold=0.90)
        louder_same_shape = [2.0, 8.0, 5.0, 1.0]
        different_sound = [0.9, 0.1, 0.05, 0.8]

        self.assertGreater(cue.match(louder_same_shape), 0.999)
        self.assertLess(cue.match(different_sound), 0.55)


if __name__ == "__main__":
    unittest.main()
