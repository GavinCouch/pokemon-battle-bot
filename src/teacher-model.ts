// Offline generation only. A change of evaluator must keep the actor,
// search, clocks and simulator intact and must be bound to a named digest.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

export interface TeacherModel {
  path: string;
  sha256: string;
}

// Check effort as soon as an order exists. A later tie, cut or short
// game must never hide a player failure in an excluded trajectory.
export function checkTeacherOrder(order: { search: boolean, fallback: boolean, simulations?: number,
    worlds?: number, probability?: number }, spec: { nodes: number, worlds: number }) {
  assert(order.fallback === false, 'Teacher fallback');
  if (!order.search) {
    assert(!('simulations' in order || 'worlds' in order || 'probability' in order), 'Unexpected estimate');
    return;
  }
  assert(order.simulations === spec.nodes && order.worlds === spec.worlds &&
    typeof order.probability === 'number' && order.probability >= 0 && order.probability <= 1,
    'Incomplete teacher search');
}

export function teacherOption(tail: readonly string[]): TeacherModel | undefined {
  if (!tail.length) return;
  const [mode, path, sha256] = tail;
  assert(tail.length === 3 && mode === '--teacher-value' && path && !path.includes('\0') &&
    /^[a-f0-9]{64}$/.test(sha256), 'Expected --teacher-value FILE SHA256 after the fixture schedule');
  return { path: resolve(path), sha256 };
}

export function checkTeacherFile(option: TeacherModel, revision: string) {
  const stat = statSync(option.path);
  assert(stat.isFile() && stat.size > 8 && stat.size < 64 * 1024 * 1024, 'Expected a local value model');
  const bytes = readFileSync(option.path);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), option.sha256,
    'Unexpected teacher value digest');
  // The native loader separately validates the actual tensors and shapes.
  const n = Number(bytes.readBigUInt64LE(0));
  assert(Number.isSafeInteger(n) && n > 0 && n <= 1024 * 1024 && n + 8 < bytes.length,
    'Invalid teacher metadata');
  const header = JSON.parse(bytes.subarray(8, n + 8).toString('utf8')).__metadata__;
  assert(header?.format === 'gen9ou' && header.revision === revision && header.architecture === 'value-v2' &&
    header.source === 'local-guided-teacher', 'Require a locally trained OU evaluator from this revision');
  for (const key of ['teacher', 'fit', 'parent']) {
    assert(typeof header[key] === 'string' && /^[a-f0-9]{64}$/.test(header[key]), 'Incomplete evaluator provenance');
  }
  return { sha256: option.sha256, training: header.teacher, fit: header.fit, parent: header.parent };
}

export function teachingCommand(guided: readonly string[], nodes: number, worlds: number,
    option?: TeacherModel): string[] {
  const command = [...guided];
  if (option) {
    assert.deepEqual(guided.slice(1, 3), ['--ou-transfer', '--ou-policy']);
    assert.equal(guided[4], '--value');
    assert.deepEqual(guided.slice(6), ['--stratified', '--reply-weight', '0.72', '--ou-guided', '--ou-beliefs']);
    command[4] = '--ou-value';
    command[5] = option.path;
  }
  return [...command, '--nodes', String(nodes), '--worlds', String(worlds), '--threads', '1'];
}
