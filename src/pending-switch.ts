import type {ChoiceRequest} from '#showdown/side';
import {legalChoices} from './players';

// In singles a faster switch can activate Intimidate and Eject Pack before
// our own switch resolves. Showdown then requests a replacement without
// identifying which reserve our submitted switch has already claimed.
// Keep only our accepted order, its slot identities and a public cursor.
export class PendingSwitch {
  private order?: {side: string; slot: number; active: string; reserve: string; start: number};

  submitted(request: ChoiceRequest, action: string, at: number): void {
    this.order = undefined;
    if (request.teamPreview || request.wait || request.forceSwitch || request.active.length !== 1) return;
    const pick = /^switch ([2-6])$/.exec(action);
    if (!pick || !Number.isSafeInteger(at) || at < 0) return;
    const {id: side,pokemon} = request.side;
    const slot = Number(pick[1])-1;
    if (!pokemon[0]?.active || !pokemon[slot] || pokemon[slot].active) return;
    this.order = {side,slot,start:at,active:pokemon[0].ident,reserve:pokemon[slot].ident};
  }

  choices(request: ChoiceRequest, events: readonly string[]): string[] {
    const available = legalChoices(request);
    const pending = this.order;
    if (!pending || !request.forceSwitch || request.forceSwitch.length !== 1 ||
        !request.forceSwitch[0] || request.side.id !== pending.side) return available;
    const {side,active,reserve,slot,start} = pending;
    const team = request.side.pokemon;
    if (team[0]?.ident !== active || team[slot]?.ident !== reserve || team[0].reviving) return available;
    let ejected = false;
    for (let i = start; i < events.length; i++) {
      const [,kind,actor,item] = events[i].split('|');
      if (kind === 'turn' || kind === 'upkeep') return available;
      if (!actor?.startsWith(side+'a: ')) continue;
      if (kind === 'switch' || kind === 'drag' || kind === 'faint') return available;
      if (kind === '-enditem' && item === 'Eject Pack') ejected = true;
    }
    if (!ejected) return available;
    const filtered = available.filter(command => command !== 'switch '+(slot+1));
    if (filtered.length === 0) throw Error('No uncommitted Eject Pack replacement');
    return filtered;
  }
}
