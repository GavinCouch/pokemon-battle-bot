// Integration hook appended to the pinned upstream battle module at
// build time. Only search calls this. Populate an independent sample
// before lead abilities run, then rebuild the engine's request cache.
impl Battle {
    /// Create an independent, hypothetical singles position for offline search.
    pub fn from_sample(
        mut format: Format,
        teams: [Team; 2],
        seed: Seed,
        populate: impl FnOnce(&mut BattleState) -> [Request; 2],
    ) -> Result<Self, TeamError> {
        let preview = format.team_preview;
        format.team_preview = crate::TeamPreview::All;
        let mut b = Battle::new(format, teams, BattleOptions::new(seed).without_events())?;
        b.format.team_preview = preview;
        // Team preview normally queues the lead switch-in phase. The
        // sample already contains an active pair and all public effects.
        b.queue.clear();
        b.requests = populate(&mut b.state);
        b.mid_turn = b.requests.iter().any(|r| matches!(r, Request::ForceSwitch { .. }));
        (b.event_filter, b.prefixed_filter) = resolve::events::filters(&b);
        b.conditions_changed();
        b.refresh_legal();
        Ok(b)
    }
}
