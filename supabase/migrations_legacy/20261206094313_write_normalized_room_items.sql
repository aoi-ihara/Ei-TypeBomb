-- Cut over to normalized items. Apply with room writes paused until the
-- matching application has been deployed. Retain the legacy JSON for recovery.
begin;
lock table public.rooms in share row exclusive mode;
lock table public.items in share row exclusive mode;

create schema if not exists room_item_internal;
revoke all on schema room_item_internal from public, anon, authenticated;
grant usage on schema room_item_internal to service_role;

create or replace function room_item_internal.replace_items(p_room_id uuid, p_items jsonb)
returns void
language plpgsql
set search_path = ''
as $sync$
begin
    if jsonb_typeof(p_items) is distinct from 'array' then
        raise exception 'Invalid item array' using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_array_elements(p_items) e(item)
               where nullif(e.item->>'id', '') is null)
       or (select count(*) from jsonb_array_elements(p_items)) <>
          (select count(distinct e.item->>'id') from jsonb_array_elements(p_items) e(item)) then
        raise exception 'Item IDs must be nonempty and unique' using errcode = '22023';
    end if;
    -- Within one room, the source ID is the stable ID used by the editor and
    -- learning history. The database primary key remains stable across edits.
    delete from public.items i
    where i.room_id = p_room_id
      and not exists (
          select 1
          from jsonb_array_elements(p_items) as e(item)
          where e.item->>'id' = coalesce(i.source_item_id, i.id::text)
      );

    insert into public.items as stored (
        id, room_id, position, question, answer, source_item_id, readings, reading_version
    )
    select coalesce(i.id, gen_random_uuid()), p_room_id, (e.ordinality - 1)::integer,
        e.item->>'prompt', e.item->>'answer', e.item->>'id',
        case when e.item ? 'readings' then array(
            select reading
            from jsonb_array_elements_text(e.item->'readings')
                with ordinality as r(reading, ordinality)
            order by ordinality
        ) end,
        (e.item->>'reading_version')::integer
    from jsonb_array_elements(p_items) with ordinality as e(item, ordinality)
    left join public.items i
        on i.room_id = p_room_id and coalesce(i.source_item_id, i.id::text) = e.item->>'id'
    on conflict (id) do update set
        position = excluded.position,
        question = excluded.question,
        answer = excluded.answer,
        source_item_id = excluded.source_item_id,
        readings = excluded.readings,
        reading_version = excluded.reading_version,
        updated_at = now()
    where stored.room_id = excluded.room_id
      and (stored.position, stored.question, stored.answer, stored.source_item_id,
           stored.readings, stored.reading_version) is distinct from
          (excluded.position, excluded.question, excluded.answer, excluded.source_item_id,
           excluded.readings, excluded.reading_version);

    if (select public.room_item_data(r) from public.rooms r where r.id = p_room_id) is distinct from p_items then
        raise exception 'Room items cannot be represented by public.items'
            using errcode = '22023';
    end if;
end;
$sync$;

revoke execute on function room_item_internal.replace_items(uuid, jsonb)
from public, anon, authenticated, service_role;
grant execute on function room_item_internal.replace_items(uuid, jsonb) to service_role;


-- The legacy application wrote rooms.items. Recover writes made before the
-- cutover, including writes that did not have a synchronization trigger.
-- Do not guess which version is newer if normalized data was edited later.
do $reconcile$
declare
    r public.rooms;
begin
    for r in select * from public.rooms r0
             where public.room_item_data(r0) is distinct from r0.items
    loop
        if exists (select 1 from public.items i where i.room_id = r.id
                   and i.updated_at > r.updated_at) then
            raise exception 'Manual reconciliation required for room %', r.id;
        end if;
        perform room_item_internal.replace_items(r.id, r.items);
    end loop;
end;
$reconcile$;

drop trigger if exists sync_normalized_room_items on public.rooms;
drop function if exists room_item_internal.on_room_write();
drop function if exists room_item_internal.sync_items(public.rooms);

-- The stored count must no longer be generated from the legacy JSON.
alter table public.rooms alter column item_count drop expression if exists;
alter table public.rooms alter column item_count set default 0;
update public.rooms r set item_count = (
    select count(*)::integer from public.items i where i.room_id = r.id
);
alter table public.rooms alter column item_count set not null;

-- Keep metadata-only writes compatible with the previous optimistic lock.
-- Only trusted server writers may explicitly advance the version for item edits.
create or replace function public.bump_ei_typebomb_room_edit_version()
returns trigger language plpgsql set search_path = ''
as $version$
begin
    if (new.link, new.title, new.explanation, new.visibility, new.is_public,
        new.password, new.max_players, new.bomb_count, new.game_duration)
       is distinct from
       (old.link, old.title, old.explanation, old.visibility, old.is_public,
        old.password, old.max_players, old.bomb_count, old.game_duration)
       or (current_user in ('postgres', 'service_role')
           and new.edit_version = old.edit_version + 1)
    then
        new.edit_version := old.edit_version + 1;
    else
        new.edit_version := old.edit_version;
    end if;
    return new;
end;
$version$;

-- The API has authenticated the user before calling this service-only RPC.
-- Lock the parent before checking ownership/version and writing child rows.
-- All changes (including metadata, count and version) commit or roll back together.
create or replace function public.write_room(
    p_room_id uuid, p_user_id uuid, p_expected_version bigint, p_patch jsonb
)
returns jsonb language plpgsql security invoker set search_path = ''
as $write$
declare
    r public.rooms;
    v_items jsonb;
    v_changed boolean := false;
begin
    if p_room_id is null or p_user_id is null
       or jsonb_typeof(p_patch) is distinct from 'object'
       or (p_expected_version is not null and p_expected_version < 0)
       or (p_patch - array['title','explanation','max_players','bomb_count',
           'game_duration','visibility','is_public','password','link','items','updated_at']) <> '{}'::jsonb
    then
        raise exception 'Invalid room patch' using errcode = '22023';
    end if;

    if p_expected_version is null then
        insert into public.rooms (
            id, user_id, title, explanation, max_players, bomb_count,
            game_duration, visibility, is_public, password, link
        ) values (
            p_room_id, p_user_id, coalesce(p_patch->>'title', ''),
            coalesce(p_patch->>'explanation', ''),
            coalesce((p_patch->>'max_players')::smallint, 3),
            (p_patch->>'bomb_count')::smallint,
            coalesce((p_patch->>'game_duration')::smallint, 20),
            coalesce(p_patch->>'visibility', 'unlisted'),
            coalesce((p_patch->>'is_public')::boolean, false),
            p_patch->>'password',
            coalesce(p_patch->>'link', public.generate_room_link())
        ) returning * into r;
    else
        select * into r from public.rooms
        where id = p_room_id and user_id = p_user_id
          and edit_version = p_expected_version
        for update;
        if not found then return null; end if;
    end if;

    if p_patch ? 'items' then
        v_items := p_patch->'items';
        v_changed := public.room_item_data(r) is distinct from v_items;
        if v_changed then
            perform room_item_internal.replace_items(r.id, v_items);
        end if;
    end if;

    if p_expected_version is null then
        update public.rooms set item_count = (
            select count(*)::integer from public.items where room_id = r.id
        ) where id = r.id returning * into r;
    else
        update public.rooms set
            title = case when p_patch ? 'title' then p_patch->>'title' else r.title end,
            explanation = case when p_patch ? 'explanation' then p_patch->>'explanation' else r.explanation end,
            max_players = case when p_patch ? 'max_players' then (p_patch->>'max_players')::smallint else r.max_players end,
            bomb_count = case when p_patch ? 'bomb_count' then (p_patch->>'bomb_count')::smallint else r.bomb_count end,
            game_duration = case when p_patch ? 'game_duration' then (p_patch->>'game_duration')::smallint else r.game_duration end,
            visibility = case when p_patch ? 'visibility' then p_patch->>'visibility' else r.visibility end,
            is_public = case when p_patch ? 'is_public' then (p_patch->>'is_public')::boolean else r.is_public end,
            password = case when p_patch ? 'password' then p_patch->>'password' else r.password end,
            link = case when p_patch ? 'link' then p_patch->>'link' else r.link end,
            updated_at = now(),
            item_count = (select count(*)::integer from public.items where room_id = r.id),
            edit_version = r.edit_version + case when v_changed then 1 else 0 end
        where id = r.id and user_id = p_user_id returning * into r;
    end if;

    return jsonb_build_object(
        'id', r.id, 'link', r.link, 'title', r.title,
        'explanation', r.explanation, 'max_players', r.max_players,
        'bomb_count', r.bomb_count, 'game_duration', r.game_duration,
        'visibility', r.visibility, 'password', r.password,
        'created_at', r.created_at, 'updated_at', r.updated_at,
        'edit_version', r.edit_version, 'items', public.room_item_data(r)
    );
end;
$write$;
revoke all on function public.write_room(uuid, uuid, bigint, jsonb)
from public, anon, authenticated, service_role;
grant execute on function public.write_room(uuid, uuid, bigint, jsonb) to service_role;

-- Tags must analyze the same data that the player reads.
create or replace function public.read_room_for_tag_analysis(p_room_id uuid)
returns jsonb language sql set search_path to ''
as $tag$
    with candidate as materialized (
        select r.id, r.edit_version, r.title, r.explanation, public.room_item_data(r) as items
        from public.rooms r
        where r.id = p_room_id
          and r.visibility = 'public'
          and (r.tags_version is null or r.tags_version is distinct from r.edit_version)
    ), attempt as (
        insert into etb_room_tag_jobs.room_attempts (room_id, attempted_at)
        select id, clock_timestamp() from candidate
        on conflict (room_id) do update set attempted_at = excluded.attempted_at
    )
    select jsonb_build_object('edit_version', edit_version::text,
        'title', title, 'explanation', explanation, 'items', items)
    from candidate;
$tag$;
revoke execute on function public.read_room_for_tag_analysis(uuid) from public, anon, authenticated;
grant execute on function public.read_room_for_tag_analysis(uuid) to service_role;

notify pgrst, 'reload schema';
commit;
