// Appended to the pinned resolution module. The mid-turn queue must
// include end-of-turn effects even when both actors have already moved.
pub(crate) fn resume_pivot(battle: &mut Battle, reply: Option<SlotAction>) {
    if let Some(action) = reply {
        add_slot_action(battle, SideId::P2, 0, action, false);
    }
    queue::add_choice(battle, Action::new(ActionKind::Residual, None));
}
