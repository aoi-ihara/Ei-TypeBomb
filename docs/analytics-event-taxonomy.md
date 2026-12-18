# ETB analytics events

Use snake_case, resource_action. Do not use UI text as a game lifecycle signal.
All game events require mode, format, visibility and room_id. Online format is always typing; offline input/selection/card map to typing/choice/card.

- game_started: a participating player begins a game, once per online game ID or offline practice visit.
- game_finished: online only, authoritative game end.
- game_won / game_lost: online only, exactly one outcome following game_finished.
- game_quited: started game abandoned or cancelled; offline has no finished event.
- item_answered: replaces word_succeeded, word_reviewed and playground_item_recalled; retain existing memory-model diagnostic properties for typing. Choice/card completion includes correctness and hint use.
- memory_item_suspended, memory_sync_succeeded, memory_sync_failed, memory_load_failed: preserve diagnostics and sampling.
- room_created, room_updated, room_deleted, room_visibility_changed, room_saved_toggled, room_entered, room_link_copied, room_qr_opened, room_editor_opened, room_spectating_started: room usage.
- items_imported: after successful parsing and addition, not on button press. Other editor events use item/items rather than word/words.
- server_connected: use server (primary/secondary/fallback); connection_recovery_started, connection_recovery_failed, connection_snapshot_recovered; server_health_checked.
- signed_in, signed_out: successful auth operations.
- room_authenticated and automatic $pageleave are disabled. Automatic $pageview uses history_change to track initial page loads and client-side navigation. New pageviews use `page_route` for page filters. Static pages use paths such as `/account`, and dynamic pages use templates such as `/@:username/:link/online`. URLs, queries, referrers, and titles are excluded. Existing historical events are retained.

## PostHog migration

After deployment, update the play-count insight to count game_started. For historical comparison, combine the legacy playground_game_started and new game_started with an explicit deployment cutoff (historical game_started only counted host clicks and may contain server events). Do not sum finished or outcome events with starts. Update other saved insights that reference renamed events. Update page-specific $pageview insights to filter on `page_route` for new events. The December 2026 capture gap represents missing data. Do not reinterpret a game count as visits. Do not delete historical events. Existing DB recommendation analytics are separate.
