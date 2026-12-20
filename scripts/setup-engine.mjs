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
// Showdown's clearVolatile drops Illusion on exit. The accelerator also
// calls its reset on entry, where a fresh disguise must be left alone.
const exit = '        mon.clear_volatile_state();\n        // Off the field,';
const reset = exit.replace('\n', '\n        mon.illusion = None;\n');
// Both Zoroark forms always have a gender in a real reveal. An inferred
// identity may have no gender yet. Let its later reveal reuse the same row.
const known = '        m.gender_known = true;';
const provisional = '        m.gender_known = d.gender != Gender::Genderless || ' +
  '!matches!(d.species, species::ZOROARK | species::ZOROARK_HISUI);';
const stamp = rev + ':' + sha256(helper + queue + reset + provisional);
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
  const resolution = temp + '/crates/pikapro/src/resolve/mod.rs';
  const source = readFileSync(resolution, 'utf8');
  if (source.split(exit).length !== 2) throw Error('Expected exactly one switch-out reset');
  writeFileSync(resolution, source.replace(exit, reset) + '\n' + queue);
  const parser = temp + '/crates/pikapro-protocol/src/channel/mod.rs';
  const channel = readFileSync(parser, 'utf8');
  if (channel.split(known).length !== 2) throw Error('Expected exactly one gender update');
  writeFileSync(parser, channel.replace(known, provisional));
  writeFileSync(temp + '/version', stamp);
  if (existsSync('.pikapro') && !existsSync('.pikapro/version')) throw Error('Unrecognized .pikapro directory');
  rmSync('.pikapro', { recursive: true, force: true });
  renameSync(temp, '.pikapro');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
