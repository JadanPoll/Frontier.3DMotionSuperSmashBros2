"""Adaptive voice-cue pre-warming, speculative commit, and anti-cheese trust decay.

Translates the martial-arts "kiai" insight into real-time multimodal systems math:
- Voice cues (e.g. "ai!", "vision!") leave your mouth ~150-300ms before a large
  physical kick or uppercut finishes travelling through space.
- Pre-registered, zero-drift spectral energy envelopes match in <0.2ms without
  cloud speech-to-text latency.
- A speculative commit window pre-warms the move immediately, BUT the player
  must physically follow through with the matching pose before the window expires.
- Faking out (yelling without moving) decays link trust and auto-decouples the
  voice shortcut so nobody can cheese the game with voice spam.
- Switching to a different pose mid-window cleanly cancels (feints) into it.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Dict, List, Mapping, Optional, Sequence


def _cosine_sim(a: Sequence[float], b: Sequence[float]) -> float:
    n = min(len(a), len(b))
    if n == 0:
        return 0.0
    dot = 0.0
    na = 0.0
    nb = 0.0
    for i in range(n):
        x, y = float(a[i]), float(b[i])
        dot += x * y
        na += x * x
        nb += y * y
    denom = math.sqrt(na) * math.sqrt(nb)
    if denom < 1e-8:
        return 0.0
    return max(0.0, min(1.0, dot / denom))


def normalize_envelope(bands: Sequence[float]) -> List[float]:
    """L2-normalize a frame's spectral/log-mel band vector (volume-invariant)."""
    mag = math.sqrt(sum(float(x) * float(x) for x in bands))
    if mag < 1e-8:
        return [0.0 for _ in bands]
    return [float(x) / mag for x in bands]


@dataclass(frozen=True)
class VoiceCue:
    """Pre-registered vocal cue verified during the Mii-like audio check."""

    cue_id: str
    label: str
    signature: tuple[float, ...]
    threshold: float = 0.85
    cooldown_ms: float = 400.0
    confirmed_samples: int = 3  # User verified cue 3x before enabling

    def match(self, live_bands: Sequence[float]) -> float:
        norm_live = normalize_envelope(live_bands)
        return _cosine_sim(norm_live, self.signature)


@dataclass
class VoicePoseLink:
    """Adaptive trust link between a pre-registered voice cue and a body pose."""

    link_id: str
    cue_id: str
    pose_id: str
    commit_window_ms: float = 420.0
    trust: float = 0.75
    decouple_threshold: float = 0.30
    trust_gain: float = 0.12
    fakeout_penalty: float = 0.25
    cancel_penalty: float = 0.08
    spam_cooldown_ms: float = 650.0  # e.g., prevents spamming "Vision!" counter
    recouple_streak_required: int = 2
    decoupled: bool = False
    confirmed_count: int = 0
    fakeout_count: int = 0
    cancel_count: int = 0
    recouple_streak: int = 0
    last_triggered_ms: Optional[float] = None


@dataclass(frozen=True)
class SpeculativeEvent:
    """Event emitted by SpeculativeCoordinator."""

    kind: str  # PREWARM | COMMIT_CONFIRMED | CANCELLED_BY_POSE | FAKEOUT_PENALTY | LINK_DECOUPLED | LINK_RECOUPLED | BLOCKED_DECOUPLED | BLOCKED_COOLDOWN
    link_id: str
    cue_id: str
    pose_id: str
    trust: float
    timestamp_ms: float
    detail: str = ""


@dataclass
class _PendingPrewarm:
    link: VoicePoseLink
    started_ms: float
    deadline_ms: float


class SpeculativeCoordinator:
    """Manages kiai voice pre-warming, physical follow-through, and trust decay."""

    def __init__(self, links: Optional[Sequence[VoicePoseLink]] = None) -> None:
        self._links: Dict[str, VoicePoseLink] = {}
        self._pending: Dict[str, _PendingPrewarm] = {}
        if links:
            for lk in links:
                self.add_link(lk)

    @property
    def links(self) -> Dict[str, VoicePoseLink]:
        return dict(self._links)

    @property
    def active_prewarms(self) -> List[str]:
        """Pose IDs currently inside an active speculative commit window."""
        return [p.link.pose_id for p in self._pending.values()]

    def add_link(self, link: VoicePoseLink) -> None:
        self._links[link.link_id] = link

    def on_voice_cue(self, cue_id: str, timestamp_ms: float) -> List[SpeculativeEvent]:
        """Handle a detected pre-registered voice cue (e.g. 'ai!' or 'vision!')."""
        events: List[SpeculativeEvent] = []
        for link in self._links.values():
            if link.cue_id != cue_id:
                continue

            if link.decoupled:
                # Even while decoupled, track a silent window so honest re-coupling works.
                self._pending[link.link_id] = _PendingPrewarm(
                    link=link,
                    started_ms=timestamp_ms,
                    deadline_ms=timestamp_ms + link.commit_window_ms,
                )
                events.append(
                    SpeculativeEvent(
                        kind="BLOCKED_DECOUPLED",
                        link_id=link.link_id,
                        cue_id=cue_id,
                        pose_id=link.pose_id,
                        trust=link.trust,
                        timestamp_ms=timestamp_ms,
                        detail="Voice shortcut decoupled due to fake-outs; follow through physically to re-link.",
                    )
                )
                continue

            if (
                link.last_triggered_ms is not None
                and (timestamp_ms - link.last_triggered_ms) < link.spam_cooldown_ms
            ):
                events.append(
                    SpeculativeEvent(
                        kind="BLOCKED_COOLDOWN",
                        link_id=link.link_id,
                        cue_id=cue_id,
                        pose_id=link.pose_id,
                        trust=link.trust,
                        timestamp_ms=timestamp_ms,
                        detail="Spam cooldown active.",
                    )
                )
                continue

            link.last_triggered_ms = timestamp_ms
            self._pending[link.link_id] = _PendingPrewarm(
                link=link,
                started_ms=timestamp_ms,
                deadline_ms=timestamp_ms + link.commit_window_ms,
            )
            events.append(
                SpeculativeEvent(
                    kind="PREWARM",
                    link_id=link.link_id,
                    cue_id=cue_id,
                    pose_id=link.pose_id,
                    trust=link.trust,
                    timestamp_ms=timestamp_ms,
                    detail=f"Speculative pre-warm for '{link.pose_id}' (window {link.commit_window_ms:.0f}ms).",
                )
            )
        return events

    def on_poses(self, newly_entered: Sequence[str], timestamp_ms: float) -> List[SpeculativeEvent]:
        """Resolve any pending pre-warms against actual physical pose activations."""
        events: List[SpeculativeEvent] = []
        if not newly_entered:
            return events

        entered = set(newly_entered)
        for link_id in list(self._pending.keys()):
            pend = self._pending[link_id]
            link = pend.link
            if link.pose_id in entered:
                del self._pending[link_id]
                link.confirmed_count += 1
                link.trust = min(1.0, link.trust + link.trust_gain)
                if link.decoupled:
                    link.recouple_streak += 1
                    if link.recouple_streak >= link.recouple_streak_required:
                        link.decoupled = False
                        link.recouple_streak = 0
                        link.trust = max(link.trust, link.decouple_threshold + 0.20)
                        events.append(
                            SpeculativeEvent(
                                kind="LINK_RECOUPLED",
                                link_id=link.link_id,
                                cue_id=link.cue_id,
                                pose_id=link.pose_id,
                                trust=link.trust,
                                timestamp_ms=timestamp_ms,
                                detail="Honest follow-through streak restored voice link!",
                            )
                        )
                else:
                    events.append(
                        SpeculativeEvent(
                            kind="COMMIT_CONFIRMED",
                            link_id=link.link_id,
                            cue_id=link.cue_id,
                            pose_id=link.pose_id,
                            trust=link.trust,
                            timestamp_ms=timestamp_ms,
                            detail=f"Follow-through verified in {timestamp_ms - pend.started_ms:.0f}ms.",
                        )
                    )
            else:
                # Different pose entered during commit window -> clean feint/cancel!
                del self._pending[link_id]
                link.cancel_count += 1
                link.recouple_streak = 0
                if not link.decoupled:
                    link.trust = max(0.0, link.trust - link.cancel_penalty)
                    events.append(
                        SpeculativeEvent(
                            kind="CANCELLED_BY_POSE",
                            link_id=link.link_id,
                            cue_id=link.cue_id,
                            pose_id=link.pose_id,
                            trust=link.trust,
                            timestamp_ms=timestamp_ms,
                            detail=f"Feinted/cancelled into {sorted(entered)}.",
                        )
                    )
                    if link.trust < link.decouple_threshold:
                        link.decoupled = True
                        events.append(
                            SpeculativeEvent(
                                kind="LINK_DECOUPLED",
                                link_id=link.link_id,
                                cue_id=link.cue_id,
                                pose_id=link.pose_id,
                                trust=link.trust,
                                timestamp_ms=timestamp_ms,
                                detail="Trust fell below threshold; link auto-decoupled.",
                            )
                        )
        return events

    def tick(self, timestamp_ms: float) -> List[SpeculativeEvent]:
        """Expire overdue speculative windows and apply fake-out trust penalties."""
        events: List[SpeculativeEvent] = []
        for link_id in list(self._pending.keys()):
            pend = self._pending[link_id]
            if timestamp_ms < pend.deadline_ms:
                continue
            del self._pending[link_id]
            link = pend.link
            link.recouple_streak = 0
            if link.decoupled:
                continue
            link.fakeout_count += 1
            link.trust = max(0.0, link.trust - link.fakeout_penalty)
            events.append(
                SpeculativeEvent(
                    kind="FAKEOUT_PENALTY",
                    link_id=link.link_id,
                    cue_id=link.cue_id,
                    pose_id=link.pose_id,
                    trust=link.trust,
                    timestamp_ms=timestamp_ms,
                    detail="No physical follow-through inside commit window.",
                )
            )
            if link.trust < link.decouple_threshold:
                link.decoupled = True
                events.append(
                    SpeculativeEvent(
                        kind="LINK_DECOUPLED",
                        link_id=link.link_id,
                        cue_id=link.cue_id,
                        pose_id=link.pose_id,
                        trust=link.trust,
                        timestamp_ms=timestamp_ms,
                        detail="Fake-out limit reached; voice link auto-decoupled.",
                    )
                )
        return events
