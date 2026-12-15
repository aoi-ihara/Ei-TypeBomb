begin;

-- Both deployed projects have already renamed the public room and item tables.
-- Fence room writes while the trigger and the initial reconciliation are installed.
lock table public.rooms in share row exclusive mode;

alter table public.items
    add column if not exists source_item_id text,
    add column if not exists readings text[],
    add column if not exists reading_version integer,
    enable row level security;

revoke all on public.items from anon, authenticated;
grant select on public.items to authenticated, service_role;

create policy "Read items in an accessible room"
on public.items for select to authenticated
using (exists (select 1 from public.rooms where rooms.id = items.room_id));

-- A PostgREST computed field with the same JSON shape the app already uses.
-- The scope of the parent room's RLS also applies to the underlying item rows.
create function public.room_item_data(public.rooms)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $data$
    select coalesce(
        jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
            'id', coalesce(i.source_item_id, i.id::text),
            'type', 'typed_recall',
            'prompt', i.question,
            'answer', i.answer,
            'readings', i.readings,
            'reading_version', i.reading_version
        )) order by i.position),
        '[]'::jsonb
    )
    from public.items i
    where i.room_id = $1.id;
$data$;

revoke execute on function public.room_item_data(public.rooms) from public, anon;
grant execute on function public.room_item_data(public.rooms) to authenticated, service_role;

create schema if not exists room_item_internal;
revoke all on schema room_item_internal from public, anon, authenticated;

create function room_item_internal.sync_items(room public.rooms)
returns void
language plpgsql
set search_path = ''
as $sync$
begin
    -- Within one room, the source ID is the stable ID used by the editor and
    -- learning history. The database primary key remains stable across edits.
    delete from public.items i
    where i.room_id = room.id
      and not exists (
          select 1
          from jsonb_array_elements(room.items) as e(item)
          where e.item->>'id' = coalesce(i.source_item_id, i.id::text)
      );

    insert into public.items as stored (
        id, room_id, position, question, answer, source_item_id, readings, reading_version
    )
    select coalesce(i.id, gen_random_uuid()), room.id, (e.ordinality - 1)::integer,
        e.item->>'prompt', e.item->>'answer', e.item->>'id',
        case when e.item ? 'readings' then array(
            select reading
            from jsonb_array_elements_text(e.item->'readings')
                with ordinality as r(reading, ordinality)
            order by ordinality
        ) end,
        (e.item->>'reading_version')::integer
    from jsonb_array_elements(room.items) with ordinality as e(item, ordinality)
    left join public.items i
        on i.room_id = room.id and coalesce(i.source_item_id, i.id::text) = e.item->>'id'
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

    if public.room_item_data(room) is distinct from room.items then
        raise exception 'Room items cannot be represented by public.items'
            using errcode = '22023';
    end if;
end;
$sync$;

revoke execute on function room_item_internal.sync_items(public.rooms)
from public, anon, authenticated, service_role;

-- The room write has already passed its own permissions and RLS. The trigger
-- runs with its owner's permissions so clients need no direct item write grant.
create function room_item_internal.on_room_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $trigger$
begin
    if tg_op = 'INSERT' or old.items is distinct from new.items then
        perform room_item_internal.sync_items(new);
    end if;
    return null;
end;
$trigger$;

revoke execute on function room_item_internal.on_room_write()
from public, anon, authenticated, service_role;

-- Catch edits made since the initial backfill without changing edit_version,
-- updated_at, item_count, or any other data on the parent rooms.
do $backfill$
declare
    room public.rooms;
begin
    for room in select r.* from public.rooms r loop
        perform room_item_internal.sync_items(room);
    end loop;
end;
$backfill$;

create trigger sync_normalized_room_items
after insert or update of items on public.rooms
for each row execute function room_item_internal.on_room_write();

notify pgrst, 'reload schema';

commit;
