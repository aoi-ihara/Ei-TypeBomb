# Tag-based multiple choice distractors

Online and offline use the same choice generator. The current answer's tag scores act as the query in the existing room-search weighted log-overlap formula (floor 15, category cutoff 0.3, epsilon 0.01). Item tag categories currently all use weight 1. The score is not a probability: larger (closer to zero) means more similar. Choose uniformly from answers at or above the threshold, then fill any missing slots uniformly from the remaining distinct answers in the same room. No new Jev requests or relation table reads/writes.

PostHog: `etb-distractor-selection`. Recommended JSON payload: `{"minimumScore":-5}`. The earlier `{"similarityStrength":5}` means a log-loss budget of 5 (threshold -5). Default: -5 when the flag has no valid payload, is disabled or cannot be fetched. Assignment is room-scoped via a hashed ID; the server snapshots the evaluated threshold with the room so all players and replacement servers reproduce the same online choices. Updates take effect when a new room/play session loads.

Only the authorized room's items are read. Stale or missing tags are ignored, and rooms of every visibility use the same fallback. Item IDs are mapped using source_item_id (or the database ID). No changes to tag creation or its visibility restrictions.

Deploy frontend, Node and Workers together: older frontend versions do not understand the new snapshot configuration. Existing snapshots without a config keep the original random order. No database migration is needed in the current hosted projects; local projects without item tag columns fall back to random.
