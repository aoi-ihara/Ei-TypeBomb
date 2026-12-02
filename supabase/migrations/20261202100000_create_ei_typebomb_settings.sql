create table public.ei_typebomb_settings (
    user_id uuid primary key references auth.users(id) on delete cascade,
    sound_effects boolean not null default true,
    custom_cursor boolean not null default true,
    read_question_aloud boolean not null default false,
    read_answer_aloud boolean not null default false,
    updated_at timestamptz not null default now()
);

alter table public.ei_typebomb_settings enable row level security;
revoke all on public.ei_typebomb_settings from public, anon, authenticated;
grant select, insert, update on public.ei_typebomb_settings to authenticated;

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

create function public.update_ei_typebomb_settings_timestamp()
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
create trigger update_ei_typebomb_settings_timestamp
before update on public.ei_typebomb_settings
for each row execute function public.update_ei_typebomb_settings_timestamp();
