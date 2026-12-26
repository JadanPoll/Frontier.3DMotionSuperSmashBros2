"""Scale-, translation-, and yaw-invariant 3D pose normalization and scoring.

Pure Python math (zero ML, zero clustering, zero drift). Designed to run in
tens of microseconds per frame on MediaPipe's 33 pose landmarks.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Dict, Mapping, Sequence, Tuple

Vec3 = Tuple[float, float, float]

# MediaPipe Pose landmark indices
NOSE = 0
LEFT_SHOULDER = 11
RIGHT_SHOULDER = 12
LEFT_ELBOW = 13
RIGHT_ELBOW = 14
LEFT_WRIST = 15
RIGHT_WRIST = 16
LEFT_HIP = 23
RIGHT_HIP = 24
LEFT_KNEE = 25
RIGHT_KNEE = 26
LEFT_ANKLE = 27
RIGHT_ANKLE = 28

LANDMARK_NAMES: Dict[int, str] = {
    0: "nose",
    11: "left_shoulder",
    12: "right_shoulder",
    13: "left_elbow",
    14: "right_elbow",
    15: "left_wrist",
    16: "right_wrist",
    23: "left_hip",
    24: "right_hip",
    25: "left_knee",
    26: "right_knee",
    27: "left_ankle",
    28: "right_ankle",
}

# (name, start_idx, end_idx, region)
BONES: Tuple[Tuple[str, int, int, str], ...] = (
    ("shoulder_line", LEFT_SHOULDER, RIGHT_SHOULDER, "torso"),
    ("hip_line", LEFT_HIP, RIGHT_HIP, "torso"),
    ("left_torso", LEFT_HIP, LEFT_SHOULDER, "torso"),
    ("right_torso", RIGHT_HIP, RIGHT_SHOULDER, "torso"),
    ("left_upper_arm", LEFT_SHOULDER, LEFT_ELBOW, "arms"),
    ("left_forearm", LEFT_ELBOW, LEFT_WRIST, "arms"),
    ("right_upper_arm", RIGHT_SHOULDER, RIGHT_ELBOW, "arms"),
    ("right_forearm", RIGHT_ELBOW, RIGHT_WRIST, "arms"),
    ("left_thigh", LEFT_HIP, LEFT_KNEE, "legs"),
    ("left_shin", LEFT_KNEE, LEFT_ANKLE, "legs"),
    ("right_thigh", RIGHT_HIP, RIGHT_KNEE, "legs"),
    ("right_shin", RIGHT_KNEE, RIGHT_ANKLE, "legs"),
)

# (name, a_idx, vertex_idx, c_idx, region)
ANGLE_JOINTS: Tuple[Tuple[str, int, int, int, str], ...] = (
    ("left_elbow", LEFT_SHOULDER, LEFT_ELBOW, LEFT_WRIST, "arms"),
    ("right_elbow", RIGHT_SHOULDER, RIGHT_ELBOW, RIGHT_WRIST, "arms"),
    ("left_shoulder", LEFT_HIP, LEFT_SHOULDER, LEFT_ELBOW, "arms"),
    ("right_shoulder", RIGHT_HIP, RIGHT_SHOULDER, RIGHT_ELBOW, "arms"),
    ("left_hip", LEFT_SHOULDER, LEFT_HIP, LEFT_KNEE, "legs"),
    ("right_hip", RIGHT_SHOULDER, RIGHT_HIP, RIGHT_KNEE, "legs"),
    ("left_knee", LEFT_HIP, LEFT_KNEE, LEFT_ANKLE, "legs"),
    ("right_knee", RIGHT_HIP, RIGHT_KNEE, RIGHT_ANKLE, "legs"),
)

# Body-region weight presets so seated / upper-body players aren't penalized
# when legs are out of frame, and kicks can emphasize legs.
REGION_PRESETS: Dict[str, Dict[str, float]] = {
    "full_body": {"torso": 1.0, "arms": 1.5, "legs": 1.5},
    "upper_body": {"torso": 1.0, "arms": 2.0, "legs": 0.0},
    "arms_only": {"torso": 0.35, "arms": 2.5, "legs": 0.0},
    "legs_only": {"torso": 0.5, "arms": 0.0, "legs": 2.5},
    "torso_only": {"torso": 2.5, "arms": 0.3, "legs": 0.3},
}


@dataclass(frozen=True)
class Landmark:
    """Single 3D pose landmark with MediaPipe-style visibility [0, 1]."""

    x: float
    y: float
    z: float = 0.0
    visibility: float = 1.0

    def to_dict(self) -> Dict[str, float]:
        return {
            "x": round(self.x, 5),
            "y": round(self.y, 5),
            "z": round(self.z, 5),
            "visibility": round(self.visibility, 4),
        }

    @classmethod
    def from_dict(cls, data: Mapping[str, float]) -> "Landmark":
        return cls(
            x=float(data["x"]),
            y=float(data["y"]),
            z=float(data.get("z", 0.0)),
            visibility=float(data.get("visibility", 1.0)),
        )


@dataclass(frozen=True)
class CanonicalPose:
    """Normalized, drift-free geometric signature of a single pose frame."""

    points: Dict[int, Vec3]
    visibility: Dict[int, float]
    bone_vectors: Dict[str, Vec3]
    joint_angles_deg: Dict[str, float]
    torso_scale: float
    yaw_rad: float

    def to_dict(self) -> Dict[str, object]:
        return {
            "points": {str(k): [round(c, 5) for c in v] for k, v in self.points.items()},
            "visibility": {str(k): round(v, 4) for k, v in self.visibility.items()},
            "bone_vectors": {
                k: [round(c, 5) for c in v] for k, v in self.bone_vectors.items()
            },
            "joint_angles_deg": {
                k: round(v, 3) for k, v in self.joint_angles_deg.items()
            },
            "torso_scale": round(self.torso_scale, 5),
            "yaw_rad": round(self.yaw_rad, 5),
        }

    @classmethod
    def from_dict(cls, data: Mapping[str, object]) -> "CanonicalPose":
        raw_points = data.get("points", {})
        raw_vis = data.get("visibility", {})
        raw_bones = data.get("bone_vectors", {})
        raw_angles = data.get("joint_angles_deg", {})
        return cls(
            points={int(k): (float(v[0]), float(v[1]), float(v[2])) for k, v in raw_points.items()},  # type: ignore[union-attr]
            visibility={int(k): float(v) for k, v in raw_vis.items()},  # type: ignore[union-attr]
            bone_vectors={str(k): (float(v[0]), float(v[1]), float(v[2])) for k, v in raw_bones.items()},  # type: ignore[union-attr]
            joint_angles_deg={str(k): float(v) for k, v in raw_angles.items()},  # type: ignore[union-attr]
            torso_scale=float(data.get("torso_scale", 1.0)),  # type: ignore[arg-type]
            yaw_rad=float(data.get("yaw_rad", 0.0)),  # type: ignore[arg-type]
        )


@dataclass(frozen=True)
class MatchDetail:
    """Detailed similarity score and per-limb diagnostics."""

    score: float
    bone_score: float
    angle_score: float
    bone_scores: Dict[str, float] = field(default_factory=dict)
    angle_errors_deg: Dict[str, float] = field(default_factory=dict)
    used_bones: int = 0
    used_angles: int = 0


def _sub(a: Vec3, b: Vec3) -> Vec3:
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _mid(a: Vec3, b: Vec3) -> Vec3:
    return ((a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5)


def _dot(a: Vec3, b: Vec3) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _norm(a: Vec3) -> float:
    return math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2])


def _unit(a: Vec3) -> Vec3:
    n = _norm(a)
    if n < 1e-8:
        return (0.0, 0.0, 0.0)
    inv = 1.0 / n
    return (a[0] * inv, a[1] * inv, a[2] * inv)


def _angle_deg(a: Vec3, b: Vec3, c: Vec3) -> float:
    """3D interior angle at vertex b in degrees [0, 180]."""
    v1 = _unit(_sub(a, b))
    v2 = _unit(_sub(c, b))
    if _norm(v1) < 1e-6 or _norm(v2) < 1e-6:
        return 0.0
    cos_theta = max(-1.0, min(1.0, _dot(v1, v2)))
    return math.degrees(math.acos(cos_theta))


def _rotate_y(v: Vec3, theta: float) -> Vec3:
    """Rotate vector around the vertical Y axis so shoulders align with X."""
    c = math.cos(theta)
    s = math.sin(theta)
    return (v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c)


def normalize_landmarks(
    landmarks: Sequence[Landmark] | Mapping[int, Landmark],
    yaw_align: bool = True,
    min_visibility: float = 0.45,
) -> CanonicalPose:
    """Convert raw MediaPipe landmarks into a canonical, invariant pose.

    Steps:
    1. Translate origin to hip midpoint (falls back to shoulder midpoint when
       lower body is occluded).
    2. Scale by torso length (falls back to shoulder width).
    3. Optionally rotate around Y so the shoulder line lies along +X (yaw
       invariant while preserving lean, crouch, and jump).
    4. Extract unit bone vectors and 3D interior joint angles.
    """
    if isinstance(landmarks, Mapping):
        lm_map: Dict[int, Landmark] = dict(landmarks)
    else:
        lm_map = {i: lm for i, lm in enumerate(landmarks)}

    def _pt(idx: int) -> Vec3:
        lm = lm_map.get(idx)
        if lm is None:
            return (0.0, 0.0, 0.0)
        return (lm.x, lm.y, lm.z)

    def _vis(idx: int) -> float:
        lm = lm_map.get(idx)
        return lm.visibility if lm is not None else 0.0

    l_sh, r_sh = _pt(LEFT_SHOULDER), _pt(RIGHT_SHOULDER)
    l_hip, r_hip = _pt(LEFT_HIP), _pt(RIGHT_HIP)
    sh_mid = _mid(l_sh, r_sh)
    hip_mid = _mid(l_hip, r_hip)

    hips_visible = _vis(LEFT_HIP) >= min_visibility and _vis(RIGHT_HIP) >= min_visibility
    origin = hip_mid if hips_visible else sh_mid

    torso_len = _norm(_sub(sh_mid, hip_mid)) if hips_visible else 0.0
    shoulder_width = _norm(_sub(r_sh, l_sh))
    scale = torso_len if torso_len > 1e-4 else (shoulder_width if shoulder_width > 1e-4 else 1.0)
    inv_scale = 1.0 / scale

    yaw_rad = 0.0
    if yaw_align:
        sh_vec = _sub(r_sh, l_sh)
        # Rotate around Y so sh_vec's Z component becomes 0 and X is positive.
        if abs(sh_vec[0]) > 1e-6 or abs(sh_vec[2]) > 1e-6:
            yaw_rad = math.atan2(sh_vec[2], sh_vec[0])

    points: Dict[int, Vec3] = {}
    visibility: Dict[int, float] = {}
    for idx in LANDMARK_NAMES:
        raw = _pt(idx)
        shifted = _sub(raw, origin)
        scaled = (shifted[0] * inv_scale, shifted[1] * inv_scale, shifted[2] * inv_scale)
        points[idx] = _rotate_y(scaled, yaw_rad) if yaw_align else scaled
        visibility[idx] = _vis(idx)

    bone_vectors: Dict[str, Vec3] = {}
    for name, a_idx, b_idx, _region in BONES:
        bone_vectors[name] = _unit(_sub(points[b_idx], points[a_idx]))

    joint_angles_deg: Dict[str, float] = {}
    for name, a_idx, b_idx, c_idx, _region in ANGLE_JOINTS:
        joint_angles_deg[name] = _angle_deg(points[a_idx], points[b_idx], points[c_idx])

    return CanonicalPose(
        points=points,
        visibility=visibility,
        bone_vectors=bone_vectors,
        joint_angles_deg=joint_angles_deg,
        torso_scale=scale,
        yaw_rad=yaw_rad,
    )


def compute_pose_similarity(
    live: CanonicalPose,
    template: CanonicalPose,
    region: str = "full_body",
    min_visibility: float = 0.45,
    bone_blend: float = 0.65,
    bone_weights_override: Mapping[str, float] | None = None,
    angle_weights_override: Mapping[str, float] | None = None,
) -> MatchDetail:
    """Compare a live canonical pose against a locked reference template.

    Returns a score in [0, 1] with visibility gating and dynamic weight
    renormalization so partially occluded joints don't poison the score.
    """
    region_weights = REGION_PRESETS.get(region, REGION_PRESETS["full_body"])

    bone_w_sum = 0.0
    bone_val_sum = 0.0
    bone_scores: Dict[str, float] = {}
    used_bones = 0

    for name, a_idx, b_idx, bone_region in BONES:
        w = (
            float(bone_weights_override[name])
            if bone_weights_override and name in bone_weights_override
            else region_weights.get(bone_region, 1.0)
        )
        if w <= 0.0:
            continue
        if (
            live.visibility.get(a_idx, 0.0) < min_visibility
            or live.visibility.get(b_idx, 0.0) < min_visibility
            or template.visibility.get(a_idx, 0.0) < min_visibility
            or template.visibility.get(b_idx, 0.0) < min_visibility
        ):
            continue
        u = live.bone_vectors.get(name, (0.0, 0.0, 0.0))
        v = template.bone_vectors.get(name, (0.0, 0.0, 0.0))
        # Clamp negative cosines to 0 so opposing limbs score 0 cleanly.
        sim = max(0.0, min(1.0, _dot(u, v)))
        bone_scores[name] = sim
        bone_val_sum += sim * w
        bone_w_sum += w
        used_bones += 1

    angle_w_sum = 0.0
    angle_val_sum = 0.0
    angle_errors: Dict[str, float] = {}
    used_angles = 0

    for name, a_idx, b_idx, c_idx, ang_region in ANGLE_JOINTS:
        w = (
            float(angle_weights_override[name])
            if angle_weights_override and name in angle_weights_override
            else region_weights.get(ang_region, 1.0)
        )
        if w <= 0.0:
            continue
        if (
            live.visibility.get(a_idx, 0.0) < min_visibility
            or live.visibility.get(b_idx, 0.0) < min_visibility
            or live.visibility.get(c_idx, 0.0) < min_visibility
            or template.visibility.get(a_idx, 0.0) < min_visibility
            or template.visibility.get(b_idx, 0.0) < min_visibility
            or template.visibility.get(c_idx, 0.0) < min_visibility
        ):
            continue
        err = abs(live.joint_angles_deg.get(name, 0.0) - template.joint_angles_deg.get(name, 0.0))
        sim = max(0.0, 1.0 - err / 120.0)
        angle_errors[name] = err
        angle_val_sum += sim * w
        angle_w_sum += w
        used_angles += 1

    bone_score = (bone_val_sum / bone_w_sum) if bone_w_sum > 0.0 else 0.0
    angle_score = (angle_val_sum / angle_w_sum) if angle_w_sum > 0.0 else 0.0

    if bone_w_sum > 0.0 and angle_w_sum > 0.0:
        score = bone_blend * bone_score + (1.0 - bone_blend) * angle_score
    elif bone_w_sum > 0.0:
        score = bone_score
    elif angle_w_sum > 0.0:
        score = angle_score
    else:
        score = 0.0

    return MatchDetail(
        score=score,
        bone_score=bone_score,
        angle_score=angle_score,
        bone_scores=bone_scores,
        angle_errors_deg=angle_errors,
        used_bones=used_bones,
        used_angles=used_angles,
    )
