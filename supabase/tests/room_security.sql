begin;

insert into auth.users (id) values ('a11a0000-0000-4000-8000-000000000021');


set local role service_role;
do $$
declare
    room_id constant uuid := 'a11a0000-0000-4000-8000-000000000022';
    owner_id constant uuid := 'a11a0000-0000-4000-8000-000000000021';
begin
    if public.write_room(room_id, owner_id, null,
        '{"visibility":"private","password":"fixture-hash-1"}') ? 'password' then
        raise exception 'The write RPC returned a secret';
    end if;
    if not public.room_has_password(room_id)
       or public.read_room_password_hash(room_id) is distinct from 'fixture-hash-1'
       or has_schema_privilege(current_user, 'private', 'USAGE') then
        raise exception 'Expected access through the service RPC only';
    end if;
    if public.write_room(room_id, owner_id, 99, '{"password":"stale"}') is not null
       or public.read_room_password_hash(room_id) is distinct from 'fixture-hash-1' then
        raise exception 'A stale edit changed the password';
    end if;
    perform public.write_room(room_id, owner_id, 0, '{"password":"fixture-hash-2"}');
    perform public.write_room(room_id, owner_id, 1, '{"title":"Unrelated change"}');
    if public.read_room_password_hash(room_id) is distinct from 'fixture-hash-2' then
        raise exception 'The app write did not update the private hash';
    end if;
end;
$$;

set local role authenticated;
do $$
begin
    if has_function_privilege('public.read_room_password_hash(uuid)', 'EXECUTE')
       or has_function_privilege('public.room_has_password(uuid)', 'EXECUTE')
       or has_schema_privilege('private', 'USAGE')
       or exists (select 1 from public.playable_rooms
           where id = 'a11a0000-0000-4000-8000-000000000022') then
        raise exception 'A caller without room authorization can access protected data';
    end if;
end;
$$;

select set_config('request.jwt.claims',
    '{"id":"a11a0000-0000-4000-8000-000000000022","role":"authenticated"}', true);
do $$
begin
    if not exists (select 1 from public.playable_rooms
        where id = 'a11a0000-0000-4000-8000-000000000022' and items = '[]'::jsonb) then
        raise exception 'The authorized game projection is unavailable';
    end if;
end;
$$;

reset role;
set constraints all immediate;
do $$
<<room_security>>
declare
    room_id constant uuid := 'a11a0000-0000-4000-8000-000000000022';
    owner_id constant uuid := 'a11a0000-0000-4000-8000-000000000021';
begin
    if (select s.auth_version from private.room_security s where s.room_id = room_security.room_id)
       is distinct from 2 then
        raise exception 'Only a password edit should have bumped auth_version';
    end if;
    perform public.write_room(room_id, owner_id, 2, '{"visibility":"public","is_public":true,"password":null}');
    if not exists (
        select 1 from private.room_security s
        where s.room_id = room_security.room_id and s.auth_version = 3 and s.password_hash is null
    ) then
        raise exception 'Opening the room should clear its password and advance auth_version';
    end if;
    begin
        update public.rooms r set visibility = 'private' where r.id = room_id;
        raise exception 'A direct visibility change bypassed the private-table check';
    exception when check_violation then
        null;
    end;
    delete from public.rooms r where r.id = room_id;
    if exists (select 1 from private.room_security s where s.room_id = room_security.room_id) then
        raise exception 'Deleting the room did not remove its security row';
    end if;
end;
$$;

rollback;
