"""Zero-drift pose template matcher with Schmitt-trigger hysteresis."""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Dict, List, Mapping, Optional, Set

from .pose_math import CanonicalPose, MatchDetail, compute_pose_similarity


@dataclass
class PoseTemplate:
    """An immutable saved reference pose from the Mii-like confirmation menu."""

    pose_id: str
    name: str
    canonical: CanonicalPose
    region: str = "full_body"
    enter_threshold: float = 0.84
    exit_threshold: float = 0.74
    hold_ms: float = 35.0
    min_visibility: float = 0.45
    bone_blend: float = 0.65
    color: str = "#38bdf8"
    description: str = ""
    bone_weights_override: Optional[Dict[str, float]] = None
    angle_weights_override: Optional[Dict[str, float]] = None

    def to_dict(self) -> Dict[str, object]:
        data: Dict[str, object] = {
            "pose_id": self.pose_id,
            "name": self.name,
            "region": self.region,
            "enter_threshold": self.enter_threshold,
            "exit_threshold": self.exit_threshold,
            "hold_ms": self.hold_ms,
            "min_visibility": self.min_visibility,
            "bone_blend": self.bone_blend,
            "color": self.color,
            "description": self.description,
            "canonical": self.canonical.to_dict(),
        }
        if self.bone_weights_override:
            data["bone_weights_override"] = dict(self.bone_weights_override)
        if self.angle_weights_override:
            data["angle_weights_override"] = dict(self.angle_weights_override)
        return data

    @classmethod
    def from_dict(cls, data: Mapping[str, object]) -> "PoseTemplate":
        return cls(
            pose_id=str(data["pose_id"]),
            name=str(data["name"]),
            canonical=CanonicalPose.from_dict(data["canonical"]),  # type: ignore[arg-type]
            region=str(data.get("region", "full_body")),
            enter_threshold=float(data.get("enter_threshold", 0.84)),  # type: ignore[arg-type]
            exit_threshold=float(data.get("exit_threshold", 0.74)),  # type: ignore[arg-type]
            hold_ms=float(data.get("hold_ms", 35.0)),  # type: ignore[arg-type]
            min_visibility=float(data.get("min_visibility", 0.45)),  # type: ignore[arg-type]
            bone_blend=float(data.get("bone_blend", 0.65)),  # type: ignore[arg-type]
            color=str(data.get("color", "#38bdf8")),
            description=str(data.get("description", "")),
            bone_weights_override=dict(data["bone_weights_override"])  # type: ignore[arg-type]
            if data.get("bone_weights_override")
            else None,
            angle_weights_override=dict(data["angle_weights_override"])  # type: ignore[arg-type]
            if data.get("angle_weights_override")
            else None,
        )


@dataclass
class MatchFrameResult:
    """Output of a single frame's stateless template comparison."""

    timestamp_ms: float
    details: Dict[str, MatchDetail] = field(default_factory=dict)
    scores: Dict[str, float] = field(default_factory=dict)
    active_poses: Set[str] = field(default_factory=set)
    newly_entered: List[str] = field(default_factory=list)
    newly_exited: List[str] = field(default_factory=list)
    best_pose_id: Optional[str] = None
    best_score: float = 0.0
    match_latency_us: float = 0.0


class PoseMatcher:
    """Compares live canonical poses directly to locked templates.

    Guarantees zero drift over time: templates are never mutated, averaged,
    or re-clustered during runtime.
    """

    def __init__(self, templates: Optional[List[PoseTemplate]] = None) -> None:
        self._templates: Dict[str, PoseTemplate] = {}
        self._active: Set[str] = set()
        self._pending_since_ms: Dict[str, float] = {}
        if templates:
            for t in templates:
                self.add_template(t)

    @property
    def templates(self) -> Dict[str, PoseTemplate]:
        return dict(self._templates)

    def add_template(self, template: PoseTemplate) -> None:
        self._templates[template.pose_id] = template

    def remove_template(self, pose_id: str) -> None:
        self._templates.pop(pose_id, None)
        self._active.discard(pose_id)
        self._pending_since_ms.pop(pose_id, None)

    def reset_state(self) -> None:
        self._active.clear()
        self._pending_since_ms.clear()

    def update(self, live: CanonicalPose, timestamp_ms: Optional[float] = None) -> MatchFrameResult:
        t_start = time.perf_counter_ns()
        now_ms = (time.monotonic() * 1000.0) if timestamp_ms is None else timestamp_ms

        details: Dict[str, MatchDetail] = {}
        scores: Dict[str, float] = {}
        newly_entered: List[str] = []
        newly_exited: List[str] = []
        best_pose_id: Optional[str] = None
        best_score = -1.0

        for pose_id, tmpl in self._templates.items():
            detail = compute_pose_similarity(
                live=live,
                template=tmpl.canonical,
                region=tmpl.region,
                min_visibility=tmpl.min_visibility,
                bone_blend=tmpl.bone_blend,
                bone_weights_override=tmpl.bone_weights_override,
                angle_weights_override=tmpl.angle_weights_override,
            )
            details[pose_id] = detail
            scores[pose_id] = detail.score

            if detail.score > best_score:
                best_score = detail.score
                best_pose_id = pose_id

            was_active = pose_id in self._active
            if was_active:
                # Hysteresis exit: stay active until score drops below exit_threshold.
                if detail.score < tmpl.exit_threshold:
                    self._active.remove(pose_id)
                    self._pending_since_ms.pop(pose_id, None)
                    newly_exited.append(pose_id)
            else:
                if detail.score >= tmpl.enter_threshold:
                    since = self._pending_since_ms.setdefault(pose_id, now_ms)
                    if (now_ms - since) >= tmpl.hold_ms:
                        self._active.add(pose_id)
                        self._pending_since_ms.pop(pose_id, None)
                        newly_entered.append(pose_id)
                else:
                    self._pending_since_ms.pop(pose_id, None)

        elapsed_us = (time.perf_counter_ns() - t_start) / 1000.0
        return MatchFrameResult(
            timestamp_ms=now_ms,
            details=details,
            scores=scores,
            active_poses=set(self._active),
            newly_entered=newly_entered,
            newly_exited=newly_exited,
            best_pose_id=best_pose_id,
            best_score=max(0.0, best_score) if best_pose_id is not None else 0.0,
            match_latency_us=elapsed_us,
        )
