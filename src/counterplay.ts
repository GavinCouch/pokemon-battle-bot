// These labels are for offline roster selection only. A competing
// player's public preview or guesses never receive them.
import assert from 'node:assert/strict';
import { Dex, Teams } from '#showdown';
import { incoming } from './companion/team';

const attacks = ['Ground','Fighting','Fairy'];
const dex = Dex.forFormat('gen9ou');

export function attackTypes(text: string) {
  const sets = Teams.import(text);
  assert(sets);
  const types = new Set<string>();
  for (const set of sets) {
    const mon = dex.species.get(set.species);
    assert(mon.exists);
    for (const id of set.moves) {
      const move = dex.moves.get(id);
      if (move.category==='Status' || move.basePower<60 || move.damage || move.ohko ||
         ['terablast','weatherball','terrainpulse','ivycudgel','revelationdance','judgment'].includes(move.id)) continue;
      if (mon.types.some(type=>type===move.type) && attacks.includes(move.type)) types.add(move.type);
    }
  }
  return attacks.filter(type=>types.has(type));
}

export function resistant(sets: PokemonSet[]) {
  return attacks.every(type=>sets.some(set=>{
    // Require more than an intact Air Balloon. Boots, recovery and speed
    // remain the responsibility of the full battle evaluation.
    const mon=dex.species.get(set.species);
    return mon.exists && incoming(type,mon.types,set.ability,dex.items.get(set.item).id==='airballoon'?'':set.item)<1;
  }));
}

// Split a shuffled pool into balanced pairs of challenge and ordinary
// opponents. Each consecutive two rows have one of each kind.
export function pressurePool(source:string[], count:number) {
  assert(count>0 && count%2===0);
  const halves:[string[],string[]]=[[],[]];
  const seen = new Set<string>();
  for (const text of source) {
    if (seen.has(text)) continue;
    seen.add(text);
    const part=halves[Number(attackTypes(text).length!==attacks.length)];
    if (part.length<count/2) part.push(text);
    if (halves[0].length+halves[1].length===count) break;
  }
  assert(halves.every(x=>x.length===count/2),'Not enough distinct challenges in the source pool');
  return halves[0].flatMap((x,i)=>[x,halves[1][i]]);
}

export function fitness(points:number[]) {
  assert(points.length && points.length%2===0);
  const scores = [0,0];
  points.forEach((n,i)=>{
    assert(Number.isInteger(n) && n>=0 && n<=4);
    scores[i%2]+=n;
  });
  const [challenge,ordinary]=scores.map(n=>n/(2*points.length));
  // Maximize the two-group mean with a penalty for a severe drop in one.
  const objective = .5*(challenge + ordinary) - .25*Math.abs(challenge-ordinary);
  return {challenge,ordinary,objective};
}
