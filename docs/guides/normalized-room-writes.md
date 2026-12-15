# Normalized room writes: deployment checklist

The web editor, MCP, and readings backfill now use service-only `write_room`.
The existing computed read projection remains compatible with clients.

1. Pause all room writes (including MCP/backfill) and back up both room JSON and item rows.
2. Confirm both environments already have the normalized item columns, FK, read projection and RLS from the prior migration. Do not rerun the prior non-idempotent migration on a partially migrated production database.
3. Apply the new migration. It reconciles pre-cutover JSON writes; if any mismatched normalized row was updated after its room, it aborts for manual reconciliation. Review both sides before retrying.
4. Deploy this app version before allowing writes again. The legacy application must not be allowed to write after the cutover.
5. Invalidate cached room payloads and confirm editor/MCP saves, item IDs, item counts, edit versions, and tag analysis.
6. Keep the legacy JSON column as recovery data only. Remove it in a separate migration once all remaining consumers and rollback requirements are audited. Do not roll back to the legacy writer without a reverse migration.

This migration does not drop the old JSON column or broaden client item-write grants.
