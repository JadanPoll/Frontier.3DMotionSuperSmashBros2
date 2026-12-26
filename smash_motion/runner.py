"""Real-time desktop runner connecting MediaPipe Pose to Smash Motion v2.

Usage:
    python -m smash_motion.runner --profile profile.json              # dry-run HUD (safe)
    python -m smash_motion.runner --profile profile.json --send-keys  # live emulator input
"""

from __future__ import annotations

import argparse
import time
from typing import List, Optional

from .bindings import BindingDispatcher, InputEvent
from .pose_math import Landmark, normalize_landmarks
from .pose_matcher import PoseMatcher
from .profiles import MotionProfile, default_smash_profile, load_profile
from .transitions import TransitionDetector


def _extract_landmarks(mp_landmarks) -> List[Landmark]:
    return [
        Landmark(x=lm.x, y=lm.y, z=lm.z, visibility=getattr(lm, "visibility", 1.0))
        for lm in mp_landmarks.landmark
    ]


class KeyboardSink:
    """Safe-by-default output sink; optionally forwards events via pyautogui."""

    def __init__(self, key_map: dict[str, str], send_keys: bool = False) -> None:
        self.key_map = key_map
        self.send_keys = send_keys
        self._pyautogui = None
        if send_keys:
            import pyautogui  # Lazy import so headless tests never need GUI deps

            pyautogui.PAUSE = 0.0
            self._pyautogui = pyautogui

    def emit(self, event: InputEvent) -> None:
        keys = [self.key_map.get(b, b.lower()) for b in event.buttons]
        tag = "PRESS" if event.action == "down" else "RELEASE"
        print(
            f"[{tag:7s}] {event.label:16s} keys={keys} "
            f"src={event.source:10s} match={event.match_latency_us:.1f}us"
        )
        if self._pyautogui is not None:
            for k in keys:
                if event.action == "down":
                    self._pyautogui.keyDown(k)
                else:
                    self._pyautogui.keyUp(k)


def run_live(profile: MotionProfile, camera_index: int = 0, send_keys: bool = False) -> None:
    import cv2
    import mediapipe as mp

    matcher = PoseMatcher(profile.templates)
    transitions = TransitionDetector(profile.transitions)
    dispatcher = BindingDispatcher(profile.bindings)
    sink = KeyboardSink(profile.key_map, send_keys=send_keys)

    mp_pose = mp.solutions.pose
    mp_draw = mp.solutions.drawing_utils
    cap = cv2.VideoCapture(camera_index)
    if not cap.isOpened():
        raise RuntimeError(f"Could not open camera index {camera_index}")

    # Lower capture buffer latency where supported.
    cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)

    print(
        f"Smash Motion v2 running | profile='{profile.name}' "
        f"| poses={len(profile.templates)} transitions={len(profile.transitions)} "
        f"| mode={'LIVE KEYS' if send_keys else 'DRY RUN'} | Press Q to quit."
    )

    try:
        with mp_pose.Pose(
            model_complexity=0,  # Fastest Lite model for minimum latency
            smooth_landmarks=True,
            min_detection_confidence=0.5,
            min_tracking_confidence=0.5,
        ) as pose:
            while True:
                t0 = time.perf_counter_ns()
                ok, frame = cap.read()
                if not ok:
                    break
                frame = cv2.flip(frame, 1)
                rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                t_cap = time.perf_counter_ns()

                results = pose.process(rgb)
                t_mp = time.perf_counter_ns()

                now_ms = time.monotonic() * 1000.0
                if results.pose_landmarks:
                    lms = _extract_landmarks(results.pose_landmarks)
                    canonical = normalize_landmarks(lms)
                    match_res = matcher.update(canonical, timestamp_ms=now_ms)
                    tr_events = transitions.update(match_res.newly_entered, timestamp_ms=now_ms)
                    input_events = dispatcher.dispatch(match_res, tr_events)
                    for ev in input_events:
                        sink.emit(ev)

                    mp_draw.draw_landmarks(frame, results.pose_landmarks, mp_pose.POSE_CONNECTIONS)
                    best_label = match_res.best_pose_id or "-"
                    cv2.putText(
                        frame,
                        f"Best: {best_label} ({match_res.best_score * 100:.0f}%)",
                        (16, 32),
                        cv2.FONT_HERSHEY_SIMPLEX,
                        0.8,
                        (56, 189, 248),
                        2,
                    )
                    cap_ms = (t_cap - t0) / 1e6
                    mp_ms = (t_mp - t_cap) / 1e6
                    match_ms = match_res.match_latency_us / 1000.0
                    cv2.putText(
                        frame,
                        f"cap {cap_ms:.1f}ms | mp {mp_ms:.1f}ms | match {match_ms:.3f}ms",
                        (16, 62),
                        cv2.FONT_HERSHEY_SIMPLEX,
                        0.6,
                        (148, 163, 184),
                        2,
                    )

                cv2.imshow("Frontier 3D Motion Smash v2", frame)
                if cv2.waitKey(1) & 0xFF == ord("q"):
                    break
    finally:
        cap.release()
        cv2.destroyAllWindows()


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Frontier 3D Motion Smash v2 Runner")
    parser.add_argument("--profile", type=str, default=None, help="Path to exported profile.json")
    parser.add_argument("--camera", type=int, default=0, help="OpenCV camera index")
    parser.add_argument(
        "--send-keys",
        action="store_true",
        help="Send real keyboard presses (default is dry-run logging)",
    )
    args = parser.parse_args(argv)

    profile = load_profile(args.profile) if args.profile else default_smash_profile()
    run_live(profile, camera_index=args.camera, send_keys=args.send_keys)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
