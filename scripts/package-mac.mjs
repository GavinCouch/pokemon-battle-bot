import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

process.chdir(join(import.meta.dirname, '..'));
assert.equal(process.platform, 'darwin', 'Build the app on macOS');
const { values } = parseArgs({ options: {
  out: { type: 'string', default: 'runs/mac-' + Date.now() },
  node: { type: 'string' },
  current: { type: 'boolean', default: false },
  search: { type: 'string' },
  hybrid: { type: 'string' },
} });
assert(!values.hybrid || values.search, 'Supply --search alongside --hybrid to include the fallback engine');
const checked = values.current ? await (await import('../dist/src/freshness.js')).current() : null;
const runtime = 'node-v24.24.0-darwin-' + process.arch;
const hashes = {
  arm64: 'a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14',
  x64: '584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272',
};
const hash = hashes[process.arch];
assert(hash);
const url = 'https://nodejs.org/dist/v24.24.0/' + runtime + '.tar.gz';
const archive = values.node ? readFileSync(values.node) :
  execFileSync('curl', ['-fsSL', '--retry', '3', url], { maxBuffer: 90 * 1024 * 1024 });
assert.equal(createHash('sha256').update(archive).digest('hex'), hash, 'Unverified Node runtime');
const out = resolve(values.out);
assert(!existsSync(out), 'Choose a new --out directory');
// Sync providers can add Finder metadata to an app while it is being
// signed. Sign and archive in a private temporary folder, then move the zip.
const staging = mkdtempSync(join(tmpdir(), 'battle-build-'));
process.on('exit', () => rmSync(staging, { recursive: true, force: true }));
const app = join(staging, 'Battle Studio.app');
const contents = join(app, 'Contents');
const bin = join(contents, 'MacOS');
const resources = join(contents, 'Resources');
const root = join(resources, 'runtime');
const node = join(bin, 'node');
const studio = join(bin, 'Studio');
const command = (exe, args) => execFileSync(exe, args, { stdio: 'inherit' });
mkdirSync(root, { recursive: true });
mkdirSync(bin);
execFileSync('tar', ['-xzf', '-', '-C', staging, runtime + '/bin/node', runtime + '/LICENSE'], { input: archive });
renameSync(join(staging, runtime, 'bin/node'), node);
renameSync(join(staging, runtime, 'LICENSE'), join(resources, 'Node-LICENSE'));
cpSync('mac/Info.plist', join(contents, 'Info.plist'));
cpSync('extension', join(resources, 'Extension'), { recursive: true });
const firefox = join(resources, 'Firefox');
cpSync('extension', firefox, { recursive: true });
const { firefoxId } = await import('../dist/src/companion/native.js');
const manifestPath = join(firefox, 'manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
delete manifest.key;
manifest.background = { scripts: ['showdown.js', 'records.js', 'site-worker.js', manifest.background.service_worker] };
manifest.browser_specific_settings = {
  gecko: { id: firefoxId, strict_min_version: '140.0', data_collection_permissions: { required: ['none'] } },
};
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
for (const src of ['package.json', 'dist/src', 'client', 'models/ou.json', 'models/champions-ou.json', 'models/gen1.json', '.showdown/dist', '.showdown/LICENSE',
  '.showdown/package.json', '.showdown/pin.json', 'node_modules/ts-chacha20', 'node_modules/ws']) {
  cpSync(src, join(root, src), { recursive: true, filter: f => !/\.map$|\.d\.ts$|\.DS_Store$/.test(f) });
}
if (checked) {
  // Bundle a dated verification receipt. The app itself never calls out.
  writeFileSync(join(root, '.showdown/verified.json'), JSON.stringify(checked) + '\n');
}
if (values.search) {
  mkdirSync(join(root, 'bin'));
  cpSync(values.search, join(root, 'bin/search'));
  for (const notice of ['LICENSE', 'THIRD_PARTY_NOTICES']) {
    cpSync('.pikapro/' + notice, join(resources, 'pikapro-' + notice));
  }
  command('codesign', ['--force', '--sign', '-', join(root, 'bin/search')]);
  if (values.hybrid) {
    cpSync(values.hybrid, join(root, 'bin/hybrid'));
    command('codesign', ['--force', '--sign', '-', join(root, 'bin/hybrid')]);
    mkdirSync(join(root, 'models/ou'), { recursive: true });
    cpSync('models/ou/policy.safetensors', join(root, 'models/ou/policy.safetensors'));
    mkdirSync(join(root, 'models/champions-ou'), { recursive: true });
    for (const name of ['policy', 'value']) {
      const file = 'models/champions-ou/' + name + '.safetensors';
      cpSync(file, join(root, file));
    }
    mkdirSync(join(root, 'models/random'), { recursive: true });
    for (const name of ['policy', 'value']) {
      const file = 'models/random/' + name + '.safetensors';
      cpSync(file, join(root, file));
    }
  }
}
command('xcrun', ['swiftc', '-O', '-swift-version', '5', '-parse-as-library',
  '-target', (process.arch === 'arm64' ? 'arm64' : 'x86_64') + '-apple-macos13.5',
  '-framework', 'AppKit', '-framework', 'SwiftUI', 'mac/Studio.swift', '-o', studio]);
command('plutil', ['-lint', join(contents, 'Info.plist')]);
command(node, ['-e', `
  const { engineFactory, bundledEngine, verifyEngine } = require(process.argv[1]);
  const bundle = bundledEngine();
  if (['hybrid', 'ou', 'championsOu'].some(key => Boolean(bundle?.[key]) !== (process.argv[2] === 'hybrid'))) {
    throw Error('Invalid packaged model');
  }
  (async () => {
    for (const format of ['gen9randombattle', 'gen9ou', 'gen9championsou']) {
      if (bundle?.hybrid) await verifyEngine(engineFactory({ search: bundle.search }), format);
      await verifyEngine(engineFactory(bundle), format);
    }
  })().catch(e => { console.error(e); process.exitCode = 1; });
`, join(root, 'dist/src/companion/engine.js'), values.hybrid ? 'hybrid' : 'standard']);
command('codesign', ['--force', '--sign', '-', app]);
command('codesign', ['--verify', '--deep', '--strict', app]);
mkdirSync(out, { recursive: true });
const zip = join(out, 'Battle-Studio-' + process.arch + '.zip');
command('ditto', ['-c', '-k', '--keepParent', app, zip]);
const sha = createHash('sha256').update(readFileSync(zip)).digest('hex');
writeFileSync(zip + '.sha256', sha + '  Battle-Studio-' + process.arch + '.zip\n');
const installer = readFileSync('mac/install.command.in', 'utf8')
  .replace('@ARCH@', process.arch).replace('@SHA256@', sha);
const target = join(out, 'Install or Update.command');
writeFileSync(target, installer, { mode: 0o755 });
command('/bin/zsh', ['-fn', target]);
console.log('Packaged', zip, sha, target);
