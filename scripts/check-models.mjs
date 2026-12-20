// Exercise the packaged models on player-visible Showdown requests.
// A fixed amount of work keeps scheduling from affecting the reference.
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { FORMAT, REVISION } = require('../dist/src/data.js');
const { nativeCommand, checkpoint } = require('../dist/src/models.js');
const { competitor, pipePlayer } = require('../dist/src/competitor.js');
const { match, stream } = require('../dist/src/battle.js');

function checkRejection() {
  const dir = mkdtempSync(join(tmpdir(), 'model-test-'));
  const [hybrid] = nativeCommand('hybrid');
  try {
    for (const kind of ['policy', 'value']) {
      const original = readFileSync(checkpoint(kind));
      const pos = original.indexOf(REVISION);
      assert(pos > 0);
      const path = join(dir, kind + '.safetensors');
      const reject = error => {
        writeFileSync(path, original);
        const run = spawnSync(hybrid, ['--' + kind, path], { input: '', encoding: 'utf8', timeout: 5000 });
        assert.ifError(run.error);
        assert.equal(run.status, 1);
        assert.match(run.stderr, error);
      };
      original.fill(48, pos, pos + REVISION.length);
      reject(/revision mismatch/i);
      original.write(REVISION, pos);
      original.writeFloatLE(NaN, original.length - 4);
      reject(/Invalid weights/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

checkRejection();

async function compare(flags, begin) {
  const command = flags === null ? nativeCommand('hybrid') :
    [nativeCommand('hybrid')[0], '--policy', checkpoint('policy'), '--value', checkpoint('value'), '--illusion'];
  const fixed = n => [...command, '--nodes', '192', '--worlds', '3', '--threads', String(n), ...(flags ?? [])];
  const policy = competitor({ name: 'policy', budgetMs: 100 });
  const a = competitor({ name: 'hybrid', command: fixed(1), budgetMs: 100 });
  const b = competitor({ name: 'hybrid', command: fixed(3), budgetMs: 100 });
  const players = [policy, a, b];
  let decisions = 0, blindChecks = 0, searched = 0;
  try {
    for (let seed = begin; seed < begin + 8; seed++) {
      const side = seed % 2 ? 'p1' : 'p2';
      const input = { format: FORMAT, side, seed: stream(seed, side + '-bot') };
      await Promise.all(players.map(p => p.start(input)));
      const game = match(seed, { p1: 'model', p2: 'model' });
      let batch = game.next();
      while (!batch.done) {
        const own = batch.value.find(x => x.side === side);
        const rival = batch.value.find(x => x.side !== side);
        let picked;
        if (own) {
          const learned = await policy.decide(own);
          assert(own.legal.includes(learned.action));
          assert(learned.probability >= 0 && learned.probability <= 1);
          const first = await a.decide(own);
          if (rival) {
            // Change only the rival's private copy of the request.
            rival.view.request.side.pokemon.reverse();
            rival.view.request.side.pokemon[0].item = 'laggingtail';
            blindChecks++;
          }
          const second = await b.decide(own);
          assert.deepEqual(first, second);
          assert(own.legal.includes(first.action) && !first.fallback);
          if (own.legal.length > 1) {
            assert.equal(first.simulations, 192);
            assert.equal(first.worlds, 3);
            if (first.replyVisits) {
              const counts = Object.values(first.replyVisits);
              assert.equal(counts.length, 3);
              assert(counts.every(x => Number.isSafeInteger(x) && x >= 0));
              assert(counts.reduce((a, b) => a + b, 0) <= first.simulations);
            }
            if (rival?.view.request.active && own.view.request.active &&
                own.view.events.at(-1) === '|turn|1') assert(first.replyVisits);
            assert.equal(first.alternatives[0].action, first.action);
            let remaining = first.simulations;
            for (const { visits, ownFaints, foeFaints } of first.alternatives) {
              assert(Number.isSafeInteger(visits) && visits > 0 && visits <= remaining);
              remaining -= visits;
              assert([ownFaints, foeFaints].every(n => Number.isSafeInteger(n) && n >= 0 && n <= visits));
            }
            assert(first.probability >= 0 && first.probability <= 1);
            searched++;
          }
          decisions++;
          picked = first.action;
        }
        batch = game.next(batch.value.map(o => o.side === side ? picked : o.legal[0]));
      }
    }
    assert(searched > 50 && blindChecks > 50);
    // The two explicitly configured Random Battle workers must reject OU.
    // The default policy switches models automatically, tested below.
    for (const player of [a, b]) {
      await assert.rejects(async () => player.start({
        format: 'gen9ou', side: 'p1', seed: stream(19, 'p1-bot'),
      }), /format or rules revision mismatch/);
    }
    console.log({ flags, decisions, searched, blindChecks, threads: [1, 3] });
  } finally {
    for (const player of players) player.stop();
  }
}

// The real Excadrill showed Earthquake. Its next apparent entry was a
// disguise. Once the attacker leaves, its moves must not follow Excadrill.
async function checkIllusion() {
  const record = JSON.parse(gunzipSync(readFileSync('benchmarks/stage-5/examples/52106506-1.json.gz')));
  const first = pipePlayer([join(process.env.CARGO_TARGET_DIR || 'engine/target', 'release/posterior'),
    '--sets', '--illusion'], 1000);
  const search = pipePlayer([...nativeCommand('hybrid'),
    '--worlds', '8', '--nodes', '4096', '--inspect'], 1000);
  const start = { side: 'p1', format: FORMAT, seed: stream(record.seed, 'p1-bot') };
  const game = match(record.seed, record.players);
  try {
    await Promise.all([first.start(start), search.start(start)]);
    let input = 0, turn = game.next(), seen = 0;
    while (!turn.done) {
      const us = turn.value.find(o => o.side === 'p1');
      if (us) {
        const [attributes, decision] = await Promise.all([first.decide(us), search.decide(us)]);
        assert(!decision.fallback);
        const events = us.view.events;
        if (events.at(-1) === '|turn|9') {
          assert.equal(attributes.shown, 'Excadrill');
          assert.equal(attributes.inferred, undefined);
          assert.equal(decision.inferredSpecies, undefined);
          seen++;
        }
        if (events.at(-1) === '|turn|10') {
          assert.equal(attributes.shown, 'Excadrill');
          assert.equal(attributes.inferred, 'Zoroark-Hisui');
          assert.deepEqual(attributes.known.filter(Boolean), ['Bitter Malice']);
          assert.equal(decision.inferredSpecies, attributes.inferred);
          assert.equal(decision.action, 'move 3');
          assert.equal(us.view.request.active[0].moves[2].id, 'knockoff');
          assert(decision.samples.every(w => w.sides[1].active === 'Zoroark-Hisui'));
          seen++;
        }
        if (events.at(-1) === '|turn|17') {
          assert.equal(attributes.shown, 'Excadrill');
          assert.equal(attributes.inferred, undefined);
          assert.deepEqual(attributes.known.filter(Boolean), ['Earthquake']);
          seen++;
        }
      }
      turn = game.next(turn.value.map(() => record.inputs[input++][1]));
    }
    assert.equal(turn.value.winner, record.winner);
    assert.equal(seen, 3);
  } finally {
    first.stop();
    search.stop();
  }
}
await checkIllusion();
await compare([], 53100200);
await compare(['--stratified'], 53100300);
await compare(['--stratified', '--composition'], 53100400);
await compare(['--hints'], 53100500);
await compare(['--stratified', '--habits'], 53100600);
await compare(null, 53100700);
await compare(['--stratified', '--reply-weight', '0.72', '--focus-replies'], 53100800);

// Exercise both default CLI paths past OU preview. A single competitor
// must also be able to change formats between local games.
for (const name of ['hybrid', 'policy']) {
  const player = competitor({ name, budgetMs: 100 });
  try {
    for (const format of ['gen9ou', FORMAT, 'gen9ou']) {
      const game = match(91221, { p1: 'left', p2: 'right' }, format);
      try {
        await player.start({ seed: stream(91221, 'p1-bot'), side: 'p1', format });
        let step = game.next();
        assert(!step.done);
        if (format === 'gen9ou') {
          const lead = await player.decide(step.value[0]);
          assert(step.value[0].view.request.teamPreview && step.value[0].legal.includes(lead.action));
          step = game.next([lead.action, step.value[1].legal[0]]);
          assert(!step.done);
        }
        const offer = step.value.find(x => x.side === 'p1');
        const choice = await player.decide(offer);
        assert(!choice.fallback && offer.legal.includes(choice.action));
      } finally { game.return(); }
    }
  } finally { player.stop(); }
}
console.log('Verified native OU preview, regular moves and format changes');
