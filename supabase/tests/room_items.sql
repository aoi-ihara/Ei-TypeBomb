-- Run on a disposable database after the normalized write migration.
begin;
insert into auth.users (id) values
    ('554fb4d3-39bd-4553-bc94-9daa707b330f'),
    ('81f85a32-8aea-4df4-b768-a5192806d730');

do $$
declare
    owner_id uuid := '554fb4d3-39bd-4553-bc94-9daa707b330f';
    other_id uuid := '81f85a32-8aea-4df4-b768-a5192806d730';
    room_id1 uuid := 'e5768198-91db-4827-a802-7450fc3465f3';
    room_id2 uuid := '7b3108cb-250d-49ec-b83c-52098730d790';
    initial jsonb := '[{"id":"legacy","type":"typed_recall","prompt":"First","answer":"凝析","readings":["ぎょうせき"],"reading_version":2},{"id":"other","type":"typed_recall","prompt":"Second","answer":"two"}]';
    edited jsonb;
    saved jsonb;
    original_id uuid;
begin
    saved := public.write_room(room_id1, owner_id, null, jsonb_build_object('items', initial));
    if (saved->>'edit_version')::integer <> 0 or saved->'items' is distinct from initial then
        raise exception 'Creation did not preserve items or version';
    end if;
    perform public.write_room(room_id2, other_id, null, jsonb_build_object('items', jsonb_build_array(initial->0)));
    select id into strict original_id from public.items where room_id = room_id1 and source_item_id = 'legacy';
    edited := jsonb_build_array(initial->1, initial->0 || '{"prompt":"Edited"}');
    saved := public.write_room(room_id1, owner_id, 0, jsonb_build_object('title','Changed','items',edited));
    if saved->'items' is distinct from edited or (saved->>'edit_version')::integer <> 1 then
        raise exception 'Atomic update failed';
    end if;
    if not exists (select 1 from public.items where id = original_id and position = 1
        and question = 'Edited' and readings = array['ぎょうせき'] and reading_version = 2) then
        raise exception 'Stable item ID or readings lost';
    end if;
    if public.write_room(room_id1, owner_id, 0, '{"items":[]}') is not null
       or public.write_room(room_id1, other_id, 1, '{"items":[]}') is not null then
        raise exception 'Stale or unauthorized write succeeded';
    end if;
    begin
        perform public.write_room(room_id1, owner_id, 1,
            '{"title":"Must roll back","items":[{"id":"bad","type":"other","prompt":"Q","answer":"A"}]}');
        raise exception 'Unsupported item accepted';
    exception when invalid_parameter_value then null;
    end;
    if not exists (select 1 from public.rooms r where id = room_id1 and edit_version = 1
        and item_count = 2 and title = 'Changed' and items = '[]'::jsonb
        and public.room_item_data(r) = edited) then
        raise exception 'Failed edit changed data or legacy JSON was written';
    end if;
    if (select public.room_mastery_item_ids(r) from public.rooms r where id = room_id1)
        is distinct from array['other', 'legacy'] then
        raise exception 'Mastery item IDs lost original IDs or position order';
    end if;
    saved := public.write_room(room_id1, owner_id, 1, jsonb_build_object('items',edited));
    if (saved->>'edit_version')::integer <> 1 then raise exception 'No-op changed version'; end if;
    saved := public.write_room(room_id1, owner_id, 1, jsonb_build_object('items',jsonb_build_array(edited->1)));
    if (saved->>'edit_version')::integer <> 2
       or (select item_count from public.rooms where id = room_id1) <> 1 then
        raise exception 'Deletion did not update version or count';
    end if;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"554fb4d3-39bd-4553-bc94-9daa707b330f"}', true);
do $$
begin
    if (select count(*) from public.items where room_id in (
        'e5768198-91db-4827-a802-7450fc3465f3', '7b3108cb-250d-49ec-b83c-52098730d790')) <> 1
       or has_table_privilege('public.items', 'INSERT,UPDATE,DELETE,TRUNCATE')
       or has_function_privilege('public.write_room(uuid,uuid,bigint,jsonb)', 'EXECUTE') then
        raise exception 'Owner access or write grants are incorrect';
    end if;
end;
$$;
select set_config('request.jwt.claims', '{"id":"7b3108cb-250d-49ec-b83c-52098730d790"}', true);
do $$
begin
    if not exists (select 1 from public.rooms r where r.id = '7b3108cb-250d-49ec-b83c-52098730d790'
        and jsonb_array_length(public.room_item_data(r)) = 1)
       or exists (select 1 from public.items where room_id = 'e5768198-91db-4827-a802-7450fc3465f3') then
        raise exception 'Room token escaped its room';
    end if;
end;
$$;
reset role;
delete from public.rooms where id = '7b3108cb-250d-49ec-b83c-52098730d790';
do $$
begin
    if exists (select 1 from public.items where room_id = '7b3108cb-250d-49ec-b83c-52098730d790')
       or has_table_privilege('anon', 'public.items', 'SELECT')
       or has_function_privilege('anon', 'public.room_mastery_item_ids(public.rooms)', 'EXECUTE')
       or has_function_privilege('authenticated', 'public.room_mastery_item_ids(public.rooms)', 'EXECUTE')
       or not has_function_privilege('service_role', 'public.room_mastery_item_ids(public.rooms)', 'EXECUTE') then
        raise exception 'Cascade or anonymous permissions incorrect';
    end if;
end;
$$;

-- A worker must not persist scores computed against an obsolete taxonomy.
do $tag_test$
declare
    target_id uuid := 'e5768198-91db-4827-a802-7450fc3465f3';
    master_before jsonb;
    master_after jsonb;
    version_text text;
    state_before jsonb;
begin
    update public.rooms set visibility = 'public' where id = target_id;
    select edit_version::text into version_text from public.rooms where id = target_id;
    select jsonb_agg(jsonb_build_object(
        'category', category, 'tags', tags, 'question_template', question_template
    ) order by category) into master_before from public.tags;
    update public.tags set question_template = question_template || ' (fixture)'
    where category = (select min(category) from public.tags);
    select jsonb_agg(jsonb_build_object(
        'category', category, 'tags', tags, 'question_template', question_template
    ) order by category) into master_after from public.tags;

    if public.save_room_tag_analysis_checked(target_id, version_text, '{}'::jsonb, master_before) then
        raise exception 'Stale taxonomy accepted';
    end if;
    if not public.save_room_tag_analysis_checked(target_id, version_text, '{}'::jsonb, master_after) then
        raise exception 'Current taxonomy rejected';
    end if;
    if has_function_privilege('anon', 'public.save_room_tag_analysis_checked(uuid,text,jsonb,jsonb)', 'EXECUTE')
       or has_function_privilege('authenticated', 'public.save_room_tag_analysis_checked(uuid,text,jsonb,jsonb)', 'EXECUTE') then
        raise exception 'Unexpected taxonomy save grant';
    end if;

    select to_jsonb(s) into state_before from etb_room_tag_jobs.dispatch_state s where singleton;
    begin
        perform etb_room_tag_jobs.dispatch('http://example.invalid', true);
        raise exception 'Plain HTTP endpoint accepted';
    exception when invalid_parameter_value then null;
    end;
    if state_before is distinct from (select to_jsonb(s) from etb_room_tag_jobs.dispatch_state s where singleton) then
        raise exception 'Invalid endpoint changed dispatch state';
    end if;
end;
$tag_test$;

rollback;
