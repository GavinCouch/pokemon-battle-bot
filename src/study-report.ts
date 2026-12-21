// Render the registered experiments directly from checked records. A
// partially complete block lists missing trials instead of dropping rows.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { checkDraws, review, type Registry } from './research';

type Result = ReturnType<typeof review>;
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const numeric = (n: number) => (n * 100).toFixed(2);
const interval = (v: number[]) => '[' + v.map(numeric).join(', ') + ']';
const delta = (v: number) => (v > 0 ? '+' : '') + numeric(v);

export function diagnostic({ stability }: Pick<Result, 'stability'>) {
  const { p1Delta, p2Delta, signFlipP, sections } = stability;
  const min = Math.min(...sections.map(s => s.remainingDelta));
  const seats = p1Delta > 0 && p2Delta > 0;
  return { min, seats, signFlipP };
}

function measured(root: string, block: string, registry: Registry, id: string) {
  const folder = join(root, block);
  const file = join(folder, id + '.json');
  const arms = id === 'teams' ? ['teams-selected','teams-evolved'] : [id];
  if (!existsSync(file)) {
    assert(!arms.some(a => existsSync(join(folder, a))), 'Missing review for ' + id);
    return;
  }
  const computed = review(registry, id, folder);
  assert.deepEqual(read(file), computed, 'Stale review of ' + id);
  const summaries = arms.map(arm => read(join(folder, arm, 'summary.json')));
  return { computed, summaries };
}

export function table(root: string, blocks: string[]) {
  const scores: string[] = [], teams: string[] = [], direct: string[] = [];
  const checks: string[] = [], pending: string[] = [];
  const registered = new Set<string>(), used = new Set<number>();
  // An optional repeat always points to its own registration and draw audit.
  for (const block of blocks) {
    const headToHead = block.startsWith('cross-');
    const primary: Registry = read(join(root, block + '.json'));
    checkDraws(primary, read(join(root, block + '-draws.json')));
    const name = block === 'screen' ? 'confirmation' : block + '-confirmation';
    const repeat: Registry|undefined = existsSync(join(root, name + '.json'))
      ? read(join(root, name + '.json')) : undefined;
    if (repeat) checkDraws(repeat, read(join(root, name + '-draws.json')), primary);
    const initial = new Map<string, Result>();
    for (const r of [primary,repeat]) {
      if (!r) continue;
      const dir = r === primary ? block : name;
      const expected = new Set<string>();
      for (const v of r.variants) {
        expected.add(v.id);
        if (v.pool === 'selected') continue;
        const id = v.pool === 'evolved' ? 'teams' : v.id;
        expected.add(id+'.json');
        const key = id + (r === primary ? '' : ' repeat');
        assert(!registered.has(key), 'Repeated experiment ' + key);
        registered.add(key);
        for (let i = v.seed; i < v.seed + r.pairs; i++) {
          assert(!used.has(i), 'Reused seed ' + i);
          used.add(i);
        }
        const value = measured(root, dir, r, id);
        if (!value) {
          pending.push(key);
          continue;
        }
        const {computed: result,summaries} = value;
        if (r === primary) initial.set(id, result);
        else assert(initial.has(id), 'Publish the initial test first');
        const diagnosticResult = diagnostic(result);
        const label = '[' + key + '](' + dir + '/' + id + '.json)';
        const status = result.verdict;
        const common = [delta(result.stability.p1Delta), delta(result.stability.p2Delta),
          delta(diagnosticResult.min), diagnosticResult.signFlipP.toPrecision(3), status];
        if ('delta95' in result) {
          teams.push('| ' + [label,numeric(result.before),numeric(result.after),delta(result.delta),
            interval(result.delta95),...common].join(' | ') + ' |');
        } else {
          (headToHead ? direct : scores).push('| ' + [label, result.wins + '–' + result.losses + '–' + result.ties,
            numeric(result.score), interval(result.score95), ...common].join(' | ') + ' |');
        }
        for (const s of summaries) {
          const arm = id === 'teams' ? 'teams-' + s.pool : id;
          const row = '['+key+(id === 'teams'?' '+s.pool:'')+']('+dir+'/'+arm+'/)';
          const first = s.playerA, second = s.playerB;
          const both = (field:string) => first[field] + ' / ' + second[field];
          checks.push('| ' + [row,v.baseline.slice(0,7),s.seed,s.budgetMs,both('medianMs'),both('p95Ms'),
            both('overBudget'),both('fallbacks'),s.unavailable].join(' | ') + ' |');
        }
      }
      const path=join(root, dir);
      if (existsSync(path)) for (const item of readdirSync(path)) {
        assert(expected.has(item), 'Unregistered result ' + item);
      }
    }
  }
  const text = ['# Gen 9 OU results against the reference player', '',
    'Each player comparison uses 1,000 local Showdown matchups with both seats played on each. Draws count as half. The interval resamples entire matchups. A positive result requires the lower end of the paired 95% interval to exceed 50%. A second independent win and a regression review are required before release. All intervals and two-sided sign-flip probabilities are individual estimates. Testing many candidates creates opportunities for false positives.',
    '', 'Seat columns give the difference from an even score in percentage points. The minimum is the smallest remaining difference when omitting each successive block of 100 pairs in turn. Check the linked records for precision beyond the rounded values.',
    '', '## Play with the same teams', '',
    '| Experiment | W–L–D | Score % | 95% interval | Seat 1 | Seat 2 | Minimum | Sign-flip p | Result |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |', ...scores];
  if (registered.has('spreads')) text.push('', 'The [spread-inference state audit](https://github.com/GavinCouch/pokemon-battle-bot/tree/c5209d7/benchmarks/research/traps) first failed on turn five of seed 92014760. The published native check is a recheck with a corrected trap source. The archived battles retain the original players and outcomes.');
  if (direct.length) text.push('', '## Direct contests between search methods', '',
    'The first method is the candidate and the second is its opponent. These games compare alternatives. They do not count as either method’s repeat against the reference player.',
    '', '| Experiment | W–L–D | Score % | 95% interval | Seat 1 | Seat 2 | Minimum | Sign-flip p | Result |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |', ...direct);
  if (teams.length) text.push('', '## Team selection with a fixed player', '',
    'The same pilot used both lineups against matched opponents. All differences are evolved minus selected in percentage points. Each resampled group keeps the same four games together.',
    '', '| Experiment | Selected % | Evolved % | Change | 95% interval | Seat 1 | Seat 2 | Minimum | Sign-flip p | Result |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |', ...teams);
  if (checks.length) text.push('', '## Timing and corrections', '',
    'Each entry gives candidate / reference. Times are milliseconds per decision on the shared CPU. Overruns are decisions longer than the soft allowance. Corrections count Showdown requests that revealed an unavailable option and were resolved. Fallbacks count choices where the intended engine could not supply an answer.',
    '', '| Trial | Opponent revision | First seed | Budget | Median | 95th percentile | Overruns | Fallbacks | Corrections |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |', ...checks);
  if (pending.length) text.push('', '## Awaiting verified results', '', pending.join(', ')+'.');
  text.push('', 'Rebuild the table with `npm run build` followed by `node dist/src/study-report.js`. The [protocol](README.md) describes the evidence required for each run and the separate review before release.');
  return text.join('\n')+'\n';
}

export function report(root: string) {
  const contests = readdirSync(root).filter(x=>/^cross-[a-z0-9]+-[a-z0-9]+\.json$/.test(x))
    .map(x=>x.slice(0,-5)).sort();
  return table(root, ['screen','extra','follow-on','league-trial','forecast-trial','budget-trial','lab-trial','ladder-trial','committee-trial',...contests]
    .filter(name => existsSync(join(root,name+'.json'))));
}

if (require.main === module) process.stdout.write(report(join(__dirname,'../../benchmarks/research')));
