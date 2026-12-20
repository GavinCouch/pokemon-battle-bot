// Referee-only evaluation fixtures. Nothing in this file is a player input.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { toID } from '#showdown';

const stats = ['hp','atk','def','spa','spd','spe'] as const;
type Table = Record<string,Record<string,number[][]>>;
let table: Table | undefined;
export const allocationDigest = '1002a509e1d00e38f0a42d736dc34235d95f934e1a0d7a534430e950a4be0291';

function choices() {
  if (table) return table;
  const dir = join(__dirname,'../../benchmarks/research/rare');
  const raw = gunzipSync(readFileSync(join(dir,'allocations.json.gz')));
  assert.equal(createHash('sha256').update(raw).digest('hex'), allocationDigest);
  const info = JSON.parse(raw.toString());
  assert.equal(info.format, 'gen9ou');
  assert.equal(info.count,7230);
  table = info.table as Table;
  return table;
}

// Retain the nature and allocation of attacking effort. Always replace
// exactly three allocations per team. Sampling uses only the fixture seed.
export function alterEVs(team: PokemonSet[], digest: string) {
  const eligible: {priority: number; slot: number; evs: number[]}[] = [];
  const bytes = createHash('sha256').update('rare-ev-v1/' + digest).digest();
  const data = choices();
  for (const [slot, mon] of team.entries()) {
    const lists = data[toID(mon.species)]?.[mon.nature];
    if (!lists?.length) continue;
    const current = stats.map(stat => mon.evs?.[stat] ?? 0);
    const nearby = lists.filter(evs => {
      const gaps = evs.map((n,i) => Math.abs(n - current[i]));
      const total = gaps.reduce((a,b)=>a+b,0);
      // Do not turn a physical attacker into a special attacker or
      // replace a minimum-speed Trick Room member with a fast variant.
      return total >= 48 && total <= 320 && gaps[1] <= 64 && gaps[3] <= 64 &&
        (mon.ivs?.spe !== 0 || evs[5] === 0);
    });
    if (nearby.length) {
      const pick = bytes.readUInt16LE(slot*4+2) % nearby.length;
      eligible.push({slot,priority:bytes.readUInt16LE(slot*4),evs:nearby[pick]});
    }
  }
  if (eligible.length < 3) return;
  const modified = team.slice();
  for (const {slot,evs} of eligible.sort((a,b)=>a.priority-b.priority).slice(0,3)) {
    modified[slot] = {...team[slot],evs:Object.fromEntries(stats.map((k,i)=>[k,evs[i]])) as StatsTable};
  }
  return modified;
}
