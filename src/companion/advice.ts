import assert from 'node:assert/strict';
import type { Offer } from '../battle';
import type { Decision } from '../competitor';

export function advice(offer: Pick<Offer, 'legal'>, answer: Decision, execute: boolean) {
  assert(offer.legal.includes(answer.action), 'Engine returned an unavailable action');
  // Never forward the worker's sampled rosters or arbitrary attachments.
  // The browser can see only estimates for available actions on this turn.
  const alternatives = !execute && answer.alternatives?.[0]?.action === answer.action
    ? answer.alternatives.slice(0, 3).filter(entry => offer.legal.includes(entry.action) &&
      Number.isFinite(entry.mean) && entry.mean >= 0 && entry.mean <= 1)
      .map(({ action, mean }) => ({ action, mean }))
    : undefined;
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
      { alternatives, ...(replyVisits && { replyVisits }) }) };
}
