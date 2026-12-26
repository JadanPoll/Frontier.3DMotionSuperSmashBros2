"""Zero-drift, real-time numeric pose matching & Smash input engine."""

from .pose_math import (
    ANGLE_JOINTS,
    BONES,
    LANDMARK_NAMES,
    REGION_PRESETS,
    CanonicalPose,
    Landmark,
    MatchDetail,
    compute_pose_similarity,
    normalize_landmarks,
)
from .pose_matcher import MatchFrameResult, PoseMatcher, PoseTemplate
from .transitions import TransitionDetector, TransitionEvent, TransitionRule
from .bindings import BindingDispatcher, BindingRule, InputEvent
from .profiles import default_smash_profile, load_profile, save_profile

__all__ = [
    "ANGLE_JOINTS",
    "BONES",
    "LANDMARK_NAMES",
    "REGION_PRESETS",
    "BindingDispatcher",
    "BindingRule",
    "CanonicalPose",
    "InputEvent",
    "Landmark",
    "MatchDetail",
    "MatchFrameResult",
    "PoseMatcher",
    "PoseTemplate",
    "TransitionDetector",
    "TransitionEvent",
    "TransitionRule",
    "compute_pose_similarity",
    "default_smash_profile",
    "load_profile",
    "normalize_landmarks",
    "save_profile",
]
