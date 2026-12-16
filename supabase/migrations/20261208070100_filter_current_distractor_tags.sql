-- Only the validated save RPC stamps the master signature. Unsigned legacy
-- rows are refreshed through the ordinary batch instead of parsing their JSON
-- on every claim.
CREATE OR REPLACE FUNCTION public.claim_item_tag_batch(p_claim_id uuid)
 RETURNS uuid[]
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  with config as materialized (
    select etb_item_similarity.signature(m) as signature
    from etb_item_similarity.master() m
    where etb_item_similarity.valid_master(m)
  ), candidates as (
    select i.id from public.items i join public.rooms r on r.id=i.room_id cross join config c
    where r.visibility='public'
      and (i.tags_version is distinct from i.edit_version
        or i.tags_master_signature is distinct from c.signature
        or i.tags_json is null)
      and (i.tags_claim_until is null or i.tags_claim_until <= now())
    order by i.id limit 64 for update of i skip locked
  ), claimed as (
    update public.items i set tags_claim_id=p_claim_id,tags_claim_until=now()+interval '3 minutes'
    from candidates c where i.id=c.id returning i.id
  )
  select coalesce(array_agg(id order by id),array[]::uuid[]) from claimed
$function$;

revoke execute on function public.claim_item_tag_batch(uuid) from public, anon, authenticated;
grant execute on function public.claim_item_tag_batch(uuid) to service_role;

-- The master remains private. Readers only need its current generation.
create function public.current_item_tag_signature()
returns text
language sql stable security definer
set search_path = ''
as $$
    select etb_item_similarity.signature(etb_item_similarity.master());
$$;

revoke execute on function public.current_item_tag_signature() from public, anon, authenticated, service_role;
grant execute on function public.current_item_tag_signature() to authenticated, service_role;

-- Keep the caller's room-scoped items RLS in force.
create view public.current_item_distractor_tags with (security_invoker = true) as
select id, room_id, source_item_id, question, answer, tags_json, tags_version, edit_version, tags_master_signature
from public.items
where tags_version = edit_version
  and tags_json is not null
  and tags_master_signature = (select public.current_item_tag_signature());

revoke all on public.current_item_distractor_tags from public, anon, authenticated, service_role;
grant select on public.current_item_distractor_tags to authenticated, service_role;
