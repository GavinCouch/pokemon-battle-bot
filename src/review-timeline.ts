// All paths into this report are post-game diagnostics. Keep only selected
// public event descriptions and reviewed scores. Do not embed orders,
// player identities, requests, private team details or model commands.
import assert from 'node:assert/strict';
import type { Side } from './battle';
import type { VerifiedComparison } from './loss-review';

type Actor = 0|1|2; // field, selected player, opponent
type Event = [actor:Actor, text:string];
type Active = {name:string; hp:string};
const seat = (id:string) => /^p([12])a?: /.exec(id)?.[1];
const name = (s:string) => s.replace(/^p[12]a?: /,'').slice(0,72);
const short = (s:string) => s.slice(0,96);
function hp(s:string) {
  if (s.endsWith(' fnt')) return '0%';
  const m=/^(\d+)\/(\d+)(?: ([a-z]+))?$/.exec(s);
  if (!m || +m[2]===0) return '';
  const value=Math.round(+m[1]/+m[2]*100);
  return value+'%'+(m[3]?' '+m[3].toUpperCase():'');
}

const stats:Record<string,string>={atk:'Attack',def:'Defense',spa:'Sp. Atk',spd:'Sp. Def',spe:'Speed',
  accuracy:'accuracy',evasion:'evasion'};
const statuses:Record<string,string>={brn:'burned',par:'paralyzed',psn:'poisoned',tox:'badly poisoned',
  slp:'asleep',frz:'frozen'};

export function timeline(events:readonly string[], turn:number, side:Side) {
  const state = new Map<Actor,Active>();
  const frames:Event[][]=[];
  let before:Active[]|undefined;
  let lines:Event[]|undefined;
  const actor=(id:string):Actor => !seat(id)?0:'p'+seat(id)===side?1:2;
  for (const event of events) {
    const [,key,a='',b='',c='']=event.split('|');
    if(key==='turn') {
      if(Number(a)<turn) continue;
      assert.equal(+a,turn+frames.length,'Unexpected public turn sequence');
      if (!before) before=([1,2] as const).map(k=>state.get(k)??{name:'Unknown',hp:''});
      frames.push(lines=[]);
      continue;
    }
    const k=actor(a), mon=name(a);
    const add=(text:string,who=k)=>{if(lines) lines.push([who,short(text)]);};
    // Always replace state values so later events cannot change the snapshot.
    if (key==='switch'||key==='drag'||key==='replace') {
      const species=b.split(',')[0]||mon;
      if(k) state.set(k,{name:short(species),hp:hp(c)});
      add((key==='replace'?'Revealed ':key==='drag'?'Forced in ':'Sent out ')+species);
    } else if (key==='detailschange'||key==='-formechange') {
      const species=b.split(',')[0];
      if(k) state.set(k,{name:short(species),hp:state.get(k)?.hp??''});
      add(mon+' changed form to '+species);
    } else if (key==='-sethp') {
      const parts=event.split('|');
      for (const i of [2,4]) {
        const id=parts[i]??'', who=actor(id), health=hp(parts[i+1]??'');
        if (!who||!health||!/^p[12]a: /.test(id)) continue;
        state.set(who,{name:state.get(who)?.name??name(id),hp:health});
        add(name(id)+' at '+health,who);
      }
    } else if (key==='-heal'||key==='-damage') {
      const health=hp(b);
      const old=state.get(k);
      // A party member may regain HP on the bench. Never replace the
      // active combatant on the strength of a party-only health update.
      if(k && /^p[12]a: /.test(a)) state.set(k,{name:old?.name??mon,hp:health});
      if (health) add(mon+(key==='-heal'?' recovered to ':' at ')+health);
    } else if (key==='faint') {
      if(k) state.set(k,{name:state.get(k)?.name??mon,hp:'0%'});
      add(mon+' fainted');
    } else if (key==='move') add(mon+' used '+b);
    else if (key==='-terastallize') add(mon+' became Tera '+b);
    else if (key==='cant') add(mon+' could not act');
    else if (key==='-miss') add((mon||'Attack')+' missed');
    else if (key==='-immune') add(mon+' was immune');
    else if (key==='-fail') add('The action failed');
    else if (key==='-crit') add('Critical hit on '+mon);
    else if (key==='-supereffective') add('Super effective against '+mon);
    else if (key==='-resisted') add(mon+' resisted the hit');
    else if (key==='-status'||key==='-curestatus') {
      const unit=state.get(k);
      if(unit && /^p[12]a: /.test(a)) {
        const rest=key==='-status' && Object.hasOwn(statuses,b)?' '+b.toUpperCase():'';
        state.set(k,{name:unit.name,hp:unit.hp.split(' ')[0]+rest});
      }
      add(key==='-status'?mon+' is '+(Object.hasOwn(statuses,b)?statuses[b]:b):mon+' recovered from its status');
    }
    else if (key==='-boost'||key==='-unboost') {
      add(mon+' '+(Object.hasOwn(stats,b)?stats[b]:b)+(key==='-boost'?' +':' −')+c);
    } else if (key==='-weather' && b!=='[upkeep]') {
      if(a==='none') add('Weather ended',0);
      else if (a) add('Weather changed to '+a,0);
    } else if (key==='-sidestart'||key==='-sideend') {
      const effect=b.replace(/^move: /,'');
      add(effect+(key==='-sidestart'?' started':' ended'));
    } else if(key==='-enditem') add(mon+' lost '+b);
    else if(key==='-item') add(mon+' held '+b);
    else if(key==='-activate' && /^move: /.test(b)) add(mon+' activated '+b.slice(6));
  }
  assert(before && frames.length,'Missing intervention turn');
  return {before,frames};
}

export function card(x:VerifiedComparison) {
  const {source,ownAlive,change,teraAvailable}=x;
  const {seed,side,turn,before,after,tag}=source;
  assert(Number.isSafeInteger(seed) && (side==='p1'||side==='p2'));
  assert(Number.isSafeInteger(turn) && turn>0);
  for (const p of [before,after]) assert(p!==undefined && Number.isFinite(p) && p>=0 && p<=1);
  const [left,right]=x.lines.map(line=>timeline(line.events,turn,side));
  assert.deepEqual(left.before,right.before,'Different boards before the choice');
  const lines=x.lines.map(({action,score,turns},i)=>{
    const {frames}=i?right:left;
    assert([0,.5,1].includes(score) && frames.length===turns-turn+1);
    return {action,score,turns,frames};
  });
  return {seed,side,turn,before,after,tag,ownAlive,change,teraAvailable,active:left.before,lines};
}

export function safeData(value:unknown) {
  return JSON.stringify(value).replace(/</g,'\\u003c').replace(/>/g,'\\u003e')
    .replace(/&/g,'\\u0026').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
}
