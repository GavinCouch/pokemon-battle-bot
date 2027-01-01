//! Compare hypothetical battles against player-visible Showdown requests.
use battle_engine::{
    protocol::{self, command_for, format_gimmick, index},
    sample,
};
use pikapro::{
    BattleRng, Seed, SideId,
    state::{SlotCondition as C, Volatiles},
};
use serde_json::json;

fn main() {
    protocol::run_search(false, |pos| {
        let mut rng = BattleRng::new(Seed::fast(pos.seed));
        let ctx = pos.channel.view_ctx();
        let mut missing = vec![];
        let mut extra = vec![];
        let mut type_checks = 0;
        let mut slots = vec![];
        let mut roster = vec![];
        let activations = sample::activations(pos.history, ctx.view.me);
        for draw in 0..3 {
            let mut b = sample::draw(
                &ctx,
                &mut rng,
                sample::before_upkeep(pos.history),
                activations,
                None,
            )
            .map_err(|e| format!("{e:?}"))?;
            let dex = b.format().dex;
            let gimmick = format_gimmick(b.format().id);
            if draw == 0 {
                for p in b.state().sides[0].team.iter() {
                    roster.push(json!({
                        "name": dex.species(p.species).name,
                        "hp": p.hp,
                        // A request shows the original stats during Transform.
                        "stats":p.volatile_counters.transform.map_or(p.stats.0, |t| t.stats.0),
                        "ability":dex.ability(p.ability).name,
                        "item":p.item.map_or("", |id|dex.item(id).name),
                        "moves":p.moves.iter().map(|mv| (dex.move_(mv.id).name,mv.pp)).collect::<Vec<_>>()
                    }));
                }
            }
            for k in 0..2 {
                let side = &b.state().sides[k];
                if draw == 0 {
                    let slot = &side.conditions.slots[0];
                    let active = &side.team[0];
                    let future = side.future_moves[0];
                    slots.push(json!({
                        "wishDue":slot.has(C::Wish).then_some(slot.wish.starting_turn+2),
                        "wisher":slot.has(C::Wish).then(|| dex.species(slot.wish.wisher).name),
                        "healingWish":slot.has(C::HealingWish),
                        "lunarDance":slot.has(C::LunarDance),
                        "reviving":slot.has(C::RevivalBlessing),
                        "transformed":active.volatile_counters.transform.map(|t|dex.species(t.species).name),
                        "originalMoves":active.volatile_counters.transform.map(|t| t.moves.iter().map(|m|dex.move_(m.id).name).collect::<Vec<_>>()),
                        "stats":active.stats.0,
                        "paradox":active.volatiles.has(Volatiles::PROTOSYNTHESIS | Volatiles::QUARK_DRIVE).then_some(active.volatile_counters.paradox_stat),
                        "booster":active.volatile_counters.paradox_booster,
                        "unburden":active.volatiles.has(Volatiles::UNBURDEN),
                        "abilityStats":battle_engine::evaluate::ability_stats(active),
                        "baseStats":active.set_stats.0,
                        "moves":active.moves.iter().map(|m|dex.move_(m.id).name).collect::<Vec<_>>(),
                        "foreseen":future.map(|f| f.ending_turn+1),
                        "roost":active.volatiles.has(Volatiles::ROOST),
                        "flying": active.types.contains(pikapro::data::Type::Flying)
                    }));
                }
                if let Some(m) = ctx.active_in(k, 0)
                    && !m.is_fainted()
                    && let Some(types) = m.types(ctx.tables)
                {
                    let p = &b.state().sides[k].team[0];
                    if types.set != p.types {
                        return Err(format!(
                            "Incorrect defensive types at turn {} side {k} species {:?} for {:?}: expected {:?} got {:?}",
                            ctx.view.turn(),
                            p.species,
                            m.species(),
                            types.set,
                            p.types
                        ));
                    }
                    type_checks += 1;
                }
            }
            let mask = protocol::playable(
                b.legal_actions(SideId::P1)
                    .slot(0)
                    .iter()
                    .fold(0u16, |m, a| m | (1 << index(*a))),
            );
            let actions: Vec<String> = (0..15)
                .filter(|i| (1 << i) & mask != 0)
                .map(|i| command_for(i, gimmick))
                .collect();
            for a in pos.legal {
                if !actions.contains(a) && !missing.contains(a) {
                    missing.push(a.clone());
                }
            }
            for a in actions {
                if !pos.legal.contains(&a) && !extra.contains(&a) {
                    extra.push(a);
                }
            }
            // A forced switch can leave the other side waiting. Snapshot
            // the pair before submitting the first choice.
            for _ in 0..10 {
                if b.result().is_some() {
                    break;
                }
                let pair = SideId::BOTH.map(|s| {
                    let l = b.legal_actions(s);
                    (!l.is_waiting()).then(|| l.sample(&mut rng))
                });
                for (s, c) in SideId::BOTH.into_iter().zip(pair) {
                    if let Some(c) = c {
                        b.submit(s, c).map_err(|e| format!("{e:?}"))?;
                    }
                }
            }
        }
        Ok(
            json!({"action":pos.legal[0],"roster":roster,"typeChecks":type_checks,"missing":missing,"extra":extra,"turn":ctx.view.turn(),"slots":slots}),
        )
    });
}
