// Keep each nature and all six EVs together. Marginal counts cannot
// establish an item, moveset, or an exact build for an opponent.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const { Dex, toID } = require('#showdown');
const { revision } = require('../package.json').showdown;
assert.equal(require('../.showdown/pin.json').revision, revision);
const format = 'gen9ou', cutoff = 1695, month = '2026-11';
const digest = '0c498fd83efac63423fb7435de077495c3591eb87a9bc1cbdd52ee33577bcba7';
const url = 'https://www.smogon.com/stats/' + month + '/chaos/' + format + '-' + cutoff + '.json';
const raw = process.argv[2] ? readFileSync(process.argv[2]) :
  Buffer.from(await (await fetch(url, { signal: AbortSignal.timeout(30000) })).arrayBuffer());
assert.equal(createHash('sha256').update(raw).digest('hex'), digest, 'Review changed OU statistics');
const { info, data } = JSON.parse(raw);
assert.equal(info.metagame, format);
assert.equal(info.cutoff, cutoff);
const file = process.argv[3] || 'models/ou-spreads.json.gz';
const profiles = {};
let uncommon = 0, count = 0;
for (const name of Object.keys(data).sort()) {
  const id = toID(name);
  const species = Dex.species.get(id);
  if (!species.exists || species.id !== id || species.isNonstandard) continue;
  const seen = new Map();
  for (const [key, weight] of Object.entries(data[name].Spreads)) {
    if (!Number.isFinite(weight) || weight <= 0) continue;
    const [nature, spread] = key.split(':');
    if (!Dex.natures.get(nature).exists || !spread) continue;
    const evs = spread.split('/').map(Number);
    if (evs.length !== 6 || evs.some(x => !Number.isInteger(x) || x < 0 || x > 252) ||
        evs.reduce((s, x) => s + x, 0) > 510) continue;
    const stats = evs.map(x => x - (x % 4));
    const signature = JSON.stringify([nature,stats]);
    seen.set(signature,(seen.get(signature) ?? 0) + weight);
  }
  if (!seen.size) continue;
  const candidates = Array.from(seen).sort((a,b) => b[1]-a[1]);
  // Preserve the most likely choices, plus alternatives distributed over
  // the observed Speed investments. No synthetic EV allocation is needed.
  const top = new Map(candidates.slice(0,32));
  const bands = new Set();
  for (const [k, weight] of candidates) {
    const [,evs] = JSON.parse(k);
    const band = Math.floor(evs[5]/12);
    if (!bands.has(band)) top.set(k, weight);
    bands.add(band);
  }
  const total = [...top.values()].reduce((s,v) => s + Math.sqrt(v),0);
  profiles[id] = Array.from(top, ([key,w]) => {
    const [nature,evs] = JSON.parse(key);
    if (evs.filter(x => x>0).length >= 4) uncommon++;
    count++;
    return [nature,evs,Math.sqrt(w)/total];
  });
}
assert(Object.keys(profiles).length > 270 && uncommon > 500);
const output = gzipSync(JSON.stringify({ revision,format,month,cutoff,digest,profiles }),{level:9});
mkdirSync(dirname(file),{recursive:true});
writeFileSync(file, output);
console.log({ species:Object.keys(profiles).length, count, uncommon, bytes:output.length,
  hash:createHash('sha256').update(output).digest('hex') });
