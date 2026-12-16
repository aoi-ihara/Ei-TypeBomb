-- Also fence writes from clients that still use the previous upsert.
-- PostgreSQL runs this after locking the conflicting row.
create function public.keep_newer_ei_typebomb_item_memory()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    return null;
end;
$$;

revoke execute on function public.keep_newer_ei_typebomb_item_memory() from public, anon, authenticated, service_role;

create trigger keep_newer_ei_typebomb_item_memory
before update on public.item_memory
for each row
when (new.updated_at <= old.updated_at)
execute function public.keep_newer_ei_typebomb_item_memory();

-- A successful authorized room entry updates activity for every visibility.
-- Only public entries contribute to recommendation statistics. NULL user_id
-- is deliberate for guests. The update and insert are atomic.
CREATE OR REPLACE FUNCTION public.record_ei_typebomb_room_play(
    p_room_id uuid,
    p_user_id uuid,
    p_play_mode text
)
RETURNS void
LANGUAGE sql
SECURITY INVOKER
SET search_path TO ''
AS $record_room_play$
    WITH played AS (
        UPDATE public.rooms AS rooms
        SET played_at = GREATEST(rooms.played_at, statement_timestamp())
        WHERE rooms.id = p_room_id
          AND p_play_mode IN ('online', 'offline')
        RETURNING rooms.id, rooms.visibility
    )
    INSERT INTO public.room_play_events (
        room_id, user_id, play_mode
    )
    SELECT played.id, p_user_id, p_play_mode
    FROM played
    WHERE played.visibility = 'public';
$record_room_play$;

-- Only the trusted server may call the RPC or write recommendation events.
REVOKE ALL ON FUNCTION public.record_ei_typebomb_room_play(uuid, uuid, text)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_ei_typebomb_room_play(uuid, uuid, text)
    TO service_role;

-- These RPCs reference relations that are absent in both hosted projects.
-- There are no ETB callers. RESTRICT (the default) guards external DB dependencies.
drop function public.get_post_details_from_ids(uuid[], uuid);
drop function public.get_posts_from_user(uuid, uuid);
drop function public.toggle_rc_save(uuid, uuid);
drop function public.increment_cd_user_point(uuid, smallint);
drop function public.increment_station_rank_count(bigint);
drop function public.update_train_melody_system_uuid(uuid, integer);
drop function public.redeem_ei_typebomb_join_grant(text);
