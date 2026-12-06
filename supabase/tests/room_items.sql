-- Run with psql -v ON_ERROR_STOP=1 on a disposable database after the migration.
begin;

insert into auth.users (id) values
    ('554fb4d3-39bd-4553-bc94-9daa707b330f'),
    ('81f85a32-8aea-4df4-b768-a5192806d730');

insert into public.rooms (id, user_id, items) values
    ('e5768198-91db-4827-a802-7450fc3465f3', '554fb4d3-39bd-4553-bc94-9daa707b330f',
     '[{"id":"legacy","type":"typed_recall","prompt":"First","answer":"凝析","readings":["ぎょうせき"],"reading_version":2},
       {"id":"other","type":"typed_recall","prompt":"Second","answer":"two"}]'),
    ('7b3108cb-250d-49ec-b83c-52098730d790', '81f85a32-8aea-4df4-b768-a5192806d730',
     '[{"id":"legacy","type":"typed_recall","prompt":"Another room","answer":"three"}]');

do $$
declare
    original_id uuid;
begin
    select id into strict original_id from public.items
    where room_id = 'e5768198-91db-4827-a802-7450fc3465f3' and source_item_id = 'legacy';

    update public.rooms
    set items = jsonb_build_array(items->1, items->0 || '{"prompt":"Edited"}'::jsonb)
    where id = 'e5768198-91db-4827-a802-7450fc3465f3' and edit_version = 0;
    if not found then raise exception 'Room edit did not commit'; end if;

    if not exists (
        select 1 from public.items
        where id = original_id and position = 1 and question = 'Edited'
            and readings = array['ぎょうせき'] and reading_version = 2
    ) then
        raise exception 'The item UUID, edited position, or readings were lost';
    end if;

    update public.rooms set items = '[]'
    where id = 'e5768198-91db-4827-a802-7450fc3465f3' and edit_version = 0;
    if found then raise exception 'A stale editor overwrote the room'; end if;

    begin
        update public.rooms
        set items = items || '[{"id":"invalid","type":"other","prompt":"Q","answer":"A"}]'::jsonb
        where id = 'e5768198-91db-4827-a802-7450fc3465f3';
        raise exception 'Unsupported items were accepted';
    exception when invalid_parameter_value then null;
    end;

    if not exists (
        select 1 from public.rooms r
        where r.id = 'e5768198-91db-4827-a802-7450fc3465f3'
            and r.edit_version = 1 and jsonb_array_length(r.items) = 2
            and public.room_item_data(r) = r.items
    ) then
        raise exception 'A failed edit changed the room or its items';
    end if;
end
$$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"554fb4d3-39bd-4553-bc94-9daa707b330f"}', true);

do $$
begin
    if (select count(*) from public.items where room_id in (
        'e5768198-91db-4827-a802-7450fc3465f3', '7b3108cb-250d-49ec-b83c-52098730d790'
    )) <> 2 then
        raise exception 'An owner could not read only their own room items';
    end if;
    if has_table_privilege('public.items', 'INSERT,UPDATE,DELETE,TRUNCATE') then
        raise exception 'An authenticated role can write directly to items';
    end if;
end
$$;

select set_config('request.jwt.claims', '{"id":"7b3108cb-250d-49ec-b83c-52098730d790"}', true);

do $$
begin
    if not exists (
        select 1 from public.rooms r
        where r.id = '7b3108cb-250d-49ec-b83c-52098730d790'
            and public.room_item_data(r) = r.items
    ) or exists (
        select 1 from public.items where room_id = 'e5768198-91db-4827-a802-7450fc3465f3'
    ) then
        raise exception 'The room token was not confined to the authorized room';
    end if;
end
$$;

reset role;

update public.rooms set items = jsonb_build_array(items->1)
where id = 'e5768198-91db-4827-a802-7450fc3465f3';
delete from public.rooms where id = '7b3108cb-250d-49ec-b83c-52098730d790';

do $$
begin
    if exists (select 1 from public.items where room_id = '7b3108cb-250d-49ec-b83c-52098730d790')
       or (select count(*) from public.items where room_id = 'e5768198-91db-4827-a802-7450fc3465f3') <> 1
       or has_table_privilege('anon', 'public.items', 'SELECT') then
        raise exception 'Item deletion or anonymous access is incorrect';
    end if;
end
$$;

rollback;
