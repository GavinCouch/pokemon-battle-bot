"""Only synthetic turns. No replay files are required by these tests."""
import unittest
import numpy as np
from expert_corpus import COLUMNS, check_rows
from collections import Counter

from expert_replays import extract, clean, partition, Reject


def sample():
    mons = ['Garchomp', 'Kingambit', 'Dragapult', 'Slowking', 'Torkoal', 'Dragonite']
    dex = dict(species={s.lower(): [s, s.lower()] for s in mons}, moves={'roost': 'Roost'})
    start = ['|player|p1|Alpha|1|1800', '|player|p2|Beta|2|1921', '|rated|',
             '|gametype|singles', '|tier|[Gen 9] OU', '|gen|9', '|teamsize|p1|6', '|teamsize|p2|6']
    start += [f'|poke|{side}|{m}, M|' for side in ['p1', 'p2'] for m in mons]
    start += ['|teampreview', '|start', '|switch|p1a: Private|Garchomp, M|100/100',
              '|switch|p2a: Private|Garchomp, M|100/100', '|c|Alpha|secret']
    for j in range(8):
        start += [f'|turn|{j+1}', '|move|p1a: Private|Roost|p1a: Private']
        if j < 4:
            side = 'p1a' if j % 2 == 0 else 'p2a'
            start += [f'|faint|{side}: Private', f'|switch|{side}: Alias|{mons[1+j//2]}|100/100']
    return dex, dict(id='gen9ou-123', formatid='gen9ou', players=['Alpha', 'Beta'],
                     log='\n'.join(start+['|win|Alpha']), uploadtime=1_764_547_200)


class TestExpert(unittest.TestCase):
    def test_encore_marker_survives_cleaning(self):
        dex, _ = sample()
        for marker in ('Encore','move: Encore'):
            event = '|-start|p1a: Private|' + marker
            self.assertEqual(clean(event,dex),'|-start|p1|Encore')

    def test_locked_choice(self):
        from check_expert import choose, require_selection
        a = dict(sha256='a', overall=dict(joint=2.1))
        b = dict(sha256='b', overall=dict(joint=2.0))
        lock = choose([a,b],'corpus')
        self.assertEqual(lock['sha256'],'b')
        require_selection(lock,'corpus',['b'])
        with self.assertRaises(ValueError):
            choose([a,a],'corpus')
        for cohort, models in [('corpus',['a']),('corpus',['a','b']),('changed',['b'])]:
            with self.assertRaises(ValueError):
                require_selection(lock,cohort,models)

    def test_scrub(self):
        dex, row = sample()
        data = extract(row, dex)
        for forbidden in ('Private', 'Alias', 'Alpha', 'Beta', 'secret', '1800', '1921', 'win'):
            self.assertNotIn(forbidden, str(data['events']))
        self.assertEqual(data['ratings'], (1800, 1921))
        self.assertFalse(data['finished'])
        other = extract({**row, 'log': row['log'].replace('|win|Alpha', '|win|Beta')}, dex)
        self.assertNotEqual(other['winner'], data['winner'])
        self.assertEqual(other['events'], data['events'])
        self.assertEqual(clean('|move|p2a: Nick|Roost|p2a: Nick|[from] Sleep Talk', dex), '|indirect|p2')

    def test_reject(self):
        dex, row = sample()
        for a, b in [('|rated|', ''), ('1800', '1799'), ('|turn|2', '|turn|3'),
                     ('|win|Alpha', '|tie|'), ('|teampreview', '|request|{}\n|teampreview'),
                     ('Garchomp', 'Ditto'), ('|faint|', '|message|'), ('Roost', 'Revival Blessing')]:
            with self.subTest(change=b), self.assertRaises(Reject):
                extract({**row, 'log': row['log'].replace(a, b)}, dex)

    def test_bench_heals_do_not_become_anonymous_active_heals(self):
        from expert_replays import clean
        dex, _ = sample()
        self.assertEqual(clean('|-heal|p1a: Active|50/100', dex), '|-heal|p1|50/100')
        for message in ('|-heal|p1: Bench|50/100',
                        '|-heal|p1: Bench|50/100|[from] move: Revival Blessing',
                        '|-heal|p2|50/100|[from] move: Revival Blessing'):
            with self.subTest(event=message), self.assertRaises(Reject):
                clean(message, dex)

    def test_partition(self):
        def game(i, time, person, team):
            return dict(number=i, month=time, people=(person,), teams=(team,),
                        signature=i, winner=0, ratings=(2000, 1900), finished=True)
        samples = [game(111, '2026-01', 'a', 5), game(112, '2026-02', 'c', 9),
                   game(101, '2025-12', 'q', 7), game(103, '2025-12', 'a', 1),
                   game(99, '2025-08', 'b', 5), game(97, '2025-08', 'q', 3),
                   game(89, '2025-08', 'n', 4), game(121, '2025-08', 'z', 2)]
        counts = Counter()
        kept = list(partition(samples + [samples[0]], counts))
        self.assertEqual([(i, g['number']) for i, g in kept], [(2,112),(2,111),(1,101),(0,89)])
        self.assertEqual(counts['duplicateOrConflict'], 1)
        self.assertEqual(counts['playerOrTeamOverlap'], 3)
        self.assertEqual(counts['timeOverlap'], 1)
        self.assertEqual(list(partition([samples[0], dict(samples[0], winner=1)], Counter())), [])

    def test_disjoint_ordered_game_rows(self):
        sidecar = [(k,1,2,1,1) for k in range(3)]
        stats = {'rows': 6, 'counts': [[2,0,0,0,0,1] for _ in range(3)]}
        x = np.zeros((6,COLUMNS),dtype=np.float32)
        for i in range(6):
            x[i,:10] = [i//2,i//2,1+i%2,1,1,i%2,0,3,0,4]
        check_rows(x, sidecar, stats)
        for i,j,value in [(1,1,1),(1,5,0),(0,4,2),(1,2,1),(2,0,0.5),(2,3,0),
                          (3,120,np.nan),(4,1,0),(4,1,3)]:
            y = x.copy()
            y[i,j] = value
            with self.subTest(cell=(i,j)), self.assertRaises(ValueError):
                check_rows(y,sidecar,stats)
        with self.assertRaises(ValueError):
            check_rows(x[:-1],sidecar,stats)

    def test_items_belong_to_their_source(self):
        dex, _ = sample()
        self.assertEqual(clean('|-heal|p1a: Who|82/100|[from] item: Leftovers',dex),
                         '|-heal|p1|82/100|[from] item: Leftovers')
        self.assertEqual(clean('|-damage|p1a: Who|42/100|[from] item: Rocky Helmet|[of] p2a: Alias',dex),
                         '|-damage|p1|42/100')
        self.assertEqual(clean('|-sethp|p2a: Who|23/100|[from] move: Pain Split', dex),
                         '|-sethp|p2|23/100')


if __name__ == '__main__':
    unittest.main()
