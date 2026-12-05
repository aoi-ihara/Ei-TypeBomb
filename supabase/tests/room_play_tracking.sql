-- Run with psql -v ON_ERROR_STOP=1 against a disposable migrated database.
BEGIN;

INSERT INTO auth.users (id)
VALUES ('33b8b703-9a2d-4d8d-bb61-7bbb2d0ea844');

INSERT INTO public.ei_typebomb_rooms
    (id, user_id, title, link, visibility, is_public, password, played_at, updated_at, edit_version)
VALUES
    ('e0c63ee6-f3e5-4a8f-817e-a8fb7d7ab39d', '33b8b703-9a2d-4d8d-bb61-7bbb2d0ea844',
     'Public tracking test', 'play-test-public', 'public', true, null, '2025-01-01', '2025-01-01', 3),
    ('ff1347fa-e078-437c-8805-92896906f06d', '33b8b703-9a2d-4d8d-bb61-7bbb2d0ea844',
     'Unlisted tracking test', 'play-test-unlisted', 'unlisted', false, null, '2025-01-01', '2025-01-01', 3),
    ('59a4d21a-b9f4-48aa-a9ba-afca2626b15c', '33b8b703-9a2d-4d8d-bb61-7bbb2d0ea844',
     'Private tracking test', 'play-test-private', 'private', false, 'test-hash', '2025-01-01', '2025-01-01', 3);

SET LOCAL ROLE service_role;
SELECT public.record_ei_typebomb_room_play('e0c63ee6-f3e5-4a8f-817e-a8fb7d7ab39d', null, 'online');
SELECT public.record_ei_typebomb_room_play('e0c63ee6-f3e5-4a8f-817e-a8fb7d7ab39d', null, 'offline');
SELECT public.record_ei_typebomb_room_play('e0c63ee6-f3e5-4a8f-817e-a8fb7d7ab39d', '33b8b703-9a2d-4d8d-bb61-7bbb2d0ea844', 'offline');
SELECT public.record_ei_typebomb_room_play('ff1347fa-e078-437c-8805-92896906f06d', null, 'offline');
SELECT public.record_ei_typebomb_room_play('59a4d21a-b9f4-48aa-a9ba-afca2626b15c', null, 'online');
SELECT public.record_ei_typebomb_room_play('e0c63ee6-f3e5-4a8f-817e-a8fb7d7ab39d', null, 'invalid');
SELECT public.record_ei_typebomb_room_play('00000000-0000-4000-8000-000000000000', null, 'online');
RESET ROLE;

DO $$
BEGIN
    IF (SELECT count(*) FROM public.ei_typebomb_room_play_events
        WHERE room_id = 'e0c63ee6-f3e5-4a8f-817e-a8fb7d7ab39d') <> 3
        OR (SELECT count(*) FROM public.ei_typebomb_room_play_events
            WHERE room_id = 'e0c63ee6-f3e5-4a8f-817e-a8fb7d7ab39d' AND user_id IS NULL) <> 2
    THEN
        RAISE EXCEPTION 'Public guest/signed-in plays were not counted correctly';
    END IF;

    IF EXISTS (SELECT 1 FROM public.ei_typebomb_room_play_events
               WHERE room_id IN ('ff1347fa-e078-437c-8805-92896906f06d', '59a4d21a-b9f4-48aa-a9ba-afca2626b15c'))
    THEN
        RAISE EXCEPTION 'Non-public entries polluted recommendation statistics';
    END IF;

    IF (SELECT count(*) FROM public.ei_typebomb_rooms
        WHERE user_id = '33b8b703-9a2d-4d8d-bb61-7bbb2d0ea844'
          AND played_at >= transaction_timestamp()
          AND updated_at = '2025-01-01'::timestamptz
          AND edit_version = 3) <> 3
    THEN
        RAISE EXCEPTION 'Activity was not updated or modified edit metadata';
    END IF;

    IF has_function_privilege('anon', 'public.record_ei_typebomb_room_play(uuid,uuid,text)', 'EXECUTE')
        OR has_function_privilege('authenticated', 'public.record_ei_typebomb_room_play(uuid,uuid,text)', 'EXECUTE')
    THEN
        RAISE EXCEPTION 'Untrusted role can record arbitrary play events';
    END IF;
END
$$;

ROLLBACK;
