-- Run on a disposable database after the room disabled formats migration.
begin;
insert into auth.users (id) values ('95920b55-2489-4887-8ea3-574cec64930c');

do $$
declare
    owner_id uuid := '95920b55-2489-4887-8ea3-574cec64930c';
    room_id uuid := 'a1a20b00-47ed-4536-a31f-7980d4757b33';
    card_room_id uuid := '6223503e-fec6-477c-ba61-feeadf88fdbf';
    questions jsonb := '[{"id":"q","type":"typed_recall","prompt":"Q","answer":"A"}]';
    invalid jsonb;
    written jsonb;
begin
    written := public.write_room(room_id, owner_id, null, jsonb_build_object('items', questions));
    if written->'disabled_formats' is distinct from '[]'::jsonb then
        raise exception 'New rooms must default to all formats enabled';
    end if;
    written := public.write_room(card_room_id, owner_id, null,
        '{"disabled_formats":["typing","multiple_choice"]}');
    if written->'disabled_formats' is distinct from '["typing","multiple_choice"]'::jsonb then
        raise exception 'Creation did not save both restrictions';
    end if;
    written := public.write_room(room_id, owner_id, 0, '{"disabled_formats":["typing"]}');
    if written->'disabled_formats' is distinct from '["typing"]'::jsonb
        or (written->>'edit_version')::integer <> 1 or written->'items' is distinct from questions then
        raise exception 'Format-only edit did not bump the version or preserve items';
    end if;
    if public.write_room(room_id, owner_id, 0, '{"disabled_formats":[]}') is not null then
        raise exception 'Stale format update succeeded';
    end if;
    written := public.write_room(room_id, owner_id, 1, '{"title":"Keep restrictions"}');
    if written->'disabled_formats' is distinct from '["typing"]'::jsonb then
        raise exception 'Omitted restrictions were cleared';
    end if;
    for invalid in select value from jsonb_array_elements(
        '["typing",null,["flashcard"],["typing","typing"],[null],[true]]'
    ) loop
        begin
            perform public.write_room(room_id, owner_id, 2, jsonb_build_object('disabled_formats', invalid));
            raise exception 'Invalid format restrictions accepted: %', invalid;
        exception when invalid_parameter_value or check_violation then null;
        end;
    end loop;
    written := public.write_room(room_id, owner_id, 2, '{"disabled_formats":[]}');
    if written->'disabled_formats' is distinct from '[]'::jsonb
        or (written->>'edit_version')::integer <> 3 or written->'items' is distinct from questions then
        raise exception 'Clearing restrictions did not preserve normalized items or version';
    end if;
end;
$$;
rollback;
