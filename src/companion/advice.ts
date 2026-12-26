import assert from 'node:assert/strict';
import { Dex } from '#showdown';
import type { Offer } from '../battle';
import type { Decision } from '../competitor';

// Show only aggregate counts for known move names. The native worker can
// also produce debugging data, which must stay out of both browser paths.
function searchDetails(answer: Decision, visits: NonNullable<Decision['replyVisits']>) {
  const { simulations, replyMoves } = answer;
  const moves = visits.move + visits.tera;
  if (!Number.isSafeInteger(simulations) || simulations !== moves + visits.switch ||
      !Array.isArray(replyMoves) || !replyMoves.length || replyMoves.length > 3) return;
  const names = new Set<string>();
  const rows = [];
  let remaining = moves;
  for (const entry of replyMoves) {
    if (!entry || typeof entry.name !== 'string' || entry.name.length > 64 ||
        !Number.isSafeInteger(entry.visits) || entry.visits <= 0 || entry.visits > remaining) return;
    const { name } = entry;
    if (names.has(name)) return;
    if (name !== 'Recharge') {
      const move = Dex.moves.get(name);
      if (!move.exists || move.name !== name) return;
    }
    names.add(name);
    remaining -= entry.visits;
    rows.push({ name, visits: entry.visits });
  }
  return { simulations, moves: rows };
}

// Count trials where at least one Pokémon fainted on a side before
// either player was asked for another choice. A trial may count for both.
type Alternative = NonNullable<Decision['alternatives']>[number];
function outcomes(rows: Alternative[], simulations: number | undefined) {
  if (!Number.isSafeInteger(simulations) || !simulations || simulations < 1) return;
  let left = simulations;
  const seen = new Set<string>();
  const counts = [];
  for (const { action, visits, ownFaints, foeFaints } of rows) {
    if (seen.has(action) || visits === undefined || ownFaints === undefined || foeFaints === undefined ||
        !Number.isSafeInteger(visits) || visits < 1 || visits > left ||
        !Number.isSafeInteger(ownFaints) || ownFaints < 0 || ownFaints > visits ||
        !Number.isSafeInteger(foeFaints) || foeFaints < 0 || foeFaints > visits) return;
    left -= visits;
    seen.add(action);
    counts.push({ visits, ownFaints, foeFaints });
  }
  return counts;
}

// Preserved by the local label spread, omitted by JSON serialization. This
// lets the website keep its existing comparison panel and per-turn trend.
export const modeledExplanation = Symbol('modeled explanation');

type Visible = Pick<Offer, 'legal'> & Partial<Pick<Offer, 'view'>>;
type Experimental = Decision & { reasoning?: unknown; plan?: unknown };

function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function fraction(x: unknown): x is number {
  return typeof x === 'number' && x >= 0 && x <= 1;
}
function positive(x: unknown): x is number {
  return typeof x === 'number' && Number.isSafeInteger(x) && x > 0;
}
function distribution(xs: unknown[]): xs is number[] {
  return xs.every(fraction) && Math.abs(xs.reduce((a, b) => a + b, 0) - 1) < 1e-8;
}
function percent(x: number) {
  if (x > 0 && x < .01) return '<1%';
  if (x < 1 && x > .99) return '>99%';
  return Math.round(100 * x) + '%';
}

// Neither sampled sets nor the worker's free text are evidence of what the
// user can see. Resolve names from the current seat's own request only.
function finisher(view: Offer['view'] | undefined, plan: unknown) {
  const name = fields(fields(fields(plan).us).primary).finisher;
  if (!view || typeof name !== 'string' || name.length > 48) return;
  const known = view.request.side.pokemon.some(p =>
    p.details.split(',')[0] === name && !p.condition.endsWith(' fnt'));
  if (!known) return;
  const species = Dex.species.get(name);
  if (species.exists && species.name === name) return species.name;
}

function alternativeLabel(view: Offer['view'] | undefined, action: string) {
  const q = view?.request;
  const slot = /^move ([1-4])( terastallize)?$/.exec(action);
  if (q && slot && 'active' in q) {
    const id = q.active[0]?.moves[Number(slot[1]) - 1]?.id;
    if (typeof id === 'string' && id.length <= 48) {
      const move = Dex.moves.get(id);
      if (move.exists && move.id === id) return (slot[2] ? 'Tera ' : '') + move.name;
    }
  }
  return action;
}

// The native --reasoning flags opt into a different ranking. A sampled
// action need not be the one with the largest expected value. Never turn
// visit counts or the solver's trust weight into forecast probabilities.
function experimentalReason(offer: Visible, answer: Experimental, rows: Alternative[],
    counts: ReturnType<typeof outcomes>) {
  const r = fields(answer.reasoning);
  const { actions, estimates, policy, observedCells, cells } = r;
  if (r.status !== 'estimated' || r.calibrated !== false || !counts || rows.length < 2 ||
      !Array.isArray(actions) || actions.length < 2 || actions.length > 14 ||
      actions.length !== offer.legal.length || new Set(actions).size !== actions.length ||
      !actions.every(a => typeof a === 'string' && /^(move [1-4]( terastallize)?|switch [1-6])$/.test(a)
        && offer.legal.includes(a)) ||
      !Array.isArray(estimates) || estimates.length !== actions.length || !estimates.every(fraction) ||
      !Array.isArray(policy) || policy.length !== actions.length || !distribution(policy) ||
      !positive(cells) || !positive(observedCells) || observedCells > cells ||
      !positive(answer.simulations) || observedCells > answer.simulations ||
      observedCells < actions.length || cells % actions.length !== 0 ||
      !rows.every(a => estimates[actions.indexOf(a.action)] === a.mean) ||
      rows[0].action !== answer.action || rows[0].mean !== answer.probability || policy[actions.indexOf(answer.action)] <= 0) return;
  const [pick, other] = rows;
  if (actions.some((a, i) => a !== pick.action && estimates[i] > other.mean)) return;
  const response = fields(r.response);
  const groups = [response.move, response.tera, response.switch, response.other];
  let replies = 'Reply mix unknown.';
  if (distribution(groups) && groups[3] < 1) {
    const [move, tera, swap, unknown] = groups.map(percent);
    replies = 'Replies ' + move + ' move, ' + tera + ' Tera, ' + swap + ' switch, ' + unknown + ' other/uncertain.';
  }
  const { visits, ownFaints } = counts[0];
  const end = finisher(offer.view, answer.plan);
  const mixed = policy.filter(p => p > 0).length > 1;
  const lines = [
    'Modeled score ' + percent(pick.mean) + ' (uncalibrated).',
    replies,
    mixed ? 'Mixed play hedges against counterreads.' : '',
    'Top alternative ' + alternativeLabel(offer.view, other.action) + ' at ' + percent(other.mean) + '.',
    'An ally fainted before the next choice in ' + ownFaints + '/' + visits + ' trials.',
    end ? 'Possible finisher ' + end + '.' : '',
    'Sampled ' + observedCells + '/' + cells + ' pairs.',
  ];
  // Include complete clauses only, within the selected-tab display budget.
  let text = '';
  for (const line of lines) {
    if (line && text.length + line.length < 300) text += (text ? ' ' : '') + line;
  }
  return text;
}

export function advice(offer: Visible, answer: Experimental, execute: boolean) {
  assert(offer.legal.includes(answer.action), 'Engine returned an unavailable action');
  // Never forward the worker's sampled rosters or arbitrary attachments.
  // The browser can see only estimates for available actions on this turn.
  const experimental = answer.reasoning !== undefined;
  const rows = (!execute || experimental) && Array.isArray(answer.alternatives) &&
    answer.alternatives[0]?.action === answer.action
    ? answer.alternatives.slice(0, 3).filter(entry => entry && offer.legal.includes(entry.action) &&
      Number.isFinite(entry.mean) && entry.mean >= 0 && entry.mean <= 1)
    : undefined;
  const counts = rows && outcomes(rows, answer.simulations);
  const summary = experimental && rows && experimentalReason(offer, answer, rows, counts);
  const invalid = experimental && !summary;
  const alternatives = !execute && !invalid ? rows?.map(({ action, mean }, i) =>
    ({ action, mean, ...(counts && { immediate: counts[i] }), ...(summary && i === 0 && { [modeledExplanation]: summary }) })) : undefined;
  const replies = !execute && alternatives && answer.replyVisits;
  let replyVisits: Decision['replyVisits'];
  if (replies) {
    const { move, tera, switch: changes } = replies;
    if ([move, tera, changes, move + tera + changes].every(n => Number.isSafeInteger(n) && n >= 0)
        && move + tera > 0) {
      replyVisits = { move, tera, switch: changes };
    }
  }
  const reason = invalid
    ? fields(answer.reasoning).status === 'insufficient shared action coverage'
      ? 'Too few shared trials to compare strategies. Using the standard search ranking.'
      : 'Experimental estimates unavailable for this choice.'
    : summary ? (execute ? 'Experimental search. Estimates are uncalibrated.' : summary)
      : answer.reason ?? 'Highest ranked available action';
  return { action: answer.action, reason,
    probability: invalid ? undefined : answer.probability,
    ...(alternatives?.[0]?.action === answer.action && alternatives.length > 1 &&
      { alternatives, ...(replyVisits && { replyVisits, details: searchDetails(answer, replyVisits) }) }) };
}
