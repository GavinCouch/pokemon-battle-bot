import unittest
from datetime import datetime, timezone
import numpy as np
import torch
from train_ladder import DTYPE, checked, per_row
from ladder_logs import extract, clean, split


class TestReplay(unittest.TestCase):
    def test_strip_identity_and_results(self):
        log = "\n".join(["|gametype|singles", "|rated|", "|player|p1|secret|someone|1899",
             "|player|p2|secret2|custom|1700","|c|user|chat","|switch|p1a: secret|Heatran, F|90/100",
             "|turn|1","|move|p1a: secret|Substitute|p1a: secret", "|win|secret"])
        self.assertEqual(extract(log),["|switch|p1|Heatran|90/100","|turn|1","|move|p1|Substitute"])
        for other in [log.replace("1700","1699"), log.replace("|rated|",""), log.replace("1899",""),
                      log.replace("singles","doubles")]:
            self.assertIsNone(extract(other))
        self.assertEqual(clean("|move|p2a: Hidden|Thunder|p1a: Player|[from] move: Sleep Talk"),"|indirect|p2")
        self.assertIsNone(clean("|message|p2|hey|secret"))
        self.assertEqual(clean("|-sidestart|p2: Somewhere|move: Spikes"),"|-sidestart|p2|move: Spikes")

    def test_time_splits(self):
        def cutoff(s):
            return split(datetime.fromisoformat(s).replace(tzinfo=timezone.utc).timestamp())
        self.assertEqual([cutoff(s) for s in ["2023-12-31","2025-12-31","2026-01-01","2026-03-01","2026-06-01"]],
                         [None,0,1,2,None])

    def test_unobserved_move_has_no_gradient(self):
        logits = torch.ones((1,29),requires_grad=True)
        per_row(logits,torch.tensor([0]),torch.tensor([-100])).sum().backward()
        self.assertEqual(torch.count_nonzero(logits.grad[:,3:]),0)
        self.assertGreater(torch.count_nonzero(logits.grad[:,:3]),0)

    def test_never_split_the_same_battle(self):
        a = np.zeros(6,dtype=DTYPE)
        a["game"] = a["fold"] = np.repeat([0,1,2],2)
        a["family"]=255
        checked(a)
        b=a.copy()
        b["kind"][1]=2
        b["family"][1]=4
        with self.assertRaises(ValueError):
            checked(b)
        a["fold"][1]=2
        with self.assertRaises(ValueError):
            checked(a)
