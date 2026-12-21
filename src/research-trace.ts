// Offline diagnostics. This module is only imported by the replay audit.
// It never participates in selecting an action.
import assert from 'node:assert/strict';
import { toID } from '#showdown';
import type { Offer, Side } from './battle';
import type { Decision } from './competitor';
import { quantile } from './statistics';

type Strategy = {action: string; weight: number}[];
interface Search extends Decision {
  worlds?: number;
  depth?: number;
  terminal?: number;
  informationSets?: boolean;
  teraProbes?: {move: number; pairs: number; meanDelta: number}[];
  cfr?: {observed: number; cells: number; mixture: Strategy};
  endgame?: {gap: number; strategy: Strategy};
}

type RecordItem = {side: Side; decision: Search};
const divide = (v: number, n: number) => n ? Number((v/n).toFixed(6)) : null;
const describe = (x: number[]) => {
  const a = x.slice().sort((i,j) => i-j);
  return !a.length ? null : {p05: quantile(a,.05), median: quantile(a,.5), p95: quantile(a,.95)};
};
const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
const mixed = (strategy: Strategy) => {
  const weights = strategy.map(row => row.weight);
  assert(weights.every(w => w >= 0 && w <= 1 && Number.isFinite(w)));
  assert(Math.abs(weights.reduce((a,b)=>a+b,0) - 1) < 1e-4);
  return Math.max(...weights) < .95;
};

class PlayerTrace {
  decisions = 0;
  simulations: number[] = [];
  worlds: number[] = [];
  depth: number[] = [];
  terminal = 0;
  paths = 0;
  shared = 0;
  probePositions = 0;
  probes = 0;
  probeSelected = 0;
  probeDelta = 0;
  cfr = 0;
  cfrMixed = 0;
  cells = 0;
  measured = 0;
  endgame = 0;
  endgameMixed = 0;
  gaps: number[] = [];
  simultaneous = 0;
  covered = 0;
  brier = 0;
  correct = 0;
  classes = [0,0,0];
  mass = [0,0,0];
  moves = 0;
  rankedMoves = 0;
  top1 = 0;
  top3 = 0;

  record(d: Search) {
    this.decisions++;
    if (!d.simulations) return;
    const {simulations, worlds = 0, depth = 0, terminal = 0} = d;
    assert(count(simulations) && count(worlds) && count(depth) && count(terminal));
    this.paths += simulations;
    this.terminal += terminal;
    this.simulations.push(simulations);
    this.worlds.push(worlds);
    this.depth.push(depth);
    this.shared += Number(d.informationSets === true);
    if (d.teraProbes?.length) {
      this.probePositions++;
      for (const row of d.teraProbes) {
        assert(count(row.pairs) && row.pairs > 0 && Number.isFinite(row.meanDelta));
        this.probes += row.pairs;
        if (d.action === 'move ' + row.move + ' terastallize') {
          this.probeSelected++;
          this.probeDelta += row.meanDelta;
        }
      }
    }
    if (d.cfr) {
      this.cfr++;
      this.cfrMixed += Number(mixed(d.cfr.mixture));
      this.cells += d.cfr.cells;
      this.measured += d.cfr.observed;
    }
    if (d.endgame) {
      this.endgame++;
      this.endgameMixed += Number(mixed(d.endgame.strategy));
      this.gaps.push(d.endgame.gap);
    }
  }

  response(d: Search, actual: string, move?: string) {
    this.simultaneous++;
    if (!d.replyVisits) return;
    const parts = [d.replyVisits.move, d.replyVisits.tera, d.replyVisits.switch];
    assert(parts.every(count));
    const n = parts.reduce((a,b)=>a+b,0);
    assert(n > 0);
    const target = actual.startsWith('switch ') ? 2 : actual.endsWith(' terastallize') ? 1 : 0;
    this.covered++;
    this.correct += Number(parts.indexOf(Math.max(...parts)) === target);
    this.classes[target]++;
    for (let i = 0; i < parts.length; i++) {
      this.mass[i] += parts[i]/n;
      this.brier += (parts[i]/n - Number(i === target)) ** 2;
    }
    if (target === 2) return;
    assert(move && toID(move));
    this.moves++;
    // Historical builds recorded only response categories. Absence of a
    // move ranking is missing data, not a prediction of the wrong move.
    if (!d.replyMoves?.length) return;
    const names = d.replyMoves.slice(0,3).map(x => toID(x.name));
    assert(names.every(Boolean));
    this.rankedMoves++;
    this.top1 += Number(names[0] === toID(move));
    this.top3 += Number(names.includes(toID(move)));
  }

  report() {
    return {
      decisions: this.decisions, searched: this.simulations.length,
      simulations: describe(this.simulations), worlds: describe(this.worlds),
      maximumDepth: describe(this.depth), terminalFraction: divide(this.terminal,this.paths),
      informationSetDecisions: this.shared,
      tera: {positions: this.probePositions, pairs: this.probes, selected: this.probeSelected,
        meanSimulatedGainWhenSelected: divide(this.probeDelta, this.probeSelected)},
      cfr: {decisions:this.cfr, mixed:this.cfrMixed, observedFraction: divide(this.measured,this.cells)},
      endgame: {decisions:this.endgame, mixed:this.endgameMixed, gap:describe(this.gaps)},
      replies: {simultaneous: this.simultaneous, covered:this.covered, actual:this.classes,
        meanSearchMass:this.mass.map(x=>divide(x,this.covered)), brier:divide(this.brier,this.covered),
        correct:this.correct, moves:this.moves, rankedMoves:this.rankedMoves,
        top1:this.rankedMoves?this.top1:null, top3:this.rankedMoves?this.top3:null},
    };
  }
}

export class PlanningTrace {
  players = [new PlayerTrace(),new PlayerTrace()];
  excluded = 0;
  decision(offers: readonly Offer[], recorded: RecordItem[], side: Side, correction: boolean) {
    assert.equal(offers.length, recorded.length);
    for (const [i,o] of offers.entries()) {
      assert.equal(recorded[i].side,o.side);
      this.players[Number(o.side !== side)].record(recorded[i].decision);
    }
    if (offers.length !== 2 || offers.some(o => !('active' in o.view.request))) return;
    // Requests corrected after the simultaneous choices can expose just one
    // player's retry. Do not assign a label to either player for these games.
    if (correction) {
      this.excluded++;
      return;
    }
    for (const i of [0,1]) {
      const rival = recorded[1-i].decision.action;
      const slot = Number(rival.split(' ')[1]) - 1;
      const request = offers[1-i].view.request;
      const move = rival.startsWith('move ') && 'active' in request ?
        request.active[0]?.moves[slot]?.move : undefined;
      this.players[Number(offers[i].side !== side)].response(recorded[i].decision, rival, move);
    }
  }

  report() {
    return {labels: ['ordinary move','move with Tera','switch'], excluded: this.excluded,
      playerA:this.players[0].report(), playerB:this.players[1].report()};
  }
}
