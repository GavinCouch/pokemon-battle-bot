// Online checks are explicit CLI / build steps. A running match uses the
// same installed rules and model files throughout, including during retries.
import assert from 'node:assert/strict';
import { findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';
import { Dex } from '#showdown';
import { checkData, checkUpstream, REVISION } from './data';
import { FORMATS, rules } from './formats';

const root = dirname(findPackageJSON('./', __filename)!);
const installed: { format: string; month: string; cutoff: number } = require(join(root, 'models/ou.json'));
const { format, month, cutoff } = installed;
export const ouStats = { format, month, cutoff };
const championsInstalled: { format: string; month: string; cutoff: number } =
  require(join(root, 'models/champions-ou.json'));
export const championsOuStats = {
  format: championsInstalled.format,
  month: championsInstalled.month,
  cutoff: championsInstalled.cutoff,
};
type Read = (path: string) => Promise<string>;

async function read(path: string) {
  const response = await fetch('https://www.smogon.com/stats/' + path, {
    signal: AbortSignal.timeout(20_000), redirect: 'error',
  });
  assert(response.ok, 'Could not check Smogon statistics (' + response.status + ')');
  return response.text();
}

async function verifyStats(target: { format: string; month: string; cutoff: number }, load: Read) {
  assert.match(target.month, /^20\d\d-(0[1-9]|1[0-2])$/);
  const listing = await load('');
  const months = [...listing.matchAll(/href=["'](20\d\d-(?:0[1-9]|1[0-2]))\/["']/g)]
    .map(m => m[1]).sort().reverse();
  assert(months.includes(target.month), 'Cannot determine the date of the OU statistics');
  const file = target.format + '-' + target.cutoff;
  function present(listing: string, suffix: string) {
    return listing.split(/[\s"'<>]+/).includes(file + suffix);
  }
  for (const candidate of months) {
    const [sets, leads] = await Promise.all([load(candidate + '/chaos/'), load(candidate + '/leads/')]);
    if (present(sets, '.json') && present(leads, '.txt')) {
      assert.equal(candidate, target.month, 'New OU statistics available for ' + candidate +
        '. Review both tables and retest the lead selector.');
      return target;
    }
    assert(candidate !== target.month, 'Pinned OU statistics are incomplete');
  }
  throw Error('Missing OU statistics');
}

export async function verifyOU(load: Read = read) {
  assert.equal(format, 'gen9ou');
  assert.equal(cutoff, 1695);
  return verifyStats(ouStats, load);
}

export async function verifyChampionsOU(load: Read = read) {
  assert.equal(championsOuStats.format, 'gen9championsou');
  assert.equal(championsOuStats.cutoff, 1630);
  return verifyStats(championsOuStats, load);
}

export function latestGeneration(formats: readonly { name: string; mod: string }[]) {
  // An ID like gen91v1 names a Gen 9 format. Only a full mod name
  // or a delimited display name reliably identifies the generation.
  const gens = formats.flatMap(f => [/^gen(\d+)$/.exec(f.mod), /^\[Gen (\d+)(?=\s|\])/.exec(f.name)])
    .map(match => Number(match?.[1] ?? 0));
  return Math.max(0, ...gens);
}

type Entry = { path: string; mode: string; type: string; sha: string };
type Tree = { sha: string; truncated: boolean; tree: Entry[] };
const objectId = /^[a-f0-9]{40}$/;
export const inputs: readonly string[] = require(join(root, 'package.json')).showdownInputs;

// Use only the two exact public revisions. Do not execute upstream code,
// fetch a moving branch twice or trust a list of changed files that could
// have been truncated. A tree object covers every nested file and its mode.
async function tree(revision: string): Promise<Tree> {
  assert.match(revision, objectId);
  const response = await fetch('https://api.github.com/repos/smogon/pokemon-showdown/git/trees/' +
    revision + '?recursive=1', {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Battle-Studio-Data-Check' },
    signal: AbortSignal.timeout(20_000), redirect: 'error',
  });
  assert(response.ok, 'Unable to verify Showdown inputs (' + response.status + ')');
  return await response.json() as Tree;
}

function objects(revision: string, raw: Tree) {
  assert(raw.sha === revision && raw.truncated === false && Array.isArray(raw.tree),
    'Incomplete Showdown tree for ' + revision);
  const entries = new Map(raw.tree.map(v => [v.path, v]));
  assert(entries.size === raw.tree.length, 'Duplicate paths in Showdown tree');
  return inputs.map(path => {
    const item = entries.get(path);
    assert(item && objectId.test(item.sha) &&
      (item.type === 'blob' && ['100644', '100755'].includes(item.mode) ||
       item.type === 'tree' && item.mode === '040000'), 'Missing or invalid Showdown input ' + path);
    return item.mode + ' ' + item.sha;
  });
}

export async function compareInputs(head: string, load = tree) {
  assert.match(head, objectId);
  if (head === REVISION) return;
  const [pinned, remote] = await Promise.all([REVISION, head].map(async rev => objects(rev, await load(rev))));
  const changed = inputs.filter((_, i) => pinned[i] !== remote[i]);
  assert(!changed.length, 'New Showdown revision ' + head + ' changes ' + changed.join(', ') +
    '. Review and retest it before labeling a run current.');
}

export async function current(selected?: string, upstream = checkUpstream, tables = verifyOU, load = tree) {
  checkData();
  const formats = (selected ? [selected] : FORMATS).map(rules);
  const generation = latestGeneration(Dex.formats.all());
  assert.equal(generation, 9, 'Unreviewed simulator generation ' + generation);
  const upstreamRevision = await upstream();
  await compareInputs(upstreamRevision, load);
  const usage = selected === 'gen9championsou' ? await (tables === verifyOU ? verifyChampionsOU() : tables()) :
    formats.some(f => f.format === 'gen9ou') ? await tables() : undefined;
  return { revision: REVISION, upstreamRevision, generation, formats, usage, checkedAt: new Date().toISOString() };
}

// In an offline app, always label the check by date. A pin alone is
// insufficient evidence that any online comparison was ever made.
export function receipt(raw: string, now = Date.now()) {
  const fallback = { month, checkedAt: null, stale: true };
  try {
    const data = JSON.parse(raw);
    if (data.revision !== REVISION || data.generation !== 9 || !objectId.test(data.upstreamRevision) ||
        data.usage?.month !== month || data.usage?.cutoff !== cutoff || data.usage?.format !== format ||
        !Array.isArray(data.formats) || data.formats.length !== FORMATS.length ||
        data.formats.some((v: ReturnType<typeof rules>, i: number) => {
          const installed = rules(FORMATS[i]);
          return v.format !== installed.format || v.gen !== installed.gen || v.mod !== installed.mod ||
            v.gameType !== installed.gameType || v.name !== installed.name;
        })) return fallback;
    const checkedAt = new Date(data.checkedAt).toISOString();
    const age = now - Date.parse(checkedAt);
    if (data.checkedAt !== checkedAt || age < 0) return fallback;
    return { month, checkedAt, stale: age >= 24 * 60 * 60 * 1000 };
  } catch {
    return fallback;
  }
}
