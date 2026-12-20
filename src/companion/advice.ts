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

export function advice(offer: Pick<Offer, 'legal'>, answer: Decision, execute: boolean) {
  assert(offer.legal.includes(answer.action), 'Engine returned an unavailable action');
  // Never forward the worker's sampled rosters or arbitrary attachments.
  // The browser can see only estimates for available actions on this turn.
  const rows = !execute && answer.alternatives?.[0]?.action === answer.action
    ? answer.alternatives.slice(0, 3).filter(entry => offer.legal.includes(entry.action) &&
      Number.isFinite(entry.mean) && entry.mean >= 0 && entry.mean <= 1)
    : undefined;
  const counts = rows && outcomes(rows, answer.simulations);
  const alternatives = rows?.map(({ action, mean }, i) =>
    ({ action, mean, ...(counts && { immediate: counts[i] }) }));
  const replies = !execute && alternatives && answer.replyVisits;
  let replyVisits: Decision['replyVisits'];
  if (replies) {
    const { move, tera, switch: changes } = replies;
    if ([move, tera, changes, move + tera + changes].every(n => Number.isSafeInteger(n) && n >= 0)
        && move + tera > 0) {
      replyVisits = { move, tera, switch: changes };
    }
  }
  return { action: answer.action, reason: answer.reason ?? 'Highest ranked available action',
    probability: answer.probability,
    ...(alternatives?.[0]?.action === answer.action && alternatives.length > 1 &&
      { alternatives, ...(replyVisits && { replyVisits, details: searchDetails(answer, replyVisits) }) }) };
}
