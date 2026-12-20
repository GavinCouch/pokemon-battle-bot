"""Check the CPU attention port with the pinned optional Metamon environment."""
import math
import unittest

from metamon_opponent import CPUWindow, torch
from amago.nets.transformer import Cache, TformerHiddenState
from pipe import choice


class TestPort(unittest.TestCase):
    def test_cached_attention(self):
        attention = CPUWindow(causal=True, dropout=0.).eval()
        torch.manual_seed(4217)

        def new_cache():
            return Cache(torch.device("cpu"), torch.float32, 1, 1, 128, 3, 64)

        state = TformerHiddenState(new_cache(), new_cache(), torch.zeros(1, dtype=torch.int32))
        for length in (266, 101):
            state.reset([0])
            sequence = torch.randn(1, length, 3, 3, 64)
            # Full-sequence reference with an explicit causal band. The cache
            # rolls at 128, so this also covers a reused slot and a game reset.
            q, k, v = sequence.bfloat16().float().unbind(2)
            scores = torch.einsum("bihd,bjhd->bhij", q, k) / math.sqrt(64)
            idx = torch.arange(length)
            age = idx[:, None] - idx[None, :]
            scores.masked_fill_((age < 0) | (age > 96), -torch.inf)
            reference = torch.einsum("bhij,bjhd->bihd", scores.softmax(-1), v)
            outputs = []
            for tick in range(length):
                outputs.append(attention(sequence[:, tick:tick+1], *state[0]))
                state.update()
            actual = torch.cat(outputs, dim=1)
            self.assertEqual(actual.dtype, torch.bfloat16)
            torch.testing.assert_close(actual.float(), reference, rtol=.004, atol=1e-5)

    def test_switch_by_name_and_forme(self):
        request = {"side": {"pokemon": [
            {"ident": "p1: Dragonite", "details": "Dragonite, F"},
            {"ident": "p1: Tornadus", "details": "Tornadus-Therian, M"},
        ]}}
        for name in ("Tornadus", "tornadustherian", "Tornadus-Therian"):
            self.assertEqual(choice("/choose switch " + name, request), "switch 2")
        request["side"]["pokemon"] *= 2
        self.assertEqual(choice("/choose switch tornadustherian", request), "switch tornadustherian")


if __name__ == "__main__":
    unittest.main()
