// Run the tactical player from a separate user-specified checkout.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';

const require = createRequire(import.meta.url);
const directory = process.argv[2];
assert(directory, 'Pass the previous compiled dist/src directory');
const { tactical } = require(resolve(directory, 'tactics/rank.js'));
const { REVISION } = require(resolve(directory, 'data.js'));
let format, side;
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  if (message.op === 'start') {
    assert.equal(message.revision, REVISION);
    format = message.format;
    side = message.side;
    console.log(JSON.stringify({ ready: true, id: message.id }));
  } else {
    assert.equal(message.op, 'decide');
    const { request, events, legal, id } = message;
    assert.equal(request.side.id, side);
    const decision = tactical({ side, view: { request, events }, legal }, format);
    console.log(JSON.stringify({ id, action: decision.action }));
  }
}
