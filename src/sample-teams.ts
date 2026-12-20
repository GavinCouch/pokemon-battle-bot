// Optional local team fixtures. These are lineups disclosed by the
// author. Neither the policy nor any game records are present.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Dex, Teams, TeamValidator } from '#showdown';

export const teamSamples = [
  { id: '9f2601a00e667d95', name: 'November sample',
    sha: '086fe8065d4a2e165a79890cd4fc045b519ee43a6540552b815d57a63a3fa4e1' },
  { id: 'a235efc1f44d9111', name: 'Latios semi-stall',
    sha: '88280b7defa6ec976ee13227b4f30cfd1fb1a4477a34e78c29dd826dd7d60243' },
  { id: '352c522760167a20', name: 'Specs Val',
    sha: 'be96931d6dde7c9094947b69336302e0dc4ff9357a833fd4249303641169e7ba' },
  { id: '0184cabeeb565801', name: 'Double Trick + Moltres',
    sha: 'bff859ac3b0b882aff1fc25edc5e06cb727bb4b18151e3256b0c9c27ef2d5789' },
  { id: 'a89eca37682ea63e', name: 'Banded Pult + Garg',
    sha: 'e1085da78419e17de6abe725cbf52b925c87d8a68bde5e3cab2f0a3aa8cbe45e' },
  { id: '2820c537844f93be', name: 'Veil',
    sha: '5b10d6f1e382605501e57d0437bd94b0c49d17780d23f771a028015917263de7' },
  { id: 'd975bc8f7976c354', name: 'Glimmora',
    sha: '09519a0c52f8c0bb2f9e3f0214d42314f07d8c49133c7c54a299a5d4f11f7c39' },
];

export const sampleID = createHash('sha256').update(JSON.stringify(teamSamples)).digest('hex');
export const sampleBase = 2_100_000_000;

export function loadTeamSample(index: number, root = join(__dirname, '../../runs/pastes')) {
  const spec = teamSamples[index - sampleBase];
  assert(spec, 'Unrecognized team sample');
  const raw = readFileSync(join(root, spec.id + '.txt'), 'utf8')
    .split('\n').map(l => l.trim()).join('\n').trim();
  assert.equal(createHash('sha256').update(raw).digest('hex'), spec.sha, 'Review changed team sample');
  // The Veil paste lists all 24 moves without Showdown's "- " prefix.
  let corrected = 0;
  const text = spec.id === '2820c537844f93be' ? raw.split('\n').map(line => {
    if (!Dex.moves.get(line).exists) return line;
    corrected++;
    return '- ' + line;
  }).join('\n') : raw;
  assert.equal(corrected, spec.id === '2820c537844f93be' ? 24 : 0);
  const sets = Teams.import(text);
  assert(sets && sets.length === 6 && sets.every(p => p.moves.length === 4));
  const validator = TeamValidator.get('gen9ou');
  assert.equal(validator.validateTeam(sets), null);
  const copy = Teams.unpack(Teams.pack(sets));
  assert(copy && copy.length === 6 && copy.every(p => p.moves.length === 4));
  assert.equal(validator.validateTeam(copy), null);
  assert.equal(Teams.pack(copy), Teams.pack(sets));
  return Teams.pack(copy);
}
