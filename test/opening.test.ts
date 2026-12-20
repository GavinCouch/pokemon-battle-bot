import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { match } from '../src/battle';
import { REVISION } from '../src/data';
import { openingFeatures, readOpenings } from '../src/tactics/opening';
import { observe, ou } from '../src/tactics/view';
import { selectLead } from '../src/tactics/lead';

function boardAndChoices() {
  const sim = match(57106, { p1: 'user', p2: 'opponent' }, 'gen9ou');
  const at = sim.next();
  assert(!at.done);
  const { view, legal } = at.value[0];
  sim.return(undefined as never);
  assert(view.request.teamPreview);
  return { board: observe(view, 'gen9ou'), legal };
}

test('OU opening features use preview species and the paired player’s own moves', () => {
  const { board } = boardAndChoices();
  assert.equal(board.them.length, 6);
  for (const member of board.us) for (const enemy of board.them) {
    assert.equal(enemy.moves.length, 0);
    assert.equal(enemy.item, '');
    const row = openingFeatures(board, member, enemy);
    assert.equal(row.length, 64);
    assert(row.every(Number.isFinite));
    assert.equal(row[35], ou.profiles[enemy.id]?.lead ?? 1 / 6);
  }
});

test('opening model checks revision, dimensions and probes before ranking', () => {
  const { board, legal } = boardAndChoices();
  const names = [...new Set([...board.us, ...board.them].map(p => p.id))];
  const width = 64 + 2 * names.length;
  const vector = (n: number) => Array.from({ length: n }, (_, i) => Number(i === 0));
  const config = {
    format: 'gen9ou', revision: REVISION, names, architecture: 'ou-openings-v1',
    layers: [
      { weight: [vector(width)], bias: [0] },
      { weight: Array.from({ length: 16 }, () => [1]), bias: Array(16).fill(0) },
      { weight: [vector(16)], bias: [0] },
    ],
    checks: board.them.slice(0, 3).map(other => ({
      own: names[0], other: other.id, x: vector(64), expected: 1,
    })),
  };
  const dir = mkdtempSync(join(tmpdir(), 'openings-'));
  const file = join(dir, 'model.json');
  const load = (data: object) => {
    writeFileSync(file, JSON.stringify(data));
    return readOpenings(file);
  };
  try {
    assert.throws(() => load({ ...config, revision: 'earlier' }));
    assert.throws(() => load({ ...config, names: names.slice(1) }));
    assert.throws(() => load({ ...config, checks: config.checks.map(x => ({ ...x, expected: -1 })) }));
    const select = load(config);
    const scores = select(board, legal);
    assert.deepEqual(scores.map(x => x.action).sort(), [...legal].sort());
    assert(scores.every((entry, i) => Number.isFinite(entry.score) && (!i || entry.score <= scores[i - 1].score)));
    assert.throws(() => select({ ...board, turn: 1 }, legal));
    assert.throws(() => select({ ...board, format: 'gen9randombattle' }, legal));
    const partial = { ...board, them: board.them.slice(1) };
    assert.deepEqual(select(partial, legal), selectLead(partial, legal));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
