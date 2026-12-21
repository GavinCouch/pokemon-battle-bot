// Deliberate stress cases, not population labels or human strength estimates.
// Use only our own view, independent player RNG and the native shortlist.
import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url);
const { pipePlayer } = require('../dist/src/competitor.js');
const { REVISION } = require('../dist/src/data.js');
const { PRNG } = require('#showdown');
const styles = ['deceptive','noisy','desperate','conservative','adaptive','trap','stall'];
const traps = new Set(['magmastorm','whirlpool','firespin','infestation','anchorshot','meanlook','block','spiderweb']);
const stall = new Set(['protect','substitute','recover','roost','wish','toxic','rest','leechseed','softboiled','slackoff']);
export function stress(style, rng, request, events, legal, result) {
  assert(styles.includes(style));
  const rows = result.alternatives;
  const original = result.action;
  assert(legal.includes(original));
  if (!request.active || !rows || rows.length < 2 || !rows.every(r =>
    legal.includes(r.action) && r.visits > 0 && r.mean >= 0 && r.mean <= 1)) return result;
  const mine = request.side.id;
  const foe = mine === 'p1' ? 'p2' : 'p1';
  const fainted = who => events.filter(line => line.startsWith('|faint|' + who + 'a:')).length;
  const behind = Math.max(0, fainted(mine) - fainted(foe)) / 5;
  const opponent = events.filter(s => s.startsWith('|move|' + foe + 'a:')).map(s => s.split('|')[3]).slice(-4);
  const repeats = opponent.filter(x => x === opponent.at(-1)).length;
  const switched = events.filter(s => s.startsWith('|switch|' + mine + 'a:') ||
    s.startsWith('|move|' + mine + 'a:')).at(-1)?.startsWith('|switch|');
  const score = r => {
    const swap = r.action.startsWith('switch ');
    const tera = r.action.endsWith(' terastallize');
    const id = swap ? '' : request.active[0].moves[Number(r.action.split(' ')[1]) - 1]?.id;
    const take = (r.foeFaints ?? 0) / r.visits;
    const lose = (r.ownFaints ?? 0) / r.visits;
    switch (style) {
    case 'deceptive': return r.mean + (swap ? (switched ? .095 : .065) : 0) - (tera ? .025 : 0);
    case 'desperate': return r.mean + (behind + (1 - result.probability) ** 3) * (.13 * take + .035 * tera);
    case 'adaptive': return r.mean + (repeats - 1) * .025 * (swap ? 1 : take);
    case 'conservative': return r.mean - .10 * lose - .045 * tera;
    case 'trap': return r.mean + .16 * traps.has(id);
    case 'stall': return r.mean + .12 * stall.has(id) - .05 * lose;
    }
  };
  const row = style === 'noisy' ? (rng.random(5) === 0 ? rng.sample(rows) : rows.find(r => r.action === original)) :
    rows.reduce((a,b) => score(a) >= score(b) ? a : b);
  if (!row || row.action === original) return { ...result, stress: { style, changed: false } };
  return { ...result, action: row.action, probability: row.mean, stress: { style, changed: true, original },
    alternatives: [row,...rows.filter(r => r !== row)], reason: 'Local ' + style + ' stress case' };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [style, ...command] = process.argv.slice(2);
  assert(styles.includes(style));
  let player, rng, budget;
  try {
    for await (const line of createInterface({input:process.stdin})) {
      const {op, id, side, format, revision, seed, budgetMs, request, events, legal} = JSON.parse(line);
      let answer;
      if (op === 'start') {
        assert.equal(format, 'gen9ou');
        assert.equal(revision, REVISION);
        budget ??= budgetMs;
        assert.equal(budgetMs, budget);
        player ??= pipePlayer(command, budget);
        await player.start({side, format, seed});
        rng = new PRNG(seed);
        answer = {ready:true};
      } else {
        assert.equal(op, 'decide');
        assert.equal(budgetMs, budget);
        const result = await player.decide({view:{request, events}, legal});
        answer = stress(style, rng, request, events, legal, result);
      }
      process.stdout.write(JSON.stringify({...answer, id}) + '\n');
    }
  } finally {
    player?.stop();
  }
}
