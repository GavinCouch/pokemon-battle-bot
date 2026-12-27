"""Generate and audit an offline OU opponent schedule. Never starts a worker."""
from collections import Counter
from dataclasses import dataclass
from functools import lru_cache
from hashlib import sha256
import json


QUOTAS = {
    "current": 6,
    "history": 4,
    "public": 3,
    "imitation": 3,
    "adversarial": 2,
    "specialist": 2,
}


@dataclass(frozen=True)
class Slot:
    index: int
    role: str
    opponent_seat: int | None  # zero-based. Both seats learn in self-play.


def _index(x):
    if type(x) is not int or not 0 <= x < 2**64:
        raise ValueError("Expected a nonnegative u64")


@lru_cache(maxsize=128)
def _block(seed, block):
    # Choose the order separately from battle RNG. Flip seats between
    # adjacent blocks so even a role with an odd quota gets equal time.
    def tag(domain, group, role, ticket):
        payload = ["ou-mix-v1", seed, domain, group, role, ticket]
        return sha256(json.dumps(payload, separators=(",", ":")).encode()).digest()

    tickets = [(role, j) for role, n in QUOTAS.items() for j in range(n)]
    tickets.sort(key=lambda pair: tag("order", block, *pair))
    out = []
    for k, (role, j) in enumerate(tickets):
        first = tag("side", block // 2, role, 0)[0] % 2
        side = None if role == "current" else (first + j + block) % 2
        out.append(Slot(block * len(tickets) + k, role, side))
    return tuple(out)


def slot(seed, index):
    """Use the absolute attempted game index, including earlier turn cuts."""
    _index(seed)
    _index(index)
    block, offset = divmod(index, sum(QUOTAS.values()))
    return _block(seed, block)[offset]


def bind(seed, start, count, adapters):
    """Preflight caller-reviewed adapters. No silent redistribution or aliases.

    A callable alone cannot establish provenance, strength or authorization.
    Those are separate gates for whoever supplies the adapters.
    """
    _index(seed)
    _index(start)
    _index(count)
    if count:
        _index(start + count - 1)
    required = set(QUOTAS) - {"current"}
    missing = sorted(role for role in required if not callable(adapters.get(role)))
    if missing or set(adapters) != required:
        raise ValueError(f"Invalid roster. Missing {missing}, extra {sorted(set(adapters) - required)}")
    registry = dict(adapters)
    if len({id(f) for f in registry.values()}) != len(required):
        raise ValueError("Do not reuse the same adapter under different roles")

    def plan():
        for index in range(start, start + count):
            choice = slot(seed, index)
            yield choice, registry.get(choice.role)
    return plan()


def audit(seed, start, observations):
    """Summarize a contiguous diagnostic window, including cuts by role."""
    _index(seed)
    _index(start)
    outcomes = {role: Counter(completed=0, cuts=0) for role in QUOTAS}
    for index, (choice, cut) in enumerate(observations, start=start):
        if choice != slot(seed, index) or type(cut) is not bool:
            raise ValueError(f"Unexpected result at game {index}")
        outcomes[choice.role]["cuts" if cut else "completed"] += 1
    return outcomes
