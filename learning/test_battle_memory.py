import unittest

import numpy as np
import torch

from battle_memory import ARMS, Reader, timeline


class TestBattleMemory(unittest.TestCase):
    def setUp(self):
        torch.manual_seed(46)
        self.people = np.array([7,10,6,7,6,0,10,11,7,11,2])
        self.turn = np.array([2,1,1,3,2,80,5,1,1,6,1])
        self.current = torch.randn(len(self.people),7)
        self.hindsight = torch.randn(len(self.people),9)
        self.model = Reader(7,9)
        # Avoid a vacuous invariance test at the zero-initialized offset.
        with torch.no_grad():
            self.model.readout[-1].weight.normal_()
        self.model.eval()
        self.order = timeline(self.people,self.turn)

    def run_model(self, after, mode="recurrent"):
        return self.model(self.current,after,self.order,mode)

    def test_parallel_vs_turn_by_turn(self):
        for method in ARMS:
            actual = self.run_model(self.hindsight,method)
            replay = self.model.chronological(self.current,self.hindsight,self.people,self.turn,method)
            torch.testing.assert_close(actual,replay,atol=2e-6,rtol=1e-5)
        self.assertFalse(torch.equal(self.run_model(self.hindsight),self.run_model(self.hindsight,"previous")))

    def test_forbid_current_foe_and_future(self):
        before = self.run_model(self.hindsight)
        for j, t in enumerate(self.turn):
            other = self.people//2 != self.people[j]//2
            forbidden = (self.turn >= t) | other
            edited = self.hindsight.clone()
            edited[forbidden] += 18
            after = self.run_model(edited)
            torch.testing.assert_close(before[j],after[j],atol=0,rtol=0)
        changed = self.hindsight.clone()
        changed[8] += 7
        self.assertFalse(torch.equal(before[4],self.run_model(changed)[4]))

    def test_prefix_needs_no_future_schedule(self):
        base = self.run_model(self.hindsight)
        for t in np.unique(self.turn):
            use = self.turn <= t
            for keep in [use, use & (self.people//2==3)]:
                order = timeline(self.people[keep],self.turn[keep])
                partial = self.model(self.current[keep],self.hindsight[keep],order,"recurrent")
                torch.testing.assert_close(partial,base[keep],atol=2e-6,rtol=1e-5)

    def test_permute_rows_or_both_seats(self):
        base = self.run_model(self.hindsight)
        order = np.random.default_rng(48).permutation(len(base))
        batch = timeline(self.people[order]^1,self.turn[order])
        modified = self.model(self.current[order],self.hindsight[order],batch,"recurrent")
        torch.testing.assert_close(modified,base[order],atol=2e-6,rtol=1e-5)
        with self.assertRaises(ValueError):
            timeline(np.array([1,1]),np.array([42,42]))
        with self.assertRaises(ValueError):
            timeline(np.array([0,1]),np.array([0,1]))

    def test_gradient_cannot_depend_on_both_unsubmitted_orders(self):
        features = self.hindsight.clone().requires_grad_(True)
        score = self.run_model(features)[0].sum()
        gradient, = torch.autograd.grad(score, features)
        future = (self.turn>=2) | (self.people//2!=3)
        self.assertEqual(gradient[future].abs().sum().item(),0.)
        self.assertGreater(gradient[~future].abs().sum().item(),0.)


if __name__ == "__main__":
    unittest.main()
