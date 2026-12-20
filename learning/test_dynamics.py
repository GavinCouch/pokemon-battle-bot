import unittest
import torch
from dynamics import ACTIONS, Dynamics, objective, targets, visible_rows
from network import GLOBAL, ROW, WIDTH


class TestLatentPlanning(unittest.TestCase):
    def setUp(self):
        torch.set_num_threads(1)
        torch.manual_seed(2378)
        self.net = Dynamics()

    def test_mask_and_labels(self):
        obs = torch.randn(6, WIDTH)
        context, value = torch.randn(6, 128), torch.rand(6)
        mask = torch.rand(6, 14) < .5
        mask[:, 0] = True
        mask[0, 1:] = False
        original = self.net.plan(context, value, obs, mask)
        self.assertTrue((original[~mask] == 0).all())
        self.assertTrue((original[0] == 0).all())
        self.assertTrue((original.abs() <= .65).all())
        rows = obs[:, GLOBAL:].view(-1, 14, ROW)
        rows[~mask] = 10.
        rows[..., 94:96] = -20.
        torch.testing.assert_close(self.net.plan(context, value, obs, mask), original)

    def test_episode_reset_never_changes_terminal_targets(self):
        r = torch.tensor([0., 1., 0., 0., -1.])
        ends = r.abs()
        values = torch.tensor([.5, .4, -.2, .7, 1., .4])
        v = targets(r, ends, values)
        self.assertAlmostEqual(v[0].item(), .997, places=5)
        self.assertEqual(v[1].item(), 1.)
        self.assertEqual(v[4].item(), -1.)
        self.assertAlmostEqual(v[2].item(), -(.997 ** 2), places=5)

    def test_gradients_include_recurrent_prediction_and_immediate_rewards(self):
        t, n = 6, 3
        policy = torch.rand(t + 1, n, ACTIONS).softmax(-1)
        moves = torch.eye(ACTIONS)[torch.randint(ACTIONS, (t, n))]
        rows = visible_rows(torch.rand(t, n, WIDTH))[:, :, 0]
        done = torch.zeros(t, n)
        done[1, 1] = 1
        loss = objective(self.net, torch.randn(t + 1, n, 128), torch.rand(t + 1, n),
                         policy, moves, rows, -done, done)
        loss.backward()
        self.assertTrue(torch.isfinite(loss))
        for p in self.net.parameters():
            self.assertTrue(torch.isfinite(p.grad).all())
            self.assertGreater(p.grad.abs().sum().item(), 0.)


if __name__ == "__main__":
    unittest.main()
