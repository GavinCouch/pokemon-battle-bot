import assert from 'node:assert/strict';
import test from 'node:test';
import { REVISION } from '../src/data';
import { FORMATS } from '../src/formats';
import { current, latestGeneration, ouStats, receipt, verifyOU } from '../src/freshness';

test('detect a new generation even when a mod has a special name', () => {
  const list = [{ name: '[Gen 9] 1v1', mod: 'gen9' }, { name: '[Gen 9] 6v6 Doubles', mod: 'gen9' }];
  assert.equal(latestGeneration(list), 9);
  assert.equal(latestGeneration([...list, { name: '[Gen 10] Random Battle', mod: 'base' }]), 10);
  assert.equal(latestGeneration([...list, { name: '[Gen 10 Champions] OU', mod: 'base' }]), 10);
  assert.equal(latestGeneration([...list, { name: 'New rules', mod: 'gen10' }]), 10);
});

test('require both Smogon tables and fail closed on stale or unavailable data', async () => {
  const month = ouStats.month;
  const files: Record<string, string> = {
    '': '<a href="' + month + '/">release</a><a href="2099-01/">new</a>',
    [month + '/chaos/']: 'gen9ou-1695.json',
    [month + '/leads/']: 'gen9ou-1695.txt',
    '2099-01/chaos/': 'gen9ou-1695.json',
    '2099-01/leads/': 'gen9ou-1500.txt oldgen9ou-1695.txt gen9ou-1695.txt.zip',
  };
  const load = async (path: string) => files[path];
  assert.deepEqual(await verifyOU(load), ouStats);
  files['2099-01/leads/'] += ' gen9ou-1695.txt';
  await assert.rejects(verifyOU(load), /New OU statistics/);
  files[''] = '<a href="' + month + '/">release</a>';
  files[month + '/chaos/'] = '';
  await assert.rejects(verifyOU(load), /incomplete/);
  files[''] = '';
  await assert.rejects(verifyOU(load), /Cannot determine/);
  await assert.rejects(verifyOU(async () => { throw Error('offline'); }), /offline/);
});

test('only complete verification of the same pin and format list can date the app', async () => {
  const latest = async () => REVISION;
  const stats = async () => ouStats;
  const review = await current(undefined, latest, stats);
  assert.deepEqual(review.formats.map(f => f.format), FORMATS);
  const encoded = JSON.stringify(review);
  const when = Date.parse(review.checkedAt);
  assert.equal(receipt(encoded, when).checkedAt, review.checkedAt);
  assert.equal(receipt(encoded, when).stale, false);
  assert.equal(receipt(encoded, when + 86400_000).stale, true);
  assert.equal(receipt(encoded, when - 1).checkedAt, null);
  const other = '0'.repeat(40);
  for (const patch of [{ revision: other }, { formats: [] }, { checkedAt: 'never' },
    { formats: review.formats.map(f => ({ ...f, mod: 'unverified' })) },
    { generation: 11 }, { usage: { ...ouStats, month: '2012-05' } }]) {
    assert.equal(receipt(JSON.stringify({ ...review, ...patch })).checkedAt, null);
  }
  for (const raw of ['', 'bad', '{}']) assert.equal(receipt(raw).checkedAt, null);
  await assert.rejects(current(undefined, async () => other, stats), /New Showdown revision/);
  const fail = async () => { throw Error('No Internet'); };
  const random = await current('gen9randombattle', latest, fail);
  assert.equal(random.usage, undefined);
  await assert.rejects(current('gen9ou', latest, fail), /No Internet/);
});
