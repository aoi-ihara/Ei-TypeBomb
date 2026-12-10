-- Serialize taxonomy mutations with checked result writes. The comparison
-- includes the exact ordered tag categories, tags, and question templates
-- used by the worker, not the search-only category weights.
create or replace function etb_room_tag_jobs.lock_tag_master()
returns trigger language plpgsql set search_path = ''
as $fn$
begin
    perform pg_catalog.pg_advisory_xact_lock(361942, 20261210);
    return null;
end;
$fn$;
revoke all on function etb_room_tag_jobs.lock_tag_master() from public, anon, authenticated, service_role, authenticator, etb_server;

drop trigger if exists lock_room_tag_master on public.tags;
create trigger lock_room_tag_master
before insert or update or delete or truncate on public.tags
for each statement execute function etb_room_tag_jobs.lock_tag_master();

create or replace function public.save_room_tag_analysis_checked(
    p_room_id uuid, p_edit_version text, p_tags jsonb, p_master jsonb
) returns boolean
language plpgsql set search_path = ''
as $fn$
declare
    current_master jsonb;
begin
    perform pg_catalog.pg_advisory_xact_lock(361942, 20261210);
    select coalesce(jsonb_agg(jsonb_build_object(
        'category', category, 'tags', tags, 'question_template', question_template
    ) order by category), '[]'::jsonb) into current_master
    from public.tags;
    if p_master is distinct from current_master then
        return false;
    end if;
    return public.save_room_tag_analysis(p_room_id, p_edit_version, p_tags);
end;
$fn$;
revoke all on function public.save_room_tag_analysis_checked(uuid, text, jsonb, jsonb) from public, anon, authenticated, service_role, authenticator, etb_server;
grant execute on function public.save_room_tag_analysis_checked(uuid, text, jsonb, jsonb) to service_role;

-- Validate before changing token state or sending a credential.
CREATE OR REPLACE FUNCTION etb_room_tag_jobs.dispatch(p_endpoint text, p_smoke boolean DEFAULT false)
 RETURNS bigint
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
    now_at timestamptz := clock_timestamp();
    today_in_japan date := (now_at at time zone 'Asia/Tokyo')::date;
    token text := encode(extensions.gen_random_bytes(32), 'hex');
begin
    if p_endpoint is null or p_endpoint !~* '^https://[^[:space:]]+ etb_room_tag_jobs.dispatch_state
    set token_hash = sha256(convert_to(token, 'UTF8')),
        token_expires_at = now_at + interval '60 seconds',
        next_dispatch_at = now_at + interval '3 minutes',
        last_daily_dispatch = case when p_smoke then last_daily_dispatch else today_in_japan end,
        room_limit = case when p_smoke then 1 else 16 end
    where singleton
      and (next_dispatch_at is null or next_dispatch_at <= now_at)
      and (p_smoke or last_daily_dispatch is distinct from today_in_japan);

    if not found then
        return null;
    end if;

    return net.http_post(
        url := p_endpoint,
        body := '{}'::jsonb,
        headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || token),
        timeout_milliseconds := 130000
    );
end;
$function$; then
        raise exception 'etb.room_tag_endpoint must be an HTTPS URL' using errcode = '22023';
    end if;

    update etb_room_tag_jobs.dispatch_state
    set token_hash = sha256(convert_to(token, 'UTF8')),
        token_expires_at = now_at + interval '60 seconds',
        next_dispatch_at = now_at + interval '3 minutes',
        last_daily_dispatch = case when p_smoke then last_daily_dispatch else today_in_japan end,
        room_limit = case when p_smoke then 1 else 16 end
    where singleton
      and (next_dispatch_at is null or next_dispatch_at <= now_at)
      and (p_smoke or last_daily_dispatch is distinct from today_in_japan);

    if not found then
        return null;
    end if;

    return net.http_post(
        url := p_endpoint,
        body := '{}'::jsonb,
        headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || token),
        timeout_milliseconds := 130000
    );
end;
$function$;
revoke execute on function etb_room_tag_jobs.dispatch(text, boolean) from public;
