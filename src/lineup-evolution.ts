// Offline Gen 9 OU development only. As in the 93fe27e roster trial, compare
// lineups under one frozen pilot. This module neither plays nor promotes them.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { PRNG, Teams, TeamValidator, toID } from '#showdown';
import { teamReport } from './companion/team';
import { checkData, REVISION } from './data';
import { ouTeam, rules, TRAIN_TEAMS } from './formats';

const kinds = ['set', 'pair', 'spread', 'move', 'item', 'tera', 'spread-item-tera'] as const;
type Change = typeof kinds[number];
const slots = [0, 1, 2, 3, 4, 5];
const training = (id: number) => Number.isInteger(id) && id >= 0 && id < TRAIN_TEAMS;

// Ignore cosmetic differences and order for duplicate detection. Retain
// actual slot and move order in the recipe for deterministic reconstruction.
function key(team: PokemonSet[]) {
  const members = team.map(s => Teams.pack([{ ...s, name: s.species, shiny: false,
    pokeball: '', moves: s.moves.slice().sort() }])).sort();
  return createHash('sha256').update(JSON.stringify([REVISION, members])).digest('hex');
}

// Static coverage on a neutral field with intact items. A resistance does
// not establish a safe switch. Weather, setup and opponent play can alter it.
function diagnostics(team: PokemonSet[]) {
  const { members, matrix, utility } = teamReport(Teams.export(team));
  return {
    roles: Object.fromEntries(utility.map(r => [r.name, r.slots.length])),
    speeds: members.map(m => m.speed).sort((a, b) => b - a),
    rockExposed: members.filter(m => m.rock >= .25).length,
    sharedWeaknesses: matrix.filter(m => m.weak >= 3).length,
    weaknessesWithoutResistance: matrix.filter(m => m.weak && !m.safe).length,
    defendingTypesWithoutSuperEffectiveMove: matrix.filter(m => !m.coverage.length).length,
  };
}

interface Edit {
  kind: Change;
  slot: number;
  source: number;
  move?: number;
  sourceMove?: number;
}

// All positions are zero-based. A pair takes adjacent sets with wraparound.
// Copy the complete spread with its nature, leaving IVs with the recipient.
function apply(parent: PokemonSet[], donor: PokemonSet[], edit: Edit) {
  const team = structuredClone(parent);
  const { kind, slot, source } = edit;
  const dest = team[slot], src = donor[source];
  if (kind === 'set' || kind === 'pair') team[slot] = structuredClone(src);
  if (kind === 'pair') team[(slot + 1) % 6] = structuredClone(donor[(source + 1) % 6]);
  if (kind === 'spread' || kind === 'spread-item-tera') {
    dest.evs = { ...src.evs };
    dest.nature = src.nature;
  }
  if (kind === 'item' || kind === 'spread-item-tera') dest.item = src.item;
  if (kind === 'tera' || kind === 'spread-item-tera') dest.teraType = src.teraType;
  if (kind === 'move') {
    const move = src.moves[edit.sourceMove!];
    if (dest.moves.some(m => toID(m) === toID(move))) return;
    dest.moves[edit.move!] = move;
  }
  return team;
}

// Parent IDs always refer to the training pool. A lineage stores only
// replayable edits. Never import a validation team as a donor.
export type Recipe = {parent:number; edits:{donor:number;edit:Edit;key:string}[]};
export function assemble(recipe:Recipe) {
  assert(training(recipe.parent));
  const v=TeamValidator.get('gen9ou');
  let team=Teams.unpack(ouTeam(recipe.parent))!;
  for (const {donor,edit,key:expected} of recipe.edits) {
    assert(training(donor) && donor!==recipe.parent && kinds.includes(edit.kind));
    assert(slots.includes(edit.slot) && slots.includes(edit.source));
    const next=apply(team,Teams.unpack(ouTeam(donor))!,edit);
    assert(next && !v.validateTeam(next),'Unusable edit');
    team=Teams.unpack(Teams.pack(next))!;
    assert(team && team.length===6 && key(team)===expected,'Lineage digest mismatch');
  }
  return Teams.pack(team);
}

/** One generation. Keep every parent and at most one legal novel child per
 * edit family per parent. Skip exhausted families instead of relaxing rules.
 * The recipe, revision and training IDs suffice to reproduce the local sets. */
export function lineupCandidates(parentIds: readonly number[], donorIds: readonly number[], seed: number, carry:readonly Recipe[]=[]) {
  const ids = [...parentIds, ...donorIds];
  assert(parentIds.length && donorIds.length && ids.every(training) && new Set(ids).size === ids.length,
    'Require disjoint, unique training IDs for parents and donors');
  assert(Number.isSafeInteger(seed) && seed >= 0, 'Invalid lineup seed');
  checkData();
  rules('gen9ou');
  const rng = new PRNG('gen5,' + seed.toString(16).padStart(16, '0') as PRNGSeed);
  const validator = TeamValidator.get('gen9ou');
  const teams = new Map(ids.map(id => [id, Teams.unpack(ouTeam(id))!]));
  assert(new Set(carry.map(r=>r.parent)).size===carry.length);
  for (const r of carry) {
    assert(parentIds.includes(r.parent) && r.edits.every(x=>donorIds.includes(x.donor)));
    teams.set(r.parent,Teams.unpack(assemble(r))!);
  }
  const source = (id: number) => ({ id, key: key(teams.get(id)!) });
  const parents = parentIds.map(id => ({ ...source(id),
    recipe:structuredClone(carry.find(r=>r.parent===id)??{parent:id,edits:[]}), diagnostics: diagnostics(teams.get(id)!) }));
  const donors = donorIds.map(source);
  const seen = new Set([...parents, ...donors].map(r => r.key));
  assert(seen.size === ids.length, 'Duplicate source lineup');
  const children: { key: string, parent: number, donor: number, edit: Edit,
    diagnostics: ReturnType<typeof diagnostics> }[] = [];
  for (const parent of parentIds) {
    const original = teams.get(parent)!;
    for (const kind of kinds) {
      const trials = donorIds.flatMap(donor => slots.flatMap(slot => slots.map(source =>
        ({ donor, slot, source }))));
      rng.shuffle(trials);
      for (const { donor, slot, source } of trials) {
        const incoming = teams.get(donor)!;
        const edit: Edit = { kind, slot, source };
        if (kind === 'move') {
          edit.move = rng.random(original[slot].moves.length);
          edit.sourceMove = rng.random(incoming[source].moves.length);
        }
        const team = apply(original, incoming, edit);
        if (!team || validator.validateTeam(team)) continue;
        const packed = Teams.pack(team);
        const restored = Teams.unpack(packed);
        if (!restored || restored.length !== 6 || validator.validateTeam(restored) ||
            Teams.pack(restored) !== packed) continue;
        const digest = key(restored);
        if (seen.has(digest)) continue;
        seen.add(digest);
        children.push({ parent, donor, edit, key: digest, diagnostics: diagnostics(restored) });
        break;
      }
    }
  }
  return { schema: 'ou-lineup-generation-v1', revision: REVISION, seed, parents, donors, children };
}

type Generation = ReturnType<typeof lineupCandidates>;

export function lineage(field:Generation,id:string):Recipe {
  const child=field.children.find(x=>x.key===id);
  const parent=field.parents.find(x=>child ? x.id===child.parent : x.key===id);
  assert(parent && field.revision===REVISION);
  const recipe:Recipe=structuredClone(parent.recipe);
  if (child) recipe.edits.push({donor:child.donor,edit:structuredClone(child.edit),key:id});
  assert.equal(key(Teams.unpack(assemble(recipe))!),id);
  return recipe;
}

// Keep one survivor per founder. The winner is committed before any
// confirmation draw, with no access to the future opponent lineup.
export function survivors(field:Generation, results:readonly DevelopmentPair[]){
  const {ranking}=rankDevelopment(field,results);
  return field.parents.map(p=>{
    const row=ranking.find(x=>x.key===p.key || field.children.some(c=>c.parent===p.id && c.key===x.key))!;
    return {...row, recipe:lineage(field,row.key)};
  });
}
export interface DevelopmentPair {
  split: 'development';
  verified: true;
  policy: string; // digest of the fixed pilot, weights and settings in both seats
  budgetMs: number;
  opponent: number;
  seed: number;
  lineup: string;
  scores: readonly [number, number]; // lineup-relative, one completed game per seat
}

/** Development ranking only. Caller verifies underlying replay, legality and
 * state evidence. No test split, partial schedules or mixed pilots allowed. */
export function rankDevelopment(field: Generation, pairs: readonly DevelopmentPair[]) {
  assert(field.revision === REVISION && pairs.length, 'Missing matching development results');
  const { policy, budgetMs } = pairs[0];
  assert(typeof policy === 'string' && /^[a-f0-9]{64}$/.test(policy) && Number.isFinite(budgetMs) && budgetMs > 0,
    'Invalid pilot or budget');
  const sources = new Set([...field.parents, ...field.donors].map(r => r.id));
  const keys = [...field.parents, ...field.children].map(r => r.key);
  const scores = new Map(keys.map(id => [id, new Map<number, number>()]));
  const schedule = new Map<number, number>();
  const lineups = new Set([...keys, ...field.donors.map(r => r.key)]);
  for (const p of pairs) {
    assert(p.split === 'development' && p.verified === true && p.policy === policy &&
      p.budgetMs === budgetMs, 'Require verified development games with identical pilot and budget');
    assert(training(p.opponent) && !sources.has(p.opponent) && Number.isSafeInteger(p.seed) &&
      p.seed >= 0 && (!schedule.has(p.opponent) || schedule.get(p.opponent) === p.seed),
      'Invalid or unmatched training opponent and seed');
    if (!schedule.has(p.opponent)) {
      const opponent = key(Teams.unpack(ouTeam(p.opponent))!);
      assert(!lineups.has(opponent), 'Duplicate or overlapping opponent lineup');
      lineups.add(opponent);
      schedule.set(p.opponent, p.seed);
    }
    const group = scores.get(p.lineup);
    assert(group && !group.has(p.opponent), 'Unknown lineup or repeated matchup');
    assert(Array.isArray(p.scores) && p.scores.length === 2 &&
      [0, .5, 1].includes(p.scores[0]) && [0, .5, 1].includes(p.scores[1]), 'Missing paired seat scores');
    group.set(p.opponent, (p.scores[0] + p.scores[1]) / 2);
  }
  const ranking = keys.map(key => {
    const group = scores.get(key)!;
    assert(group.size === schedule.size, 'Incomplete development schedule');
    return { key, score: [...group.values()].reduce((a, b) => a + b) / group.size };
  }).sort((a, b) => b.score - a.score); // Stable ties preserve parents first.
  return { policy, budgetMs, opponents: schedule.size, ranking };
}
