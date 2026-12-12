
DECLARE
    deleted_rows integer;
BEGIN
    IF p_user_id IS NULL OR p_room_id IS NULL THEN
        RAISE EXCEPTION 'User and room IDs are required';
    END IF;

    PERFORM pg_advisory_xact_lock(
        hashtextextended(p_user_id::text || ':' || p_room_id::text, 0)
    );

    DELETE FROM public.saved_rooms
    WHERE user_id = p_user_id
      AND room_id = p_room_id;

    GET DIAGNOSTICS deleted_rows = ROW_COUNT;

    IF deleted_rows > 0 THEN
        RETURN false;
    END IF;

    INSERT INTO public.saved_rooms (user_id, room_id)
    VALUES (p_user_id, p_room_id)
    ON CONFLICT DO NOTHING;

    RETURN true;
END;
