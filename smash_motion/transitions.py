"""Low-latency pose transition detector (Pose A -> Pose B combos)."""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from typing import Deque, Dict, List, Mapping, Optional, Sequence, Tuple


@dataclass(frozen=True)
class TransitionRule:
    """Detects an ordered pose sequence within a tight time window."""

    transition_id: str
    name: str
    from_pose_id: str
    to_pose_id: str
    max_window_ms: float = 450.0
    cooldown_ms: float = 250.0
    description: str = ""

    def to_dict(self) -> Dict[str, object]:
        return {
            "transition_id": self.transition_id,
            "name": self.name,
            "from_pose_id": self.from_pose_id,
            "to_pose_id": self.to_pose_id,
            "max_window_ms": self.max_window_ms,
            "cooldown_ms": self.cooldown_ms,
            "description": self.description,
        }

    @classmethod
    def from_dict(cls, data: Mapping[str, object]) -> "TransitionRule":
        return cls(
            transition_id=str(data["transition_id"]),
            name=str(data["name"]),
            from_pose_id=str(data["from_pose_id"]),
            to_pose_id=str(data["to_pose_id"]),
            max_window_ms=float(data.get("max_window_ms", 450.0)),  # type: ignore[arg-type]
            cooldown_ms=float(data.get("cooldown_ms", 250.0)),  # type: ignore[arg-type]
            description=str(data.get("description", "")),
        )


@dataclass(frozen=True)
class TransitionEvent:
    """Emitted when a transition rule matches."""

    transition_id: str
    name: str
    from_pose_id: str
    to_pose_id: str
    elapsed_ms: float
    timestamp_ms: float


class TransitionDetector:
    """Bounded ring-buffer detector for rapid Pose A -> Pose B transitions."""

    def __init__(
        self,
        rules: Optional[Sequence[TransitionRule]] = None,
        history_size: int = 32,
    ) -> None:
        self._rules: Dict[str, TransitionRule] = {}
        self._history: Deque[Tuple[float, str]] = deque(maxlen=history_size)
        self._last_fired_ms: Dict[str, float] = {}
        if rules:
            for r in rules:
                self.add_rule(r)

    @property
    def rules(self) -> Dict[str, TransitionRule]:
        return dict(self._rules)

    def add_rule(self, rule: TransitionRule) -> None:
        self._rules[rule.transition_id] = rule

    def remove_rule(self, transition_id: str) -> None:
        self._rules.pop(transition_id, None)
        self._last_fired_ms.pop(transition_id, None)

    def reset_state(self) -> None:
        self._history.clear()
        self._last_fired_ms.clear()

    def update(self, newly_entered: Sequence[str], timestamp_ms: float) -> List[TransitionEvent]:
        events: List[TransitionEvent] = []
        if not newly_entered:
            return events

        for pose_id in newly_entered:
            for rule in self._rules.values():
                if rule.to_pose_id != pose_id:
                    continue
                last_fire = self._last_fired_ms.get(rule.transition_id)
                if last_fire is not None and (timestamp_ms - last_fire) < rule.cooldown_ms:
                    continue

                # Search recent history newest-first for from_pose_id.
                for hist_ts, hist_pose in reversed(self._history):
                    elapsed = timestamp_ms - hist_ts
                    if elapsed > rule.max_window_ms:
                        break
                    if hist_pose == rule.from_pose_id:
                        self._last_fired_ms[rule.transition_id] = timestamp_ms
                        events.append(
                            TransitionEvent(
                                transition_id=rule.transition_id,
                                name=rule.name,
                                from_pose_id=rule.from_pose_id,
                                to_pose_id=rule.to_pose_id,
                                elapsed_ms=elapsed,
                                timestamp_ms=timestamp_ms,
                            )
                        )
                        break

            self._history.append((timestamp_ms, pose_id))

        return events
