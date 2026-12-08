-- Keep the room lock through the migration even when local bootstrap runs
-- statements separately. The CLI can still batch the migration with its history.
do $room_security_migration$
begin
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

-- Initialize room security metadata. Owners of existing private rooms
-- can configure a password through the editor after deployment.
set local lock_timeout = '5s';
lock table public.rooms in share row exclusive mode;

insert into private.room_security (room_id)
select id from public.rooms
on conflict (room_id) do nothing;

alter table public.rooms
    drop constraint if exists ei_typebomb_rooms_visibility_password_check,
    drop constraint if exists rooms_visibility_check,
    add constraint rooms_visibility_check
        check (visibility in ('public', 'unlisted', 'private'));

create or replace function public.sync_ei_typebomb_room_visibility_legacy()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if tg_op = 'INSERT' then
        if new.is_public is true then
            new.visibility := 'public';
        end if;
    elsif new.visibility is not distinct from old.visibility
          and new.is_public is distinct from old.is_public then
        if new.is_public is true then
            new.visibility := 'public';
        elsif old.visibility = 'public' then
            new.visibility := 'unlisted';
        end if;
    end if;
    new.is_public := new.visibility = 'public';
    return new;
end;
$$;

create or replace trigger ei_typebomb_rooms_sync_visibility_legacy
before insert or update of is_public, visibility on public.rooms
for each row execute function public.sync_ei_typebomb_room_visibility_legacy();

create or replace function public.bump_ei_typebomb_room_edit_version()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if (new.link, new.title, new.explanation, new.visibility, new.is_public,
        new.max_players, new.bomb_count, new.game_duration, new.disabled_formats)
       is distinct from
       (old.link, old.title, old.explanation, old.visibility, old.is_public,
        old.max_players, old.bomb_count, old.game_duration, old.disabled_formats)
       or (current_user in ('postgres', 'service_role')
           and new.edit_version = old.edit_version + 1)
    then
        new.edit_version := old.edit_version + 1;
    else
        new.edit_version := old.edit_version;
    end if;
    return new;
end;
$$;

-- A room must exist before its security row can be written. Validate new
-- rooms and visibility transitions against the final state at commit.
create or replace function private.check_room_security()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    room_visibility text;
    room_hash text;
begin
    select r.visibility, s.password_hash into room_visibility, room_hash
    from public.rooms r
    left join private.room_security s on s.room_id = r.id
    where r.id = new.id;
    if not found then return null; end if;

    if (room_visibility = 'private') <> (room_hash is not null) then
        raise exception 'Room visibility requires a matching password setting' using errcode = '23514';
    end if;

    insert into private.room_security (room_id)
    values (new.id)
    on conflict (room_id) do nothing;
    return null;
end;
$$;
revoke all on function private.check_room_security() from public, anon, authenticated, service_role, authenticator;

drop trigger if exists check_room_security_on_insert on public.rooms;
create constraint trigger check_room_security_on_insert
after insert on public.rooms deferrable initially deferred
for each row execute function private.check_room_security();

drop trigger if exists check_room_security_on_visibility_change on public.rooms;
create constraint trigger check_room_security_on_visibility_change
after update on public.rooms deferrable initially deferred
for each row when (old.visibility is distinct from new.visibility)
execute function private.check_room_security();

-- Preserve the RPC contract for room writers. The JSON password field is
-- the server-supplied hash and is stored only in private.room_security.
create or replace function public.write_room(
    p_room_id uuid, p_user_id uuid, p_expected_version bigint, p_patch jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_old_visibility text;
    v_visibility text;
    v_old_hash text;
    v_hash text;
    v_items jsonb;
    v_disabled_formats text[];
    v_items_changed boolean := false;
    v_security_changed boolean := false;
begin
    if p_room_id is null or p_user_id is null
       or jsonb_typeof(p_patch) is distinct from 'object'
       or (p_expected_version is not null and p_expected_version < 0)
       or (p_patch - array['title','explanation','max_players','bomb_count',
           'game_duration','visibility','is_public','password','link','items','updated_at','disabled_formats']) <> '{}'::jsonb
       or (p_patch ? 'password' and jsonb_typeof(p_patch->'password') not in ('string','null'))
    then
        raise exception 'Invalid room patch' using errcode = '22023';
    end if;

    if p_patch ? 'disabled_formats' then
        if jsonb_typeof(p_patch->'disabled_formats') is distinct from 'array' then
            raise exception 'Invalid disabled formats' using errcode = '22023';
        end if;
        v_disabled_formats := array(
            select value from jsonb_array_elements_text(p_patch->'disabled_formats')
        );
    end if;

    if p_expected_version is not null then
        select r.visibility into v_old_visibility from public.rooms r
        where r.id = p_room_id and r.user_id = p_user_id
          and r.edit_version = p_expected_version
        for update;
        if not found then return null; end if;

        select s.password_hash into v_old_hash
        from private.room_security s where s.room_id = p_room_id;
    end if;

    v_visibility := coalesce(
        p_patch->>'visibility',
        case
            when (p_patch->>'is_public')::boolean is true then 'public'
            when (p_patch->>'is_public')::boolean is false and v_old_visibility = 'public' then 'unlisted'
            else coalesce(v_old_visibility, 'unlisted')
        end
    );
    v_hash := case when p_patch ? 'password' then nullif(p_patch->>'password', '') else v_old_hash end;
    v_security_changed := (v_visibility, v_hash) is distinct from (v_old_visibility, v_old_hash);

    -- Existing private rooms may be waiting for the owner to set a new
    -- password. Leave them private during unrelated edits.
    if (v_security_changed or p_patch ? 'password')
       and (v_visibility = 'private') <> (v_hash is not null) then
        raise exception 'Room visibility requires a matching password setting' using errcode = '23514';
    end if;

    if p_expected_version is null then
        insert into public.rooms (
            id, user_id, title, explanation, max_players, bomb_count,
            game_duration, visibility, is_public, link, disabled_formats
        ) values (
            p_room_id, p_user_id, coalesce(p_patch->>'title', ''),
            coalesce(p_patch->>'explanation', ''),
            coalesce((p_patch->>'max_players')::smallint, 3),
            (p_patch->>'bomb_count')::smallint,
            coalesce((p_patch->>'game_duration')::smallint, 20),
            v_visibility, v_visibility = 'public',
            coalesce(p_patch->>'link', public.generate_room_link()),
            coalesce(v_disabled_formats, '{}'::text[])
        );
    end if;

    if v_security_changed then
        insert into private.room_security as s (room_id, password_hash)
        values (p_room_id, v_hash)
        on conflict (room_id) do update
            set password_hash = excluded.password_hash, auth_version = s.auth_version + 1;
    end if;

    if p_patch ? 'items' then
        v_items := p_patch->'items';
        v_items_changed := public.room_item_data(jsonb_populate_record(
            null::public.rooms, jsonb_build_object('id', p_room_id))) is distinct from v_items;
        if v_items_changed then
            perform room_item_internal.replace_items(p_room_id, v_items);
        end if;
    end if;

    if p_expected_version is null then
        update public.rooms set item_count = (
            select count(*)::integer from public.items where room_id = p_room_id
        ) where id = p_room_id;
    else
        update public.rooms r set
            title = case when p_patch ? 'title' then p_patch->>'title' else r.title end,
            explanation = case when p_patch ? 'explanation' then p_patch->>'explanation' else r.explanation end,
            max_players = case when p_patch ? 'max_players' then (p_patch->>'max_players')::smallint else r.max_players end,
            bomb_count = case when p_patch ? 'bomb_count' then (p_patch->>'bomb_count')::smallint else r.bomb_count end,
            game_duration = case when p_patch ? 'game_duration' then (p_patch->>'game_duration')::smallint else r.game_duration end,
            visibility = v_visibility,
            is_public = v_visibility = 'public',
            link = case when p_patch ? 'link' then p_patch->>'link' else r.link end,
            disabled_formats = coalesce(v_disabled_formats, r.disabled_formats),
            updated_at = now(),
            item_count = (select count(*)::integer from public.items where room_id = p_room_id),
            edit_version = r.edit_version + case when v_items_changed or v_security_changed then 1 else 0 end
        where r.id = p_room_id;
    end if;

    return (
        select jsonb_build_object(
            'id', r.id, 'link', r.link, 'title', r.title,
            'explanation', r.explanation, 'max_players', r.max_players,
            'bomb_count', r.bomb_count, 'game_duration', r.game_duration,
            'disabled_formats', r.disabled_formats,
            'visibility', r.visibility, 'has_password', v_hash is not null,
            'created_at', r.created_at, 'updated_at', r.updated_at,
            'edit_version', r.edit_version,
            'items', public.room_item_data(jsonb_populate_record(
                null::public.rooms, jsonb_build_object('id', r.id)))
        ) from public.rooms r where r.id = p_room_id
    );
end;
$$;
revoke all on function public.write_room(uuid, uuid, bigint, jsonb) from public, anon, authenticated, service_role, authenticator, etb_server;
grant execute on function public.write_room(uuid, uuid, bigint, jsonb) to service_role;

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

create or replace function public.room_has_password(p_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1 from private.room_security s
        where s.room_id = p_room_id and s.password_hash is not null
    );
$$;
revoke all on function public.room_has_password(uuid) from public, anon, authenticated, service_role, authenticator, etb_server;
grant execute on function public.room_has_password(uuid) to service_role;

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
end;
$room_security_migration$;
