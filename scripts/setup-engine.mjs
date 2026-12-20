// Optional native accelerator for hypothetical positions and training.
// The Showdown match runner never depends on this engine for a result.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const rev = 'bd86e0728a719207e564e6a3e05baf08c35d5f27';
const checksum = '4ca75d57cf3c7cfb2d767bf0bde76ad382bbbcd3ff50d1d1973d4c82695dba9f';
const helper = readFileSync('engine/restore.rs', 'utf8');
const queue = readFileSync('engine/queue.rs', 'utf8');
const sha256 = data => createHash('sha256').update(data).digest('hex');
const stamp = rev + ':' + sha256(helper + queue);
if (existsSync('.pikapro/version') && readFileSync('.pikapro/version', 'utf8') === stamp) process.exit(0);
const temp = '.pikapro-' + process.pid;
mkdirSync(temp);
try {
  const url = 'https://codeload.github.com/spedr/pikapro-engine/tar.gz/' + rev;
  const archive = process.argv[2] ? readFileSync(process.argv[2]) :
    execFileSync('curl', ['-fsSL', '--retry', '3', url], { maxBuffer: 40 * 1024 * 1024 });
  if (sha256(archive) !== checksum) throw Error('Unexpected pikapro archive');
  execFileSync('tar', ['-xzf', '-', '-C', temp, '--strip-components=1'], { input: archive });
  appendFileSync(temp + '/crates/pikapro/src/battle.rs', '\n' + helper);
  appendFileSync(temp + '/crates/pikapro/src/resolve/mod.rs', '\n' + queue);
  writeFileSync(temp + '/version', stamp);
  if (existsSync('.pikapro') && !existsSync('.pikapro/version')) throw Error('Unrecognized .pikapro directory');
  rmSync('.pikapro', { recursive: true, force: true });
  renameSync(temp, '.pikapro');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
