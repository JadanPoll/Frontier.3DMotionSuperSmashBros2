"""Super Smash Bros-style button binding and event dispatch engine."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Mapping, Optional, Sequence, Set

from .pose_matcher import MatchFrameResult
from .transitions import TransitionEvent


@dataclass(frozen=True)
class BindingRule:
    """Maps a pose or pose transition to one or more Smash buttons."""

    binding_id: str
    trigger_type: str  # "pose" or "transition"
    trigger_id: str
    buttons: List[str]
    mode: str = "tap"  # "tap", "hold", or "combo"
    cooldown_ms: float = 120.0
    tap_duration_ms: float = 55.0
    priority: int = 1
    label: str = ""
    consume_pose: bool = False  # If transition fires, suppress plain target-pose binding

    def to_dict(self) -> Dict[str, object]:
        return {
            "binding_id": self.binding_id,
            "trigger_type": self.trigger_type,
            "trigger_id": self.trigger_id,
            "buttons": list(self.buttons),
            "mode": self.mode,
            "cooldown_ms": self.cooldown_ms,
            "tap_duration_ms": self.tap_duration_ms,
            "priority": self.priority,
            "label": self.label,
            "consume_pose": self.consume_pose,
        }

    @classmethod
    def from_dict(cls, data: Mapping[str, object]) -> "BindingRule":
        return cls(
            binding_id=str(data["binding_id"]),
            trigger_type=str(data["trigger_type"]),
            trigger_id=str(data["trigger_id"]),
            buttons=[str(b) for b in data.get("buttons", [])],  # type: ignore[union-attr]
            mode=str(data.get("mode", "tap")),
            cooldown_ms=float(data.get("cooldown_ms", 120.0)),  # type: ignore[arg-type]
            tap_duration_ms=float(data.get("tap_duration_ms", 55.0)),  # type: ignore[arg-type]
            priority=int(data.get("priority", 1)),  # type: ignore[arg-type]
            label=str(data.get("label", "")),
            consume_pose=bool(data.get("consume_pose", False)),
        )


@dataclass(frozen=True)
class InputEvent:
    """Emulator-agnostic button event produced by BindingDispatcher."""

    action: str  # "down" or "up"
    buttons: tuple[str, ...]
    binding_id: str
    label: str
    mode: str
    timestamp_ms: float
    match_latency_us: float = 0.0
    source: str = "pose"


class BindingDispatcher:
    """Turns matched poses and transitions into debounced Smash button events."""

    def __init__(self, bindings: Optional[Sequence[BindingRule]] = None) -> None:
        self._bindings: Dict[str, BindingRule] = {}
        self._last_fired_ms: Dict[str, float] = {}
        self._held_bindings: Set[str] = set()
        self._scheduled_releases: List[tuple[float, BindingRule]] = []
        if bindings:
            for b in bindings:
                self.add_binding(b)

    @property
    def bindings(self) -> Dict[str, BindingRule]:
        return dict(self._bindings)

    def add_binding(self, binding: BindingRule) -> None:
        self._bindings[binding.binding_id] = binding

    def remove_binding(self, binding_id: str) -> None:
        self._bindings.pop(binding_id, None)
        self._held_bindings.discard(binding_id)
        self._last_fired_ms.pop(binding_id, None)

    def reset_state(self) -> None:
        self._held_bindings.clear()
        self._last_fired_ms.clear()
        self._scheduled_releases.clear()

    def dispatch(
        self,
        match_result: MatchFrameResult,
        transition_events: Sequence[TransitionEvent],
    ) -> List[InputEvent]:
        events: List[InputEvent] = []
        now = match_result.timestamp_ms

        # 1. Process any due tap/combo auto-releases.
        remaining_releases: List[tuple[float, BindingRule]] = []
        for release_at, rule in self._scheduled_releases:
            if now >= release_at:
                events.append(
                    InputEvent(
                        action="up",
                        buttons=tuple(rule.buttons),
                        binding_id=rule.binding_id,
                        label=rule.label or "+".join(rule.buttons),
                        mode=rule.mode,
                        timestamp_ms=now,
                        match_latency_us=match_result.match_latency_us,
                        source=rule.trigger_type,
                    )
                )
            else:
                remaining_releases.append((release_at, rule))
        self._scheduled_releases = remaining_releases

        # 2. Fire transition bindings first (highest priority overrides raw poses).
        consumed_poses: Set[str] = set()
        tr_by_id: Dict[str, TransitionEvent] = {e.transition_id: e for e in transition_events}
        tr_rules = sorted(
            [b for b in self._bindings.values() if b.trigger_type == "transition" and b.trigger_id in tr_by_id],
            key=lambda r: r.priority,
            reverse=True,
        )
        for rule in tr_rules:
            if not rule.buttons:
                continue
            last_fire = self._last_fired_ms.get(rule.binding_id)
            if last_fire is not None and (now - last_fire) < rule.cooldown_ms:
                continue
            self._last_fired_ms[rule.binding_id] = now
            events.append(
                InputEvent(
                    action="down",
                    buttons=tuple(rule.buttons),
                    binding_id=rule.binding_id,
                    label=rule.label or "+".join(rule.buttons),
                    mode=rule.mode,
                    timestamp_ms=now,
                    match_latency_us=match_result.match_latency_us,
                    source="transition",
                )
            )
            self._scheduled_releases.append((now + rule.tap_duration_ms, rule))
            if rule.consume_pose:
                consumed_poses.add(tr_by_id[rule.trigger_id].to_pose_id)

        # 3. Release any held pose bindings whose pose exited.
        exited = set(match_result.newly_exited)
        for binding_id in list(self._held_bindings):
            rule = self._bindings.get(binding_id)
            if rule and rule.trigger_id in exited:
                self._held_bindings.remove(binding_id)
                events.append(
                    InputEvent(
                        action="up",
                        buttons=tuple(rule.buttons),
                        binding_id=rule.binding_id,
                        label=rule.label or "+".join(rule.buttons),
                        mode=rule.mode,
                        timestamp_ms=now,
                        match_latency_us=match_result.match_latency_us,
                        source="pose",
                    )
                )

        # 4. Fire newly entered pose bindings (skip poses consumed by a transition).
        entered = set(match_result.newly_entered) - consumed_poses
        pose_rules = sorted(
            [b for b in self._bindings.values() if b.trigger_type == "pose" and b.trigger_id in entered],
            key=lambda r: r.priority,
            reverse=True,
        )
        for rule in pose_rules:
            if not rule.buttons:
                continue
            if rule.mode == "hold":
                if rule.binding_id not in self._held_bindings:
                    self._held_bindings.add(rule.binding_id)
                    events.append(
                        InputEvent(
                            action="down",
                            buttons=tuple(rule.buttons),
                            binding_id=rule.binding_id,
                            label=rule.label or "+".join(rule.buttons),
                            mode=rule.mode,
                            timestamp_ms=now,
                            match_latency_us=match_result.match_latency_us,
                            source="pose",
                        )
                    )
            else:
                last_fire = self._last_fired_ms.get(rule.binding_id)
                if last_fire is not None and (now - last_fire) < rule.cooldown_ms:
                    continue
                self._last_fired_ms[rule.binding_id] = now
                events.append(
                    InputEvent(
                        action="down",
                        buttons=tuple(rule.buttons),
                        binding_id=rule.binding_id,
                        label=rule.label or "+".join(rule.buttons),
                        mode=rule.mode,
                        timestamp_ms=now,
                        match_latency_us=match_result.match_latency_us,
                        source="pose",
                    )
                )
                self._scheduled_releases.append((now + rule.tap_duration_ms, rule))

        return events
