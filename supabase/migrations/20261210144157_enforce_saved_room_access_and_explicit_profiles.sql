-- Explicit profile setup follows email verification. Retire the baseline
-- trigger as well as the legacy trigger retired by the previous migration.
-- Keep existing profiles and the internal helper intact.
drop trigger if exists etb_create_auth_user_profile on auth.users;
drop trigger if exists etb_create_signup_profile on auth.users;

-- Enforce the same visibility rule for every saved-room write, including
-- the service-role RPC used by the app. Existing RLS still binds user_id
-- to auth.uid() for unprivileged clients. Deletes remain unrestricted by
-- room visibility so a previously saved set can be removed.
create or replace function private.check_saved_room_access()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    -- Lock the visibility/owner row until this transaction commits so a
    -- concurrent change cannot race the save authorization check.
    perform 1
    from public.rooms r
    where r.id = new.room_id
      and (r.user_id = new.user_id or r.visibility in ('public', 'unlisted'))
    for share;

    if not found then
        raise exception 'This set cannot be saved' using errcode = '42501';
    end if;
    return new;
end;
$$;
revoke all on function private.check_saved_room_access()
    from public, anon, authenticated, service_role, authenticator, etb_server;

drop trigger if exists check_saved_room_access on public.saved_rooms;
create trigger check_saved_room_access
before insert or update of user_id, room_id on public.saved_rooms
for each row execute function private.check_saved_room_access();
