import unittest

import numpy as np

from expert_model import ROW, WIDTH
from recent_switch import BASE, DETAILS, corrected, design, effects, prior_rows, serial_rows


class RecentSwitch(unittest.TestCase):
    def setUp(self):
        self.seats = np.array([0, 1, 1, 4, 5, 0, 1, 4, 0])
        self.turns = np.array([1, 1, 3, 1, 1, 3, 4, 3, 7])
        self.rows = len(self.seats)
        self.public = np.zeros((self.rows,WIDTH),dtype=float)
        ally = self.seats%2==0
        self.public[:,0] = np.where(ally,4,9)
        self.public[:,6*ROW] = np.where(ally,9,4)
        self.public[:,[6,6*ROW+6]] = .75
        self.public[5,6] = .3
        self.label = np.zeros((self.rows,3))
        self.label[1,0] = 1.
        self.quality = np.zeros((self.rows,DETAILS))
        self.quality[:,3] = np.arange(self.rows)
        self.prev = prior_rows(self.seats,self.turns)

    def read(self):
        return effects(self.public,self.turns,self.seats,self.label,self.quality,self.prev)

    def test_both_seats_and_gaps(self):
        np.testing.assert_array_equal(self.prev[5],[0,1])
        np.testing.assert_array_equal(self.prev[8],[5,6])
        np.testing.assert_array_equal(self.prev[7],[3,4])
        np.testing.assert_array_equal(self.prev[:2],-1)
        for reverse in [True,False]:
            out = serial_rows(self.seats,self.turns,reverse)
            np.testing.assert_array_equal(self.prev,out)
        np.testing.assert_array_equal(self.prev,prior_rows(self.seats^1,self.turns))
        h = self.read()
        np.testing.assert_array_equal(h[5,:,1],[0,0])
        np.testing.assert_array_equal(h[5,:,3],[0,1])
        np.testing.assert_allclose(h[5,0,8:10],[-.45,0.])
        np.testing.assert_allclose(h[5,1,8:10],[0.,-.45])
        self.public[5,0] = 13
        np.testing.assert_array_equal(self.read()[5,0,6:10],[1.,0.,0.,0.])

    def test_hindsight_and_unsubmitted_decisions_are_inert(self):
        old = self.read()
        later = self.turns >= 3
        self.label[later] = 1
        self.quality[later] = 17
        changed = self.read()
        np.testing.assert_array_equal(old[self.turns<=3],changed[self.turns<=3])
        self.assertTrue(np.any(old[6]!=changed[6]))
        for invalid in [[2,1],[3,1],[5,1],[8,1],[0,0]]:
            self.prev[5]=invalid
            with self.assertRaises(ValueError):
                self.read()

    def test_arm_boundaries(self):
        h = self.read()
        now = np.zeros((self.rows,BASE))
        actor = design(now,h,"actor")
        orders = design(now,h,"orders")
        h[:,1,-1]+=1
        np.testing.assert_array_equal(actor,design(now,h,"actor"))
        np.testing.assert_array_equal(orders,design(now,h,"orders"))
        self.assertTrue(np.any(design(now,h,"both")!=design(now,self.read(),"both")))
        with self.assertRaises(ValueError):
            design(now,h,"future")

    def test_bound_and_preserve_other_probabilities(self):
        p = np.array([[.5,.1,.31],[.8,.3,.4],[0.,.7,.6]])
        valid = np.ones_like(p,dtype=bool)
        valid[-1,0] = False
        x = np.zeros((3,1))
        params = dict(mean=[0],scale=[1],coefficients=[2e3,0,0])
        q = corrected(p,valid,x,params)
        np.testing.assert_array_equal(q[:,1:],p[:,1:])
        self.assertAlmostEqual(q[0,0],1./(1.+np.exp(-1.5)))
        self.assertEqual(q[-1,0],0.)
        for invalid in [dict(scale=[0]),dict(mean=[np.nan]),dict(coefficients=[1])]:
            with self.assertRaises(ValueError):
                corrected(p,valid,x,{**params,**invalid})


if __name__ == "__main__":
    unittest.main()
