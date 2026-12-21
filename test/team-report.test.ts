import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Battle, Teams, toID } from '#showdown';
import { exampleTeam, incoming, teamReport } from '../src/companion/team';

test('team import is bounded, requires real OU sets and never returns nicknames',()=>{
  const text=exampleTeam();
  assert.equal(teamReport(text).members.length,6);
  const single=text.split(/\n\s*\n/)[0].replace('Enamorus','Tester (Enamorus)');
  const review=teamReport(single);
  assert.equal(review.members.length,1);
  assert(!JSON.stringify(review).includes('Tester'));
  for (const arg of [null, {}, ' ', 'x'.repeat(12001), 'MissingNo @ Air Balloon\n- Splash',
    'Mewtwo @ Leftovers\nAbility: Pressure\n- Psychic', text+'\n\n'+single,
    'Pikachu @ Choice Scarf\nAbility: Static\n- Fictitious Attack', text+'|unknown']) {
    assert.throws(()=>teamReport(arg));
  }
  for (const slot of [-1,7,'1',NaN,1.2]) assert.throws(()=>teamReport(text,slot));
});

test('Tera changes one defensive column and an intact Scarf affects Speed',()=>{
  const text=exampleTeam();
  const original=teamReport(text);
  assert.equal(original.members[0].speed,513);
  assert.equal(original.matrix.length,18);
  assert.equal(original.matrix.find(x=>x.type==='Fairy')?.weak,3);
  for (let i=1;i<=6;i++) {
    const changed=teamReport(text,i);
    assert.equal(changed.members.filter(m=>m.changed).length,1);
    for (const line of changed.matrix) {
      const base=original.matrix.find(x=>x.type===line.type)!;
      assert.deepEqual(line.before,base.values);
      assert.deepEqual(line.values.filter((_,j)=>j+1!==i),base.values.filter((_,j)=>j+1!==i));
      assert(line.immune<=line.safe && line.weak+line.safe<=6);
    }
  }
});

test('estimated entry damage agrees with the pinned simulator before and after Tera',()=>{
  const text=exampleTeam(), team=Teams.pack(Teams.import(text)!);
  const battle=new Battle({formatid:toID('gen9ou'),seed:'1,2,3,4',p1:{name:'p1',team},p2:{name:'p2',team}});
  try {
    battle.makeChoices('team 4','team 1');
    const p=battle.p1.active[0];
    assert.equal(p.species.name,'Kyurem');
    for(const active of [false,true]){
      const row=teamReport(text,active?4:0).members[3];
      p.terastallized=active?'Ground':'';
      const hp=p.hp;
      battle.singleEvent('SwitchIn',battle.dex.conditions.get('stealthrock'),{},p);
      assert.equal(hp-p.hp,Math.floor(p.maxhp*row.rock));
      assert.equal(hp-p.hp,active?24:97);
    }
  } finally {battle.destroy();}
});

test('common immunities, intact items and exceptional move coverage',()=>{
  assert.equal(incoming('Fire',['Steel'],'Flash Fire',''),0);
  assert.equal(incoming('Ground',['Electric'],'Levitate',''),0);
  assert.equal(incoming('Ground',['Electric'],'Levitate','Iron Ball'),2);
  assert.equal(incoming('Ground',['Flying','Steel'],'','Iron Ball'),1);
  assert.equal(incoming('Ice',['Ground','Flying'],'Thick Fat',''),2);
  assert.equal(incoming('Ground',['Steel'],'','Air Balloon'),0);
  const m=teamReport('Kyurem @ Heavy-Duty Boots\nAbility: Pressure\nTera Type: Stellar\nEVs: 252 SpA / 252 Spe\nTimid Nature\n- Freeze-Dry\n- Draco Meteor',1);
  assert.equal(m.members[0].rock,0);
  assert.deepEqual(m.members[0].base,m.members[0].types);
  assert.equal(m.matrix.find(x=>x.type==='Water')?.coverage[0].name,'Freeze-Dry');
});

test('the packaged offense is the verified Showdown export and all six Tera views are legal',()=>{
  const {text,sha256}=JSON.parse(readFileSync('extension/evolution.json','utf8'));
  assert.equal(sha256,'989d0931a1060a6c51448bfc536b84b945997be5919e52523ec1792d1639ef35');
  assert.equal(createHash('sha256').update(text).digest('hex'),sha256);
  const report=teamReport(text);
  assert.deepEqual(report.members.map(x=>x.name),['Kyurem','Weavile','Kingambit','Darkrai','Glimmora','Raging Bolt']);
  for (const {slot,tera} of report.members) {
    const after=teamReport(text,slot);
    assert.deepEqual(after.members.filter(x=>x.changed).map(x=>x.types),[[tera]]);
  }
  const fighting=report.matrix.find(x=>x.type==='Fighting')!;
  assert.equal(fighting.weak,4);
  assert.equal(report.matrix.find(x=>x.type==='Ground')!.safe,0);
  assert.equal(teamReport(text,3).matrix.find(x=>x.type==='Fighting')!.values[2],0);
});
