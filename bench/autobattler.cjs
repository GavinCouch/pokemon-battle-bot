// Offline adapter for alyxdeburca/ps-autobattler. Feed the published
// battle tracker and decision core, without starting its own referee.
'use strict';
const serve = require('./node-pipe.cjs');
const { resolve } = require('node:path');
const { Dex } = require('#showdown');
const root = resolve(process.argv[2], 'src');
const { BattleTracker } = require(root + '/battle-state');
const dex = require(root + '/dex-shim');
const core = require(root + '/decision-core');

serve(({format, side}) => {
  dex.setBackend(Dex.forFormat(format));
  dex.init(format);
  const tracker = new BattleTracker(side);
  return (events, request, legal) => {
    for (const event of events) tracker.seeLine(event);
    tracker.seeRequest(request);
    const action = request.forceSwitch
      ? core.decideForceSwitch(tracker, request)
      : core.decideMove(tracker, request).choice;
    if (action === 'default') {
      return {action: legal[0], fallback: true, reason: 'Published default choice'};
    }
    return {action};
  };
});
