import unittest

import torch

from network import GLOBAL, ROW, WIDTH, Policy, expand


class TestAttention(unittest.TestCase):
    def setUp(self):
        torch.set_num_threads(1)
        torch.manual_seed(913)
        self.net = Policy(32, attention=True)
        self.x = torch.rand(5, WIDTH)
        self.x[:, 128:136] = torch.randint(6144, (5, 8)).float()
        self.x[:, GLOBAL + 94::ROW] = torch.randint(6144, (5, 14)).float()
        self.mask = torch.rand(5, 14) > 0.5
        self.mask[:, 0] = True
        self.mask[:, 2] = False

    def active(self):
        # Exercise the learned path, including the normally zeroed projections.
        for layer in (self.net.attention.output, self.net.outcomes):
            torch.nn.init.normal_(layer.weight, std=0.06)

    def forward(self, data, mask):
        logits, v, policy, state = self.net(data, mask, with_context=True)
        return logits, v, policy, self.net.attributes(state)

    def test_preserve_pretrained_outputs(self):
        base = Policy(32)
        expand(self.net, base.state_dict())
        for a, b in zip(self.net(self.x, self.mask), base(self.x, self.mask)):
            torch.testing.assert_close(a, b, rtol=0, atol=0)

    def test_labels_and_masked_tokens_do_not_affect_any_prediction(self):
        self.active()
        altered = self.x.clone()
        altered[:, GLOBAL + 2 * ROW:GLOBAL + 3 * ROW] = 1000
        altered[:, GLOBAL + 95::ROW] = 39
        for a, b in zip(self.forward(self.x, self.mask), self.forward(altered, self.mask)):
            torch.testing.assert_close(a, b, rtol=0, atol=0)

    def test_action_order_is_equivariant_and_gradients_are_finite(self):
        self.active()
        perm = torch.randperm(14)
        changed = self.x.clone()
        changed[:, GLOBAL:] = self.x[:, GLOBAL:].reshape(-1, 14, ROW)[:, perm].flatten(1)
        a, *rest = self.forward(self.x, self.mask)
        b, *other = self.forward(changed, self.mask[:, perm])
        torch.testing.assert_close(a[:, perm], b, rtol=1e-5, atol=1e-5)
        for x, y in zip(rest, other):
            torch.testing.assert_close(x, y, rtol=1e-5, atol=1e-5)
        self.assertEqual(rest[2].shape, (5, 27))
        self.assertTrue((a[~self.mask] < -1e3).all())
        (a[self.mask].sum() + sum(t.sum() for t in rest)).backward()
        for p in self.net.parameters():
            self.assertIsNotNone(p.grad)
            self.assertTrue(torch.isfinite(p.grad).all())
        self.assertGreater(self.net.attention.blocks[0].qkv.weight.grad.abs().sum().item(), 0)


if __name__ == "__main__":
    unittest.main()
