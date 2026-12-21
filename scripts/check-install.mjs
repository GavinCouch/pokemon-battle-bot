import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync,
  rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

assert.equal(process.platform, 'darwin');
assert(process.argv[2], 'Pass the installer output directory and optionally an earlier ZIP.');
const out = resolve(process.argv[2]);
const scratch = mkdtempSync(join(tmpdir(), 'Install test with spaces '));
const home = join(scratch, 'Test user');
const apps = join(home, 'Applications');
const target = join(apps, 'Battle Studio.app');
const release = join(scratch, 'Release');
const installer = join(release, 'Install or Update.command');
const archive = 'Battle-Studio-' + process.arch + '.zip';
const packagePath = join(release, archive);
const env = { HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' };
function run(expected, success = false, args = ['--no-open']) {
  const result = spawnSync(installer, args, { env, cwd: scratch, encoding: 'utf8' });
  if (result.error) throw result.error;
  const log = result.stdout + result.stderr;
  assert.equal(result.status === 0, success, log);
  assert.match(log, expected);
  assert(!existsSync(join(apps, '.battle-studio-install')));
  if (existsSync(apps)) assert(!readdirSync(apps).some(name => name.startsWith('.battle-studio.')));
}
const backups = () => readdirSync(apps).filter(name => name.startsWith('Battle Studio Backup '));
const signature = dir => execFileSync('/usr/bin/codesign', ['--verify', '--strict', '--deep', dir]);
try {
  mkdirSync(home);
  mkdirSync(release);
  cpSync(join(out, 'Install or Update.command'), installer);
  assert(lstatSync(installer).mode & 0o100);
  run(/Expected no arguments/, false, ['--unknown']);
  run(/matching pair|beside/);
  writeFileSync(packagePath, 'Wrong archive');
  run(/differs/);
  assert(!existsSync(target));
  cpSync(join(out, archive), packagePath);
  const protectedPath = join(scratch, 'Unrelated folder');
  mkdirSync(protectedPath);
  symlinkSync(protectedPath, target);
  run(/unrecognized/);
  assert(lstatSync(target).isSymbolicLink());
  assert.deepEqual(readdirSync(protectedPath), []);
  unlinkSync(target);
  mkdirSync(target);
  writeFileSync(join(target, 'sentinel'), 'keep');
  run(/unrecognized/);
  assert.equal(readFileSync(join(target, 'sentinel'), 'utf8'), 'keep');
  renameSync(target, join(scratch, 'keep'));
  if (process.argv[3]) {
    execFileSync('/usr/bin/ditto', ['-x', '-k', resolve(process.argv[3]), apps]);
    signature(target);
    const before = readFileSync(join(target, 'Contents/_CodeSignature/CodeResources'));
    run(/Previous build saved/, true);
    assert.equal(backups().length, 1);
    const saved = join(apps, backups()[0], 'Battle Studio.app.previous');
    assert.deepEqual(readFileSync(join(saved, 'Contents/_CodeSignature/CodeResources')), before);
    const restore = join(scratch, 'Restored.app');
    renameSync(saved, restore);
    signature(restore);
    renameSync(target, join(scratch, 'Updated.app'));
  }
  run(/Installed at/, true);
  signature(target);
  const count = backups().length;
  run(/already installed/, true);
  assert.equal(backups().length, count);
  signature(target);
  assert.deepEqual(readdirSync(home), ['Applications']);
  console.log('Checked isolated installation, mismatch rejection, existing file protection, repeat installation' +
    (process.argv[3] ? ', update and rollback copy.' : '.'));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
