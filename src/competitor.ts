import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { nativeCommand } from './models';
import { createInterface } from 'node:readline';
import { PRNG } from '#showdown';
import type { Offer, Side } from './battle';
import { FORMAT, REVISION } from './data';
import { chooseAction } from './players';
import { inference } from './tactics/inference';
import { tactical } from './tactics/rank';

export interface Settings {
  name: string;
  budgetMs: number;
  command?: string[];
}

export interface Game {
  format: string;
  side: Side;
  seed: PRNGSeed; // A private, independent stream for this player only.
}

export interface Decision {
  action: string;
  reason?: string;
  fallback?: boolean;
  probability?: number;
  nodes?: number;
  simulations?: number;
  replyMoves?: { name: string; visits: number }[];
  replyVisits?: { move: number; tera: number; switch: number };
  alternatives?: { action: string; mean: number; visits?: number; ownFaints?: number; foeFaints?: number }[];
}

export interface Competitor {
  start(game: Game): Promise<void> | void;
  decide(offer: Offer): Promise<Decision> | Decision;
  stop(): void;
}

interface Pending {
  resolve: (message: any) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

// One process per player and worker. Commands come only from explicit local
// configuration. Replay labels, teams and protocol events are never executed.
export function pipePlayer(command: string[], budgetMs: number): Competitor {
  assert(Array.isArray(command) && command.length && command.every(s => typeof s === 'string'),
    'A worker command must be a JSON array of strings');
  const child = spawn(command[0], command.slice(1), { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  let pending: Pending | undefined;
  let failure: Error | undefined;
  let id = 0;

  function fail(error: Error) {
    failure ??= error;
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(failure);
      pending = undefined;
    }
    if (child.exitCode === null) child.kill();
  }
  child.on('error', fail);
  child.stdin.on('error', fail);
  child.once('exit', (code, signal) => fail(Error('Player exited with ' + (signal ?? code))));
  lines.on('line', line => {
    try {
      const response = JSON.parse(line);
      assert(pending && response.id === id, 'Unexpected or stale player response');
      if (response.error) throw Error(String(response.error));
      clearTimeout(pending.timer);
      pending.resolve(response);
      pending = undefined;
    } catch (error) {
      fail(error as Error);
    }
  });
  function call(data: object, timeout: number): Promise<any> {
    if (failure) return Promise.reject(failure);
    assert(!pending, 'Player already thinking');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => fail(Error('Offline player stalled')), timeout);
      pending = { resolve, reject, timer };
      child.stdin.write(JSON.stringify({ id: ++id, ...data }) + '\n');
    });
  }
  return {
    async start(game) {
      const result = await call({ op: 'start', ...game, revision: REVISION, budgetMs }, 120_000);
      assert.equal(result.ready, true, 'Player did not confirm readiness');
    },
    async decide({ view, legal }) {
      const result = await call({ op: 'decide', ...view, legal, budgetMs }, 15_000 + budgetMs * 2);
      assert(typeof result.action === 'string' && legal.includes(result.action),
        'Player returned an invalid choice ' + JSON.stringify(result.action));
      return result;
    },
    stop() {
      child.stdin.end();
      fail(Error('Player stopped'));
      lines.close();
    },
  };
}

export function competitor({ name, command, budgetMs }: Settings): Competitor {
  if (name === 'search' || name === 'policy' || name === 'hybrid' || (name === 'search-reference' && command)) {
    let engine: Competitor | undefined;
    let format: string;
    return {
      start(game) {
        assert(game.format === FORMAT || game.format === 'gen9ou' || game.format === 'gen9championsou',
          'Unsupported search format ' + game.format);
        if (!engine || game.format !== format) {
          engine?.stop();
          format = game.format;
          const binary = name === 'search-reference' ? 'search' : name;
          engine = pipePlayer(command ?? nativeCommand(binary, format), budgetMs);
        }
        return engine.start(game);
      },
      decide(offer) {
        assert(engine, 'Start the native player before choosing');
        // A preview asks for a permutation, outside the 14 battle choices.
        // The first regular request carries the entire public preview log.
        if (offer.view.request.teamPreview) return tactical(offer, format);
        return engine.decide(offer);
      },
      stop() { engine?.stop(); engine = undefined; },
    };
  }
  if (command) return pipePlayer(command, budgetMs);
  if (name === 'inference') {
    return { start(game) { assert.equal(game.format, FORMAT, 'Unsupported inference format'); }, decide: inference, stop() {} };
  }
  if (name === 'tactical') {
    let format: string;
    return {
      start(game) { format = game.format; },
      decide(offer) { return tactical(offer, format); },
      stop() {},
    };
  }
  assert(name === 'random' || name === 'damage', 'Unknown player ' + name);
  const policy = name;
  let format: string;
  let rng: PRNG;
  return {
    start(game) { rng = new PRNG(game.seed); format = game.format; },
    decide({ view }) { return { action: chooseAction(policy, view, rng, format) }; },
    stop() {},
  };
}
