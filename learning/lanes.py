"""Interleave two independent OU simulators with batched policy inference."""
from hashlib import sha256

from local_rollouts import Rollouts


def validate(args):
    if args.rollout == "single":
        return
    if not args.ou_pool or args.batch < 2 or args.batch % 2:
        raise ValueError("Two lanes require an even OU batch")
    # The fixed opponents are a contiguous prefix of P2 slots. Keep the
    # entire population in the first lane so its assignment never changes.
    if not 0 <= args.old_fraction <= 0.5:
        raise ValueError("Use at most half frozen opponents with two lanes")


def lane_seed(seed, lane):
    if lane == 0:
        return seed
    digest = sha256(f"ou-rollout-lane/v1/{seed}/{lane}".encode()).digest()
    return int.from_bytes(digest[:8], "little") >> 1


class Lanes:
    def __init__(self, args, teams, unpack, worker):
        self.worker = worker
        self.unpack = unpack
        count = 1 if args.rollout == "single" else 2
        self.size = args.batch // count
        self.env = [Rollouts(self.size, args.threads, "self", lane_seed(args.seed, i), 180, teams)
                    for i in range(count)]
        self.current = []

    def reset(self, seed):
        self.current = [self.unpack(env.reset(lane_seed(seed, i)))[:2]
                        for i, env in enumerate(self.env)]

    def collect(self, actions, rewards, ends, winners):
        """Yield a batch to the actor. It fills the corresponding action slice.

        Only one CPU advance runs at any time. The inference thread can score
        the other half in the meantime. The two seats of a battle always
        share a lane. Completion order cannot change the order of samples.
        """
        if len(self.current) != len(self.env):
            raise RuntimeError("Reset all simulators before the first rollout")
        pending = [None] * len(self.env)

        def receive(index):
            row, step = pending[index]
            pending[index] = None
            x, mask, reward, end, _, won = self.unpack(step.result() if self.worker else step)
            self.current[index] = (x, mask)
            start = index * self.size
            rewards[row, 2*start:2*(start+self.size)] = reward
            ends[row, start:start+self.size] = end
            winners[row, start:start+self.size] = won

        for row in range(len(actions)):
            for index, env in enumerate(self.env):
                if pending[index] is not None:
                    receive(index)
                start = 2 * index * self.size
                slots = slice(start, start + 2*self.size)
                yield row, slots, *self.current[index]
                orders = actions[row, slots]
                if self.worker:
                    pending[index] = (row, self.worker.submit(env.step, orders))
                else:
                    pending[index] = (row, env.step(orders))
        for index in range(len(self.env)):
            receive(index)
