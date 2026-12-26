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
  policy: { architecture: 'shared-v2', bytes: 1130020,
    hash: '1f37d71f09b21617b1d70ba229c12894f9a1d2338bf811de104eab4ba6c21fdb' },
  value: { architecture: 'value-v1', bytes: 50332,
    hash: '422c81a3539be1cde65283dbaaf550e9e4cabd582f55c3be74ed18c0662a0dfd' },
};

export function checkpoint(kind: keyof typeof trained, dir = kind === 'ouPolicy' ? join(root, 'models/ou') : modelDir) {
  const expected = trained[kind];
  const path = join(dir, (kind === 'ouPolicy' ? 'policy' : kind) + '.safetensors');
  const file = statSync(path);
  assert(file.isFile() && file.size === expected.bytes, 'Unexpected ' + kind + ' size');
  const bytes = readFileSync(path);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expected.hash, 'Unverified ' + kind);
  const header = Number(bytes.readBigUInt64LE());
  assert(header > 0 && header < bytes.length - 8);
  const metadata = JSON.parse(bytes.toString('utf8', 8, 8 + header)).__metadata__;
  assert.equal(metadata.format, kind === 'ouPolicy' ? 'gen9ou' : FORMAT, 'Wrong model format');
  assert.equal(metadata.revision, REVISION, 'Model needs revalidation for this Showdown revision');
  assert.equal(metadata.architecture, expected.architecture, 'Wrong model architecture');
  return path;
}

export function hybridCommand(binary: string, dir = modelDir) {
  return [binary, '--policy', checkpoint('policy', dir), '--value', checkpoint('value', dir),
    '--stratified', '--illusion', '--reply-weight', '0.72', '--focus-replies'];
}

// Use the dedicated OU actor. Transfer the separately evaluated leaf
// network explicitly. Its header must still declare Random Battle.
export function ouCommand(binary: string, dir = join(root, 'models')) {
  return [binary, '--ou-transfer', '--ou-policy', checkpoint('ouPolicy', join(dir, 'ou')),
    '--value', checkpoint('value', join(dir, 'random')), '--stratified', '--reply-weight', '0.72'];
}

export function nativeCommand(name: 'policy' | 'hybrid' | 'search', format: string = FORMAT,
    platform = process.platform) {
  assert(format === FORMAT || format === 'gen9ou', 'Unsupported native format ' + format);
  const target = process.env.CARGO_TARGET_DIR || join(root, 'engine', 'target');
  const ext = platform === 'win32' ? '.exe' : '';
  const binary = join(target, 'release', name + ext);
  if (format === 'gen9ou' && name === 'hybrid') return ouCommand(binary);
  if (format === 'gen9ou' && name === 'policy') return [binary, checkpoint('ouPolicy'), '--ou'];
  if (name === 'policy') return [binary, checkpoint('standalone')];
  if (name === 'hybrid') return hybridCommand(binary);
  return [binary];
}
