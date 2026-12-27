// Local oracle for small, fully specified attack races. Never infer the
// absence of an effect from the absence of a log line. The caller must
// rule out switches, Tera, residuals, recoil, changing stats and other
// effects before applying this abstraction to a position.
import assert from 'node:assert/strict';
export type Roll = {damage:number; weight:number}; // zero includes misses
export type Attack = {priority:number; pp:number; rolls:Roll[]};
export type Fighter = {hp:number; speed:number; moves:Attack[]};
type Pair<T>=[T,T];
type Range=Pair<number>;

function distribution(rolls:Roll[]){
  assert(rolls.length>0 && rolls.length<=256);
  const mass=new Map<number,number>();
  let total=0;
  for(const {damage,weight} of rolls){
    assert(Number.isSafeInteger(damage)&&damage>=0&&Number.isFinite(weight)&&weight>0);
    mass.set(damage,(mass.get(damage)??0)+weight);total+=weight;
  }
  assert(Number.isFinite(total));
  return Array.from(mass,([damage,w])=>({damage,p:w/total}));
}

// Invert public HP percentages, retaining all integer HPs that could
// produce the first report. Sum over the damage distribution including
// overkill. This conditions on a uniform prior within the starting bin.
export function damageLikelihood(max:number,from:number,to:number,rolls:Roll[]){
  assert(Number.isSafeInteger(max)&&max>0&&max<=10000);
  assert(Number.isInteger(from)&&Number.isInteger(to)&&from>=1&&from<=100&&to>=0&&to<=from);
  const shown=(hp:number)=>hp>=max ? 100 : Math.min(99,Math.ceil(100*hp/max));
  const dist=distribution(rolls);
  let n=0,mass=0;
  for(let hp=1;hp<=max;hp++){
    if (shown(hp)!==from) continue;
    n++;
    for(const {damage,p} of dist) if(shown(Math.max(0,hp-damage))===to) mass+=p;
  }
  return n ? mass/n : 0;
}

export function inferSpread<T>(candidates:{set:T;prior:number;maxHP:number;rolls:Roll[]}[],from:number,to:number) {
  const weights=candidates.map(({set,prior,maxHP,rolls})=>{
    assert(Number.isFinite(prior)&&prior>0);
    return {set,weight:prior*damageLikelihood(maxHP,from,to,rolls)};
  });
  const total=weights.reduce((s,x)=>s+x.weight,0);
  // No explanation under this model. Ask for a broader proposal instead
  // of forcing a match on an impossible or mechanically ambiguous hit.
  if(!total) return null;
  return weights.map(({set,weight})=>({set,probability:weight/total}));
}

// Maximize the lower envelope of up to two affine functions over the
// simplex. A simultaneous game is solved after averaging each cell's RNG.
function security(rows:number[][]){
  if(rows.length===1) return {value:Math.min(...rows[0]),first:1};
  const [[a,b=a],[c,d=c]]=rows;
  const offers=[0,1], slope=a-c-b+d;
  if(slope!==0) offers.push(Math.max(0,Math.min(1,(d-c)/slope)));
  return offers.map(first=>({first,value:Math.min(first*a+(1-first)*c,first*b+(1-first)*d)}))
    .reduce((x,y)=>x.value>y.value?x:y);
}

// Depth, exhausted PP and state-budget cutoffs are unknown [0,1], never
// assigned a draw or passed to a heuristic and described as exact.
export function duel(fighters:Pair<Fighter>,horizon=8,maxStates=5000){
  assert(Number.isInteger(horizon)&&horizon>0&&horizon<=32);
  assert(Number.isSafeInteger(maxStates)&&maxStates>0&&maxStates<=100000);
  assert(fighters.length===2);
  const moves= fighters.map(x=>{
    assert(Number.isSafeInteger(x.hp)&&x.hp>0&&Number.isSafeInteger(x.speed)&&x.speed>0);
    assert(x.moves.length>=1&&x.moves.length<=2);
    return x.moves.map(m=>{
      assert(Number.isSafeInteger(m.pp)&&m.pp>0&&m.pp<=64&&Number.isInteger(m.priority));
      return {...m,dist:distribution(m.rolls)};
    });
  });
  const cache=new Map<string,Range>();
  let policy=0,states=0,cut=false;
  function visit(hp:Pair<number>,pp:number[][],left:number):Range {
    const key=JSON.stringify([hp,pp,left]);
    const known=cache.get(key);
    if(known)return known;
    if(!left||states>=maxStates||pp.some(x=>!x.some(Boolean))){
      cut=true;return [0,1];
    }
    states++;
    const actions=pp.map(x=>x.flatMap((n,i)=>n?[i]:[]));
    const matrix=actions[0].map(i=>actions[1].map(j=>{
      const x=moves[0][i],y=moves[1][j];
      const order=x.priority-y.priority || fighters[0].speed-fighters[1].speed;
      const first=order>0?1:order<0?0:.5;
      const next=pp.map(r=>r.slice());
      next[0][i]--;next[1][j]--;
      const cell:Range=[0,0];
      for(const a of x.dist)for(const b of y.dist){
        const p=a.p*b.p;
        const us=hp[0]-b.damage,them=hp[1]-a.damage;
        // On mutual lethal rolls only the first attack is executed.
        const win=us<=0&&them<=0?first:them<=0?1:0;
        const r:Range=us<=0||them<=0?[win,win]:visit([us,them],next,left-1);
        cell[0]+=p*r[0];cell[1]+=p*r[1];
      }
      return cell;
    }));
    const [lo,hi]=[0,1].map(k=>security(matrix.map(row=>row.map(cell=>cell[k]))));
    if(left===horizon)policy=lo.first;
    const result:Range=[lo.value,hi.value];
    cache.set(key,result);
    return result;
  }
  const [low,high]=visit([fighters[0].hp,fighters[1].hp],moves.map(row=>row.map(m=>m.pp)),horizon);
  return {low,high,states,cut,firstMoveMass:policy,solvedWithinModel:!cut};
}
