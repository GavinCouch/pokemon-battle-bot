// Compare both complete builds and six-species previews independently
// of team order, move order, nickname or player identity.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const { Teams, toID } = createRequire(import.meta.url)('#showdown');
const hash = data => createHash('sha256').update(data).digest('hex');

export function rosterKeys(packed) {
  const team = Teams.unpack(packed);
  assert.equal(team.length,6);
  const stats = (s,base) => ['hp','atk','def','spa','spd','spe'].map(k=>s?.[k]??base);
  const build = hash(JSON.stringify(team.map(p=>JSON.stringify([toID(p.species),toID(p.ability),toID(p.item),
    p.level??100,toID(p.nature),toID(p.teraType),p.moves.map(toID).sort(),stats(p.evs,0),stats(p.ivs,31)])).sort()));
  return [build, hash(JSON.stringify(team.map(p => toID(p.species)).sort()))];
}

export const identity = packed => rosterKeys(packed)[0];
