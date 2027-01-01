import { hit, speed } from './damage';
import { probableMoves, speciesProfile, type Board, type Mon } from './view';

const weights = [
  .45, .28, .16, .19, .18, .17, .12, -.20, .10, .44, -.34, .17, .32, .19, -.26, -.11,
];

// No opposing set is available during team preview. Estimate how each candidate
// handles the six public species, weighting likely leads more heavily.
export function leadFeatures(board: Board, us: Mon): number[] {
  const has = (...ids: string[]) => Number(ids.some(id => us.moves.includes(id)));
  const base = [
    speciesProfile(board.format, us.id)?.lead ?? 1 / 6,
    has('stealthrock', 'stickyweb', 'spikes', 'ceaselessedge', 'stoneaxe', 'toxicspikes'),
    has('uturn', 'flipturn', 'voltswitch', 'partingshot', 'chillyreception', 'teleport'),
    Number(us.item === 'focussash'), has('taunt', 'encore'), has('knockoff'),
    Number(['intimidate', 'drizzle', 'drought', 'snowwarning', 'sandstream'].includes(us.ability)),
    Number(['supremeoverlord', 'multiscale'].includes(us.ability)),
    Number(us.item.startsWith('choice')),
  ];
  let sum = 0, outgoing = 0, incoming = 0, fast = 0, beforeKO = 0, floor = 1, risk = 0, peak = 0;
  for (const foe of board.them) {
    const prior = probableMoves(board, foe);
    const weight = .06 + (speciesProfile(board.format, foe.id)?.lead ?? 1 / 6);
    const first = speed(board, us, true) >= speed(board, foe, false);
    let best = 0, harm = 0;
    for (const id of us.moves) {
      const move = hit(board, us, foe, id, true);
      best = Math.max(best, move.accuracy * Math.min(1, move.damage) + .18 * move.ko);
    }
    for (const [id, chance] of prior) {
      const move = hit(board, foe, us, id, false);
      harm = Math.max(harm, Math.sqrt(chance) * move.accuracy * Math.min(1, move.damage));
    }
    sum += weight;
    outgoing += weight * best;
    incoming += weight * harm;
    fast += weight * Number(first);
    beforeKO += weight * Number(first && best >= .95);
    risk += weight * Number(!first && harm > .67);
    floor = Math.min(floor, best - harm);
    peak = Math.max(peak, harm);
  }
  sum ||= 1;
  return [...base, outgoing / sum, incoming / sum, fast / sum, beforeKO / sum, floor, risk / sum, peak];
}

export function selectLead(board: Board, legal: readonly string[]) {
  return legal.map(action => {
    const user = board.us[Number(action.split(' ')[1]) - 1];
    const x = leadFeatures(board, user);
    const score = weights.reduce((sum, w, i) => sum + w * x[i], 0);
    return { action, score, reason: 'Lead with ' + user.species + ' against the previewed team' };
  }).sort((a, b) => b.score - a.score);
}
