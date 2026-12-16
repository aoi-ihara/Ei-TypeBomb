-- Support the existing table created manually in the deployed project.
create table if not exists public.ei_typebomb_settings (
    user_id uuid primary key references auth.users(id) on delete cascade,
    background_musics boolean not null default false,
    sound_effects boolean not null default true,
    custom_cursor boolean not null default true,
    read_question_aloud boolean not null default true,
    read_answer_aloud boolean not null default true,
    updated_at timestamptz not null default now()
);

alter table public.ei_typebomb_settings
    add column if not exists background_musics boolean not null default false,
    add column if not exists read_question_aloud boolean not null default true,
    add column if not exists read_answer_aloud boolean not null default true;

alter table public.ei_typebomb_settings
    alter column background_musics set default false,
    alter column read_question_aloud set default true,
    alter column read_answer_aloud set default true;

alter table public.ei_typebomb_settings enable row level security;
revoke all on public.ei_typebomb_settings from public, anon, authenticated;
grant select, insert, update on public.ei_typebomb_settings to authenticated;

drop policy if exists "Users can manage their own settings" on public.ei_typebomb_settings;
drop policy if exists "Users can read their settings" on public.ei_typebomb_settings;
drop policy if exists "Users can create their settings" on public.ei_typebomb_settings;
drop policy if exists "Users can update their settings" on public.ei_typebomb_settings;

create policy "Users can read their settings"
    on public.ei_typebomb_settings for select to authenticated
    using ((select auth.uid()) = user_id);
create policy "Users can create their settings"
    on public.ei_typebomb_settings for insert to authenticated
    with check ((select auth.uid()) = user_id);
create policy "Users can update their settings"
    on public.ei_typebomb_settings for update to authenticated
    using ((select auth.uid()) = user_id)
    with check ((select auth.uid()) = user_id);

create or replace function public.update_ei_typebomb_settings_timestamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    new.updated_at = now();
    return new;
end;
$$;

revoke execute on function public.update_ei_typebomb_settings_timestamp() from public, anon, authenticated;
drop trigger if exists update_ei_typebomb_settings_timestamp on public.ei_typebomb_settings;
create trigger update_ei_typebomb_settings_timestamp
before update on public.ei_typebomb_settings
for each row execute function public.update_ei_typebomb_settings_timestamp();
