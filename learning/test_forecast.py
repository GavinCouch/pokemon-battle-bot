import gzip
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import numpy as np

import forecast as fc


class ForecastTests(unittest.TestCase):
    def setUp(self):
        x = np.zeros((3, 8, 14), np.float32)
        x[:, 0, :4] = [.3, .1, .4, .2]
        x[1:, 1, :3] = [.7, .1, .2]
        names = np.full(x.shape, fc.CELLS, np.uint8)
        names[:, 0, :4] = [0, 1, 2, 2]
        names[1:, 1, :3] = [3, 1, 2]
        classes = np.zeros_like(names)
        classes[:, 0, :4] = [0, 1, 2, 2]
        classes[1:, 1, :3] = [0, 1, 2]
        context = np.zeros((3, 8, 4), np.float32)
        context[:, 0] = [.25, .5, .5, -.5]
        context[1:, 1] = [.6, .1, -.75, .25]
        targets = np.array([[2, 2], [1, 1], [fc.CELLS, 0]], np.uint8)
        self.batch = x, names, classes, context, targets
        self.theta = np.array([.7, -.3, .2, .1, -.1, .4, .5, .6, .7, .2, -.5, -.3, .1])

    def test_rust_example_worlds_and_masks(self):
        x, names, classes, context, _ = self.batch
        p, _ = fc.scores(self.theta, x, classes, context)
        np.testing.assert_allclose(p[0, 0, :4], [.2356720, .0483975, .5342498, .1816807], atol=1e-6)
        self.assertTrue((p[x == 0] == 0.).all())
        np.testing.assert_allclose(p[1, :2].sum(1), [.5, .5])
        q, _ = fc.scores(np.zeros(13), x, classes, context)
        np.testing.assert_allclose(q[1], x[1] / 2)
        self.assertEqual(names[2, 0, -1], fc.CELLS)

    def test_analytic_gradient_and_clipping(self):
        for w in [self.theta, self.theta * 6]:
            _, g = fc.objective(w, self.batch)
            eps = 1e-5
            for k, v in enumerate(np.eye(len(w))):
                f = lambda step: fc.objective(w + step * v, self.batch)[0]
                self.assertAlmostEqual((f(eps) - f(-eps)) / (2 * eps), g[k], places=5)

    def test_brier_keeps_missing_labels_and_combines_switch_targets(self):
        m, fields = fc.metrics(np.zeros(13), self.batch)
        self.assertAlmostEqual(m[0, fields.index("moveBrier")], .3**2 + .1**2 + (.6-1)**2)
        self.assertAlmostEqual(m[2, fields.index("moveBrier")], .15**2 + .1**2 + .4**2 + .35**2 + 1.)
        self.assertEqual(m[2, fields.index("moveTop1")], 0.)
        summary = fc.report(np.zeros(13), self.batch, np.array([0, 0, 1]), np.arange(3), 31)
        self.assertEqual(summary["missing"], 1)
        self.assertEqual(summary["pairs"], 2)
        self.assertEqual(summary["measures"]["moveBrier"]["change95"], [0., 0.])

    def test_corpus_identity(self):
        data = {"seed": 10, "legs": [[[0, 0, 0, [[1., 1., 0., 0., [[0, 0, 1.]]]]]], []]}
        meta = dict(format="gen9ou", worlds=8, source=9, offset=1, firstSeed=10, pairs=1, examples=1, sha256="bad")
        with TemporaryDirectory() as tmp:
            directory = Path(tmp)
            raw = json.dumps(data).encode()
            (directory/"10.json.gz").write_bytes(gzip.compress(raw))
            (directory/"summary.json").write_text(json.dumps(meta))
            with self.assertRaisesRegex(ValueError, "manifest"):
                fc.load(directory)
            meta["sha256"] = fc.hashlib.sha256(raw).hexdigest()
            (directory/"summary.json").write_text(json.dumps(meta))
            _, pair, batch = fc.load(directory)
            self.assertEqual(pair.tolist(), [0])
            self.assertEqual(batch[0][0,0,0], 1.)


if __name__ == "__main__":
    unittest.main()
