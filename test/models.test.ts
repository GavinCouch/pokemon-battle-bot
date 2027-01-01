import assert from 'node:assert/strict';
import test from 'node:test';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { FORMATS } from '../src/formats';
import { bundledEngine, limits, settingsFor, engineMode } from '../src/companion/engine';
import {
  championsOuBaselineCommand, championsOuCommand, checkpoint, guidedChampionsOUCommand,
  guidedOUCommand, hybridCommand, nativeCommand, ouBaselineCommand, ouCommand,
} from '../src/models';

test('bind automatic model selection to the evaluated bytes and current rules', () => {
  const command = nativeCommand('hybrid');
  assert.deepEqual(command, hybridCommand(command[0]));
  assert.deepEqual(command.slice(1), ['--policy', checkpoint('policy'), '--value', checkpoint('value'),
    '--stratified', '--illusion', '--reply-weight', '0.72', '--focus-replies']);
  assert.equal(nativeCommand('policy')[1], checkpoint('standalone'));
  assert.notEqual(nativeCommand('policy')[1], checkpoint('policy'));
  assert.equal(nativeCommand('search').length, 1);
});

test('a missing or changed model leaves the app on search and fails explicit model selection', t => {
  const root = mkdtempSync(join(tmpdir(), 'studio-models-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'models/random');
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(root, 'bin'));
  const search = join(root, 'bin/search');
  assert.equal(bundledEngine(root), undefined);
  writeFileSync(search, '');
  assert.equal(bundledEngine(root)?.title, 'Search');
  const hybrid = join(root, 'bin/hybrid');
  writeFileSync(hybrid, '');
  const fallback = { search, title: 'Search · model unavailable' };
  assert.deepEqual(bundledEngine(root), fallback);
  for (const name of ['policy', 'value'] as const) {
    copyFileSync(checkpoint(name), join(dir, name + '.safetensors'));
  }
  assert.deepEqual(bundledEngine(root)?.hybrid, hybridCommand(hybrid, dir));
  const file = checkpoint('value', dir);
  const bytes = readFileSync(file);
  bytes[bytes.length - 1] ^= 1;
  writeFileSync(file, bytes);
  assert.throws(() => hybridCommand(hybrid, dir), /Unverified value/);
  assert.deepEqual(bundledEngine(root), fallback);
  writeFileSync(file, '');
  assert.throws(() => checkpoint('value', dir), /Unexpected value size/);
  assert.deepEqual(bundledEngine(root), fallback);
});

test('the maximum preset uses available CPU cores for independent searches', () => {
  assert.deepEqual(limits('maximum', 32), { threads: 30, worlds: 120, budgetMs: 3000 });
  assert.equal(limits('maximum', 28).threads, 26);
  assert.equal(limits('maximum', 1).threads, 1);
  assert.equal(limits('maximum', 128).threads, 64);
});

test('Mac settings select a verified engine for every format and budget', () => {
  const bundle = { search: '/search', hybrid: ['/guided', '--policy', 'weights'], title: 'Guided search' };
  for (const format of FORMATS) {
    for (const preset of ['eco', 'balanced', 'maximum'] as const) {
      const { threads, worlds, budgetMs } = limits(preset);
      const flags = ['--threads', String(threads), '--worlds', String(worlds)];
      const tactics = { name: 'tactical', budgetMs };
      const ordinary = { name: 'search', command: [bundle.search, ...flags], budgetMs };
      const guided = { name: 'hybrid', command: [...bundle.hybrid, ...flags], budgetMs };
      const native = format === 'gen9randombattle' || format === 'gen9ou' || format === 'gen9championsou';
      assert.deepEqual(settingsFor(bundle, format, preset),
        format === 'gen9randombattle' ? guided : native ? ordinary : tactics);
      assert.deepEqual(settingsFor({ ...bundle, hybrid: undefined }, format, preset), native ? ordinary : tactics);
      assert.deepEqual(settingsFor(undefined, format, preset), tactics);
    }
  }
});

test('OU hybrid defaults to the evaluated guided pair of flags and preserves its frozen control', () => {
  const control = ouBaselineCommand();
  assert.deepEqual(control.slice(1), ['--ou-transfer', '--ou-policy', checkpoint('ouPolicy'),
    '--value', checkpoint('value'), '--stratified', '--reply-weight', '0.72']);
  const command = nativeCommand('hybrid', 'gen9ou');
  assert.deepEqual(command, ouCommand(command[0]));
  assert.deepEqual(command, guidedOUCommand());
  assert.deepEqual(command, [...control, '--ou-guided', '--ou-beliefs']);
  assert.deepEqual(nativeCommand('hybrid', 'gen9ou', 'win32'),
    guidedOUCommand(join(dirname(command[0]), 'hybrid.exe')));
  assert.equal(nativeCommand('search', 'gen9ou').length, 1);
  assert.deepEqual(nativeCommand('policy', 'gen9ou').slice(1), [checkpoint('ouPolicy'), '--ou']);
  assert.throws(() => nativeCommand('hybrid', 'gen9doublesou'), /Unsupported native/);
  const bundle = { search: '/base', title: 'Guided search', hybrid: ['random'], ou: command };
  for (const level of ['eco', 'balanced', 'maximum'] as const) {
    assert.deepEqual(settingsFor(bundle, 'gen9ou', level).command?.slice(0, -4), command);
    assert.equal(settingsFor(bundle, 'gen9randombattle', level).command?.[0], 'random');
    assert.equal(settingsFor(bundle, 'gen9doublesou', level).name, 'tactical');
  }
});

test('an actor failure disables guidance only in the affected format', t => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-ou-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const path of ['bin', 'models/random', 'models/ou']) mkdirSync(join(dir, path), { recursive: true });
  for (const name of ['hybrid', 'search']) writeFileSync(join(dir, 'bin', name), '');
  const random = join(dir, 'models/random/policy.safetensors');
  const ou = join(dir, 'models/ou/policy.safetensors');
  const value = join(dir, 'models/random/value.safetensors');
  copyFileSync(checkpoint('value'), value);
  copyFileSync(checkpoint('policy'), random);
  copyFileSync(checkpoint('ouPolicy'), ou);
  const engines = () => {
    const bundle = bundledEngine(dir);
    return ['gen9ou', 'gen9randombattle', 'gen9championsrandombattle'].map(f => engineMode(bundle, f));
  };
  assert.deepEqual(engines(), ['Guided search', 'Guided search', 'Tactical']);
  const packaged = bundledEngine(dir);
  const candidate = guidedOUCommand(join(dir, 'bin/hybrid'), join(dir, 'models'));
  assert.deepEqual(packaged?.ou, candidate);
  for (const preset of ['eco', 'balanced', 'maximum'] as const) {
    const { threads, worlds, budgetMs } = limits(preset);
    assert.deepEqual(settingsFor(packaged, 'gen9ou', preset), {
      name: 'hybrid', budgetMs, command: [...candidate, '--threads', String(threads), '--worlds', String(worlds)],
    });
  }
  const broken = readFileSync(ou);
  broken[broken.length - 1] ^= 1;
  writeFileSync(ou, broken);
  assert.throws(() => ouCommand('binary', join(dir, 'models')), /Unverified ouPolicy/);
  assert.deepEqual(engines(), ['Search', 'Guided search', 'Tactical']);
  copyFileSync(checkpoint('ouPolicy'), ou);
  copyFileSync(ou, random);
  assert.deepEqual(engines(), ['Guided search', 'Search', 'Tactical']);
  writeFileSync(value, '');
  assert.deepEqual(engines(), ['Search', 'Search', 'Tactical']);
});

test('Windows prefers .exe for native tools and keeps the portable fallback', t => {
  for (const name of ['search', 'hybrid', 'policy'] as const) {
    assert(nativeCommand(name, undefined, 'win32')[0].endsWith(name + '.exe'));
    assert(nativeCommand(name, undefined, 'darwin')[0].endsWith(name));
  }
  const dir = mkdtempSync(join(tmpdir(), 'studio-win-bin-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'bin'));
  const search = join(dir, 'bin', 'search');
  writeFileSync(search, '');
  assert.equal(bundledEngine(dir, 'win32')?.search, search);
  writeFileSync(search + '.exe', '');
  assert.equal(bundledEngine(dir, 'win32')?.search, search + '.exe');
  assert.equal(bundledEngine(dir, 'darwin')?.search, search);
});

test('Champions OU hybrid defaults to guided search and isolates model failures', t => {
  const control = championsOuBaselineCommand();
  assert.deepEqual(control.slice(1), ['--format', 'gen9championsou',
    '--format-policy', checkpoint('championsOuPolicy'),
    '--format-value', checkpoint('championsOuValue'), '--stratified', '--reply-weight', '0.72']);
  const command = nativeCommand('hybrid', 'gen9championsou');
  assert.deepEqual(command, championsOuCommand(command[0]));
  assert.deepEqual(command, guidedChampionsOUCommand());
  assert.deepEqual(command, [...control, '--ou-guided', '--ou-beliefs']);
  assert.deepEqual(nativeCommand('hybrid', 'gen9championsou', 'win32'),
    guidedChampionsOUCommand(join(dirname(command[0]), 'hybrid.exe')));
  assert.equal(nativeCommand('search', 'gen9championsou').length, 1);
  assert.deepEqual(nativeCommand('policy', 'gen9championsou').slice(1),
    [checkpoint('championsOuPolicy'), '--format', 'gen9championsou']);

  const dir = mkdtempSync(join(tmpdir(), 'studio-champions-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const path of ['bin', 'models/random', 'models/ou', 'models/champions-ou']) {
    mkdirSync(join(dir, path), { recursive: true });
  }
  for (const name of ['hybrid', 'search']) writeFileSync(join(dir, 'bin', name), '');
  copyFileSync(checkpoint('value'), join(dir, 'models/random/value.safetensors'));
  copyFileSync(checkpoint('policy'), join(dir, 'models/random/policy.safetensors'));
  copyFileSync(checkpoint('ouPolicy'), join(dir, 'models/ou/policy.safetensors'));
  const champ = join(dir, 'models/champions-ou/policy.safetensors');
  copyFileSync(checkpoint('championsOuPolicy'), champ);
  copyFileSync(checkpoint('championsOuValue'), join(dir, 'models/champions-ou/value.safetensors'));
  const modes = () => {
    const b = bundledEngine(dir);
    return ['gen9championsou', 'gen9ou', 'gen9randombattle'].map(f => engineMode(b, f));
  };
  assert.deepEqual(modes(), ['Guided search', 'Guided search', 'Guided search']);
  const broken = readFileSync(champ);
  broken[broken.length - 1] ^= 1;
  writeFileSync(champ, broken);
  assert.throws(() => championsOuCommand('binary', join(dir, 'models')), /Unverified championsOuPolicy/);
  assert.deepEqual(modes(), ['Search', 'Guided search', 'Guided search']);
});
