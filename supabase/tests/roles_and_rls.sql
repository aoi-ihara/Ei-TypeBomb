begin;

-- Verify the hosted role attributes and its admin-only membership without
-- making postgres inherit these privileges or SET ROLE to the restricted roles.
do $$
begin
    if (
        select count(*) from pg_roles
        where rolname in ('etb_server', 'etb_mcp_beta')
          and not (rolsuper or rolcreatedb or rolcreaterole or rolreplication or rolbypassrls)
          and rolcanlogin = (rolname = 'etb_mcp_beta')
          and rolinherit = (rolname = 'etb_mcp_beta')
          and rolconnlimit = -1 and rolconfig is null and rolvaliduntil is null
    ) <> 2 or (
        select count(*) from pg_auth_members m
        join pg_roles r on r.oid = m.roleid
        where r.rolname in ('etb_server', 'etb_mcp_beta')
           or m.member in ('etb_server'::regrole, 'etb_mcp_beta'::regrole)
    ) <> 2 or (
        select count(*) from pg_auth_members
        where roleid in ('etb_server'::regrole, 'etb_mcp_beta'::regrole)
          and member = 'postgres'::regrole and grantor = 'supabase_admin'::regrole
          and admin_option and not inherit_option and not set_option
    ) <> 2 then
        raise exception 'Unexpected ETB role attributes or memberships';
    end if;

    if not has_schema_privilege('etb_server', 'public', 'USAGE')
       or not has_table_privilege('etb_server', 'public.rooms', 'SELECT')
       or has_any_column_privilege('etb_server', 'public.rooms', 'INSERT,UPDATE')
       or has_table_privilege('etb_server', 'public.rooms', 'DELETE,TRUNCATE')
       or has_table_privilege('etb_server', 'public.items', 'SELECT')
       or has_schema_privilege('etb_server', 'etb_mcp_oauth', 'USAGE')
       or has_schema_privilege('anon', 'etb_mcp_oauth', 'USAGE')
       or has_schema_privilege('authenticated', 'etb_mcp_oauth', 'USAGE')
       or has_function_privilege('authenticated', 'public.claim_room_tag_batch(text)', 'EXECUTE')
       or has_table_privilege('anon', 'public.tags', 'INSERT,UPDATE,DELETE,TRUNCATE')
       or not has_table_privilege('anon', 'public.tags', 'SELECT') then
        raise exception 'Unexpected ETB Data API or backend grants';
    end if;
end;
$$;

-- Omitted links use the same generator as the production create-room RPC.
do $$
begin
    if exists (
        select from generate_series(1, 256)
        where public.generate_room_link() !~ '^[a-z0-9][a-z0-9-]{6}[a-z0-9]$'
    ) then
        raise exception 'Generated room link does not satisfy the room link constraint';
    end if;
end;
$$;

insert into auth.users (id) values ('a11a0000-0000-4000-8000-000000000001');
insert into public.rooms (id, user_id, title)
values ('a11a0000-0000-4000-8000-000000000002', 'a11a0000-0000-4000-8000-000000000001', 'RLS fixture');

-- Use the local cluster superuser to exercise each role independently.
set local role etb_server;
do $$
begin
    if exists (select from public.rooms where id = 'a11a0000-0000-4000-8000-000000000002') then
        raise exception 'The SELECT grant bypassed rooms RLS';
    end if;
end;
$$;

set local role etb_mcp_beta;
insert into etb_mcp_oauth.rate_limits (issuer, bucket, window_start, count)
values ('local-fixture', 'test', now(), 1);
do $$
begin
    if not exists (select from etb_mcp_oauth.rate_limits where issuer = 'local-fixture')
       or has_schema_privilege('etb_mcp_beta', 'etb_private', 'USAGE') then
        raise exception 'Unexpected OAuth schema access';
    end if;
end;
$$;

reset role;
do $$
begin
    if exists (select from public.user_profiles where user_id = 'a11a0000-0000-4000-8000-000000000001') then
        raise exception 'Unconfirmed auth insert created an ETB profile';
    end if;
end;
$$;

update auth.users set email_confirmed_at = now()
where id = 'a11a0000-0000-4000-8000-000000000001';
insert into auth.users (id) values ('a11a0000-0000-4000-8000-000000000003');
insert into public.rooms (id, user_id, title, visibility)
values
    ('a11a0000-0000-4000-8000-000000000004', 'a11a0000-0000-4000-8000-000000000003', 'Other private set', 'private'),
    ('a11a0000-0000-4000-8000-000000000005', 'a11a0000-0000-4000-8000-000000000001', 'Own private set', 'private'),
    ('a11a0000-0000-4000-8000-000000000006', 'a11a0000-0000-4000-8000-000000000003', 'Other unlisted set', 'unlisted');

set local role authenticated;
select set_config('request.jwt.claims',
    '{"sub":"a11a0000-0000-4000-8000-000000000001","role":"authenticated"}', true);

-- Match the actual profile setup INSERT: user_id comes from auth.uid().
insert into public.user_profiles (username, display_name)
values ('rls-fixture', 'Explicit profile');
do $$
declare
    owner_id constant uuid := 'a11a0000-0000-4000-8000-000000000001';
    unlisted_id constant uuid := 'a11a0000-0000-4000-8000-000000000006';
    other_private_id constant uuid := 'a11a0000-0000-4000-8000-000000000004';
    own_private_id constant uuid := 'a11a0000-0000-4000-8000-000000000005';
begin
    if not exists (
        select from public.user_profiles
        where user_id = owner_id and username = 'rls-fixture'
          and display_name = 'Explicit profile'
    ) then
        raise exception 'Explicit profile setup did not retain the chosen values';
    end if;

    begin
        insert into public.saved_rooms (user_id, room_id) values (owner_id, other_private_id);
        raise exception 'Direct INSERT accepted another user''s private set';
    exception when insufficient_privilege then null;
    end;

    begin
        perform public.toggle_ei_typebomb_saved_room(owner_id, other_private_id);
        raise exception 'Save RPC accepted another user''s private set';
    exception when insufficient_privilege then null;
    end;

    if not public.toggle_ei_typebomb_saved_room(owner_id, own_private_id) then
        raise exception 'Owner could not save their private set';
    end if;
    if public.toggle_ei_typebomb_saved_room(owner_id, own_private_id) then
        raise exception 'Owner could not unsave their private set';
    end if;

    -- An ordinary user can save an unlisted set without a room-scoped JWT.
    if not public.toggle_ei_typebomb_saved_room(owner_id, unlisted_id) then
        raise exception 'User could not save an unlisted set';
    end if;
end;
$$;

reset role;
update public.rooms set visibility = 'private'
where id = 'a11a0000-0000-4000-8000-000000000006';
set local role authenticated;
do $$
begin
    if public.toggle_ei_typebomb_saved_room(
        'a11a0000-0000-4000-8000-000000000001',
        'a11a0000-0000-4000-8000-000000000006'
    ) then
        raise exception 'User could not unsave a set that became private';
    end if;
end;
$$;
reset role;
-- The service-role write path must also respect set visibility.
set local role service_role;
do $$
begin
    begin
        perform public.toggle_ei_typebomb_saved_room(
            'a11a0000-0000-4000-8000-000000000001',
            'a11a0000-0000-4000-8000-000000000004'
        );
        raise exception 'Service-role save RPC accepted another user''s private set';
    exception when insufficient_privilege then null;
    end;
end;
$$;
reset role;
rollback;
