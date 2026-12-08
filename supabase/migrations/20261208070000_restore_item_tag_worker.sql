-- Both hosted environments already have item tagging from earlier rollouts.
-- Bootstrap the worker contract when rebuilding from the tracked baseline.
alter table public.items
 add column if not exists tags_json jsonb,
 add column if not exists edit_version bigint not null default 0,
 add column if not exists tags_version bigint,
 add column if not exists tags_updated_at timestamptz,
 add column if not exists tags_claim_id uuid,
 add column if not exists tags_claim_until timestamptz,
 add column if not exists tags_master_signature text;

insert into public.item_tags (category, tags, question_template, weight)
values
    ('answer_type', '["person","organization","location","object","organism","substance","element","compound","event","action","state","property","concept","quantity","noun","verb","adjective","adverb","pronoun","preposition","conjunction","proper noun"]'::jsonb,
     'Is {{tag}} a common semantic type or part of speech of the answer?', 1),
    ('language', '["english","japanese","chinese","korean","french","german","spanish","italian","language independent","other"]'::jsonb,
     'Is the answer written in {{tag}}? Use language independent only for language-neutral notation.', 1),
    ('topic', '["daily life","health and body","emotion and cognition","communication","social relationships","education and work","arts and culture","politics and law","economics and business","history","geography","environment and ecology","biology","matter and chemistry","motion and mechanics","electricity and magnetism","waves and optics","heat and energy","earth and space","mathematics and logic","computing and technology","time","space and direction","quantity and measurement","food and cooking","transport and travel","sports and recreation","religion and philosophy","literature and language","music and performance","materials and manufacturing","agriculture and plants"]'::jsonb,
     'Does {{tag}} directly describe a common meaning of the answer?', 1)
on conflict (category) do nothing;

do $bootstrap_item_tags$
begin
    if to_regprocedure('public.get_item_tag_configuration()') is not null then
        return;
    end if;

    create schema etb_item_similarity;
    revoke all on schema etb_item_similarity from public, anon, authenticated, service_role;
    grant usage on schema etb_item_similarity to service_role;

    CREATE OR REPLACE FUNCTION etb_item_similarity.master()
     RETURNS jsonb
     LANGUAGE sql
     STABLE
     SET search_path TO ''
    AS $function$
      select coalesce(jsonb_agg(jsonb_build_object(
        'category', category, 'tags', tags, 'question_template', question_template, 'weight', weight
      ) order by category collate "C"), '[]'::jsonb)
      from public.item_tags
    $function$;

    CREATE OR REPLACE FUNCTION etb_item_similarity.signature(master jsonb)
     RETURNS text
     LANGUAGE sql
     IMMUTABLE STRICT
     SET search_path TO ''
    AS $function$
      select encode(sha256(convert_to(coalesce(jsonb_agg(entry - 'weight' order by n), '[]')::text, 'UTF8')), 'hex')
      from jsonb_array_elements(master) with ordinality as m(entry,n)
    $function$;

    CREATE OR REPLACE FUNCTION etb_item_similarity.valid_master(master jsonb)
     RETURNS boolean
     LANGUAGE sql
     IMMUTABLE STRICT
     SET search_path TO ''
    AS $function$
      select jsonb_array_length(master) = 3
        and (select count(distinct m->>'category') from jsonb_array_elements(master) m) = 3
        and coalesce((select bool_and(
          case when jsonb_typeof(m->'tags') <> 'array' then false
          else jsonb_array_length(m->'tags') = case m->>'category'
            when 'topic' then 32 when 'answer_type' then 22 when 'language' then 10 else -1 end
            and (select count(distinct t) from jsonb_array_elements(m->'tags') t) = jsonb_array_length(m->'tags')
            and not exists (select 1 from jsonb_array_elements(m->'tags') t
              where jsonb_typeof(t) <> 'string' or btrim(t #>> '{}') = '')
            and strpos(m->>'question_template', '{{tag}}') > 0
            and case when jsonb_typeof(m->'weight') = 'number'
              then (m->>'weight')::double precision >= 0 else false end
          end) from jsonb_array_elements(master) m), false)
        and exists (select 1 from jsonb_array_elements(master) m where jsonb_typeof(m->'weight') = 'number'
          and (m->>'weight')::double precision > 0)
    $function$;

    CREATE OR REPLACE FUNCTION etb_item_similarity.valid_tags(tags jsonb, master jsonb)
     RETURNS boolean
     LANGUAGE sql
     IMMUTABLE STRICT
     SET search_path TO ''
    AS $function$
      select case when jsonb_typeof(tags) <> 'object' then false else
        (select count(*) from jsonb_object_keys(tags)) = 3
        and not exists (
          select 1 from jsonb_array_elements(master) m
          cross join lateral (select tags -> (m->>'category') as scores) c
          where case when jsonb_typeof(c.scores) is distinct from 'object' then true else
            (select count(*) from jsonb_object_keys(c.scores)) <> jsonb_array_length(m->'tags')
            or exists (
              select 1 from jsonb_array_elements_text(m->'tags') t(name)
              where case when jsonb_typeof(c.scores->t.name) is distinct from 'number' then true
                else (c.scores->>t.name)::numeric not between 0 and 99
                  or trunc((c.scores->>t.name)::numeric) <> (c.scores->>t.name)::numeric end
            ) end
        ) end
    $function$;

    create table etb_item_similarity.config (
      singleton boolean primary key check (singleton),
      legacy_tag_signature text not null
    );
    insert into etb_item_similarity.config values (true, etb_item_similarity.signature(etb_item_similarity.master()));
    alter table etb_item_similarity.config enable row level security;

    CREATE OR REPLACE FUNCTION public.get_item_tag_configuration()
     RETURNS jsonb
     LANGUAGE sql
     STABLE
     SET search_path TO ''
    AS $function$
      select jsonb_build_object('master',m,'signature',etb_item_similarity.signature(m))
      from etb_item_similarity.master() m
    $function$;

    CREATE OR REPLACE FUNCTION public.claim_item_tag_batch(p_claim_id uuid)
     RETURNS uuid[]
     LANGUAGE sql
     SET search_path TO ''
    AS $function$
      with config as materialized (
        select m, etb_item_similarity.signature(m) as signature, c.legacy_tag_signature
        from etb_item_similarity.master() m cross join etb_item_similarity.config c
        where etb_item_similarity.valid_master(m)
      ), candidates as (
        select i.id from public.items i join public.rooms r on r.id=i.room_id cross join config c
        where r.visibility='public'
          and (i.tags_version is distinct from i.edit_version
            or coalesce(i.tags_master_signature,c.legacy_tag_signature) <> c.signature
            or etb_item_similarity.valid_tags(i.tags_json,c.m) is not true)
          and (i.tags_claim_until is null or i.tags_claim_until <= now())
        order by i.id limit 64 for update of i skip locked
      ), claimed as (
        update public.items i set tags_claim_id=p_claim_id,tags_claim_until=now()+interval '3 minutes'
        from candidates c where i.id=c.id returning i.id
      )
      select coalesce(array_agg(id order by id),array[]::uuid[]) from claimed
    $function$;

    CREATE OR REPLACE FUNCTION public.read_item_tag_batch(p_claim_id uuid, p_ids uuid[])
     RETURNS TABLE(id uuid, room_id uuid, question text, answer text, edit_version text)
     LANGUAGE sql
     STABLE
     SET search_path TO ''
    AS $function$
     select i.id,i.room_id,i.question,i.answer,i.edit_version::text
     from public.items i join public.rooms r on r.id=i.room_id
     where i.id=any(p_ids) and i.tags_claim_id=p_claim_id and i.tags_claim_until>now() and r.visibility='public'
     order by i.id;
    $function$;

    CREATE OR REPLACE FUNCTION public.save_configured_item_tag_analysis(p_claim_id uuid, p_item_id uuid, p_room_id uuid, p_edit_version bigint, p_tags jsonb, p_master_signature text)
     RETURNS boolean
     LANGUAGE plpgsql
     SET search_path TO ''
    AS $function$
    declare m jsonb := etb_item_similarity.master();
    begin
      if p_master_signature is distinct from etb_item_similarity.signature(m)
         or not etb_item_similarity.valid_master(m)
         or etb_item_similarity.valid_tags(p_tags,m) is not true then
        return false;
      end if;

      perform 1 from public.rooms r where r.id=p_room_id and r.visibility='public' for share;
      if not found then return false; end if;

      update public.items i
      set tags_json=p_tags,tags_version=i.edit_version,tags_updated_at=clock_timestamp(),
          tags_master_signature=p_master_signature,tags_claim_id=null,tags_claim_until=null
      where i.id=p_item_id and i.room_id=p_room_id and i.edit_version=p_edit_version
        and i.tags_claim_id=p_claim_id and i.tags_claim_until>now();
      return found;
    end
    $function$;

    CREATE OR REPLACE FUNCTION public.save_item_tag_analysis(p_claim_id uuid, p_item_id uuid, p_room_id uuid, p_edit_version bigint, p_tags jsonb)
     RETURNS boolean
     LANGUAGE plpgsql
     SET search_path TO ''
    AS $function$
    begin
      return public.save_configured_item_tag_analysis(p_claim_id,p_item_id,p_room_id,p_edit_version,p_tags,
        (select legacy_tag_signature from etb_item_similarity.config));
    end
    $function$;

    CREATE OR REPLACE FUNCTION public.release_item_tag_batch(p_claim_id uuid)
     RETURNS integer
     LANGUAGE plpgsql
     SET search_path TO ''
    AS $function$
    declare n integer;
    begin
     update public.items set tags_claim_id=null,tags_claim_until=null where tags_claim_id=p_claim_id;
     get diagnostics n=row_count; return n;
    end $function$;

    CREATE OR REPLACE FUNCTION public.invalidate_item_tags_on_edit()
     RETURNS trigger
     LANGUAGE plpgsql
     SET search_path TO ''
    AS $function$
    begin
     if new.question is distinct from old.question or new.answer is distinct from old.answer or new.room_id is distinct from old.room_id then
      new.edit_version := old.edit_version+1;
      new.tags_json := null; new.tags_version := null; new.tags_updated_at := null;
      new.tags_claim_id := null; new.tags_claim_until := null;
     end if;
     return new;
    end $function$;

    if not exists (
        select 1 from pg_trigger
        where tgrelid = 'public.items'::regclass and tgname = 'invalidate_item_tags_on_edit'
    ) then
        create trigger invalidate_item_tags_on_edit
        before update on public.items for each row
        execute function public.invalidate_item_tags_on_edit();
    end if;

    revoke execute on all functions in schema etb_item_similarity from public, anon, authenticated, service_role;
    grant execute on all functions in schema etb_item_similarity to service_role;
    revoke all on etb_item_similarity.config from public, anon, authenticated, service_role;
    grant select on etb_item_similarity.config to service_role;

    revoke execute on function
        public.get_item_tag_configuration(),
        public.claim_item_tag_batch(uuid),
        public.read_item_tag_batch(uuid, uuid[]),
        public.save_configured_item_tag_analysis(uuid, uuid, uuid, bigint, jsonb, text),
        public.save_item_tag_analysis(uuid, uuid, uuid, bigint, jsonb),
        public.release_item_tag_batch(uuid),
        public.invalidate_item_tags_on_edit()
        from public, anon, authenticated, service_role;
    grant execute on function
        public.get_item_tag_configuration(),
        public.claim_item_tag_batch(uuid),
        public.read_item_tag_batch(uuid, uuid[]),
        public.save_configured_item_tag_analysis(uuid, uuid, uuid, bigint, jsonb, text),
        public.save_item_tag_analysis(uuid, uuid, uuid, bigint, jsonb),
        public.release_item_tag_batch(uuid)
        to service_role;
end;
$bootstrap_item_tags$;
