"""Disjoint adjacent-band extraction, with the original training guard intact."""

import unittest
from collections import Counter
from test_expert import sample
from expert_replays import extract, extract_switch_check, extract_transfer_check, Reject
from replay_transfer import switch_header, header, independent


class Transfer(unittest.TestCase):
    def test_roles(self):
        dex, row = sample()
        row["uploadtime"] = 1_769_904_000
        with self.assertRaises(Reject):
            extract_transfer_check(row, dex)
        original = extract(row, dex)
        self.assertEqual(
            header(row["log"], dex), tuple(original[k] for k in ("people", "teams", "ratings"))
        )
        for n in [1699, 1700, 1799, 1800]:
            item = dict(row, log=row["log"].replace("|1800", "|" + str(n)))
            for fn, allowed in ((extract_transfer_check, 1700 <= n < 1800), (extract, n >= 1800)):
                if allowed:
                    self.assertEqual(fn(item, dex)["ratings"][0], n)
                else:
                    with self.assertRaises(Reject):
                        fn(item, dex)
        with self.assertRaises(Reject):
            extract_transfer_check(
                dict(row, uploadtime=1_764_547_200, log=row["log"].replace("|1800", "|1749")), dex
            )

    def test_switch_window_is_disjoint(self):
        dex, row = sample()
        for month in ("2025-08", "2025-09", "2025-12", "2026-02"):
            self.assertEqual(switch_header(month, (1900,1800)), "protected")
            self.assertEqual(switch_header(month, (1699,1810)), "outside")
        for date, eligible in [(1_764_547_200, True), (1_769_904_000, False)]:
            r = dict(row, uploadtime=date, log=row["log"].replace("|1800", "|1799"))
            with self.assertRaises(Reject):
                extract(r,dex)
            first, second = ((extract_switch_check, extract_transfer_check) if eligible
                             else (extract_transfer_check, extract_switch_check))
            self.assertEqual(first(r,dex)["ratings"][0],1799)
            with self.assertRaises(Reject):
                second(r,dex)
        self.assertEqual(switch_header("2025-09", (1700, 1843)), "candidate")
        self.assertEqual(switch_header("2025-12", (1799, 1799)), "candidate")
        self.assertEqual(switch_header("2026-01", (1799, 1799)), "protected")
        self.assertEqual(switch_header("2025-08", (1777, 1800)), "outside")

    def test_greedy_and_exclusions(self):
        data = [
            dict(
                month="2026-02",
                number=i,
                signature=i,
                people=(i + 100, i + 200),
                teams=(i + 300, i + 400),
            )
            for i in range(11)
        ]
        data[5]["people"] = (110, 602)
        data[6]["teams"] = (409, 603)
        data[7]["teams"] = (505, 505)
        data.append(data[8])
        report = Counter()
        rows = list(independent(data, 1, {102}, {403}, {4}, report))
        self.assertEqual(report, dict(time=2, duplicate=3, previous=2, reused=2, mirror=1))
        self.assertEqual([r["number"] for r in rows], [10, 9])

    def test_headers(self):
        import pyarrow as pa
        import pyarrow.compute as pc

        sample = pa.array(["header\n|start\nevent", "header\r\n|start\r\nevent"])
        prefixes = pc.list_element(
            pc.split_pattern_regex(sample, pattern=r"(?m)^\|start\r?$", max_splits=1), 0
        )
        self.assertEqual([p.rstrip() for p in prefixes.to_pylist()], ["header", "header"])


if __name__ == "__main__":
    unittest.main()
