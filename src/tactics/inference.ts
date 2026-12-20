import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { Offer } from '../battle';
import { FORMAT, REVISION } from '../data';
import { rank, tactical, type Option } from './rank';
import { observe, type Mon } from './view';

type Sample = [number, number, string, string, string, string[], number[], number[]];
interface Priors {
  revision: string;
  format: string;
  species: Record<string, { sets: Sample[] }>;
}

let data: Priors | undefined;

export function distribution(foe: Mon): [number, Mon][] {
  if (!data) {
    const root = dirname(findPackageJSON('./', __filename)!);
    const db: Priors = JSON.parse(gunzipSync(readFileSync(join(root, 'models/sets.json.gz'))).toString());
    assert(db.revision === REVISION && db.format === FORMAT, 'Rebuild the set priors for this ruleset');
    data = db;
  }
  const variants = data.species[foe.id]?.sets ?? [];
  let mass = 0;
  const matches: [number, Mon][] = [];
  for (const [count, level, ability, item, teraType, moves] of variants) {
    if (level !== foe.level || (foe.ability && ability !== foe.ability) ||
        (foe.item && item !== foe.item) || (foe.tera && teraType !== foe.tera) ||
        foe.moves.some(move => !moves.includes(move))) continue;
    // Several valid Tera types can share the exact same attack options.
    // The one-turn ablation considers only Tera already in effect.
    const prev = matches.find(([, p]) => p.ability === ability && p.item === (foe.removed ? '' : item) &&
      p.moves.join() === moves.join());
    if (prev) prev[0] += count;
    else matches.push([count, { ...foe, ability, item: foe.removed ? '' : item, teraType, moves }]);
    mass += count;
  }
  return matches.map(([n, mon]) => [n / mass, mon]);
}

// Hold the tactical scoring function fixed. Only the information used to
// estimate incoming attacks and the target's defenses changes.
export function inference(offer: Offer): Option {
  const board = observe(offer.view);
  const foe = board.active[board.foe + 'a'];
  if (!foe?.hp) return tactical(offer);
  const samples = distribution(foe);
  if (!samples.length) return tactical(offer);
  const scores = new Map<string, Option>();
  for (const [weight, sampled] of samples) {
    const state = {
      ...board,
      them: board.them.map(m => m === foe ? sampled : m),
      active: { ...board.active, [board.foe + 'a']: sampled },
    };
    for (const option of rank(offer.view, offer.legal, state)) {
      const prev = scores.get(option.action);
      if (prev) prev.score += option.score * weight;
      else scores.set(option.action, { ...option, score: option.score * weight });
    }
  }
  const result = [...scores.values()].sort((a, b) => b.score - a.score)[0];
  return { ...result, reason: result.reason + ' (weighted across ' + samples.length + ' possible sets)' };
}
