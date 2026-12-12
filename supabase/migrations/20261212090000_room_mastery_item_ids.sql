-- Match room_item_data's original IDs and order without assembling Q/A JSON.
create function public.room_mastery_item_ids(public.rooms)
returns text[]
language sql stable
set search_path = ''
as $$
    select coalesce(
        array_agg(coalesce(i.source_item_id, i.id::text) order by i.position),
        '{}'::text[]
    )
    from public.items i
    where i.room_id = $1.id;
$$;

revoke execute on function public.room_mastery_item_ids(public.rooms) from public, anon, authenticated;
grant execute on function public.room_mastery_item_ids(public.rooms) to service_role;
