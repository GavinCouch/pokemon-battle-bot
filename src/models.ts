import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';
import { FORMAT, REVISION } from './data';

const root = dirname(findPackageJSON('./', __filename)!);
export const modelDir = join(root, 'models/random');

// Only these evaluated artifacts are eligible for automatic selection.
// The native executables check metadata, tensor names, shapes and finite
// weights again. Experimental files require an explicit worker command.
const trained = {
  standalone: { architecture: 'shared-v2', bytes: 1767980,
    hash: 'afeb112b530c68a938f23b65b1056ec1a8ba9d42a40b7febf23a1804bdd25b66' },
  ouPolicy: { architecture: 'shared-v2', bytes: 1130004,
    hash: 'd62443b03038fb9d069f5a63f46f5b76aed2795594ffe1b9ac7f18f73f2c6d3a' },
  championsOuPolicy: { architecture: 'shared-v2', bytes: 1130012,
    hash: 'b4dd9e58aff0742cdc6fcf92a8f1527e4804e24af136fa67c3dec21c8816a064' },
  championsOuValue: { architecture: 'value-v3', bytes: 297116,
    hash: 'e2af04deefe02979315502f58a1cdb65738d7f0e3c7afd55f6de1c3dbf8ea493' },
  policy: { architecture: 'shared-v2', bytes: 1130020,
    hash: '1f37d71f09b21617b1d70ba229c12894f9a1d2338bf811de104eab4ba6c21fdb' },
  value: { architecture: 'value-v1', bytes: 50332,
    hash: '422c81a3539be1cde65283dbaaf550e9e4cabd582f55c3be74ed18c0662a0dfd' },
};

export function checkpoint(
  kind: keyof typeof trained,
  dir = kind === 'ouPolicy' ? join(root, 'models/ou')
    : (kind === 'championsOuPolicy' || kind === 'championsOuValue') ? join(root, 'models/champions-ou') : modelDir,
) {
  const expected = trained[kind];
  const fileName = kind === 'ouPolicy' || kind === 'championsOuPolicy' ? 'policy'
    : kind === 'championsOuValue' ? 'value' : kind;
  const path = join(dir, fileName + '.safetensors');
  const file = statSync(path);
  assert(file.isFile() && file.size === expected.bytes, 'Unexpected ' + kind + ' size');
  const bytes = readFileSync(path);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expected.hash, 'Unverified ' + kind);
  const header = Number(bytes.readBigUInt64LE());
  assert(header > 0 && header < bytes.length - 8);
  const metadata = JSON.parse(bytes.toString('utf8', 8, 8 + header)).__metadata__;
  const expectedFormat = kind === 'ouPolicy' ? 'gen9ou'
    : (kind === 'championsOuPolicy' || kind === 'championsOuValue') ? 'gen9championsou' : FORMAT;
  assert.equal(metadata.format, expectedFormat, 'Wrong model format');
  assert.equal(metadata.revision, REVISION, 'Model needs revalidation for this Showdown revision');
  assert.equal(metadata.architecture, expected.architecture, 'Wrong model architecture');
  return path;
}

export function hybridCommand(binary: string, dir = modelDir) {
  return [binary, '--policy', checkpoint('policy', dir), '--value', checkpoint('value', dir),
    '--stratified', '--illusion', '--reply-weight', '0.72', '--focus-replies'];
}

type NativePlayer = 'policy' | 'hybrid' | 'search';

function nativeBinary(name: NativePlayer, platform = process.platform) {
  const target = process.env.CARGO_TARGET_DIR || join(root, 'engine', 'target');
  return join(target, 'release', name + (platform === 'win32' ? '.exe' : ''));
}

// Frozen OU control for paired comparisons and independent research flags.
// The actor is OU-specific. Only the value network transfers from Random Battle.
export function ouBaselineCommand(binary = nativeBinary('hybrid'), dir = join(root, 'models')) {
  return [binary, '--ou-transfer', '--ou-policy', checkpoint('ouPolicy', join(dir, 'ou')),
    '--value', checkpoint('value', join(dir, 'random')), '--stratified', '--reply-weight', '0.72'];
}

export function guidedOUCommand(binary = nativeBinary('hybrid'), dir?: string) {
  return [...ouBaselineCommand(binary, dir), '--ou-guided', '--ou-beliefs'];
}

// Both native and bundled selection use this one binding. Reproductions
// name their exact variant so a default change cannot alter either arm.
export const ouCommand = guidedOUCommand;

export function championsOuBaselineCommand(binary = nativeBinary('hybrid'), dir = join(root, 'models')) {
  return [binary, '--format', 'gen9championsou',
    '--format-policy', checkpoint('championsOuPolicy', join(dir, 'champions-ou')),
    '--format-value', checkpoint('championsOuValue', join(dir, 'champions-ou')),
    '--stratified', '--reply-weight', '0.72'];
}

export function guidedChampionsOUCommand(binary = nativeBinary('hybrid'), dir?: string) {
  return [...championsOuBaselineCommand(binary, dir), '--ou-guided', '--ou-beliefs'];
}

export const championsOuCommand = guidedChampionsOUCommand;

export function nativeCommand(name: NativePlayer, format: string = FORMAT, platform = process.platform) {
  assert(format === FORMAT || format === 'gen9ou' || format === 'gen9championsou',
    'Unsupported native format ' + format);
  const binary = nativeBinary(name, platform);
  if (format === 'gen9championsou' && name === 'hybrid') return championsOuCommand(binary);
  if (format === 'gen9championsou' && name === 'policy') {
    return [binary, checkpoint('championsOuPolicy'), '--format', 'gen9championsou'];
  }
  if (format === 'gen9ou' && name === 'hybrid') return ouCommand(binary);
  if (format === 'gen9ou' && name === 'policy') return [binary, checkpoint('ouPolicy'), '--ou'];
  if (name === 'policy') return [binary, checkpoint('standalone')];
  if (name === 'hybrid') return hybridCommand(binary);
  return [binary];
}
