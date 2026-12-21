import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { match, type Offer, type Players, type Replay, type Side } from './battle';
import { REVISION } from './data';
import { testFixture } from './formats';

export interface Choices {
  format: 'gen9ou';
  revision: string;
  seed: number;
  pairs: number;
  a: string;
  b: string;
}

export type Game = Omit<Replay,'events'> & { publicHash: string };
const hash = (events: string[]) => createHash('sha256').update(JSON.stringify(events)).digest('hex');

export function compact({ events, ...rest }: Replay): Game {
  return { ...rest, publicHash: hash(events) };
}

export function checkHeader(header: Choices, games: number) {
  assert.equal(header.format,'gen9ou');
  assert.equal(header.revision,REVISION);
  assert(Number.isSafeInteger(header.seed) && header.seed > 0);
  assert(Number.isSafeInteger(header.pairs) && header.pairs > 0 && header.pairs <= 10000);
  assert(header.a && header.b && header.a !== header.b);
  assert.equal(2*header.pairs,games,'Incomplete pair');
}

// Recreate every decision from the recorded commands. No native executables,
// unrelated private observations, team exports or saved event logs are needed.
export function rebuild(header: Choices, row: Game, leg: number, see?: (o: Offer, input: number) => void) {
  const side: Side = leg % 2 === 0 ? 'p1' : 'p2';
  const players: Players = side === 'p1' ? {p1:header.a,p2:header.b} : {p1:header.b,p2:header.a};
  assert(Number.isSafeInteger(leg) && leg >= 0 && leg < 2*header.pairs);
  assert.equal(row.seed,header.seed+Math.floor(leg/2),'Unexpected game seed');
  assert.deepEqual(row.players,players,'Wrong seat');
  assert.deepEqual(row.fixture,testFixture(row.seed,'extended'),'Wrong OU teams');
  const game = match(row.seed,players,header.format,row.fixture);
  try {
    let n = 0;
    let next = game.next();
    while (!next.done) {
      const offer = next.value.find(x=>x.side===side);
      if (offer && !offer.view.request.teamPreview) see?.(offer,n);
      const actions: string[] = next.value.map(o=>{
        const input = row.inputs[n++];
        assert(input && input[0] === o.side && o.legal.includes(input[1]),'Invalid recorded action');
        return input[1];
      });
      next = game.next(actions);
    }
    assert.equal(n,row.inputs.length,'Trailing actions');
    assert.deepEqual(compact(next.value),row,'Divergent game or public events');
    return next.value;
  } finally {
    game.return(undefined as never);
  }
}

type Sample = {seed:number; side:Side; input:number; candidate:string; baseline:string; turn?:string};
interface Comparison {
  format:string; revision:string; seed:number; pairs:number; games:number; histories:string;
  nodes:number; worlds:number; decisions:number; meaningful:number; choices:string[];
  changed:number; teraOnly:number; toTera:number; fromTera:number; toSwitch:number;
  fromSwitch:number; changedSwitch:number; changedMove:number; teraProbes:number;
  cfr:number; endgame:number; examples:Sample[];
}

export function verifyReports(header: Choices, games: Game[], control: Comparison, variants: Comparison[]) {
  checkHeader(header,games.length);
  assert.equal(control.changed,0,'Reference did not reproduce itself');
  assert(Number.isSafeInteger(control.nodes) && control.nodes > 0);
  assert(Number.isSafeInteger(control.worlds) && control.worlds > 0 && control.worlds <= control.nodes);
  const digest = createHash('sha256');
  const positions = new Map<string,{legal:readonly string[]; turn?:string}>();
  let decisions = 0, meaningful = 0, events = 0;
  games.forEach((game,i)=>{
    const log = rebuild(header,game,i,({side,legal,view},input)=>{
      digest.update(JSON.stringify([side,legal,view]));
      positions.set([game.seed,side,input].join('/'),{
        legal, turn:view.events.slice().reverse().find(e=>e.startsWith('|turn|'))?.split('|')[2],
      });
      decisions++;
      if (legal.length > 1) meaningful++;
    });
    events += log.events.length;
  });
  const histories = digest.digest('hex');
  const {format,revision,seed,pairs} = header;
  for (const trial of [control,...variants]) {
    for (const [key,value] of Object.entries({format,revision,seed,pairs,histories,decisions,meaningful,
      games:games.length,nodes:control.nodes,worlds:control.worlds})) {
      assert.equal(trial[key as keyof Comparison],value,'Different '+key);
    }
    const {changed,teraOnly,toTera,fromTera,toSwitch,fromSwitch,changedSwitch,changedMove} = trial;
    for (const n of [changed,teraOnly,toTera,fromTera,toSwitch,fromSwitch,changedSwitch,changedMove]) {
      assert(Number.isSafeInteger(n) && n >= 0 && n <= meaningful,'Invalid change count');
    }
    for (const n of [trial.teraProbes,trial.cfr,trial.endgame]) {
      assert(Number.isSafeInteger(n) && n >= 0 && n <= decisions,'Invalid activation count');
    }
    assert.equal(changed,teraOnly+toSwitch+fromSwitch+changedSwitch+changedMove,'Categories do not add up');
    assert(teraOnly <= toTera+fromTera && toTera+fromTera <= changed-changedSwitch);
    assert.equal(trial.choices.length,2);
    assert(trial.choices.every(x=>/^[a-f0-9]{64}$/.test(x)));
    assert.equal(trial.choices[1],control.choices[1],'Different reference orders');
    assert.equal(trial.choices[0]===trial.choices[1],changed===0,'Inconsistent order hashes');
    assert.equal(trial.examples.length,Math.min(8,changed));
    const seen = new Set<string>();
    for (const {seed,side,input,candidate,baseline,turn} of trial.examples) {
      const key = [seed,side,input].join('/');
      const p = positions.get(key);
      assert(p && p.turn===turn && !seen.has(key),'Different position');
      assert(candidate!==baseline && p.legal.includes(candidate) && p.legal.includes(baseline),'Illegal example');
      seen.add(key);
    }
  }
  return {games:games.length,events,decisions,meaningful,histories,variants:variants.length};
}
