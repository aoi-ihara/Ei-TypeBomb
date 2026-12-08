-- Run after every Node and Cloudflare game server uses playable_rooms.
-- Old game servers use a whole-row computed field on public.rooms and cannot
-- read rooms after this restriction. Deploy application code before running it.
begin;
set local lock_timeout = '5s';
lock table public.rooms in share row exclusive mode;

do $$
declare
    safe_columns text;
    reader text;
begin
    if to_regclass('public.playable_rooms') is null
       or to_regprocedure('public.read_room_password_hash(uuid)') is null then
        raise exception 'Apply the room security migration first';
    end if;

    select string_agg(quote_ident(attname), ', ' order by attnum)
    into safe_columns
    from pg_attribute
    where attrelid = 'public.rooms'::regclass
      and attnum > 0 and not attisdropped and attname <> 'password';

    -- Beta and Production have different non-secret columns.
    revoke select, trigger on table public.rooms from public;
    revoke select (password) on table public.rooms from public;
    foreach reader in array array['anon', 'authenticated', 'etb_server', 'authenticator']
    loop
        if has_table_privilege(reader, 'public.rooms', 'SELECT') then
            execute format('revoke select on public.rooms from %I', reader);
            execute format('grant select (%s) on public.rooms to %I', safe_columns, reader);
        end if;
        execute format('revoke trigger on public.rooms from %I', reader);
        execute format('revoke select (password) on public.rooms from %I', reader);
        if has_column_privilege(reader, 'public.rooms', 'password', 'SELECT') then
            raise exception 'Unexpected inherited access to rooms.password for %', reader;
        end if;
    end loop;
end;
$$;
commit;
