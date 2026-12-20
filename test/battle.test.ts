import assert from 'node:assert/strict';
import test from 'node:test';
import { play, PlayerChannels, replay, type Players } from '../src/battle';

const players: Players = { p1: 'damage', p2: 'random' };

test('private HP, choice requests, team details and match seeds stay in their channels', () => {
  const channels = new PlayerChannels();
  channels.receive('update', [
    '|t:|1000', '|turn|1', '|split|p1', '|-damage|p1a: A|171/341', '|-damage|p1a: A|51/100',
    '|split|p2', '|private|secret', '',
  ]);
  channels.receive('sideupdate', 'p2\n|request|{"side":{"id":"p2","name":"private"}}');
  channels.receive('end', '{"seed":"secret","p1team":["hidden"]}');
  assert.deepEqual(channels.events.p1, ['|turn|1', '|-damage|p1a: A|171/341']);
  assert.deepEqual(channels.events.p2, ['|turn|1', '|-damage|p1a: A|51/100', '|private|secret']);
  assert.deepEqual(channels.events.public, ['|turn|1', '|-damage|p1a: A|51/100']);
  assert.deepEqual([...channels.pending.keys()], ['p2']);
  assert.throws(() => channels.receive('sideupdate', 'p1\n|request|{"side":{"id":"p2"}}'), /Misdirected/);
});

test('wait requests do not queue actions and invalid choices are fatal', () => {
  const channels = new PlayerChannels();
  channels.receive('sideupdate', 'p1\n|request|{"wait":true,"side":{"id":"p1"}}');
  assert.equal(channels.waits, 1);
  assert.equal(channels.pending.size, 0);
  assert.throws(() => channels.receive('sideupdate', 'p1\n|error|[Invalid choice] Bad switch'), /Bad switch/);
});

test('a seed fixes a full battle and reversing policies keeps the opening teams', () => {
  const first = play(1, players);
  assert.deepEqual(play(1, players), first);
  const second = play(1, { p1: 'random', p2: 'damage' });
  const opening = (log: string[]) => log.slice(0, log.indexOf('|turn|1'));
  assert.deepEqual(opening(first.events), opening(second.events));
  assert.notDeepEqual(first.inputs, second.inputs);
  assert(first.waits > 0 && first.forcedSwitches > 0);
  assert(!first.events.some(line => /^\|(request|split|t:)\|/.test(line)));
  replay(JSON.parse(JSON.stringify(first)));
});

test('previously hidden restrictions trigger a corrected request and replay identically', () => {
  // Volbeat previously repeated its attempt to leave Dugtrio on turns 23–26.
  const log = play(20261474, players);
  assert.equal(log.unavailable, 1);
  replay(log);
});

test('replay rejects mismatched data, malformed choices, extra actions and divergent events', () => {
  const log = play(23, players);
  assert.throws(() => replay({ ...log, revision: 'wrong' }), /revision/);
  assert.throws(() => replay({ ...log, inputs: [] }), /Missing or out-of-order/);
  assert.throws(() => replay({ ...log, inputs: [['p1', 'move 99']] }), /Invalid action/);
  assert.throws(() => replay({ ...log, inputs: [...log.inputs, ['p2', 'switch 2']] }), /Extra replay/);
  assert.throws(() => replay({ ...log, events: log.events.slice(0, -1) }), /diverged/);
});
