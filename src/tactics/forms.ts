import { toID } from '#showdown';
import type { Board, Mon } from './view';

export function transform(board: Board, user: Mon, mechanic: string) {
  if (mechanic === 'terastallize') return { ...user, tera: user.teraType };
  if (mechanic === 'dynamax') return { ...user, max: user.max * 2 };
  if (mechanic !== 'ultra' && !mechanic?.startsWith('mega')) return user;
  const item = board.dex.items.get(user.item);
  const old = board.dex.species.get(user.species);
  const fallback = user.species + '-Mega' + (mechanic === 'megax' ? '-X' : mechanic === 'megay' ? '-Y' : '');
  const name = mechanic === 'ultra' ? 'Necrozma-Ultra' : item.megaStone?.[old.name] ?? fallback;
  const form = board.dex.species.get(name);
  if (!form.exists) return user;
  const stats = { ...user.stats };
  for (const key of ['atk', 'spa', 'def', 'spd', 'spe'] as const) {
    stats[key] += Math.round(2 * (form.baseStats[key] - old.baseStats[key]) * user.level / 100);
  }
  return { ...user, stats, id: form.id, species: form.name, types: [...form.types],
    ability: toID(form.abilities[0]) };
}
