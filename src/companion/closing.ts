// Post-decision notes for Gen 9 OU. Never query the referee, the search
// samples or the opponent's request. The labels below are Dex names only.
import { Dex } from '#showdown';
import type { PlayerView } from '../players';
import { types } from '../tactics/damage';
import { observe, type Mon } from '../tactics/view';

const dex = Dex.forFormat('gen9ou');
// Move type or effectiveness can depend on a mask, form, terrain, target
// or a special rule. Prefer omitting one candidate to a misleading line.
const exceptions = new Set([
  'terablast','revelationdance','weatherball','terrainpulse','ivycudgel','judgment',
  'ragingbull','multiattack','aurawheel','terastarstorm','technoblast','naturalgift',
  'hiddenpower','flyingpress','thousandarrows','shellsidearm','struggle',
]);
function attack(id:string) {
  const move = dex.moves.get(id);
  if (!move.exists || move.category==='Status' || !move.basePower || move.damage ||
      move.ignoreImmunity || exceptions.has(move.id)) return;
  return move;
}
function against(move: NonNullable<ReturnType<typeof attack>>, target:string[]) {
  if (!dex.getImmunity(move.type,target)) return 0;
  const freeze = move.id==='freezedry' && target.includes('Water');
  return 2**dex.getEffectiveness(move.type,target) * (freeze ? 4 : 1);
}

// Prefer a line that the fewest remaining species can resist, breaking
// ties by weaknesses, same-type bonus, priority, power and remaining HP.
// These comparisons describe a route for a later turn, not a legal order.
function route(allies: Mon[], enemies: Mon[]) {
  const options = allies.flatMap(mon => mon.moves.flatMap(id => {
    const move = attack(id);
    if (!move || move.basePower < 60 && move.priority <= 0) return [];
    const effects = enemies.map(enemy => against(move,types(enemy)));
    const stops = enemies.filter((_,i) => effects[i] < 1);
    const weak = effects.filter(n => n>1).length;
    const same = Number(mon.types.includes(move.type) || mon.tera===move.type);
    if (stops.length > 1 || stops.length===enemies.length || !weak && !same) return [];
    return [{mon,move,stops,weak,same}];
  }));
  options.sort((a,b)=>a.stops.length-b.stops.length || b.weak-a.weak || b.same-a.same ||
    b.move.priority-a.move.priority || b.move.basePower-a.move.basePower || b.mon.hp-a.mon.hp);
  const line = options[0];
  if (!line) return;
  const {mon,move,stops,weak} = line;
  const hit = mon.species + '’s ' + move.name;
  if (stops.length) {
    const [blocker] = stops;
    const verb = against(move,types(blocker)) ? 'resists' : 'is immune to';
    return 'Only ' + blocker.species + ' ' + verb + ' ' + hit + '. Watch for an opening once it faints.';
  }
  const summary = enemies.length===1 ? hit + (weak ? ' is super effective' : ' is neutral') +
    ' against ' + enemies[0].species + '.' :
    hit + ' hits all ' + enemies.length + ' remaining foes for at least neutral damage' +
      (weak ? ' and is super effective against ' + weak : '') + '.';
  return summary;
}

// A unique resistance is a resource. Only call out attacks already shown
// by a living foe. Recompute after every KO or public Terastallization.
function defense(allies: Mon[], enemies: Mon[], teraReady: boolean) {
  if (allies.length < 2) return;
  for (const foe of enemies) for (const id of foe.moves) {
    const move = attack(id);
    if (!move) continue;
    const answers = allies.filter(mon=>against(move,types(mon))<1);
    if (answers.length!==1 || !allies.some(mon=>against(move,types(mon))>1)) continue;
    const [answer] = answers;
    const lost = teraReady && answer.teraType && answer.teraType!=='Stellar' &&
      dex.types.isName(answer.teraType) && against(move,[answer.teraType])>=1;
    const verb = against(move,types(answer)) ? 'resists' : 'is immune to';
    return 'Only ' + answer.species + ' ' + verb + ' ' + foe.species + '’s revealed ' + move.name +
      '.' + (lost ? ' Tera ' + answer.teraType + ' would give that up.' : '');
  }
}

export function closingPlan(view: PlayerView) {
  if (view.request.teamPreview) return;
  const {us,them,foe} = observe(view,'gen9ou');
  const preview = view.events.filter(line=>line.startsWith('|poke|'+foe+'|'));
  // A truncated log, an unresolved alias or Illusion can attach a faint
  // or a move to the wrong team member. Suppress the whole readout then.
  if (!preview.length || preview.length>6 || preview.length!==them.length ||
      new Set(them.map(m=>dex.species.get(m.species).baseSpecies)).size!==preview.length ||
      [...them,...us].some(m=>!m.species || !types(m).length || types(m).some(t=>!dex.types.isName(t))) ||
      them.some(m=>dex.species.get(m.species).baseSpecies==='Zoroark') ||
      view.events.some(line=>line.startsWith('|-transform|') || line.includes('|typeadd|') ||
        line.includes('Revival Blessing') || line.startsWith('|replace|'))) return;
  // Some previews conceal the form and therefore the typing.
  for (const line of preview) {
    const name = line.split('|')[3]?.split(',')[0];
    if (!name?.endsWith('-*')) continue;
    const base = dex.species.get(name.slice(0,-2));
    if (base.otherFormes?.some(f=>dex.species.get(f).types.join()!==base.types.join()) &&
        !them.some(m=>dex.species.get(m.species).baseSpecies===base.name && m.entered>0)) return;
  }
  const allies = us.filter(m=>m.hp>0);
  const enemies = them.filter(m=>m.hp>0);
  if (!enemies.length || !allies.length ||
      enemies.length + view.events.filter(l=>l.startsWith('|faint|'+foe+'a:')).length!==them.length) return;
  const line = route(allies,enemies);
  const cover = defense(allies,enemies,!us.some(m=>m.tera) &&
    !view.events.some(e=>e.startsWith('|-terastallize|'+view.request.side.id+'a:')));
  if (line || cover) return { remaining:enemies.length,line,cover };
}
