-- The profile table already exists in deployed ETB databases. Create the same
-- baseline when replaying migrations into a database without it.
create table if not exists public.ei_typebomb_user_profiles (
    user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
    username text not null unique check (username ~ '^[a-z0-9][a-z0-9_.-]{1,30}[a-z0-9]$'),
    display_name text not null check (char_length(trim(display_name)) between 1 and 50),
    bio text not null default '' check (char_length(bio) <= 500),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
alter table public.ei_typebomb_user_profiles enable row level security;
grant select on public.ei_typebomb_user_profiles to anon, authenticated;
grant insert, update, delete on public.ei_typebomb_user_profiles to authenticated;
do $$
begin
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ei_typebomb_user_profiles' and policyname = 'Public profiles are readable') then
        create policy "Public profiles are readable" on public.ei_typebomb_user_profiles for select using (true);
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ei_typebomb_user_profiles' and policyname = 'Users can create their own profile') then
        create policy "Users can create their own profile" on public.ei_typebomb_user_profiles for insert to authenticated with check ((select auth.uid()) = user_id);
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ei_typebomb_user_profiles' and policyname = 'Users can update their own profile') then
        create policy "Users can update their own profile" on public.ei_typebomb_user_profiles for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ei_typebomb_user_profiles' and policyname = 'Users can delete their own profile') then
        create policy "Users can delete their own profile" on public.ei_typebomb_user_profiles for delete to authenticated using ((select auth.uid()) = user_id);
    end if;
end;
$$;

create schema if not exists private;
create or replace function private.etb_create_signup_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    profile jsonb := new.raw_user_meta_data -> 'etb_signup_profile';
begin
    -- Other Auth flows (admin invitations, existing integrations) remain unchanged.
    if profile is null then
        return new;
    end if;
    if jsonb_typeof(profile) is distinct from 'object'
        or jsonb_typeof(profile -> 'username') is distinct from 'string'
        or jsonb_typeof(profile -> 'display_name') is distinct from 'string' then
        raise exception 'Invalid signup profile' using errcode = '22023';
    end if;
    -- Insert in the same transaction as the Auth user. A duplicate username
    -- rolls back signup instead of leaving an account with no profile.
    insert into public.ei_typebomb_user_profiles (user_id, username, display_name)
    values (new.id, profile ->> 'username', trim(profile ->> 'display_name'));
    return new;
end;
$$;
revoke all on function private.etb_create_signup_profile() from public, anon, authenticated;
drop trigger if exists etb_create_signup_profile on auth.users;
create trigger etb_create_signup_profile
    after insert on auth.users for each row execute function private.etb_create_signup_profile();
