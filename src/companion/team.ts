// Standalone local team analysis. No website snapshot or battle connection.
import assert from 'node:assert/strict';
import { Dex, Teams, TeamValidator, toID } from '#showdown';
import { REVISION } from '../data';
import { ouTeam } from '../formats';

const dex = Dex.forFormat('gen9ou');
const attacking = dex.types.all().map(x=>x.name).filter(x=>x!=='Stellar');
const immunity = new Map<string,string[]>([
  ['levitate',['Ground']], ['eartheater',['Ground']], ['flashfire',['Fire']],
  ['wellbakedbody',['Fire']], ['waterabsorb',['Water']], ['dryskin',['Water']], ['stormdrain',['Water']],
  ['voltabsorb',['Electric']], ['motordrive',['Electric']], ['lightningrod',['Electric']],
  ['sapsipper',['Grass']]
]);

// A neutral field and intact held items. Do not collapse Stealth Rock
// damage into move effectiveness or apply a damaging move's exceptions.
function hit(type:string, defender:string[]) {
  return dex.getImmunity(type,defender) ? 2**dex.getEffectiveness(type,defender) : 0;
}
export function incoming(type:string, types:string[], ability:string, item:string) {
  const grounded = type==='Ground' && toID(item)==='ironball';
  const trait = toID(ability);
  if (!grounded && (immunity.get(trait)?.includes(type) || type==='Ground' && toID(item)==='airballoon')) return 0;
  if (grounded && types.includes('Flying')) return 1;
  const base = hit(type,types);
  if (trait==='thickfat' && (type==='Fire' || type==='Ice') || trait==='heatproof' && type==='Fire' ||
      trait==='waterbubble' && type==='Fire' || trait==='purifyingsalt' && type==='Ghost') return base/2;
  if (trait==='dryskin' && type==='Fire') return base*1.25;
  return base;
}
function rocks(types:string[],ability:string,item:string) {
  return toID(item)==='heavydutyboots' || toID(ability)==='magicguard' ? 0 : hit('Rock',types)/8;
}
const roles:Record<string,string[]>={
  'Hazards':['stealthrock','spikes','toxicspikes','stickyweb','stoneaxe','ceaselessedge'],
  'Removal':['rapidspin','defog','mortalspin','tidyup'],
  'Pivots':['uturn','voltswitch','flipturn','chillyreception','partingshot','teleport','batonpass'],
  'Speed control':['thunderwave','stickyweb','tailwind','glare','nuzzle','trickroom','icywind','electroweb','stringshot'],
};
export function exampleTeam() {
  return Teams.export(Teams.unpack(ouTeam(173))!);
}
export function teamReport(text:unknown,slot:unknown=0) {
  assert(typeof text==='string' && text.trim().length>0 && text.length<=12000 &&
    !text.includes('\0') && text.split('\n').every(x=>x.length<400),
    'Paste a Showdown export of one to six Pokémon, up to 12,000 characters.');
  assert(!text.trimStart().startsWith('[') && !text.includes('|'),'Use the plain-text export from the teambuilder.');
  const sets=Teams.import(text);
  assert(sets && sets.length>=1 && sets.length<=6,'Import one team with one to six Pokémon.');
  assert(typeof slot==='number' && Number.isSafeInteger(slot) && slot>=0 && slot<=sets.length,'Choose one Tera user or none.');
  const problems=TeamValidator.get('gen9ou').validateTeam(sets);
  if (problems?.length) throw Error(problems.slice(0,3).join(' ').slice(0,300));
  const members=sets.map((s,i)=>{
    const mon=dex.species.get(s.species);
    const item=dex.items.get(s.item);
    const ability=dex.abilities.get(s.ability).name;
    const base=mon.types.slice();
    const tera=s.teraType || base[0];
    const changed=i+1===slot;
    const types=changed && tera!=='Stellar' ? [tera] : base;
    const moves=s.moves.map(m=>dex.moves.get(m));
    const utility=Object.keys(roles).filter(k=>moves.some(m=>roles[k].includes(m.id)));
    if (moves.some(m=>m.category!=='Status' && m.priority>0)) utility.push('Priority');
    const nature=dex.natures.get(s.nature);
    const mod=nature.plus==='spe'?1.1:nature.minus==='spe'?.9:1;
    const raw=Math.floor((2*mon.baseStats.spe + (s.ivs?.spe??31) + Math.floor((s.evs?.spe??0)/4))*(s.level??100)/100)+5;
    const speed=Math.floor(raw*mod);
    const scarf=item.id==='choicescarf';
    const offense=moves.filter(m=>m.category!=='Status' && !m.damage && !m.ohko &&
      !['counter','mirrorcoat','endeavor','metalburst','comeuppance','finalgambit'].includes(m.id))
      .map(m=>({name:m.name,type:m.id==='terablast' && changed?tera:m.type}));
    return {slot:i+1,name:mon.name,types,base,item:item.name,ability,tera,changed,
      speed:scarf?Math.floor(speed*1.5):speed,scarf,roles:utility,offense,
      rock:rocks(types,ability,item.name),beforeRock:rocks(base,ability,item.name)};
  });
  const matrix=attacking.map(type=>{
    const before=members.map(m=>incoming(type,m.base,m.ability,m.item));
    const values=members.map(m=>incoming(type,m.types,m.ability,m.item));
    const summary=(mult:number[])=>({
      weak:mult.filter(x=>x>1).length,safe:mult.filter(x=>x<1).length,
      immune:mult.filter(x=>x===0).length,heavy:mult.filter(x=>x>=4).length
    });
    const counts=summary(values);
    const coverage=members.flatMap(m=>m.offense.filter(x=>x.type!=='Stellar' &&
      (hit(x.type,[type])>1 || x.name==='Freeze-Dry' && type==='Water')).map(x=>({slot:m.slot,name:x.name})));
    const score=2*counts.weak+counts.heavy-2*counts.safe-counts.immune;
    return {type,before,values,prior:summary(before),...counts,coverage,score};
  }).sort((a,b)=>b.score-a.score || b.weak-a.weak || a.type.localeCompare(b.type));
  const utility=[...Object.keys(roles),'Priority'].map(name=>({name,
    slots:members.filter(m=>m.roles.includes(name)).map(m=>m.slot)}));
  const alerts:string[]=[];
  const names=(slots:number[])=>slots.map(i=>members[i-1].name).join(', ');
  for (const row of matrix.filter(r=>r.weak>=3 || r.weak>=1 && !r.safe).slice(0,3)) {
    const answers=members.filter((_,i)=>row.values[i]<1).map(m=>m.slot);
    alerts.push(row.type+' hits '+row.weak+' of '+members.length+' super effectively. '+
      (answers.length ? 'Keep '+names(answers)+' available to switch in.' : 'No member resists it or is immune.'));
  }
  const exposed=members.filter(m=>m.rock>=.25).map(m=>m.slot);
  if (exposed.length) alerts.push(names(exposed)+' can lose at least 25% on entry to Stealth Rock. '+
    (utility.find(r=>r.name==='Removal')!.slots.length ? 'Plan a removal turn before switching.' : 'Consider removal or Heavy-Duty Boots.'));
  if (!utility.some(r=>r.slots.length && ['Priority','Speed control'].includes(r.name)) && !members.some(m=>m.scarf)) {
    alerts.push('No damaging priority, listed speed control or Choice Scarf. Check your plan against faster sweepers.');
  }
  return {format:'gen9ou',revision:REVISION,slot,members,matrix,utility,alerts};
}
