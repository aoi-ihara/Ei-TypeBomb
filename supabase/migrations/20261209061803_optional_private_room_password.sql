do $optional_room_password$
begin
-- Serialize with room writes and clean any pre-existing non-private hashes.
set local lock_timeout = '5s';
lock table public.rooms in share row exclusive mode;

update private.room_security s
set password_hash = null, auth_version = s.auth_version + 1
from public.rooms r
where r.id = s.room_id and r.visibility <> 'private' and s.password_hash is not null;

-- Keep the retired column compatible with older projections. It is never
-- used to authorize access or set the current password.
update public.rooms set password = null where visibility <> 'private' and password is not null;

alter table public.rooms add constraint rooms_legacy_password_private_only
    check (visibility = 'private' or password is null);

-- The room-side triggers check the final state after a visibility change.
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

    if room_visibility <> 'private' and room_hash is not null then
        raise exception 'Only private rooms may have a password' using errcode = '23514';
    end if;

    insert into private.room_security (room_id)
    values (new.id)
    on conflict (room_id) do nothing;
    return null;
end;
$$;
revoke all on function private.check_room_security() from public, anon, authenticated, service_role, authenticator;

-- Guard writes to the other side of the invariant too. Lock the room so a
-- concurrent visibility change cannot commit against a different hash.
create function private.check_room_password_visibility()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if new.password_hash is not null then
        perform 1 from public.rooms r where r.id = new.room_id for no key update;
        if exists (
            select 1 from public.rooms r
            join private.room_security s on s.room_id = r.id
            where r.id = new.room_id and r.visibility <> 'private' and s.password_hash is not null
        ) then
            raise exception 'Only private rooms may have a password' using errcode = '23514';
        end if;
    end if;
    return null;
end;
$$;
revoke all on function private.check_room_password_visibility() from public, anon, authenticated, service_role;

create constraint trigger check_room_password_visibility
after insert or update on private.room_security deferrable initially deferred
for each row execute function private.check_room_password_visibility();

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
    v_hash := case
        when v_visibility <> 'private' then null
        when p_patch ? 'password' then nullif(p_patch->>'password', '')
        else v_old_hash
    end;
    v_security_changed := (v_visibility, v_hash) is distinct from (v_old_visibility, v_old_hash);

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
            password = case
                when v_visibility <> 'private' or p_patch ? 'password' then null
                else r.password
            end,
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

-- Service-only snapshot for the application. The hash remains in the
-- separate, server-only verification RPC.
create function public.read_room_access(p_room_id uuid)
returns table (visibility text, user_id uuid, has_password boolean, auth_version integer, edit_version bigint)
language sql stable security definer
set search_path = ''
as $$
    select r.visibility, r.user_id, s.password_hash is not null, s.auth_version, r.edit_version
    from public.rooms r
    left join private.room_security s on s.room_id = r.id
    where r.id = p_room_id;
$$;
revoke all on function public.read_room_access(uuid) from public, anon, authenticated, service_role, authenticator, etb_server;
grant execute on function public.read_room_access(uuid) to service_role;

-- A Supabase account JWT can outlive its session row after sign-out. Bind
-- private access, including game JWTs minted from that account, to the row.
create function private.room_account_session_is_active(p_user_id uuid, p_session_id text)
returns boolean
language sql stable security definer
set search_path = ''
as $$
    select exists (
        select 1 from auth.sessions a
        where a.user_id = p_user_id
          and a.id::text = p_session_id
          and (a.not_after is null or a.not_after > now())
    );
$$;
revoke all on function private.room_account_session_is_active(uuid, text) from public, anon, authenticated, service_role;
grant execute on function private.room_account_session_is_active(uuid, text) to authenticated;

alter policy etb_rooms_select_own on public.rooms
using (
    (select auth.uid()) = user_id and (
        visibility <> 'private'
        or private.room_account_session_is_active(user_id, (select auth.jwt()->>'session_id'))
    )
);

-- A room-scoped game JWT must match the
-- current private-room generation and either carry verified owner access
-- or represent a password sign-in while a hash still exists.
create function private.room_token_matches_private_access(p_room_id uuid, p_owner_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
    select (select auth.jwt()->>'iss') = 'ei-typebomb' and exists (
        select 1 from private.room_security s
        where s.room_id = p_room_id
          and s.auth_version::text = (select auth.jwt()->>'room_auth_version')
          and (
              ((select auth.jwt()->>'room_owner_id') = p_owner_id::text
               and private.room_account_session_is_active(
                   p_owner_id, (select auth.jwt()->>'room_owner_session_id')
               ))
              or ((select auth.jwt()->>'room_access') = 'password' and s.password_hash is not null)
          )
    );
$$;
revoke all on function private.room_token_matches_private_access(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function private.room_token_matches_private_access(uuid, uuid) to authenticated;

alter policy "Room access token can read its room" on public.rooms
using (
    id::text = (select auth.jwt()->>'id')
    and (visibility <> 'private' or private.room_token_matches_private_access(id, user_id))
);
end;
$optional_room_password$;
