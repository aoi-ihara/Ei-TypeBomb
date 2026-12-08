-- Beta and Production already have this table from the initial rollout.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated, service_role, authenticator;
create table if not exists private.room_security (
    room_id uuid primary key references public.rooms (id) on delete cascade,
    password_hash text,
    auth_version integer not null default 1
);
alter table private.room_security enable row level security;
revoke all on table private.room_security from public, anon, authenticated, service_role, authenticator;

-- Install the sync and backfill under the same lock. A concurrent legacy
-- write is either included in the copy or goes through the new trigger.
set local lock_timeout = '5s';
lock table public.rooms in share row exclusive mode;

create or replace function private.sync_room_security()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if tg_op = 'UPDATE' then
        if (new.visibility, new.password) is not distinct from (old.visibility, old.password) then
            return null;
        end if;
    end if;

    insert into private.room_security as security (room_id, password_hash)
    values (new.id, new.password)
    on conflict (room_id) do update
        set password_hash = excluded.password_hash,
            auth_version = security.auth_version + 1;
    return null;
end;
$$;
revoke all on function private.sync_room_security() from public, anon, authenticated, service_role, authenticator;

create or replace trigger sync_room_security
after insert or update of visibility, is_public, password on public.rooms
for each row execute function private.sync_room_security();

insert into private.room_security (room_id, password_hash)
select id, password from public.rooms
on conflict (room_id) do nothing;

do $$
begin
    if exists (
        select 1
        from public.rooms r
        left join private.room_security s on s.room_id = r.id
        where s.room_id is null or s.password_hash is distinct from r.password
    ) then
        raise exception 'Room security backfill did not match the existing rooms';
    end if;
end;
$$;

-- The app uses the server-only service_role key. The private schema and table
-- have no direct grants to that role.
create or replace function public.read_room_password_hash(p_room_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
    select s.password_hash
    from private.room_security s
    where s.room_id = p_room_id;
$$;
revoke all on function public.read_room_password_hash(uuid) from public, anon, authenticated, service_role, authenticator, etb_server;
grant execute on function public.read_room_password_hash(uuid) to service_role;

-- Keep the rooms/items RLS policies in effect for the room JWT used by
-- the Node and Cloudflare game servers. Pass only the room ID to the existing
-- item formatter so this view needs no whole-row SELECT permission.
create or replace view public.playable_rooms with (security_invoker = true) as
select r.id, r.title, r.user_id, r.explanation, r.max_players, r.bomb_count,
       r.game_duration, r.disabled_formats, r.created_at, r.updated_at,
       public.room_item_data(jsonb_populate_record(
           null::public.rooms, jsonb_build_object('id', r.id))) as items
from public.rooms r;
revoke all on table public.playable_rooms from public, anon, authenticated, service_role, authenticator, etb_server;
grant select on table public.playable_rooms to authenticated;
