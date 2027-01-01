import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { match, stream, type Offer, type Side } from '../battle';
import { competitor, type Competitor, type Decision, type Settings } from '../competitor';
import { FORMATS, rules } from '../formats';
import { championsOuCommand, hybridCommand, ouCommand } from '../models';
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
  ou?: string[];
  championsOu?: string[];
  title: string;
}

// Each supported ruleset has its own separately verified model command.
export function settingsFor(bundle: Bundle | undefined, format: string, strength: Strength): Settings {
  const { threads, worlds, budgetMs } = limits(strength);
  if (!bundle || (format !== FORMAT && format !== 'gen9ou' && format !== 'gen9championsou')) {
    return { name: 'tactical', budgetMs };
  }
  const hybrid = format === FORMAT ? bundle.hybrid : format === 'gen9ou' ? bundle.ou : bundle.championsOu;
  const command = [...(hybrid ?? [bundle.search]), '--threads', String(threads), '--worlds', String(worlds)];
  return { name: hybrid ? 'hybrid' : 'search', command, budgetMs };
}

export function engineMode(bundle: Bundle | undefined, format: string) {
  const { name } = settingsFor(bundle, format, 'balanced');
  return name === 'hybrid' ? 'Guided search' : name === 'search' ? 'Search' : 'Tactical';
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

function findBinary(dir: string, name: string, platform: NodeJS.Platform) {
  if (platform === 'win32') {
    const exe = join(dir, 'bin', name + '.exe');
    if (existsSync(exe)) return exe;
  }
  const plain = join(dir, 'bin', name);
  return existsSync(plain) ? plain : undefined;
}

export function bundledEngine(dir = root, platform = process.platform): Bundle | undefined {
  const search = findBinary(dir, 'search', platform);
  if (!search) return;
  const binary = findBinary(dir, 'hybrid', platform);
  if (!binary) return { search, title: 'Search' };
  // A missing, stale or damaged actor only affects that format. An
  // explicitly requested model still fails loudly in the benchmark.
  const bundle: Bundle = { search, title: 'Search · model unavailable' };
  try {
    bundle.hybrid = hybridCommand(binary, join(dir, 'models/random'));
    bundle.title = 'Guided search';
  } catch { /* Use the separate native search binary. */ }
  try {
    bundle.ou = ouCommand(binary, join(dir, 'models'));
  } catch { /* OU also has an independent non-neural path. */ }
  try {
    bundle.championsOu = championsOuCommand(binary, join(dir, 'models'));
  } catch { /* Champions OU also has an independent non-neural path. */ }
  return bundle;
}

export async function verifyEngine(factory: Factory, format: string = FORMAT) {
  checkData();
  const game = match(20, { p1: 'check', p2: 'check' }, format);
  const engine = factory(format, 'p1', stream(20, 'p1-bot'), 'eco');
  try {
    let step = game.next();
    assert(!step.done);
    if (step.value[0].view.request.teamPreview) {
      const first = step.value[0];
      const lead = await engine.decide(first);
      assert(!lead.fallback && first.legal.includes(lead.action), 'Engine could not select a lead');
      step = game.next(step.value.map(o => o.side === 'p1' ? lead.action : o.legal[0]));
      assert(!step.done);
    }
    const offer = step.value.find(o => o.side === 'p1');
    assert(offer && !offer.view.request.teamPreview);
    const response = await engine.decide(offer);
    assert(!response.fallback && offer.legal.includes(response.action), 'Engine did not pass its opening test');
  } finally {
    game.return(undefined as never);
    engine.stop();
  }
}
