import unittest
import numpy as np
from teacher import targets
from trusted_backup import backup


class Traces(unittest.TestCase):
    def test_reference(self):
        rows = np.array([[1, 0.0, 2], [1, 0.2, 2], [1, -0.4, 1], [1, 0.0, 0]])
        votes = [[0.0, 1.0], [0.4, 0.8], [0.3], []]
        np.testing.assert_allclose(backup(1, votes, "coverage"), targets(rows), atol=1e-7, rtol=0)

    def test_skip_and_credit(self):
        votes = [[], [0.1, 0.9], [0.25], []]
        self.assertEqual(backup(1, votes, "paired")[1], 1.0)
        self.assertGreater(backup(1, votes, "consensus")[0], backup(1, votes, "coverage")[0])
        np.testing.assert_array_equal(backup(1, [[], [0.0, 1.0]], "consensus"), [1.0, 1.0])
        for mode in ("paired", "coverage", "consensus"):
            for i in range(len(votes)):
                altered = list(votes)
                altered[i] = [0.0, 0.0]
                np.testing.assert_array_equal(
                    backup(1, votes, mode)[i:], backup(1, altered, mode)[i:]
                )

    def test_symmetry(self):
        a = [[], [0.45, 0.62], [0.27], [], [0.86, 0.24]]
        b = [[1 - x for x in reversed(v)] for v in a]
        for mode in ("paired", "coverage", "consensus"):
            np.testing.assert_allclose(backup(-1, a, mode), -backup(1, b, mode), atol=1e-7, rtol=0)

    def test_invalid(self):
        for bad in ([1.1], [-0.2], [np.nan], [0.1, 0.3, 0.4]):
            with self.assertRaises(ValueError):
                backup(1, [[], bad], "consensus")


if __name__ == "__main__":
    unittest.main()
