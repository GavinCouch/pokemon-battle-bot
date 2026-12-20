// Offline referee for website formats outside the standard benchmark list.
// Each player sees the request and history from its own Showdown channel.
import assert from 'node:assert/strict';
import { Battle, Dex, Teams, TeamValidator, toID } from '#showdown';
import { extractChannelMessages } from '#showdown/battle';
import type { ChoiceRequest } from '#showdown/side';
import { stream } from '../src/battle';
import { layout } from '../src/companion/layout';
import { websiteOffer, type Snapshot, type SiteGame } from '../src/companion/website';
import { fixtureTeam } from './format-teams';

const sides: SideID[] = ['p1', 'p2', 'p3', 'p4'];
const players = [1, 2, 3, 4] as const;

function player(seed: number, format: string, name: SideID, fixtures: boolean) {
  const f = Dex.formats.get(format);
  const init = { name, seed: stream(seed, name + '-team') };
  if (f.team) return init;
  if (fixtures) return { ...init, team: fixtureTeam(seed, format, name) };
  const rules = Dex.formats.getRuleTable(f);
  const custom = format.endsWith('customgame') && rules.maxTeamSize > 6;
  const validator = TeamValidator.get(format);
  const gen = Dex.forFormat(format).gen;
  for (let i = 0; i < 100; i++) {
    const team = Teams.getGenerator('gen' + gen + 'randombattle', stream(seed, name + '-draw' + i)).getTeam();
    if (custom) {
      team.push(...structuredClone(team));
      for (const set of team) set.moves.push('Protect', 'Substitute', 'Tackle', 'Rest', 'Swords Dance');
    }
    if (rules.has('itemclause')) {
      const used = new Set<string>();
      for (const member of team) {
        if (used.has(member.item)) member.item = '';
        used.add(member.item);
      }
    }
    if (!validator.validateTeam(team)) return { ...init, team: Teams.pack(team) };
  }
  throw Error('Could not generate a valid fixture for ' + format);
}

export function* layoutMatch(seed: number, format: string, fixtures = false) {
  const gameType = Dex.formats.get(format).gameType as SiteGame;
  const { four } = layout(gameType);
  const events: Record<SideID, string[]> = { p1: [], p2: [], p3: [], p4: [] };
  const pending = new Map<SideID, ChoiceRequest>();
  const previous = new Map<SideID, string>();
  let unavailable = 0, step = 0, why = '';
  const send = (kind: string, data: string | string[]) => {
    if (kind === 'update') {
      const block = extractChannelMessages(Array.isArray(data) ? data.join('\n') : data, [...players]);
      for (const i of players) for (const line of block[i]) {
        if (line.length > 1 && !line.startsWith('|t:|')) events[sides[i - 1]].push(line);
      }
    } else if (kind === 'sideupdate') {
      assert(typeof data === 'string');
      const seat = data.slice(0, 2) as SideID;
      const message = data.slice(3);
      if (message.startsWith('|request|')) {
        const q = JSON.parse(message.slice(9));
        assert(q.side.id === seat && !pending.has(seat));
        if (!q.wait) pending.set(seat, q);
      } else if (message.startsWith('|error|[Unavailable choice]')) {
        unavailable++;
      } else if (message.startsWith('|error|')) why = message;
    }
  };
  const battle = new Battle({ formatid: toID(format), send, seed: stream(seed, 'layout'),
    p1: player(seed, format, 'p1', fixtures), p2: player(seed, format, 'p2', fixtures),
    ...(four && { p3: player(seed, format, 'p3', fixtures), p4: player(seed, format, 'p4', fixtures) }) });
  try {
    battle.sendUpdates();
    while (!battle.ended) {
      assert(pending.size && ++step < 2000, 'No actionable request');
      const current = [...pending].map(([seat, q]) => {
        const request = structuredClone(q);
        if ('ally' in request) delete request.ally;
        const snap: Snapshot = { seat, format, gameType, room: 'battle-' + format + '-68001',
          rqid: step, request, events: events[seat].filter(line =>
            /^\|(?:player|gametype|gen|tier|rule|teampreview|teamsize|poke|clearpoke|start|turn|upkeep|switch|drag|replace|detailschange|swap|move|cant|faint|-(?!message)[a-z]+)(?:\||$)/.test(line)) };
        const offer = websiteOffer(snap, snap);
        return { ...offer, snapshot: snap, view: { events: events[seat].slice(), request: structuredClone(q) } };
      });
      pending.clear();
      const decisions: string[] = yield current;
      assert.equal(decisions.length, current.length);
      for (const [i, offer] of current.entries()) {
        const action = decisions[i];
        if (previous.has(offer.side)) {
          assert.notEqual(action, previous.get(offer.side), 'Repeated an unavailable choice on a correction');
          previous.delete(offer.side);
        }
        const before = unavailable;
        if (!battle.choose(offer.side, action)) {
          previous.set(offer.side, action);
          assert(unavailable === before + 1 && pending.has(offer.side),
            format + ' ' + seed + ' ' + offer.side + ' ' + step + ' ' + action + ' ' + why);
        }
      }
      battle.sendUpdates();
    }
    return { winner: battle.winner || 'tie', turns: battle.turn, unavailable };
  } finally { battle.destroy(); }
}
