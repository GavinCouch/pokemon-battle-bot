from collections import Counter
import unittest
from diversity import QUOTAS, audit, bind, slot


class TestDiversity(unittest.TestCase):
    def setUp(self):
        self.roster = {r: (lambda: None) for r in QUOTAS if r != "current"}

    def test_quota_and_seat_balance(self):
        for start in range(0, 4000, 40):
            first = [slot(9, k) for k in range(start, start + 20)]
            self.assertEqual(Counter(s.role for s in first), QUOTAS)
            both = first + [slot(9, k) for k in range(start + 20, start + 40)]
            for role, n in QUOTAS.items():
                seats = Counter(s.opponent_seat for s in both if s.role == role)
                expected = {None: n * 2} if role == "current" else {0: n, 1: n}
                self.assertEqual(seats, expected)

    def test_split_inside_block(self):
        base = 2**32 + 101
        whole = list(bind(84, base, 1024, self.roster))
        split = list(bind(84, base, 512, self.roster)) + list(bind(84, base + 512, 512, self.roster))
        self.assertEqual(whole, split)
        self.assertEqual([s.index for s, _ in whole], list(range(base, base + 1024)))
        self.assertNotEqual([s.role for s, _ in whole], [slot(85, s.index).role for s, _ in whole])
        for s, fn in whole:
            self.assertIs(fn, self.roster.get(s.role))

    def test_fail_closed_before_first_game(self):
        for k in self.roster:
            with self.assertRaises(ValueError):
                bind(84, 0, 1, {r: f for r, f in self.roster.items() if r != k})
        with self.assertRaises(ValueError):
            bind(84, 0, 1, dict(self.roster, public=self.roster["imitation"]))
        with self.assertRaises(ValueError):
            bind(84, 0, 1, dict(self.roster, extra=lambda: None))

    def test_distinguish_cuts_and_reject_duplicates(self):
        rows = [(slot(9, i), i % 7 == 0) for i in range(20)]
        counts = audit(9, 0, rows)
        self.assertEqual(sum(d["completed"] for d in counts.values()), 17)
        self.assertEqual(sum(d["cuts"] for d in counts.values()), 3)
        for broken in [rows + rows[-1:], rows[1:], [(slot(9, 0), None)]]:
            with self.assertRaises(ValueError):
                audit(9, 0, broken)

    def test_indices(self):
        for n in [True, -1, 1.5, 2**64]:
            with self.assertRaises(ValueError):
                slot(1, n)
        with self.assertRaises(ValueError):
            bind(2, 2**64 - 1, 2, self.roster)
