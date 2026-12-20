'use strict';
const assert = require('node:assert/strict');
const { createInterface } = require('node:readline');

// One process per seat and a new decision engine per game. Send only
// the new lines from this player's channel to the upstream tracker.
module.exports = function serve(factory) {
  let decide, seen;
  function answer(message) {
    if (message.op === 'start') {
      assert.equal(message.format, 'gen9randombattle');
      seen = 0;
      decide = factory(message);
      return {ready: true};
    }
    const {events, request, legal} = message;
    assert(message.op === 'decide' && decide && seen <= events.length);
    const result = decide(events.slice(seen), request, legal);
    seen = events.length;
    assert(legal.includes(result.action), 'Unavailable choice ' + result.action);
    return result;
  }
  createInterface({input: process.stdin}).on('line', line => {
    const message = JSON.parse(line);
    try {
      console.log(JSON.stringify({id: message.id, ...answer(message)}));
    } catch (e) {
      console.log(JSON.stringify({id: message.id, error: String(e)}));
    }
  });
};
