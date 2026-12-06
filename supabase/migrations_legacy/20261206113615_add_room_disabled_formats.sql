begin;

alter table public.rooms
    add column disabled_formats text[] not null default '{}',
    add constraint rooms_disabled_formats_check check (
        coalesce(array_ndims(disabled_formats), 1) = 1
        and disabled_formats <@ array['typing', 'multiple_choice']::text[]
        and cardinality(disabled_formats) =
            ('typing' = any(disabled_formats))::integer
            + ('multiple_choice' = any(disabled_formats))::integer
    );

create or replace function public.bump_ei_typebomb_room_edit_version()
returns trigger language plpgsql set search_path = ''
as $version$
begin
    if (new.link, new.title, new.explanation, new.visibility, new.is_public,
        new.password, new.max_players, new.bomb_count, new.game_duration,
        new.disabled_formats)
       is distinct from
       (old.link, old.title, old.explanation, old.visibility, old.is_public,
        old.password, old.max_players, old.bomb_count, old.game_duration,
        old.disabled_formats)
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

create or replace function public.write_room(
    p_room_id uuid, p_user_id uuid, p_expected_version bigint, p_patch jsonb
)
returns jsonb language plpgsql security invoker set search_path = ''
as $write$
declare
    r public.rooms;
    v_items jsonb;
    v_disabled_formats text[];
    v_changed boolean := false;
begin
    if p_room_id is null or p_user_id is null
       or jsonb_typeof(p_patch) is distinct from 'object'
       or (p_expected_version is not null and p_expected_version < 0)
       or (p_patch - array['title','explanation','max_players','bomb_count',
           'game_duration','visibility','is_public','password','link','items','updated_at','disabled_formats']) <> '{}'::jsonb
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

    if p_expected_version is null then
        insert into public.rooms (
            id, user_id, title, explanation, max_players, bomb_count,
            game_duration, visibility, is_public, password, link, disabled_formats
        ) values (
            p_room_id, p_user_id, coalesce(p_patch->>'title', ''),
            coalesce(p_patch->>'explanation', ''),
            coalesce((p_patch->>'max_players')::smallint, 3),
            (p_patch->>'bomb_count')::smallint,
            coalesce((p_patch->>'game_duration')::smallint, 20),
            coalesce(p_patch->>'visibility', 'unlisted'),
            coalesce((p_patch->>'is_public')::boolean, false),
            p_patch->>'password',
            coalesce(p_patch->>'link', public.generate_room_link()),
            coalesce(v_disabled_formats, '{}'::text[])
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
            disabled_formats = coalesce(v_disabled_formats, r.disabled_formats),
            updated_at = now(),
            item_count = (select count(*)::integer from public.items where room_id = r.id),
            edit_version = r.edit_version + case when v_changed then 1 else 0 end
        where id = r.id and user_id = p_user_id returning * into r;
    end if;

    return jsonb_build_object(
        'id', r.id, 'link', r.link, 'title', r.title,
        'explanation', r.explanation, 'max_players', r.max_players,
        'bomb_count', r.bomb_count, 'game_duration', r.game_duration,
        'disabled_formats', r.disabled_formats,
        'visibility', r.visibility, 'password', r.password,
        'created_at', r.created_at, 'updated_at', r.updated_at,
        'edit_version', r.edit_version, 'items', public.room_item_data(r)
    );
end;
$write$;
revoke all on function public.write_room(uuid, uuid, bigint, jsonb)
from public, anon, authenticated, service_role;
grant execute on function public.write_room(uuid, uuid, bigint, jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
