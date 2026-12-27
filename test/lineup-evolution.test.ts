import assert from 'node:assert/strict';
import test from 'node:test';
import { TeamValidator } from '#showdown';
import { REVISION } from '../src/data';
import { ouTeam, TRAIN_TEAMS } from '../src/formats';
import { DevelopmentPair, lineupCandidates, rankDevelopment } from '../src/lineup-evolution';

const parents = Object.freeze([0, 1]);
const donors = Object.freeze([2, 3, 4, 5]);

test('seeded generation retains parents, rejects duplicates and emits only recipes and diagnostics', () => {
  const before = [...parents, ...donors].map(ouTeam);
  const field = lineupCandidates(parents, donors, 13);
  assert.deepEqual(field, lineupCandidates(parents, donors, 13));
  assert.notDeepEqual(field.children, lineupCandidates(parents, donors, 17).children);
  assert.equal(field.revision, REVISION);
  assert.deepEqual(field.parents.map(x => x.id), parents);
  assert.deepEqual(field.donors.map(x => x.id), donors);
  const expected = ['set', 'pair', 'spread', 'move', 'item', 'tera', 'spread-item-tera'];
  for (const id of parents) {
    assert.deepEqual(field.children.filter(x => x.parent === id).map(x => x.edit.kind), expected);
  }
  for (const { donor, edit, diagnostics: d } of field.children) {
    assert(donors.includes(donor));
    assert(edit.slot >= 0 && edit.slot < 6 && edit.source >= 0 && edit.source < 6);
    if (edit.kind === 'move') assert(edit.move! >= 0 && edit.sourceMove! >= 0);
    assert.equal(d.speeds.length, 6);
    assert(d.speeds.every((n, i) => n > 0 && (!i || d.speeds[i - 1] >= n)));
    for (const role of ['Hazards', 'Removal', 'Speed control']) {
      assert(d.roles[role] >= 0 && d.roles[role] <= 6);
    }
    assert(d.sharedWeaknesses >= 0 && d.rockExposed >= 0 && d.rockExposed <= 6);
  }
  const keys = [...field.parents, ...field.donors, ...field.children].map(x => x.key);
  assert(keys.every(key => /^[a-f0-9]{64}$/.test(key)));
  assert.equal(new Set(keys).size, keys.length);
  assert(!/"(?:species|team|moves|item|teraType|evs|ability)":/.test(JSON.stringify(field)));
  assert(before.every((packed, i) => ouTeam([...parents, ...donors][i]) === packed));
});

test('held-out, duplicate or overlapping IDs and invalid seeds fail before generation', () => {
  for (const bad of [[0], [1, 1], [], [-1], [1.5], [TRAIN_TEAMS], [1_000_000]]) {
    assert.throws(() => lineupCandidates([0], bad, 0), /training IDs/);
    assert.throws(() => lineupCandidates(bad, [0], 0), /training IDs/);
  }
  for (const seed of [NaN, -1, .5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => lineupCandidates([0], [1], seed), /seed/);
  }
});

test('validator rejection cannot be bypassed when no viable changes remain', t => {
  // Cache the two validated source recipes before rejecting every new build.
  const normal = lineupCandidates([0], [1], 73);
  assert(normal.children.length > 0);
  const original = TeamValidator.get;
  const reject = original('gen9ou');
  t.mock.method(reject, 'validateTeam', () => ['synthetic rejection']);
  // The candidate validator is obtained first. Parent diagnostics are
  // evaluated independently by the existing companion validator.
  t.mock.method(TeamValidator, 'get', () => reject, { times: 1 });
  const blocked = lineupCandidates([0], [1], 73);
  assert.deepEqual(blocked.parents, normal.parents);
  assert.equal(blocked.children.length, 0);
});

// Fabricated paired scores exercise selection only. No battles run.
function synthetic() {
  const field = lineupCandidates([0], [1], 13);
  const pairs = [...field.parents, ...field.children].flatMap(({ key }, i) =>
    [2, 3].map((opponent): DevelopmentPair => ({
      split: 'development', verified: true, policy: 'a'.repeat(64), budgetMs: 50,
      opponent, seed: 100 + opponent, lineup: key, scores: i === 1 ? [1, .5] : [0, 1],
    })));
  return { field, pairs };
}

test('development ranks matched seat pairs only, with parent priority on ties', () => {
  const { field, pairs } = synthetic();
  const result = rankDevelopment(field, pairs);
  assert.deepEqual(result, rankDevelopment(field, [...pairs].reverse()));
  assert.equal(result.opponents, 2);
  assert.deepEqual(result.ranking[0], { key: field.children[0].key, score: .75 });
  assert.deepEqual(result.ranking[1], { key: field.parents[0].key, score: .5 });
});

test('held-out, unverified, unmatched, duplicate and incomplete comparisons fail closed', () => {
  const { field, pairs } = synthetic();
  for (const patch of [
    { split: 'test' }, { verified: false }, { policy: 'b'.repeat(64) }, { budgetMs: 51 },
    { opponent: 0 }, { opponent: 1 }, { opponent: TRAIN_TEAMS }, { opponent: 8 },
    { seed: 99 }, { lineup: field.donors[0].key }, { scores: [1] }, { scores: [1, .3] },
  ]) {
    const corrupted = { ...pairs[0], ...patch } as DevelopmentPair;
    assert.throws(() => rankDevelopment(field, [corrupted, ...pairs.slice(1)]));
  }
  assert.throws(() => rankDevelopment(field, pairs.slice(1)), /Incomplete/);
  assert.throws(() => rankDevelopment(field, [...pairs, pairs[0]]), /repeated/);
  assert.throws(() => rankDevelopment(field, []), /Missing/);
});

import { assemble, lineage, survivors } from '../src/lineup-evolution';
test('a second generation restores its winner and verifies every edit',()=>{
  const {field,pairs}=synthetic();
  const [{key,recipe}]=survivors(field,pairs);
  assert.equal(key,field.children[0].key);
  assert.equal(recipe.edits.length,1);
  const next=lineupCandidates([0],[1],14,[recipe]);
  assert.equal(next.parents[0].key,key);
  const child=lineage(next,next.children[0].key);
  assert.equal(child.edits.length,2);
  assert.notEqual(assemble(child),assemble(recipe));
  child.edits[0].key='0'.repeat(64);
  assert.throws(()=>assemble(child));
  assert.throws(()=>lineupCandidates([0],[1],14,[{...recipe,parent:TRAIN_TEAMS}]));
});
