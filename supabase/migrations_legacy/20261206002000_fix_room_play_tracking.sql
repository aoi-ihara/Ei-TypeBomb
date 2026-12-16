-- Keep the revision trigger consistent with the production whitelist.
-- Activity and generated metadata are not edits.
CREATE OR REPLACE FUNCTION public.bump_ei_typebomb_room_edit_version()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $revision$
BEGIN
    IF (NEW.items, NEW.link, NEW.title, NEW.explanation, NEW.visibility,
        NEW.is_public, NEW.password, NEW.max_players, NEW.bomb_count, NEW.game_duration)
        IS DISTINCT FROM
       (OLD.items, OLD.link, OLD.title, OLD.explanation, OLD.visibility,
        OLD.is_public, OLD.password, OLD.max_players, OLD.bomb_count, OLD.game_duration)
    THEN
        NEW.edit_version := OLD.edit_version + 1;
    ELSE
        NEW.edit_version := OLD.edit_version;
    END IF;
    RETURN NEW;
END;
$revision$;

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
        UPDATE public.ei_typebomb_rooms AS rooms
        SET played_at = GREATEST(rooms.played_at, statement_timestamp())
        WHERE rooms.id = p_room_id
          AND p_play_mode IN ('online', 'offline')
        RETURNING rooms.id, rooms.visibility
    )
    INSERT INTO public.ei_typebomb_room_play_events (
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

-- Recover known activity without fabricating play events or resetting newer
-- timestamps. Historical guest/private plays with no record cannot be inferred.
WITH activity AS (
    SELECT room_id, max(activity_at) AS last_activity
    FROM (
        SELECT room_id, created_at AS activity_at
        FROM public.ei_typebomb_room_play_events
        WHERE created_at <= statement_timestamp()
        UNION ALL
        SELECT room_id, last_reviewed_at
        FROM public.ei_typebomb_item_memory
        WHERE last_reviewed_at <= statement_timestamp()
        UNION ALL
        SELECT room_id, last_presented_at
        FROM public.ei_typebomb_item_memory
        WHERE last_presented_at <= statement_timestamp()
    ) AS known
    GROUP BY room_id
)
UPDATE public.ei_typebomb_rooms AS rooms
SET played_at = activity.last_activity
FROM activity
WHERE rooms.id = activity.room_id
  AND (rooms.played_at IS NULL OR rooms.played_at < activity.last_activity);
