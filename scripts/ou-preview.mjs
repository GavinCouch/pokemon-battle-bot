// Give both sides the same worker after preview. The only treatment is
// the choice of lead. See docs/ou-learning.md for paired evaluation.
import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';
import players from '../dist/src/competitor.js';
import opening from '../dist/src/tactics/opening.js';
import view from '../dist/src/tactics/view.js';
import data from '../dist/src/data.js';

const [model, prior, ...command] = process.argv.slice(2);
assert(model && ['equal', 'usage'].includes(prior) && command.length);
const select = opening.readOpenings(model);
let bot, side;
try {
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, op, ...m } = JSON.parse(line);
    let answer;
    if (op === 'start') {
      assert(m.format === 'gen9ou' && m.revision === data.REVISION);
      side = m.side;
      bot ??= players.pipePlayer(command, m.budgetMs);
      await bot.start({ side, format: m.format, seed: m.seed });
      answer = { ready: true };
    } else {
      assert(op === 'decide' && bot && m.request.side.id === side);
      const { events, request, legal } = m;
      const offer = { view: { events, request }, legal, side };
      answer = request.teamPreview ? select(view.observe(offer.view, 'gen9ou'), legal, prior === 'usage')[0]
        : await bot.decide(offer);
      assert(legal.includes(answer.action));
    }
    // The nested worker has a different request ID after every preview.
    process.stdout.write(JSON.stringify({ ...answer, id }) + '\n');
  }
} finally { bot?.stop(); }
