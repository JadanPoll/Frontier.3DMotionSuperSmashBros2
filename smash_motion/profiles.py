"""Shared JSON profile schema for both the Mii-like web UI and Python runner."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Mapping

from .bindings import BindingRule
from .pose_math import (
    LEFT_ANKLE,
    LEFT_ELBOW,
    LEFT_HIP,
    LEFT_KNEE,
    LEFT_SHOULDER,
    LEFT_WRIST,
    NOSE,
    RIGHT_ANKLE,
    RIGHT_ELBOW,
    RIGHT_HIP,
    RIGHT_KNEE,
    RIGHT_SHOULDER,
    RIGHT_WRIST,
    Landmark,
    normalize_landmarks,
)
from .pose_matcher import PoseTemplate
from .transitions import TransitionRule

PROFILE_VERSION = 2


@dataclass
class MotionProfile:
    """Complete portable Smash Motion profile."""

    name: str
    version: int = PROFILE_VERSION
    templates: List[PoseTemplate] = field(default_factory=list)
    transitions: List[TransitionRule] = field(default_factory=list)
    bindings: List[BindingRule] = field(default_factory=list)
    key_map: Dict[str, str] = field(
        default_factory=lambda: {
            "A": "a",
            "B": "b",
            "X": "x",
            "Y": "y",
            "L": "l",
            "R": "r",
            "Z": "z",
            "Up": "up",
            "Down": "down",
            "Left": "left",
            "Right": "right",
            "Taunt": "t",
        }
    )

    def to_dict(self) -> Dict[str, object]:
        return {
            "version": self.version,
            "name": self.name,
            "key_map": dict(self.key_map),
            "templates": [t.to_dict() for t in self.templates],
            "transitions": [tr.to_dict() for tr in self.transitions],
            "bindings": [b.to_dict() for b in self.bindings],
        }

    @classmethod
    def from_dict(cls, data: Mapping[str, object]) -> "MotionProfile":
        templates = [PoseTemplate.from_dict(t) for t in data.get("templates", [])]  # type: ignore[union-attr]
        transitions = [TransitionRule.from_dict(tr) for tr in data.get("transitions", [])]  # type: ignore[union-attr]
        bindings = [BindingRule.from_dict(b) for b in data.get("bindings", [])]  # type: ignore[union-attr]
        key_map_raw = data.get("key_map")
        key_map = (
            {str(k): str(v) for k, v in key_map_raw.items()}  # type: ignore[union-attr]
            if isinstance(key_map_raw, Mapping)
            else cls(name="").key_map
        )
        return cls(
            name=str(data.get("name", "Custom Smash Profile")),
            version=int(data.get("version", PROFILE_VERSION)),  # type: ignore[arg-type]
            templates=templates,
            transitions=transitions,
            bindings=bindings,
            key_map=key_map,
        )


def _synth_landmarks(points: Dict[int, tuple[float, float, float]]) -> List[Landmark]:
    """Build a 33-landmark list from key joint coordinates (synthetic starter poses)."""
    lms = [Landmark(0.5, 0.5, 0.0, 0.0) for _ in range(33)]
    for idx, (x, y, z) in points.items():
        lms[idx] = Landmark(x, y, z, 1.0)
    return lms


def _base_body(
    sh_dx: float = 0.0,
    hip_y: float = 0.54,
    sh_y: float = 0.28,
    l_elbow: tuple[float, float, float] = (0.37, 0.40, 0.0),
    l_wrist: tuple[float, float, float] = (0.36, 0.52, -0.02),
    r_elbow: tuple[float, float, float] = (0.63, 0.40, 0.0),
    r_wrist: tuple[float, float, float] = (0.64, 0.52, -0.02),
    l_knee: tuple[float, float, float] = (0.44, 0.72, 0.0),
    l_ankle: tuple[float, float, float] = (0.44, 0.90, 0.0),
    r_knee: tuple[float, float, float] = (0.56, 0.72, 0.0),
    r_ankle: tuple[float, float, float] = (0.56, 0.90, 0.0),
) -> List[Landmark]:
    return _synth_landmarks(
        {
            NOSE: (0.50 + sh_dx, sh_y - 0.11, -0.03),
            LEFT_SHOULDER: (0.41 + sh_dx, sh_y, 0.0),
            RIGHT_SHOULDER: (0.59 + sh_dx, sh_y, 0.0),
            LEFT_ELBOW: l_elbow,
            RIGHT_ELBOW: r_elbow,
            LEFT_WRIST: l_wrist,
            RIGHT_WRIST: r_wrist,
            LEFT_HIP: (0.44, hip_y, 0.0),
            RIGHT_HIP: (0.56, hip_y, 0.0),
            LEFT_KNEE: l_knee,
            RIGHT_KNEE: r_knee,
            LEFT_ANKLE: l_ankle,
            RIGHT_ANKLE: r_ankle,
        }
    )


def default_smash_profile() -> MotionProfile:
    """Starter Smash Bros pose set, transitions, and button bindings."""
    poses = [
        PoseTemplate(
            pose_id="neutral",
            name="Neutral Stance",
            canonical=normalize_landmarks(_base_body()),
            region="full_body",
            enter_threshold=0.88,
            exit_threshold=0.78,
            hold_ms=50.0,
            color="#94a3b8",
            description="Relaxed ready stance (no button fired).",
        ),
        PoseTemplate(
            pose_id="guard",
            name="High Guard",
            canonical=normalize_landmarks(
                _base_body(
                    l_elbow=(0.39, 0.37, -0.08),
                    l_wrist=(0.45, 0.23, -0.14),
                    r_elbow=(0.61, 0.37, -0.08),
                    r_wrist=(0.55, 0.23, -0.14),
                )
            ),
            region="upper_body",
            enter_threshold=0.84,
            exit_threshold=0.74,
            hold_ms=30.0,
            color="#38bdf8",
            description="Both forearms up protecting face → Hold Shield (L).",
        ),
        PoseTemplate(
            pose_id="jab",
            name="Right Jab",
            canonical=normalize_landmarks(
                _base_body(
                    l_elbow=(0.39, 0.36, -0.06),
                    l_wrist=(0.44, 0.25, -0.10),
                    r_elbow=(0.62, 0.28, -0.16),
                    r_wrist=(0.65, 0.27, -0.34),
                )
            ),
            region="upper_body",
            enter_threshold=0.83,
            exit_threshold=0.72,
            hold_ms=0.0,
            color="#f97316",
            description="Straight right punch forward → Attack (A).",
        ),
        PoseTemplate(
            pose_id="uppercut",
            name="Uppercut",
            canonical=normalize_landmarks(
                _base_body(
                    l_elbow=(0.38, 0.36, -0.05),
                    l_wrist=(0.43, 0.26, -0.08),
                    r_elbow=(0.61, 0.21, -0.06),
                    r_wrist=(0.58, 0.06, -0.08),
                )
            ),
            region="upper_body",
            enter_threshold=0.82,
            exit_threshold=0.72,
            hold_ms=0.0,
            color="#ef4444",
            description="Right fist driving straight up → Jump (X) or Up+B combo.",
        ),
        PoseTemplate(
            pose_id="kick",
            name="High Kick",
            canonical=normalize_landmarks(
                _base_body(
                    l_elbow=(0.36, 0.38, 0.0),
                    l_wrist=(0.30, 0.30, -0.04),
                    r_elbow=(0.64, 0.38, 0.0),
                    r_wrist=(0.70, 0.30, -0.04),
                    r_knee=(0.69, 0.50, -0.14),
                    r_ankle=(0.82, 0.45, -0.22),
                )
            ),
            region="full_body",
            enter_threshold=0.80,
            exit_threshold=0.70,
            hold_ms=20.0,
            color="#eab308",
            description="Right leg snap kick → Special (B).",
        ),
        PoseTemplate(
            pose_id="crouch",
            name="Crouch",
            canonical=normalize_landmarks(
                _base_body(
                    hip_y=0.66,
                    sh_y=0.42,
                    l_elbow=(0.39, 0.52, -0.05),
                    l_wrist=(0.45, 0.45, -0.09),
                    r_elbow=(0.61, 0.52, -0.05),
                    r_wrist=(0.55, 0.45, -0.09),
                    l_knee=(0.39, 0.77, -0.14),
                    l_ankle=(0.44, 0.91, 0.02),
                    r_knee=(0.61, 0.77, -0.14),
                    r_ankle=(0.56, 0.91, 0.02),
                )
            ),
            region="full_body",
            enter_threshold=0.80,
            exit_threshold=0.70,
            hold_ms=40.0,
            color="#a855f7",
            description="Low squat → Hold Down (↓).",
        ),
        PoseTemplate(
            pose_id="dodge_left",
            name="Lean Left",
            canonical=normalize_landmarks(
                _base_body(
                    sh_dx=-0.10,
                    l_elbow=(0.27, 0.38, 0.0),
                    l_wrist=(0.25, 0.49, 0.0),
                    r_elbow=(0.53, 0.38, 0.0),
                    r_wrist=(0.51, 0.49, 0.0),
                )
            ),
            region="upper_body",
            enter_threshold=0.84,
            exit_threshold=0.74,
            hold_ms=30.0,
            color="#22c55e",
            description="Torso lean left → Hold Left (←).",
        ),
        PoseTemplate(
            pose_id="dodge_right",
            name="Lean Right",
            canonical=normalize_landmarks(
                _base_body(
                    sh_dx=0.10,
                    l_elbow=(0.47, 0.38, 0.0),
                    l_wrist=(0.49, 0.49, 0.0),
                    r_elbow=(0.73, 0.38, 0.0),
                    r_wrist=(0.75, 0.49, 0.0),
                )
            ),
            region="upper_body",
            enter_threshold=0.84,
            exit_threshold=0.74,
            hold_ms=30.0,
            color="#14b8a6",
            description="Torso lean right → Hold Right (→).",
        ),
    ]

    transitions = [
        TransitionRule(
            transition_id="guard_to_jab",
            name="Guard → Jab (Forward Smash)",
            from_pose_id="guard",
            to_pose_id="jab",
            max_window_ms=420.0,
            cooldown_ms=260.0,
            description="Explosive punch straight out of guard triggers → + A.",
        ),
        TransitionRule(
            transition_id="crouch_to_uppercut",
            name="Crouch → Uppercut (Up Special)",
            from_pose_id="crouch",
            to_pose_id="uppercut",
            max_window_ms=550.0,
            cooldown_ms=320.0,
            description="Rising Shoryuken motion triggers ↑ + B recovery.",
        ),
    ]

    bindings = [
        BindingRule("b_guard", "pose", "guard", ["L"], mode="hold", label="Shield"),
        BindingRule("b_jab", "pose", "jab", ["A"], mode="tap", cooldown_ms=140.0, label="Jab"),
        BindingRule("b_uppercut", "pose", "uppercut", ["X"], mode="tap", cooldown_ms=180.0, label="Jump"),
        BindingRule("b_kick", "pose", "kick", ["B"], mode="tap", cooldown_ms=200.0, label="Special"),
        BindingRule("b_crouch", "pose", "crouch", ["Down"], mode="hold", label="Crouch"),
        BindingRule("b_left", "pose", "dodge_left", ["Left"], mode="hold", label="Move Left"),
        BindingRule("b_right", "pose", "dodge_right", ["Right"], mode="hold", label="Move Right"),
        BindingRule(
            "b_fsmash",
            "transition",
            "guard_to_jab",
            ["Right", "A"],
            mode="combo",
            cooldown_ms=260.0,
            tap_duration_ms=80.0,
            priority=10,
            label="Forward Smash",
            consume_pose=True,
        ),
        BindingRule(
            "b_upb",
            "transition",
            "crouch_to_uppercut",
            ["Up", "B"],
            mode="combo",
            cooldown_ms=320.0,
            tap_duration_ms=90.0,
            priority=10,
            label="Up Special",
            consume_pose=True,
        ),
    ]

    return MotionProfile(
        name="Smash Starter Pack v2",
        templates=poses,
        transitions=transitions,
        bindings=bindings,
    )


def save_profile(profile: MotionProfile, path: str | Path) -> Path:
    dest = Path(path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(profile.to_dict(), indent=2), encoding="utf-8")
    return dest


def load_profile(path: str | Path) -> MotionProfile:
    raw = json.loads(Path(path).read_text(encoding="utf-8"))
    return MotionProfile.from_dict(raw)
