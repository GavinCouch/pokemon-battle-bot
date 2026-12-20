import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { match, stream, type Offer, type Side } from '../battle';
import { competitor, type Competitor, type Decision, type Settings } from '../competitor';
import { FORMATS, rules } from '../formats';
import { hybridCommand } from '../models';
import { checkData, FORMAT } from '../data';

export const root = dirname(findPackageJSON('./', __filename)!);
export const formats = FORMATS.map(rules);
export const presets = ['eco', 'balanced', 'maximum'] as const;
export type Strength = typeof presets[number];

export function limits(level: Strength, cores = availableParallelism()) {
  const threads = Math.min(64, Math.max(1, cores - 2));
  switch (level) {
  case 'eco': return { threads: 1, worlds: 8, budgetMs: 120 };
  case 'balanced': return { threads: Math.min(threads, 4), worlds: 20, budgetMs: 750 };
  case 'maximum': return { threads, worlds: 4 * threads, budgetMs: 3000 };
  }
}

export interface Policy {
  ready?: Promise<void>;
  decide(offer: Offer): Promise<Decision>;
  stop(): void;
}

export type Factory = (format: string, side: Side, seed: PRNGSeed, strength: Strength) => Policy;

export interface Bundle {
  search: string;
  hybrid?: string[];
  title: string;
}

// Never apply Random Battle weights to OU or either Champions ruleset.
export function settingsFor(bundle: Bundle | undefined, format: string, strength: Strength): Settings {
  const { threads, worlds, budgetMs } = limits(strength);
  if (!bundle || (format !== FORMAT && format !== 'gen9ou')) return { name: 'tactical', budgetMs };
  const hybrid = format === FORMAT ? bundle.hybrid : undefined;
  const command = [...(hybrid ?? [bundle.search]), '--threads', String(threads), '--worlds', String(worlds)];
  return { name: hybrid ? 'hybrid' : 'search', command, budgetMs };
}

// Keep one engine per active seat. A reusable child sees exactly the same
// independent random stream and private observations as the benchmark driver.
export function engineFactory(bundle?: Bundle): Factory {
  return (format, side, seed, strength) => {
    const player: Competitor = competitor(settingsFor(bundle, format, strength));
    const ready = Promise.resolve(player.start({ format, side, seed }));
    return {
      ready,
      async decide(offer) {
        assert.equal(offer.side, side);
        await ready;
        const answer = await player.decide(offer);
        assert(offer.legal.includes(answer.action), 'The engine chose an unavailable action');
        return answer;
      },
      stop() { player.stop(); },
    };
  };
}

export function bundledEngine(dir = root): Bundle | undefined {
  const search = join(dir, 'bin/search');
  if (!existsSync(search)) return;
  const binary = join(dir, 'bin/hybrid');
  if (!existsSync(binary)) return { search, title: 'Search' };
  try {
    const hybrid = hybridCommand(binary, join(dir, 'models/random'));
    return { search, hybrid, title: 'Guided search' };
  } catch {
    // A benchmark with a named policy fails explicitly. A local room can
    // safely use the separately bundled search engine on the same rules.
    return { search, title: 'Search · model unavailable' };
  }
}

export async function verifyEngine(factory: Factory) {
  checkData();
  const game = match(20, { p1: 'check', p2: 'check' });
  const engine = factory(FORMAT, 'p1', stream(20, 'p1-bot'), 'eco');
  try {
    const first = game.next();
    assert(!first.done);
    const offer = first.value[0];
    const response = await engine.decide(offer);
    assert(!response.fallback && offer.legal.includes(response.action), 'Engine did not pass its opening test');
  } finally {
    game.return(undefined as never);
    engine.stop();
  }
}
