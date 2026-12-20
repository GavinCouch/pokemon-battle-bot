"""Archived policy isolation, lineup coverage and format checks."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import torch
from safetensors.torch import save_file

from network import Policy, WIDTH
from population import Population


class TestPopulation(unittest.TestCase):
    def setUp(self):
        torch.manual_seed(523)
        torch.set_num_threads(1)
        self.folder = TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.models = [Policy(32).eval() for _ in range(3)]
        self.archive = [self.save(i) for i in range(2)]

    def save(self, i, fmt="gen9ou"):
        name = Path(self.folder.name) / f"{i}.safetensors"
        save_file(self.models[i].state_dict(), name, metadata={
            'format': fmt, 'revision': 'known', 'architecture': 'shared-v2',
            'width': '32', 'prior': '3.5', 'games': str(i + 1)})
        return str(name)

    def test_coverage_and_rolling_refresh_do_not_change_history(self):
        rivals = Population(self.archive,self.models[2],11,"cpu","known")
        self.assertEqual([(s.start,s.stop) for s in rivals.slices],[(0,3),(3,7),(7,11)])
        self.assertFalse(any(w.requires_grad for m in rivals.agents[:-1] for w in m.parameters()))
        x = torch.rand(11,WIDTH)
        mask = torch.rand(11,14) < .7
        mask[:,0] = True
        expected = torch.cat([m(x[s],mask[s])[0] for m,s in zip(self.models,rivals.slices)])
        before = rivals.logits(x, mask)
        torch.testing.assert_close(before, expected)
        self.assertFalse(before.requires_grad)
        with torch.no_grad():
            self.models[2].actor.weight.fill_(1.)
        after = rivals.logits(x,mask)
        torch.testing.assert_close(before[:7],after[:7],atol=0,rtol=0)
        self.assertFalse(torch.equal(before[7:],after[7:]))
        with self.assertRaises(ValueError):
            rivals.logits(x[:-1],mask[:-1])

    def test_reject_duplicate_and_incompatible_rivals(self):
        for paths, seats, rev in [([self.archive[0]]*2,11,'known'),
                                  (self.archive,2,'known'),
                                  (self.archive,11,'different'),
                                  ([self.archive[0],self.save(2,"gen9randombattle")],11,'known')]:
            with self.assertRaises(ValueError):
                Population(paths,self.models[2],seats,'cpu',rev)


if __name__ == "__main__":
    unittest.main()
