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
        b.requests = populate(&mut b.state);
        (b.event_filter, b.prefixed_filter) = resolve::events::filters(&b);
        b.conditions_changed();
        b.refresh_legal();
        Ok(b)
    }
}
