begin;

insert into auth.users (id) values ('a11a0000-0000-4000-8000-000000000021');
insert into auth.sessions (id, user_id) values
    ('a11a0000-0000-4000-8000-000000000024', 'a11a0000-0000-4000-8000-000000000021');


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

-- Deferred triggers also run when the API caller commits as service_role.
set constraints all immediate;
set constraints all deferred;
set local role authenticated;
do $$
begin
    if has_function_privilege('public.read_room_password_hash(uuid)', 'EXECUTE')
       or has_function_privilege('public.room_has_password(uuid)', 'EXECUTE')
       or has_function_privilege('public.read_room_access(uuid)', 'EXECUTE')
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
    if exists (select 1 from public.playable_rooms
        where id = 'a11a0000-0000-4000-8000-000000000022') then
        raise exception 'A legacy room token was accepted for a private room';
    end if;
end;
$$;

select set_config('request.jwt.claims',
    '{"id":"a11a0000-0000-4000-8000-000000000022","role":"authenticated","iss":"ei-typebomb","room_access":"password","room_auth_version":2}', true);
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
set constraints all deferred;
set local role service_role;
do $$
declare
    room_id constant uuid := 'a11a0000-0000-4000-8000-000000000022';
    owner_id constant uuid := 'a11a0000-0000-4000-8000-000000000021';
begin
    perform public.write_room(room_id, owner_id, 2, '{"password":null}');
    if not exists (select 1 from public.read_room_access(room_id)
                   where visibility = 'private' and not has_password and auth_version = 3) then
        raise exception 'Turning off the password must preserve private visibility';
    end if;
    perform public.write_room('a11a0000-0000-4000-8000-000000000023', owner_id, null,
        '{"visibility":"private","items":[{"id":"owner-item","type":"typed_recall","prompt":"Owner prompt","answer":"Owner answer"}]}');
end;
$$;

reset role;
set constraints all immediate;
set local role authenticated;
do $$
begin
    if exists (select 1 from public.playable_rooms
        where id = 'a11a0000-0000-4000-8000-000000000022') then
        raise exception 'An old password token read an owner-only room';
    end if;
end;
$$;

select set_config('request.jwt.claims',
    '{"id":"a11a0000-0000-4000-8000-000000000022","role":"authenticated","iss":"ei-typebomb","room_access":"password","room_auth_version":3}', true);
do $$
begin
    if exists (select 1 from public.playable_rooms
        where id = 'a11a0000-0000-4000-8000-000000000022') then
        raise exception 'Password-only claims opened a room with no hash';
    end if;
end;
$$;

select set_config('request.jwt.claims',
    '{"id":"a11a0000-0000-4000-8000-000000000023","role":"authenticated","iss":"ei-typebomb","room_owner_id":"a11a0000-0000-4000-8000-000000000021","room_owner_session_id":"a11a0000-0000-4000-8000-000000000024","room_auth_version":1}', true);
do $$
begin
    if not exists (select 1 from public.playable_rooms
        where id = 'a11a0000-0000-4000-8000-000000000023'
        and items->0->>'prompt' = 'Owner prompt') then
        raise exception 'The owner game token could not read the owner-only room and items';
    end if;
end;
$$;
select set_config('request.jwt.claims',
    '{"sub":"a11a0000-0000-4000-8000-000000000021","session_id":"a11a0000-0000-4000-8000-000000000024","role":"authenticated"}', true);
do $$
begin
    if not exists (select 1 from public.playable_rooms
        where id = 'a11a0000-0000-4000-8000-000000000023') then
        raise exception 'The owner account could not read the owner-only room';
    end if;
end;
$$;

-- Supabase sign-out removes this session row while both JWTs remain signed.
reset role;
delete from auth.sessions where id = 'a11a0000-0000-4000-8000-000000000024';
set local role authenticated;
do $$
begin
    if exists (select 1 from public.playable_rooms
        where id = 'a11a0000-0000-4000-8000-000000000023') then
        raise exception 'A signed-out owner account could still read the room';
    end if;
    perform set_config('request.jwt.claims',
        '{"id":"a11a0000-0000-4000-8000-000000000023","role":"authenticated","iss":"ei-typebomb","room_owner_id":"a11a0000-0000-4000-8000-000000000021","room_owner_session_id":"a11a0000-0000-4000-8000-000000000024","room_auth_version":1}', true);
    if exists (select 1 from public.playable_rooms
        where id = 'a11a0000-0000-4000-8000-000000000023') then
        raise exception 'The signed-out owner game token could still read the room';
    end if;
end;
$$;

reset role;
set constraints all deferred;
do $$
<<room_security>>
declare
    room_id constant uuid := 'a11a0000-0000-4000-8000-000000000022';
    owner_id constant uuid := 'a11a0000-0000-4000-8000-000000000021';
begin
    perform public.write_room(room_id, owner_id, 3, '{"password":"fixture-hash-3"}');
    update public.rooms r set password = 'retired-fixture' where r.id = room_id;
    perform public.write_room(room_id, owner_id, 4, '{"visibility":"public"}');
    if not exists (
           select 1 from private.room_security s
           where s.room_id = room_security.room_id and s.auth_version = 5 and s.password_hash is null
       ) or (select r.password from public.rooms r where r.id = room_id) is not null then
        raise exception 'Opening the room should automatically clear its password and advance auth_version';
    end if;
    set constraints all immediate;
    begin
        update private.room_security s set password_hash = 'unexpected' where s.room_id = room_security.room_id;
        raise exception 'A direct hash update bypassed the visibility check';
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
