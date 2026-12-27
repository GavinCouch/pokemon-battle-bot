import unittest
from types import SimpleNamespace

import numpy as np
import torch

from evaluate_tera_choices import scores
from expert_model import MOVES, ROW, WIDTH
from tera_choices import Attributes, project, solve, SIZE


class TestTeraChoices(unittest.TestCase):
    def test_marginals_extremes_and_symmetry(self):
        move = np.array([[.1,.7,.2],[.4,.3,.3],[.0,.0,1.],[.1,.8,.1],[.8,.1,.1]])
        tera = np.array([0.,1.,1e-43,.4,.8])
        score = np.array([[3.,2.,1.],[-4.,5.,6.],[1.,-7.,7.],[7.,-7.,4.],[0.,0.,-9.]])
        q = project(move, tera, score)
        np.testing.assert_allclose((q*move).sum(1), tera, rtol=2e-12, atol=0)
        self.assertTrue((q[0]==0).all() and (q[1]==1).all())
        self.assertGreater(q[3,0], q[3,1])
        np.testing.assert_allclose(project(move, 1-tera, -score),1-q,atol=1e-12)
        base = project(move, tera, np.zeros_like(move))
        np.testing.assert_allclose(base, np.repeat(tera[:,None],3,axis=1),rtol=1e-14)
        with self.assertRaises(ValueError):
            project(move, tera+1, score)
        with self.assertRaises(ValueError):
            project(move, tera, score*np.nan)

    def test_joint_events(self):
        m = torch.zeros((3,10),dtype=torch.long)
        m[:,6:9] = torch.tensor([[0,1,0],[1,1,0],[2,0,1]])
        move = np.tile([0.,.25,.75],(3,1))
        kind = np.tile([.5,.25,.25],(3,1))
        reserve = np.tile([.8,.2],(3,1))
        conditional = np.tile([.5,2/3,2/9],(3,1))
        loss,brier = scores(m,kind,move,reserve,conditional)
        p = np.array([.0625,.125,.20])
        norm = np.square([.0625,.125,.4375,.125,.20,.05]).sum()
        np.testing.assert_allclose(np.exp(-loss),p)
        np.testing.assert_allclose(brier,1+norm-2*p)

    def test_public_scores_match_training_gradient(self):
        rng = np.random.default_rng(41055)
        model = SimpleNamespace(qualities=torch.tensor(rng.random((MOVES,24))),
                                tags=torch.tensor(rng.integers(19,size=(MOVES,2))),
                                chart=torch.tensor(rng.integers(-4,2,size=(18,18))))
        base = Attributes(model, 2)
        orders = np.array([7,2,3])
        x = np.zeros((3,WIDTH))
        x[:,17:19] = 1
        x[:,6*ROW+22] = 1
        x[:,1:6] = [[7,8,0,0,7],[2,0,0,0,2],[0,0,0,0,0]]
        p = rng.dirichlet(np.ones(MOVES),size=3)
        beta = rng.normal(size=SIZE)
        values = base.score(x,beta)
        centered = base.training(x,p,orders)
        np.testing.assert_allclose(centered @ beta,values[np.arange(3),orders]-(values*p).sum(1),atol=1e-12)
        # Changing the training label never changes the scores.
        self.assertFalse(np.array_equal(centered,base.training(x,p,np.array([2,7,8]))))
        np.testing.assert_array_equal(values,base.score(x,beta))

    def test_fit_uses_equal_game_mass(self):
        design = np.array([[1.,0.],[-1.,0.],[1.,0.]])
        probability = np.array([.25,.25,.25])
        y = np.array([1.,0.,0.])
        game = np.array([4,4,6])
        beta = solve(design,probability,y,game)
        self.assertGreater(beta[0],0)
        self.assertEqual(beta[1],0)
        idx = [0,1,2,2,2,2]
        np.testing.assert_allclose(beta,solve(design[idx],probability[idx],y[idx],game[idx]),atol=1e-10)


if __name__ == "__main__":
    unittest.main()
