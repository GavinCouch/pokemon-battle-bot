import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
from train_lead import REVISION, rows, pairs


class OpeningTest(unittest.TestCase):
    def test_pair_alignment_and_reflection(self):
        game = np.array([[[0, 1, a, b, w, 0, 10] for a, b, w in
                          ((1, 2, 1), (3, 2, -1), (1, 0, -1), (3, 0, -1))]])
        r = np.arange(24).reshape(2, 6, 2)
        own, seen, lead, target = pairs(r, game)
        self.assertEqual(own.tolist(), [[2, 6], [16, 12]])
        self.assertEqual(seen.tolist(), [[13, 15, 17, 19, 21, 23], [1, 3, 5, 7, 9, 11]])
        self.assertEqual(lead.tolist(), [[17, 13], [3, 7]])
        self.assertEqual(target.tolist(), [[1, 0], [-1, 0]])

    def test_misaligned_or_partial_groups_are_rejected(self):
        header = dict(revision=REVISION, format='gen9ou', split='train', games=4,
                      columns=['team1', 'team2', 'lead1', 'lead2', 'score', 'cut', 'turns'])
        games = ['0,1,2,1,1,0,10', '0,1,3,1,1,0,12', '0,1,2,4,1,0,14', '0,1,3,4,-1,0,8']
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / 'trials.csv'

            def read(lines):
                path.write_text(json.dumps(header) + "\n" + "\n".join(lines))
                return rows(path, 2)[1]

            self.assertEqual(len(read(games)), 1)
            self.assertEqual(len(read(games[:3] + ['0,1,3,4,0,1,200'])), 0)
            with self.assertRaises(ValueError):
                read(games[:3])
            with self.assertRaises(ValueError):
                read(games[:3] + ['0,1,5,4,1,0,9'])
            with self.assertRaises(ValueError):
                read(games[:3] + ['1,0,3,4,-1,0,8'])
            header['split'] = 'dev'
            with self.assertRaises(ValueError):
                read(games)
