import assert from 'node:assert/strict';
import test from 'node:test';
import {Battle, PRNG, Teams, toID} from '#showdown';
import {PlayerChannels, stream, type Side} from '../src/battle';
import {ouTeam, validateOU} from '../src/formats';
import {chooseAction, legalChoices} from '../src/players';
import {PendingSwitch} from '../src/pending-switch';

function six(first: string[]) {
  const leads = Teams.import(first.join('\n\n'))!;
  const names = new Set(leads.map(p=>p.species.split('-')[0]));
  const roster = Teams.unpack(ouTeam(3))!.filter(p=>!names.has(p.species.split('-')[0]));
  return validateOU([...leads, ...roster.slice(0,6-leads.length)]);
}

const slow = six(['Hoopa-Unbound @ Eject Pack\nAbility: Magician\nEVs: 252 HP / 252 SpA\n- Psychic']);
const fast = six(['Dragapult @ Leftovers\nAbility: Infiltrator\nEVs: 252 Spe / 252 SpA\n- Shadow Ball',
  'Landorus-Therian @ Leftovers\nAbility: Intimidate\nEVs: 252 HP / 252 Atk\n- Earthquake']);

function interrupted(owner: Side, reserved: number, replacement?: number) {
  const io = new PlayerChannels();
  const battle = new Battle({formatid:toID('gen9ou'), seed:stream(41809,'battle'), send:io.receive,
    p1: {name:'p1',team:owner==='p1'?slow:fast},
    p2: {name:'p2',team:owner==='p2'?slow:fast}});
  try {
    battle.sendUpdates();
    io.pending.clear();
    assert(battle.choose('p1','team 1'));
    assert(battle.choose('p2','team 1'));
    battle.sendUpdates();
    const start = io.pending.get(owner)!;
    assert('active' in start && start.active);
    const offset = io.events[owner].length;
    io.pending.clear();
    const cmd = 'switch '+reserved;
    const pending = new PendingSwitch();
    for(const side of ['p1','p2'] as const) {
      assert(battle.choose(side,side===owner ? cmd : 'switch 2'));
      if(side===owner) pending.submitted(start,cmd,offset);
    }
    battle.sendUpdates();
    const request = io.pending.get(owner)!;
    assert.deepEqual(request.forceSwitch,[true]);
    const events = io.events[owner].slice();
    const view = {events,request};
    const raw = legalChoices(request);
    const saved = structuredClone(view);
    assert(raw.includes(cmd));
    const allowed = pending.choices(request,events);
    assert.deepEqual(allowed,raw.filter(v=>v!==cmd));
    assert.deepEqual(view,saved);
    // The actual simulator is an independent oracle in this test only.
    assert.deepEqual(battle.queue.getSwitches(battle.getSide(owner)).map(a=>a.target.position+1),[reserved]);
    const rng = new PRNG(stream(95,'damage'));
    for(let i=0;i<64;i++) {
      assert(allowed.includes(chooseAction(i%2?'random':'damage',view,rng,'gen9ou',allowed)));
    }
    if (replacement) {
      io.pending.clear();
      if (replacement===reserved) {
        assert.throws(()=>battle.choose(owner,cmd),/can only switch in once/);
      } else {
        assert(battle.choose(owner,'switch '+replacement));
        battle.sendUpdates();
        assert.equal(io.unavailable,0);
      }
    }
    return {pending,raw,events,start,request,allowed,offset,cmd};
  } finally {
    battle.destroy();
  }
}

test('both owners reserve a slower voluntary switch through an Eject Pack interruption', () => {
  for (const side of ['p1','p2'] as const) {
    for (const reserve of [2,5]) {
      for (const forced of [2,3,4,5,6]) interrupted(side,reserve,forced);
    }
  }
});

test('the filtered menu depends only on a submitted order and a visible same-turn interruption', () => {
  const {pending,raw,events,start,request,allowed,offset,cmd} = interrupted('p1',2);
  assert.deepEqual(new PendingSwitch().choices(request,events),raw);
  const cut = events.slice(0,offset);
  const own = events.slice(offset).filter(s=>s.includes('|p1a: '));
  assert(own.some(s=>s.includes('|Eject Pack')));
  assert.deepEqual(pending.choices(request,[...cut,...own]),allowed);
  assert.deepEqual(pending.choices(request,[...cut,'|-enditem|p2a: Foo|Eject Pack']),raw);
  assert.deepEqual(pending.choices(request,[...cut,'|-enditem|p1a: Foo|Eject Button']),raw);
  for(const end of ['|turn|2','|upkeep','|switch|p1a: Hoopa|Hoopa-Unbound|100/100',
    '|faint|p1a: Hoopa','|drag|p1a: Hoopa|Hoopa-Unbound|100/100']) {
    assert.deepEqual(pending.choices(request,[...events,end]),raw);
  }
  assert.deepEqual(pending.choices(start,events),legalChoices(start));
  const changed = structuredClone(request);
  changed.side.pokemon[1].ident = changed.side.pokemon[2].ident;
  assert.deepEqual(pending.choices(changed,events),raw);
  pending.submitted(request,cmd,0);
  assert.deepEqual(pending.choices(request,events),raw);
  pending.submitted(start,'move 1',offset);
  assert.deepEqual(pending.choices(request,events),raw);
});
