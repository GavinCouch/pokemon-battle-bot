import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

function cli(...args: string[]) {
  return execFileSync(process.execPath, [join(__dirname, '../src/cli.js'), ...args], {
    encoding: 'utf8', stdio: 'pipe', timeout: 30_000,
  });
}

test('paired batch writes a report, protects previous runs and supports standalone replay', t => {
  const dir = mkdtempSync(join(tmpdir(), 'local-battles-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'results');
  const run = () => cli('run', '--games', '2', '--seed', '72', '--out', output);
  const report = JSON.parse(run());
  assert.equal(report.completed, 2);
  assert.equal(report.verifiedReplays, 2);
  assert.equal(report.wins.damage + report.wins.random + report.ties, 2);
  assert.deepEqual(report, JSON.parse(readFileSync(join(output, 'summary.json'), 'utf8')));
  assert.match(cli('replay', join(output, 'match-0002.json')), /Verified gen9randombattle seed 72/);
  assert.throws(run, /EEXIST/);
  assert.throws(() => cli('run', '--games', '1'), /positive even count/);
});
