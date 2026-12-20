import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { REVISION } from '../data';
import { hit, speed } from './damage';
import { leadFeatures, selectLead } from './lead';
import { ou, probableMoves, type Board, type Mon } from './view';

// At preview, a hypothetical opposing lead is just a species from |poke|.
// Give it the same generic stats and public move priors as the tactical
// player. No observation from the first turn may enter the opening model.
export function openingFeatures(board: Board, us: Mon, foe: Mon): number[] {
  const has = (...moves: string[]) => Number(moves.some(m => us.moves.includes(m)));
  const set = new Set(us.moves);
  const hazards = ['stealthrock', 'stickyweb', 'spikes', 'toxicspikes', 'ceaselessedge', 'stoneaxe'];
  const pivots = ['uturn', 'flipturn', 'voltswitch', 'partingshot', 'chillyreception', 'teleport'];
  const removal = ['rapidspin', 'mortalspin', 'defog', 'courtchange', 'tidyup'];
  const boost = ['swordsdance', 'dragondance', 'calmmind', 'nastyplot', 'irondefense', 'bulkup', 'quiverdance'];
  const first = speed(board, us, true);
  const other = speed(board, foe, false);
  const moves = [...set].map(m => hit(board, us, foe, m, true));
  const best = (filter: (id: string, priority: number) => boolean) =>
    Math.max(0, ...moves.filter(v => filter(v.move.id, v.priority))
      .map(v => v.accuracy * Math.min(1, v.damage)));
  const possible = probableMoves(board, foe);
  const likely = (list: string[]) => Math.min(1, list.reduce((s, m) => s + (possible.get(m) ?? 0), 0));
  let risk = 0, sure = 0, priority = 0;
  for (const [m, p] of possible) {
    const threat = hit(board, foe, us, m, false);
    const x = p * threat.accuracy * Math.min(1, threat.damage);
    risk = Math.max(risk, x);
    sure = Math.max(sure, p * threat.ko);
    if (threat.priority > 0) priority = Math.max(priority, x);
  }
  const base = leadFeatures({ ...board, them: [foe] }, us);
  return [...base,
    Math.min(first / 400, 1.5), Math.min(other / 400, 1.5), Math.min(1.5, first / Math.max(other, 1)),
    Number(first > other * 1.25), Number(first < other * .85),
    best((_, p) => p > 0), best(id => pivots.includes(id)), best(id => hazards.includes(id)),
    best(id => removal.includes(id)), best(id => id === 'knockoff'), risk, sure, priority,
    ...[hazards, pivots, removal, boost, ['knockoff'], ['taunt', 'encore']].map(likely),
    ou.profiles[foe.id]?.lead ?? 1 / 6,
    has(...removal), has(...boost), has('reflect', 'lightscreen', 'auroraveil'),
    has('thunderwave', 'willowisp', 'glare', 'nuzzle', 'toxic', 'yawn'), has('trick', 'switcheroo'),
    has('recover', 'moonlight', 'slackoff', 'roost', 'synthesis', 'shoreup'),
    ...['airballoon', 'choicescarf', 'heavydutyboots', 'rockyhelmet', 'leftovers', 'boosterenergy']
      .map(id => Number(us.item === id)),
    ...['magicbounce', 'regenerator', 'sturdy', 'toxicdebris', 'goodasgold', 'poisonheal']
      .map(id => Number(us.ability === id)),
    ...['ghost', 'ground', 'steel', 'dark', 'flying'].flatMap(type =>
      [us, foe].map(mon => Number(mon.types.some(t => t.toLowerCase() === type)))),
  ];
}

interface Layer {
  weight: number[][];
  bias: number[];
}

interface Learned {
  format: string;
  architecture: string;
  revision: string;
  names: string[];
  layers: Layer[];
  checks: { own: string; other: string; x: number[]; expected: number }[];
}

function finite(row: number[], size: number) {
  return Array.isArray(row) && row.length === size && row.every(Number.isFinite);
}

// The same scalar network rates both sides of a paired change of leads.
// There is deliberately no input for the opponent's private moves or item.
export function readOpenings(file: string) {
  const data: Learned = JSON.parse(readFileSync(file, 'utf8'));
  assert(data.format === 'gen9ou' && data.architecture === 'ou-openings-v1' && data.revision === REVISION);
  const { names, layers, checks } = data;
  assert(names.length > 0 && names.length <= 1500 && names.every(id => /^[a-z0-9]+$/.test(id)));
  assert.equal(new Set(names).size, names.length);
  assert.equal(layers.length, 3);
  const h = layers[0].bias.length;
  assert(h > 0 && h <= 256);
  const dimensions = [64 + 2 * names.length, h, 16, 1];
  for (const [i, layer] of layers.entries()) {
    assert(finite(layer.bias, dimensions[i + 1]));
    assert.equal(layer.weight.length, dimensions[i + 1]);
    assert(layer.weight.every(row => finite(row, dimensions[i])));
  }
  const predict = (features: number[], us: string, foe: string) => {
    assert(finite(features, 64));
    let x = [...features, ...names.map(id => Number(us === id)), ...names.map(id => Number(foe === id))];
    for (const [i, layer] of layers.entries()) {
      const next = layer.weight.map((row, j) => {
        let z = layer.bias[j];
        for (let n = 0; n < x.length; n++) z += x[n] * row[n];
        return i === 2 ? z : Math.max(0, z);
      });
      x = next;
    }
    assert(Number.isFinite(x[0]));
    return x[0];
  };
  assert(checks.length >= 3);
  for (const { own, other, x, expected } of checks) {
    assert(Math.abs(predict(x, own, other) - expected) < 1e-5, 'Opening model disagrees with training inference');
  }
  return (board: Board, legal: readonly string[], weighted = true) => {
    assert(board.format === 'gen9ou' && board.turn === 0 && legal.length);
    if (board.them.length !== 6 || board.us.length !== 6 ||
        [...board.us, ...board.them].some(p => !names.includes(p.id))) {
      return selectLead(board, legal);
    }
    const prior = board.them.map(foe => weighted ? .06 + (ou.profiles[foe.id]?.lead ?? 1 / 6) : 1);
    const total = prior.reduce((a, b) => a + b);
    return legal.map(action => {
      assert(/^team [1-6]$/.test(action));
      const user = board.us[Number(action.slice(5)) - 1];
      let score = 0;
      for (const [i, foe] of board.them.entries()) {
        score += prior[i] * predict(openingFeatures(board, user, foe), user.id, foe.id);
      }
      return { action, score: score / total,
        reason: 'Lead with ' + user.species + ' after comparing all six possible opposing leads' };
    }).sort((a, b) => b.score - a.score);
  };
}
