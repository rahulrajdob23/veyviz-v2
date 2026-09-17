"""Executable specification, not deployed Veyviz code.

Production implementation must run equivalent transitions with durable state,
expected-version checks, per-subject ordering and worker fencing. `observed_from`
means provider-confirmed continuous coverage through `at`; an isolated image
must use observed_from == at. A timer alone cannot extend coverage.
"""
from dataclasses import dataclass, replace
from typing import Optional

@dataclass(frozen=True)
class State:
    phase: str = 'inactive'
    since: Optional[int] = None
    last_at: Optional[int] = None
    occurrence: int = 0
    has_open_case: bool = False
    cooldown_until: int = 0

@dataclass(frozen=True)
class Sample:
    at: int
    observed_from: int
    truth: Optional[bool]  # None means not observable, never false

def step(s: State, e: Sample, hold: int, clear: int, cooldown: int = 0):
    if min(hold, clear, cooldown) < 0 or e.observed_from > e.at:
        raise ValueError('invalid time policy or coverage')
    if s.last_at is not None and e.at <= s.last_at:
        return s, []  # late data belongs to historical reconciliation, not live overwrite
    events = []
    gap = s.last_at is not None and e.observed_from > s.last_at
    if e.truth is None:
        if s.has_open_case and s.phase != 'evidence_lost':
            events.append('evidence_lost')
        return replace(s, phase='evidence_lost' if s.has_open_case else 'inactive',
                       since=None, last_at=e.at), events
    if s.has_open_case:
        if e.truth:
            # Still same case even after evidence recovery; do not issue another opening.
            if s.phase == 'evidence_lost': events.append('evidence_restored')
            return replace(s, phase='open', since=None, last_at=e.at), events
        start = s.since if s.phase == 'clearing' and not gap else e.observed_from
        if e.at - start >= clear:
            events.append('closed')
            return replace(s, phase='closed', since=None, last_at=e.at,
                           has_open_case=False, cooldown_until=e.at+cooldown), events
        return replace(s, phase='clearing', since=start, last_at=e.at), events
    if not e.truth:
        return replace(s, phase='inactive', since=None, last_at=e.at), events
    start = s.since if s.phase == 'pending_hold' and not gap else e.observed_from
    start = max(start, s.cooldown_until)
    if e.at - start >= hold:
        events.append('opened')
        return replace(s, phase='open', since=None, last_at=e.at,
                       has_open_case=True, occurrence=s.occurrence+1), events
    return replace(s, phase='pending_hold', since=start, last_at=e.at), events
