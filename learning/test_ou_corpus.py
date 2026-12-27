import unittest
import numpy as np
from train_value import quality_header, validate_corpus


class TestCorpus(unittest.TestCase):
    def setUp(self):
        self.meta = dict(quality_version=1, sealed=True, schema="matchups-v2", columns=386,
                         attempted=5, completed=4, games=3, discarded=1, cuts=1, states=4, examples=4)
        self.rows = np.zeros((4, 386), dtype=np.float32)
        self.rows[:, :2] = [[0, 1], [0, 1], [1, 0], [2, -1]]

    def test_accounting(self):
        quality_header(self.meta)
        validate_corpus(self.meta, self.rows)
        for k, v in (("sealed", False), ("completed", 5), ("cuts", 0),
                     ("discarded", -1), ("attempted", True), ("games", 4)):
            with self.assertRaises(ValueError):
                quality_header({**self.meta, k: v})

    def test_corruption(self):
        for i, j, x in ((2, 0, 0), (1, 1, -1), (2, 1, .5), (3, 385, np.nan)):
            rows = self.rows.copy()
            rows[i, j] = x
            with self.assertRaises(ValueError):
                validate_corpus(self.meta, rows)
        with self.assertRaises(ValueError):
            validate_corpus(self.meta, self.rows[:-1])

    def test_demo_constraints(self):
        meta = {**self.meta, "schema": "demos-v1", "columns": 405}
        rows = np.zeros((4, 405), dtype=np.float32)
        rows[:, :2] = self.rows[:, :2]
        rows[:, -1] = -1
        rows[:, 4] = 1
        validate_corpus(meta, rows)
        for j, v in [(3, 1.1), (4, 0), (2, 14), (-1, 0)]:
            bad = rows.copy()
            bad[0, j] = v
            with self.assertRaises(ValueError):
                validate_corpus(meta, bad)
