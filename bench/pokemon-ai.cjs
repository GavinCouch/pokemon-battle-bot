// The published neural and rule-based selectors can both run offline.
// Do not import the project's network client or external language model.
'use strict';
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const serve = require('./node-pipe.cjs');
const root = resolve(process.argv[2]);
const strategy = process.argv[3];
assert(['rules', 'neural'].includes(strategy));
const src = root + '/dist/src/';
const {StateTracker} = require(src + 'battle/state-tracker.js');
const {BaselineEngine} = require(src + 'strategy/baseline-engine.js');
const {NeuralEngine} = require(src + 'strategy/neural-engine.js');
const {NeuralValueModel} = require(src + 'model/model-artifact.js');
// active_model.json records a Windows path. Resolve the same version locally.
const model = strategy === 'neural' && NeuralValueModel.loadFromFile(
  root + '/data/models/model_v_allgens_1790361428007.json');

serve(({format, side}) => {
  const tracker = new StateTracker(format);
  tracker.playerSlot = side;
  return (events, request, legal) => {
    tracker.processLines(events);
    tracker.updateFromRequest(request);
    if (request.side.pokemon[0].reviving) {
      return {action: legal[0], fallback: true, reason: 'First legal Revival Blessing target'};
    }
    const result = model
      ? NeuralEngine.selectBestAction(model, tracker.state, request)
      : BaselineEngine.selectBestAction(tracker.state, request);
    return {action: result.candidate.id};
  };
});
