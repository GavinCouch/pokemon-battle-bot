// Rebuild the small Champions OU prior from two pinned, aggregate Smogon tables.
// No battle logs, accounts or live opponent information are involved.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import showdown from '#showdown';
const { Dex, toID } = showdown;

const base = 'https://www.smogon.com/stats/';
const month = '2026-11';
const cutoff = 1630;
const format = 'gen9championsou';
const file = format + '-' + cutoff;
const source = {
  'champions-ou.json': ['chaos/' + file + '.json', '22c3ff622cdefbbafb1abc7513635d65735716d824f4a8ea98d9470816f27231'],
  'leads.txt': ['leads/' + file + '.txt', 'f7825411f65eafe15bc5b64bb7830ab16dbf98c509547084628fd636cd139dbd'],
};

async function get(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
  assert(response.ok, 'Unable to check ' + url + ' (' + response.status + ')');
  return response.text();
}

async function read(name) {
  const [suffix, digest] = source[name];
  const text = process.argv[2] ? readFileSync(join(process.argv[2], name), 'utf8') :
    await get(base + month + '/' + suffix);
  assert.equal(createHash('sha256').update(text).digest('hex'), digest, 'Review changed Champions OU statistics');
  return text;
}

async function build() {
  const { info, data } = JSON.parse(await read('champions-ou.json'));
  assert(info.metagame === format && info.cutoff === cutoff);
  const leads = new Map();
  for (const line of (await read('leads.txt')).split('\n')) {
    const [, rank, name, usage] = line.split('|');
    if (!Number(rank)) continue;
    leads.set(toID(name), Number.parseFloat(usage) / 100);
  }
  assert(leads.size > 75);
  const rules = Dex.formats.getRuleTable(Dex.formats.get(format));
  const profiles = {};
  for (const name of Object.keys(data).sort()) {
    const mon = data[name];
    if (mon.usage < .0005) continue;
    const id = toID(name);
    // When this species is on the team, how often is it the lead?
    const lead = Math.min(1, (leads.get(id) ?? mon.usage / 6) / mon.usage);
    const total = Object.values(mon.Abilities).reduce((a, b) => a + b, 0);
    const moves = Object.entries(mon.Moves).filter(([move, n]) => move && n >= .04 * total &&
        !rules.isBanned('move:' + move))
      .sort((a, b) => b[1] - a[1]).slice(0, 12)
      .map(([move, n]) => [move, Number(Math.min(1, n / total).toFixed(3))]);
    if (total > 0 && moves.length) profiles[id] = { lead: Number(lead.toFixed(3)), moves };
  }
  assert(Object.keys(profiles).length > 100);
  mkdirSync('models', { recursive: true });
  const output = { format, cutoff, month, battles: info['number of battles'], profiles };
  writeFileSync('models/champions-ou.json', JSON.stringify(output) + '\n');
  console.log('Saved Champions OU priors for', Object.keys(profiles).length, 'species from', month);
}

if (process.argv[2] === '--check') {
  const { verifyChampionsOU } = await import('../dist/src/freshness.js');
  const latest = await verifyChampionsOU();
  assert.deepEqual(latest, { format, cutoff, month });
  console.log('Latest complete Champions OU statistics', month, 'at', cutoff);
} else {
  await build();
}
