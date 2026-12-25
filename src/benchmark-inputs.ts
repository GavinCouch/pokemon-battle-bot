import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import type { Settings } from './competitor';
import { nativeCommand } from './models';

// Hash direct inputs without persisting local paths or command text. This
// covers native players and explicit model paths. A wrapper's transitive
// runtime dependencies still need an independent environment manifest.
function digest(path: string) {
  const hash = createHash('sha256');
  const block = Buffer.allocUnsafe(256 * 1024);
  const fd = openSync(path, 'r');
  try {
    for (;;) {
      const n = readSync(fd, block, 0, block.length, null);
      if (!n) return hash.digest('hex');
      hash.update(block.subarray(0, n));
    }
  } finally { closeSync(fd); }
}

export function benchmarkInputs(format: string, a: Settings, b: Settings) {
  function isFile(path: string) {
    try { return statSync(path, { throwIfNoEntry: false })?.isFile(); }
    catch (e) {
      // Worker commands may contain sizeable inline code or JSON arguments.
      if (['ENAMETOOLONG', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')) return false;
      throw e;
    }
  }
  function identify({ name, command }: Settings) {
    if (!command && (name === 'search' || name === 'policy' || name === 'hybrid')) {
      command = nativeCommand(name, format);
    }
    if (!command) return { name };
    assert(Array.isArray(command) && command.length && command.every(s => typeof s === 'string'));
    const files = command.flatMap((arg, index) => {
      if (!arg || arg.startsWith('-') || arg.includes('\0') ||
          (index && ['-e', '-c', '--eval'].includes(command[index - 1]))) return [];
      let path = arg;
      if (!index && !arg.includes('/') && !arg.includes('\\')) {
        path = (process.env.PATH ?? '').split(delimiter).map(dir => join(dir, arg)).find(isFile) ?? arg;
      }
      return isFile(path) ? [{ index, sha256: digest(path) }] : [];
    });
    return { name, files, commandSHA256: createHash('sha256').update(JSON.stringify(command)).digest('hex') };
  }
  // Include the compiled referee and common preview policy too.
  const core = ['benchmark', 'battle', 'competitor', 'formats', 'players', 'tactics/lead', 'tactics/rank'];
  const referee = createHash('sha256');
  for (const id of core) referee.update(readFileSync(require.resolve('./' + id)));
  return { referee: referee.digest('hex'), a: identify(a), b: identify(b) };
}
