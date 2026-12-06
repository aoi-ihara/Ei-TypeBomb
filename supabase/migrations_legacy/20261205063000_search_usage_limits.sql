alter table public.ei_type_bomb_gemini_usage rename to ei_typebomb_ai_usage;
alter table public.ei_typebomb_ai_usage
    add column search_count smallint not null default 0 check (search_count between 0 and 32);
revoke all on public.ei_typebomb_ai_usage from public, anon, authenticated;

-- Existing deployments still read the former name during rollout.
create view public.ei_type_bomb_gemini_usage with (security_invoker = true) as
select id, user_id, generation_count, updated_at, usage_date from public.ei_typebomb_ai_usage;
revoke all on public.ei_type_bomb_gemini_usage from public, anon, authenticated;
grant select on public.ei_type_bomb_gemini_usage to service_role;
create or replace function public.consume_gemini_generation(
    p_user_id uuid,
    p_limit smallint
)
returns table (
    allowed boolean,
    generation_count smallint
)
language plpgsql
security definer
set search_path = public
as $$
declare
    v_usage_date date := (now() at time zone 'Asia/Tokyo')::date;
begin
    if p_limit <= 0 then
        return query select false, 0::smallint;
        return;
    end if;

    return query
    insert into public.ei_typebomb_ai_usage (
        user_id,
        usage_date,
        generation_count
    )
    values (
        p_user_id,
        v_usage_date,
        1
    )
    on conflict (user_id, usage_date)
    do update set
        generation_count =
            public.ei_typebomb_ai_usage.generation_count + 1,
        updated_at = now()
    where public.ei_typebomb_ai_usage.generation_count < p_limit
    returning true, public.ei_typebomb_ai_usage.generation_count;

    if not found then
        return query select false, p_limit;
    end if;
end;
$$;

revoke execute on function public.consume_gemini_generation(uuid, smallint)
from public, anon, authenticated;

grant execute on function public.consume_gemini_generation(uuid, smallint)
to service_role;

create table public.ei_typebomb_ip_search_usage (
    usage_date date not null,
    ip_hash text not null,
    search_count smallint not null check (search_count between 1 and 32),
    primary key (usage_date, ip_hash)
);
create table public.ei_typebomb_search_requests (
    requested_at timestamptz not null
);
alter table public.ei_typebomb_ip_search_usage enable row level security;
alter table public.ei_typebomb_search_requests enable row level security;
revoke all on public.ei_typebomb_ip_search_usage, public.ei_typebomb_search_requests from public, anon, authenticated;
grant select, insert, update, delete on public.ei_typebomb_ip_search_usage, public.ei_typebomb_search_requests to service_role;

create function public.reserve_room_search(p_user_id uuid, p_ip_hash text)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
    at_time timestamptz;
    today date;
    used integer;
    retry_at timestamptz;
begin
    if num_nonnulls(p_user_id, p_ip_hash) <> 1 or p_ip_hash !~ '^[0-9a-f]{64}$' then
        raise exception 'Invalid search identity';
    end if;
    perform pg_advisory_xact_lock(17692317, 64016);
    at_time := clock_timestamp();
    today := (at_time at time zone 'Asia/Tokyo')::date;
    delete from public.ei_typebomb_search_requests where requested_at <= at_time - interval '1 hour';
    delete from public.ei_typebomb_ip_search_usage where usage_date < today;
    select greatest(
        case when count(*) >= 64 then min(requested_at) + interval '1 hour' end,
        case when count(*) filter (where requested_at > at_time - interval '1 minute') >= 16
             then min(requested_at) filter (where requested_at > at_time - interval '1 minute') + interval '1 minute' end
    ) into retry_at from public.ei_typebomb_search_requests;
    if p_user_id is not null then
        select search_count into used from public.ei_typebomb_ai_usage where user_id=p_user_id and usage_date=today;
    else
        select search_count into used from public.ei_typebomb_ip_search_usage where ip_hash=p_ip_hash and usage_date=today;
    end if;
    if used >= 32 then
        retry_at := greatest(retry_at, (today + 1)::timestamp at time zone 'Asia/Tokyo');
    end if;
    if retry_at is not null then
        return greatest(1, ceil(extract(epoch from retry_at - at_time))::integer);
    end if;
    if p_user_id is not null then
        insert into public.ei_typebomb_ai_usage(user_id, usage_date, search_count) values (p_user_id, today, 1)
        on conflict (user_id, usage_date) do update set search_count=ei_typebomb_ai_usage.search_count+1;
    else
        insert into public.ei_typebomb_ip_search_usage values (today, p_ip_hash, 1)
        on conflict (usage_date, ip_hash) do update set search_count=ei_typebomb_ip_search_usage.search_count+1;
    end if;
    insert into public.ei_typebomb_search_requests values (at_time);
    return 0;
end;
$$;
revoke all on function public.reserve_room_search(uuid,text) from public, anon, authenticated;
grant execute on function public.reserve_room_search(uuid,text) to service_role;
