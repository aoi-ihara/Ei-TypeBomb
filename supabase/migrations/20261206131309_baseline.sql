


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS supabase_vault WITH SCHEMA vault;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

CREATE SCHEMA IF NOT EXISTS "public";


ALTER SCHEMA "public" OWNER TO "pg_database_owner";


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE OR REPLACE FUNCTION "public"."broadcast_code_token_pairing"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
    if new.user_id is not null
       and (
           old.user_id is distinct from new.user_id
           or old.point is distinct from new.point
       ) then
        perform realtime.send(
            jsonb_build_object(
                'user_id', new.user_id,
                'point', new.point
            ),
            'code_token_paired',
            'code-token:' || new.value::text,
            false
        );
    end if;

    return new;
end;
$$;


ALTER FUNCTION "public"."broadcast_code_token_pairing"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."bump_ei_typebomb_room_edit_version"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
    if (new.link, new.title, new.explanation, new.visibility, new.is_public,
        new.password, new.max_players, new.bomb_count, new.game_duration,
        new.disabled_formats)
       is distinct from
       (old.link, old.title, old.explanation, old.visibility, old.is_public,
        old.password, old.max_players, old.bomb_count, old.game_duration,
        old.disabled_formats)
       or (current_user in ('postgres', 'service_role')
           and new.edit_version = old.edit_version + 1)
    then
        new.edit_version := old.edit_version + 1;
    else
        new.edit_version := old.edit_version;
    end if;
    return new;
end;
$$;


ALTER FUNCTION "public"."bump_ei_typebomb_room_edit_version"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."claim_room_tag_batch"("p_token" "text") RETURNS "uuid"[]
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
    batch_limit integer;
begin
    update etb_room_tag_jobs.dispatch_state
    set token_hash = null, token_expires_at = null
    where singleton
      and token_hash = sha256(convert_to(p_token, 'UTF8'))
      and token_expires_at > clock_timestamp()
    returning room_limit into batch_limit;

    if not found then
        return null;
    end if;

    return array(
        select r.id
        from public.rooms r
        left join etb_room_tag_jobs.room_attempts a on a.room_id = r.id
        where r.visibility = 'public'
          and (r.tags_version is null or r.tags_version is distinct from r.edit_version)
        order by a.attempted_at nulls first, r.updated_at, r.id
        limit batch_limit
    );
end;
$$;


ALTER FUNCTION "public"."claim_room_tag_batch"("p_token" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."consume_gemini_generation"("p_user_id" "uuid", "p_limit" smallint) RETURNS TABLE("allowed" boolean, "generation_count" smallint)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
    v_usage_date date := (now() at time zone 'Asia/Tokyo')::date;
begin
    if p_limit <= 0 then
        return query select false, 0::smallint;
        return;
    end if;

    return query
    insert into public.ai_usage (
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
            public.ai_usage.generation_count + 1,
        updated_at = now()
    where public.ai_usage.generation_count < p_limit
    returning true, public.ai_usage.generation_count;

    if not found then
        return query select false, p_limit;
    end if;
end;
$$;


ALTER FUNCTION "public"."consume_gemini_generation"("p_user_id" "uuid", "p_limit" smallint) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."custom_access_token_hook"("event" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE
    AS $$
declare
  claims jsonb;
  client_id text;
  mcp_client_id text := nullif(current_setting('etb.mcp_client_id', true), '');
  mcp_audience text := nullif(current_setting('etb.mcp_audience', true), '');
begin
  claims := event->'claims';
  client_id := claims->>'client_id';

  if client_id = mcp_client_id and mcp_audience is not null then
    claims := jsonb_set(
      claims,
      '{aud}',
      to_jsonb(mcp_audience)
    );
  end if;

  return jsonb_build_object('claims', claims);
end;
$$;


ALTER FUNCTION "public"."custom_access_token_hook"("event" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."etb_update_profile_timestamp"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
    new.updated_at = now();
    return new;
end;
$$;


ALTER FUNCTION "public"."etb_update_profile_timestamp"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."generate_room_link"() RETURNS "text"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$DECLARE
    alphabet CONSTANT text :=
        '0123456789abcdefghijklmnopqrstuvwxyz-';
    result text;
    b integer;
BEGIN
    LOOP
        result := '';

        WHILE length(result) < 8 LOOP
            b := get_byte(extensions.gen_random_bytes(1), 0);

            IF b < 222 THEN
                result := result ||
                    substr(alphabet, (b % 37) + 1, 1);
            END IF;
        END LOOP;

        EXIT WHEN lower(result) NOT IN ('my-rooms', 'game-demo');
    END LOOP;
    RETURN result;
END;$$;


ALTER FUNCTION "public"."generate_room_link"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_ei_typebomb_public_room_recommendation_stats"("p_room_ids" "uuid"[]) RETURNS TABLE("room_id" "uuid", "play_count" bigint, "recent_play_count" bigint, "save_count" bigint)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
    SELECT
        rooms.id AS room_id,
        COALESCE(plays.play_count, 0)::bigint AS play_count,
        COALESCE(plays.recent_play_count, 0)::bigint AS recent_play_count,
        COALESCE(saves.save_count, 0)::bigint AS save_count
    FROM public.rooms AS rooms
    LEFT JOIN LATERAL (
        SELECT
            COUNT(*) AS play_count,
            COUNT(*) FILTER (
                WHERE events.created_at >= now() - interval '7 days'
            ) AS recent_play_count
        FROM public.room_play_events AS events
        WHERE events.room_id = rooms.id
    ) AS plays ON true
    LEFT JOIN LATERAL (
        SELECT COUNT(*) AS save_count
        FROM public.saved_rooms AS saved
        WHERE saved.room_id = rooms.id
    ) AS saves ON true
    WHERE rooms.visibility = 'public'
      AND (p_room_ids IS NULL OR rooms.id = ANY(p_room_ids));
$$;


ALTER FUNCTION "public"."get_ei_typebomb_public_room_recommendation_stats"("p_room_ids" "uuid"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_ei_typebomb_public_rooms"() RETURNS "jsonb"
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', rooms.id,
                'title', rooms.title,
                'explanation', rooms.explanation,
                'max_players', rooms.max_players,
                'bomb_count', rooms.bomb_count,
                'created_at', rooms.created_at,
                'updated_at', rooms.updated_at,
                'link', rooms.link,
                'game_duration', rooms.game_duration,
                'item_count', rooms.item_count,
                'play_count', COALESCE(plays.play_count, 0),
                'recent_play_count', COALESCE(plays.recent_play_count, 0),
                'save_count', COALESCE(saves.save_count, 0)
            )
            ORDER BY rooms.updated_at DESC NULLS LAST, rooms.id
        ),
        '[]'::jsonb
    )
    FROM public.rooms AS rooms
    LEFT JOIN LATERAL (
        SELECT
            COUNT(*)::bigint AS play_count,
            COUNT(*) FILTER (
                WHERE events.created_at >= now() - interval '7 days'
            )::bigint AS recent_play_count
        FROM public.room_play_events AS events
        WHERE events.room_id = rooms.id
    ) AS plays ON true
    LEFT JOIN LATERAL (
        SELECT COUNT(*)::bigint AS save_count
        FROM public.saved_rooms AS saved
        WHERE saved.room_id = rooms.id
    ) AS saves ON true
    WHERE rooms.visibility = 'public';
$$;


ALTER FUNCTION "public"."get_ei_typebomb_public_rooms"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_post_details_from_ids"("ids_input" "uuid"[], "current_user_id" "uuid") RETURNS TABLE("id" "uuid", "user_id" "uuid", "title" "text", "body" "text", "sent_at" timestamp with time zone, "updated_at" timestamp with time zone, "created_at" timestamp with time zone, "published" boolean, "theme" "text", "quote" "uuid", "saves" bigint, "saved" boolean, "quotes" bigint, "username" "text", "display_name" "text", "quote_username" "text", "quote_display_name" "text")
    LANGUAGE "sql"
    AS $$
    select
        p.id,
        p.user_id,        -- 2番目: uuid
        p.title,          -- 3番目: text
        p.body,           -- 4番目: text
        p.sent_at,        -- 5番目: timestamptz
        p.updated_at,     -- 6番目: timestamptz
        p.created_at,     -- 7番目: timestamptz
        p.published,      -- 8番目: boolean
        p.theme,          -- 9番目: text
        p.quote,          -- 10番目: uuid
        coalesce(sv.saves, 0)::bigint, -- 11番目: bigint
        coalesce(sv.saved, false),     -- 12番目: boolean
        (
            select count(*) 
            from public.rc_posts as children 
            where children.quote = p.id
        )::bigint,                     -- 13番目: quotes (bigint)
        a.username,                    -- 14番目: text
        a.display_name,                -- 15番目: text
        qa.username as quote_username, -- 16番目: text
        qa.display_name as quote_display_name -- 17番目: text
    from rc_posts p
    -- saves集計
    left join lateral (
        select
            count(distinct s.user_id) as saves,
            bool_or(s.user_id = current_user_id) as saved -- 引数の current_user_id を使用
        from rc_saves s
        where s.post_id = p.id
    ) sv on true
    -- 投稿者
    left join rc_accounts a on a.id = p.user_id
    -- 引用元プレビュー用
    left join rc_posts qp on qp.id = p.quote
    left join rc_accounts qa on qa.id = qp.user_id
    where p.id = any(ids_input);
$$;


ALTER FUNCTION "public"."get_post_details_from_ids"("ids_input" "uuid"[], "current_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_posts_from_user"("user_id_input" "uuid", "current_user_id" "uuid") RETURNS TABLE("id" "uuid", "user_id" "uuid", "title" "text", "body" "text", "sent_at" timestamp with time zone, "updated_at" timestamp with time zone, "created_at" timestamp with time zone, "published" boolean, "theme" "text", "quote" "uuid", "saves" bigint, "saved" boolean, "quotes" bigint)
    LANGUAGE "sql"
    AS $$select
    p.id,
    p.user_id,
    p.title,
    p.body,
    p.sent_at,
    p.updated_at,
    p.created_at,
    p.published,
    p.theme,
    p.quote,

    -- saves数
    count(distinct s.user_id) as saves,

    -- 自分がsaveしてるか
    bool_or(s.user_id = current_user_id) as saved,

    -- 引用数（逆方向）
    count(distinct c.id) as quotes

  from rc_posts p

  -- saves
  left join rc_saves s
    on s.post_id = p.id

  -- quotes（子側）
  left join rc_posts c
    on c.quote = p.id

  where p.user_id = user_id_input

  group by p.id
  order by p.created_at desc;$$;


ALTER FUNCTION "public"."get_posts_from_user"("user_id_input" "uuid", "current_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_room_tag_posthog_project_token"() RETURNS "text"
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $$
    select decrypted_secret
    from vault.decrypted_secrets
    where name = 'update_room_tags_posthog_project_token';
$$;


ALTER FUNCTION "public"."get_room_tag_posthog_project_token"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."increment_cd_user_point"("p_user_id" "uuid", "p_delta" smallint) RETURNS TABLE("id" "uuid", "point" smallint)
    LANGUAGE "sql"
    SET "search_path" TO ''
    AS $$
    update public.cd_users
    set point = (coalesce(point, 0) + p_delta)::smallint
    where id = p_user_id
    returning id, point;
$$;


ALTER FUNCTION "public"."increment_cd_user_point"("p_user_id" "uuid", "p_delta" smallint) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."increment_station_rank_count"("target_id" bigint) RETURNS "void"
    LANGUAGE "plpgsql"
    AS $$BEGIN
  UPDATE "train-station-system-rank"
  SET count = count + 1
  WHERE id = target_id;
END;$$;


ALTER FUNCTION "public"."increment_station_rank_count"("target_id" bigint) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."read_room_for_tag_analysis"("p_room_id" "uuid") RETURNS "jsonb"
    LANGUAGE "sql"
    SET "search_path" TO ''
    AS $$
    with candidate as materialized (
        select r.id, r.edit_version, r.title, r.explanation, public.room_item_data(r) as items
        from public.rooms r
        where r.id = p_room_id
          and r.visibility = 'public'
          and (r.tags_version is null or r.tags_version is distinct from r.edit_version)
    ), attempt as (
        insert into etb_room_tag_jobs.room_attempts (room_id, attempted_at)
        select id, clock_timestamp() from candidate
        on conflict (room_id) do update set attempted_at = excluded.attempted_at
    )
    select jsonb_build_object('edit_version', edit_version::text,
        'title', title, 'explanation', explanation, 'items', items)
    from candidate;
$$;


ALTER FUNCTION "public"."read_room_for_tag_analysis"("p_room_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."record_ei_typebomb_room_play"("p_room_id" "uuid", "p_user_id" "uuid", "p_play_mode" "text") RETURNS "void"
    LANGUAGE "sql"
    SET "search_path" TO 'public'
    AS $$
    INSERT INTO public.room_play_events (
        room_id,
        user_id,
        play_mode
    )
    SELECT
        rooms.id,
        p_user_id,
        p_play_mode
    FROM public.rooms AS rooms
    WHERE rooms.id = p_room_id
      AND rooms.visibility = 'public'
      AND p_play_mode IN ('online', 'offline');
$$;


ALTER FUNCTION "public"."record_ei_typebomb_room_play"("p_room_id" "uuid", "p_user_id" "uuid", "p_play_mode" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."redeem_ei_typebomb_join_grant"("p_token" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
    v_room_id uuid;
begin
    if p_token is null or length(p_token) < 32 then
        return null;
    end if;

    update public.ei_typebomb_join_grants
    set used_at = now()
    where token_hash =
        encode(
            extensions.digest(p_token, 'sha256'),
            'hex'
        )
      and used_at is null
      and expires_at > now()
    returning room_id
    into v_room_id;

    return v_room_id;
end;
$$;


ALTER FUNCTION "public"."redeem_ei_typebomb_join_grant"("p_token" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."reserve_room_search"("p_user_id" "uuid", "p_ip_hash" "text") RETURNS integer
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $_$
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
    delete from public.search_requests where requested_at <= at_time - interval '1 hour';
    delete from public.ip_search_usage where usage_date < today;
    select greatest(
        case when count(*) >= 64 then min(requested_at) + interval '1 hour' end,
        case when count(*) filter (where requested_at > at_time - interval '1 minute') >= 16
             then min(requested_at) filter (where requested_at > at_time - interval '1 minute') + interval '1 minute' end
    ) into retry_at from public.search_requests;
    if p_user_id is not null then
        select search_count into used from public.ai_usage where user_id=p_user_id and usage_date=today;
    else
        select search_count into used from public.ip_search_usage where ip_hash=p_ip_hash and usage_date=today;
    end if;
    if used >= 32 then
        retry_at := greatest(retry_at, (today + 1)::timestamp at time zone 'Asia/Tokyo');
    end if;
    if retry_at is not null then
        return greatest(1, ceil(extract(epoch from retry_at - at_time))::integer);
    end if;
    if p_user_id is not null then
        insert into public.ai_usage(user_id, usage_date, search_count) values (p_user_id, today, 1)
        on conflict (user_id, usage_date) do update set search_count=ai_usage.search_count+1;
    else
        insert into public.ip_search_usage values (today, p_ip_hash, 1)
        on conflict (usage_date, ip_hash) do update set search_count=ip_search_usage.search_count+1;
    end if;
    insert into public.search_requests values (at_time);
    return 0;
end;
$_$;


ALTER FUNCTION "public"."reserve_room_search"("p_user_id" "uuid", "p_ip_hash" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."rls_auto_enable"() RETURNS "event_trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'pg_catalog'
    AS $$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$$;


ALTER FUNCTION "public"."rls_auto_enable"() OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."rooms" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "title" "text" DEFAULT ''::"text" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "explanation" "text" DEFAULT ''::"text" NOT NULL,
    "words" json DEFAULT '[]'::json NOT NULL,
    "max_players" smallint DEFAULT '3'::smallint NOT NULL,
    "password" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "link" "text" DEFAULT "public"."generate_room_link"(),
    "game_duration" smallint DEFAULT '20'::smallint NOT NULL,
    "items" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "bomb_count" smallint,
    "is_public" boolean DEFAULT false,
    "visibility" "text" DEFAULT 'unlisted'::"text" NOT NULL,
    "item_count" integer DEFAULT 0 NOT NULL,
    "played_at" timestamp with time zone DEFAULT "now"(),
    "edit_version" bigint DEFAULT '0'::bigint NOT NULL,
    "tags" "jsonb",
    "tags_version" bigint,
    "tags_updated_at" timestamp with time zone,
    "disabled_formats" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    CONSTRAINT "ei_typebomb_rooms_bomb_count_range" CHECK ((("bomb_count" IS NULL) OR (("bomb_count" >= 1) AND ("bomb_count" <= 16)))),
    CONSTRAINT "ei_typebomb_rooms_link_check" CHECK (("link" ~ '^[a-z0-9][a-z0-9_.-]{1,62}[a-z0-9]$'::"text")),
    CONSTRAINT "ei_typebomb_rooms_tags_check" CHECK (
CASE
    WHEN ("tags" IS NULL) THEN true
    WHEN (("jsonb_typeof"("tags") = 'object'::"text") AND (NOT "jsonb_path_exists"("tags", 'strict $.*?(@.type() != "object")'::"jsonpath"))) THEN (NOT "jsonb_path_exists"("tags", 'strict $.*.*?(((@.type() != "number" || @ < 0) || @ > 99) || @ != @.floor())'::"jsonpath"))
    ELSE false
END),
    CONSTRAINT "ei_typebomb_rooms_visibility_password_check" CHECK ((("visibility" = ANY (ARRAY['public'::"text", 'unlisted'::"text", 'private'::"text"])) AND ((("visibility" = ANY (ARRAY['public'::"text", 'unlisted'::"text"])) AND ("password" IS NULL)) OR (("visibility" = 'private'::"text") AND ("password" IS NOT NULL))))),
    CONSTRAINT "rooms_disabled_formats_check" CHECK (((COALESCE("array_ndims"("disabled_formats"), 1) = 1) AND ("disabled_formats" <@ ARRAY['typing'::"text", 'multiple_choice'::"text"]) AND ("cardinality"("disabled_formats") = ((('typing'::"text" = ANY ("disabled_formats")))::integer + (('multiple_choice'::"text" = ANY ("disabled_formats")))::integer))))
);


ALTER TABLE "public"."rooms" OWNER TO "postgres";


COMMENT ON COLUMN "public"."rooms"."password" IS '[SENSITIVE]';



COMMENT ON COLUMN "public"."rooms"."items" IS 'クイズのデータ。';



COMMENT ON COLUMN "public"."rooms"."bomb_count" IS 'NULL = automatic bomb count; otherwise desired bomb count capped by number of players.';



COMMENT ON COLUMN "public"."rooms"."visibility" IS 'Room visibility: public, unlisted, or private.';



COMMENT ON COLUMN "public"."rooms"."item_count" IS 'Generated count of items in the room JSON array.';



COMMENT ON COLUMN "public"."rooms"."tags" IS 'Search relevance scores, nested JSONB {category: {tag_name: integer 0..99}}. SQL NULL means not indexed; {} means indexed with no applicable tags. Omit zero scores when producing data. Category/tag names are semantic identifiers; ignore tags absent from the current master at search time and reuse prior scores when restored. Managed by trusted server only.';



COMMENT ON COLUMN "public"."rooms"."tags_version" IS 'Room edit_version captured when tags were successfully generated; NULL means not analyzed.';



COMMENT ON COLUMN "public"."rooms"."tags_updated_at" IS 'Timestamp of the last successful tag analysis.';



CREATE OR REPLACE FUNCTION "public"."room_item_data"("public"."rooms") RETURNS "jsonb"
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $_$
    select coalesce(
        jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
            'id', coalesce(i.source_item_id, i.id::text),
            'type', 'typed_recall',
            'prompt', i.question,
            'answer', i.answer,
            'readings', i.readings,
            'reading_version', i.reading_version
        )) order by i.position),
        '[]'::jsonb
    )
    from public.items i
    where i.room_id = $1.id;
$_$;


ALTER FUNCTION "public"."room_item_data"("public"."rooms") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."save_room_tag_analysis"("p_room_id" "uuid", "p_edit_version" "text", "p_tags" "jsonb") RETURNS boolean
    LANGUAGE "sql"
    SET "search_path" TO ''
    AS $$
    with saved as (
        update public.rooms
        set tags = p_tags,
            tags_version = p_edit_version::bigint,
            tags_updated_at = clock_timestamp()
        where id = p_room_id
          and visibility = 'public'
          and edit_version = p_edit_version::bigint
          and (tags_version is null or tags_version is distinct from edit_version)
        returning id
    )
    select exists (select from saved);
$$;


ALTER FUNCTION "public"."save_room_tag_analysis"("p_room_id" "uuid", "p_edit_version" "text", "p_tags" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sync_ei_typebomb_room_visibility_legacy"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.is_public IS TRUE THEN
            NEW.visibility := 'public';
            NEW.password := NULL;
        ELSIF NEW.password IS NOT NULL THEN
            NEW.visibility := 'private';
        ELSE
            NEW.visibility := COALESCE(NEW.visibility, 'unlisted');
        END IF;
    ELSIF NEW.visibility IS NOT DISTINCT FROM OLD.visibility
        AND (
            NEW.is_public IS DISTINCT FROM OLD.is_public
            OR NEW.password IS DISTINCT FROM OLD.password
        )
    THEN
        IF NEW.is_public IS TRUE THEN
            NEW.visibility := 'public';
            NEW.password := NULL;
        ELSIF NEW.password IS NULL THEN
            NEW.visibility := 'unlisted';
        ELSE
            NEW.visibility := 'private';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."sync_ei_typebomb_room_visibility_legacy"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."toggle_ei_typebomb_saved_room"("p_user_id" "uuid", "p_room_id" "uuid") RETURNS boolean
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
DECLARE
    deleted_rows integer;
BEGIN
    IF p_user_id IS NULL OR p_room_id IS NULL THEN
        RAISE EXCEPTION 'User and room IDs are required';
    END IF;

    PERFORM pg_advisory_xact_lock(
        hashtextextended(p_user_id::text || ':' || p_room_id::text, 0)
    );

    DELETE FROM public.saved_rooms
    WHERE user_id = p_user_id
      AND room_id = p_room_id;

    GET DIAGNOSTICS deleted_rows = ROW_COUNT;

    IF deleted_rows > 0 THEN
        RETURN false;
    END IF;

    INSERT INTO public.saved_rooms (user_id, room_id)
    VALUES (p_user_id, p_room_id)
    ON CONFLICT DO NOTHING;

    RETURN true;
END;
$$;


ALTER FUNCTION "public"."toggle_ei_typebomb_saved_room"("p_user_id" "uuid", "p_room_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."toggle_rc_save"("p_user_id" "uuid", "p_post_id" "uuid") RETURNS boolean
    LANGUAGE "plpgsql"
    AS $$
DECLARE
  deleted_count int;
BEGIN
  -- ① 削除を試す
  DELETE FROM rc_saves
  WHERE user_id = p_user_id AND post_id = p_post_id;

  GET DIAGNOSTICS deleted_count = ROW_COUNT;

  -- ② 削除できた = すでに存在してた → 「解除」
  IF deleted_count > 0 THEN
    RETURN false; -- 保存解除
  END IF;

  -- ③ なければ追加 → 「保存」
  INSERT INTO rc_saves (user_id, post_id)
  VALUES (p_user_id, p_post_id);

  RETURN true; -- 保存した
END;
$$;


ALTER FUNCTION "public"."toggle_rc_save"("p_user_id" "uuid", "p_post_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_modified_column"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."update_modified_column"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_train_melody_system_uuid"("p_token" "uuid", "p_melody_number" integer) RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
declare
  affected int;
begin
  update public.train_melody_system
  set melody_number = p_melody_number
  where token = p_token;

  get diagnostics affected = row_count;

  return affected;
end;
$$;


ALTER FUNCTION "public"."update_train_melody_system_uuid"("p_token" "uuid", "p_melody_number" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."write_room"("p_room_id" "uuid", "p_user_id" "uuid", "p_expected_version" bigint, "p_patch" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
    r public.rooms;
    v_items jsonb;
    v_disabled_formats text[];
    v_changed boolean := false;
begin
    if p_room_id is null or p_user_id is null
       or jsonb_typeof(p_patch) is distinct from 'object'
       or (p_expected_version is not null and p_expected_version < 0)
       or (p_patch - array['title','explanation','max_players','bomb_count',
           'game_duration','visibility','is_public','password','link','items','updated_at','disabled_formats']) <> '{}'::jsonb
    then
        raise exception 'Invalid room patch' using errcode = '22023';
    end if;

    if p_patch ? 'disabled_formats' then
        if jsonb_typeof(p_patch->'disabled_formats') is distinct from 'array' then
            raise exception 'Invalid disabled formats' using errcode = '22023';
        end if;
        v_disabled_formats := array(
            select value from jsonb_array_elements_text(p_patch->'disabled_formats')
        );
    end if;

    if p_expected_version is null then
        insert into public.rooms (
            id, user_id, title, explanation, max_players, bomb_count,
            game_duration, visibility, is_public, password, link, disabled_formats
        ) values (
            p_room_id, p_user_id, coalesce(p_patch->>'title', ''),
            coalesce(p_patch->>'explanation', ''),
            coalesce((p_patch->>'max_players')::smallint, 3),
            (p_patch->>'bomb_count')::smallint,
            coalesce((p_patch->>'game_duration')::smallint, 20),
            coalesce(p_patch->>'visibility', 'unlisted'),
            coalesce((p_patch->>'is_public')::boolean, false),
            p_patch->>'password',
            coalesce(p_patch->>'link', public.generate_room_link()),
            coalesce(v_disabled_formats, '{}'::text[])
        ) returning * into r;
    else
        select * into r from public.rooms
        where id = p_room_id and user_id = p_user_id
          and edit_version = p_expected_version
        for update;
        if not found then return null; end if;
    end if;

    if p_patch ? 'items' then
        v_items := p_patch->'items';
        v_changed := public.room_item_data(r) is distinct from v_items;
        if v_changed then
            perform room_item_internal.replace_items(r.id, v_items);
        end if;
    end if;

    if p_expected_version is null then
        update public.rooms set item_count = (
            select count(*)::integer from public.items where room_id = r.id
        ) where id = r.id returning * into r;
    else
        update public.rooms set
            title = case when p_patch ? 'title' then p_patch->>'title' else r.title end,
            explanation = case when p_patch ? 'explanation' then p_patch->>'explanation' else r.explanation end,
            max_players = case when p_patch ? 'max_players' then (p_patch->>'max_players')::smallint else r.max_players end,
            bomb_count = case when p_patch ? 'bomb_count' then (p_patch->>'bomb_count')::smallint else r.bomb_count end,
            game_duration = case when p_patch ? 'game_duration' then (p_patch->>'game_duration')::smallint else r.game_duration end,
            visibility = case when p_patch ? 'visibility' then p_patch->>'visibility' else r.visibility end,
            is_public = case when p_patch ? 'is_public' then (p_patch->>'is_public')::boolean else r.is_public end,
            password = case when p_patch ? 'password' then p_patch->>'password' else r.password end,
            link = case when p_patch ? 'link' then p_patch->>'link' else r.link end,
            disabled_formats = coalesce(v_disabled_formats, r.disabled_formats),
            updated_at = now(),
            item_count = (select count(*)::integer from public.items where room_id = r.id),
            edit_version = r.edit_version + case when v_changed then 1 else 0 end
        where id = r.id and user_id = p_user_id returning * into r;
    end if;

    return jsonb_build_object(
        'id', r.id, 'link', r.link, 'title', r.title,
        'explanation', r.explanation, 'max_players', r.max_players,
        'bomb_count', r.bomb_count, 'game_duration', r.game_duration,
        'disabled_formats', r.disabled_formats,
        'visibility', r.visibility, 'password', r.password,
        'created_at', r.created_at, 'updated_at', r.updated_at,
        'edit_version', r.edit_version, 'items', public.room_item_data(r)
    );
end;
$$;


ALTER FUNCTION "public"."write_room"("p_room_id" "uuid", "p_user_id" "uuid", "p_expected_version" bigint, "p_patch" "jsonb") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."ai_usage" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "generation_count" smallint DEFAULT 0 NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "usage_date" "date" NOT NULL,
    "search_count" smallint DEFAULT 0 NOT NULL,
    CONSTRAINT "ei_type_bomb_gemini_usage_count_nonneg" CHECK (("generation_count" >= 0)),
    CONSTRAINT "ei_typebomb_ai_usage_search_count_check" CHECK ((("search_count" >= 0) AND ("search_count" <= 32)))
);


ALTER TABLE "public"."ai_usage" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."ei_type_bomb_gemini_usage" WITH ("security_invoker"='true') AS
 SELECT "id",
    "user_id",
    "generation_count",
    "updated_at",
    "usage_date"
   FROM "public"."ai_usage";


ALTER VIEW "public"."ei_type_bomb_gemini_usage" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."room_play_events" (
    "id" bigint NOT NULL,
    "room_id" "uuid" NOT NULL,
    "user_id" "uuid",
    "play_mode" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "ei_typebomb_room_play_events_play_mode_check" CHECK (("play_mode" = ANY (ARRAY['online'::"text", 'offline'::"text"])))
);


ALTER TABLE "public"."room_play_events" OWNER TO "postgres";


ALTER TABLE "public"."room_play_events" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."ei_typebomb_room_play_events_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."ip_search_usage" (
    "usage_date" "date" NOT NULL,
    "ip_hash" "text" NOT NULL,
    "search_count" smallint NOT NULL,
    CONSTRAINT "ei_typebomb_ip_search_usage_search_count_check" CHECK ((("search_count" >= 1) AND ("search_count" <= 32)))
);


ALTER TABLE "public"."ip_search_usage" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."item_memory" (
    "user_id" "uuid" NOT NULL,
    "room_id" "uuid" NOT NULL,
    "id" "uuid" NOT NULL,
    "stability" double precision DEFAULT 0 NOT NULL,
    "difficulty" double precision DEFAULT 0 NOT NULL,
    "review_count" integer DEFAULT 0 NOT NULL,
    "last_reviewed_at" timestamp with time zone DEFAULT "now"(),
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "learning_state" "jsonb",
    "last_presented_at" timestamp with time zone,
    "answer_mode_stats" "jsonb",
    CONSTRAINT "ei_typebomb_item_memory_review_count_nonnegative" CHECK (("review_count" >= 0)),
    CONSTRAINT "ei_typebomb_item_memory_stability_nonnegative" CHECK (("stability" >= (0)::double precision))
);


ALTER TABLE "public"."item_memory" OWNER TO "postgres";


COMMENT ON COLUMN "public"."item_memory"."learning_state" IS 'Explicit learning phase and retrieval successes; review_count is not a mastery criterion.';



COMMENT ON COLUMN "public"."item_memory"."last_presented_at" IS 'Most recent answer exposure, including BOT presentations and early extra practice.';



COMMENT ON COLUMN "public"."item_memory"."answer_mode_stats" IS 'Separate recognition (multiple-choice) and recall (typed input) attempt statistics used by automatic answer-mode selection.';



CREATE TABLE IF NOT EXISTS "public"."item_relations" (
    "item_a_id" "uuid" NOT NULL,
    "item_b_id" "uuid" NOT NULL,
    "score" smallint NOT NULL,
    "item_a_hash" "text" NOT NULL,
    "item_b_hash" "text" NOT NULL,
    "analysis_version" integer DEFAULT 1 NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "item_relations_check" CHECK (("item_a_id" < "item_b_id")),
    CONSTRAINT "item_relations_score_check" CHECK ((("score" >= 0) AND ("score" <= 99)))
);


ALTER TABLE "public"."item_relations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."item_tags" (
    "category" "text" NOT NULL,
    "tags" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "question_template" "text" NOT NULL,
    "weight" real DEFAULT 1.0 NOT NULL,
    CONSTRAINT "item_tags_tags_check" CHECK (("jsonb_typeof"("tags") = 'array'::"text")),
    CONSTRAINT "item_tags_weight_check" CHECK (("weight" >= (0)::double precision))
);


ALTER TABLE "public"."item_tags" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "room_id" "uuid" NOT NULL,
    "position" integer NOT NULL,
    "question" "text" NOT NULL,
    "answer" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "source_item_id" "text",
    "readings" "text"[],
    "reading_version" integer,
    CONSTRAINT "ei_typebomb_items_answer_check" CHECK (("char_length"("answer") <= 100)),
    CONSTRAINT "ei_typebomb_items_position_check" CHECK (("position" >= 0)),
    CONSTRAINT "ei_typebomb_items_question_check" CHECK (("char_length"("question") <= 1000))
);


ALTER TABLE "public"."items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."saved_rooms" (
    "user_id" "uuid" NOT NULL,
    "room_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."saved_rooms" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."search_requests" (
    "requested_at" timestamp with time zone NOT NULL
);


ALTER TABLE "public"."search_requests" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."settings" (
    "user_id" "uuid" NOT NULL,
    "sound_effects" boolean DEFAULT true NOT NULL,
    "custom_cursor" boolean DEFAULT true NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "background_musics" boolean DEFAULT false NOT NULL,
    "read_question_aloud" boolean DEFAULT true NOT NULL,
    "read_answer_aloud" boolean DEFAULT true NOT NULL
);


ALTER TABLE "public"."settings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tags" (
    "category" "text" NOT NULL,
    "tags" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "question_template" "text" NOT NULL,
    "weight" numeric DEFAULT 1 NOT NULL,
    CONSTRAINT "ei_typebomb_tags_category_check1" CHECK (("btrim"("category") <> ''::"text")),
    CONSTRAINT "ei_typebomb_tags_question_template_placeholder" CHECK (("strpos"("question_template", '{{tag}}'::"text") > 0)),
    CONSTRAINT "ei_typebomb_tags_tags_check" CHECK ((("jsonb_typeof"("tags") = 'array'::"text") AND (NOT "jsonb_path_exists"("tags", '$[*]?(@.type() != "string" || @ == "")'::"jsonpath")))),
    CONSTRAINT "ei_typebomb_tags_weight_check" CHECK ((("weight" >= (0)::numeric) AND ("weight" < 'Infinity'::numeric)))
);


ALTER TABLE "public"."tags" OWNER TO "postgres";


COMMENT ON TABLE "public"."tags" IS 'Internal search taxonomy. A category/tag-name pair is its stable semantic identity; removing and restoring the same pair intentionally reuses prior scores. Room relevance scores are integers 0 through 99; omit zero scores and ignore tags absent from this master at search time.';



COMMENT ON COLUMN "public"."tags"."category" IS 'Japanese category name and primary key.';



COMMENT ON COLUMN "public"."tags"."tags" IS 'JSONB array of active tag names in this category. Tag names are semantic identifiers, not UUIDs.';



CREATE TABLE IF NOT EXISTS "public"."user_profiles" (
    "user_id" "uuid" DEFAULT "auth"."uid"() NOT NULL,
    "username" "text" NOT NULL,
    "display_name" "text" NOT NULL,
    "bio" "text" DEFAULT ''::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "ei_typebomb_user_profiles_bio_check" CHECK (("char_length"("bio") <= 500)),
    CONSTRAINT "ei_typebomb_user_profiles_display_name_check" CHECK ((("char_length"(TRIM(BOTH FROM "display_name")) >= 1) AND ("char_length"(TRIM(BOTH FROM "display_name")) <= 50))),
    CONSTRAINT "ei_typebomb_user_profiles_username_check" CHECK (("username" ~ '^[a-z0-9][a-z0-9_.-]{1,30}[a-z0-9]$'::"text"))
);


ALTER TABLE "public"."user_profiles" OWNER TO "postgres";


ALTER TABLE ONLY "public"."ai_usage"
    ADD CONSTRAINT "ei_type_bomb_gemini_usage_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."ai_usage"
    ADD CONSTRAINT "ei_type_bomb_gemini_usage_user_date_key" UNIQUE ("user_id", "usage_date");



ALTER TABLE ONLY "public"."rooms"
    ADD CONSTRAINT "ei_type_bomb_room_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."ip_search_usage"
    ADD CONSTRAINT "ei_typebomb_ip_search_usage_pkey" PRIMARY KEY ("usage_date", "ip_hash");



ALTER TABLE ONLY "public"."item_memory"
    ADD CONSTRAINT "ei_typebomb_item_memory_pkey" PRIMARY KEY ("user_id", "room_id", "id");



ALTER TABLE ONLY "public"."items"
    ADD CONSTRAINT "ei_typebomb_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."items"
    ADD CONSTRAINT "ei_typebomb_items_room_position_key" UNIQUE ("room_id", "position") DEFERRABLE;



ALTER TABLE ONLY "public"."room_play_events"
    ADD CONSTRAINT "ei_typebomb_room_play_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."rooms"
    ADD CONSTRAINT "ei_typebomb_rooms_link_key" UNIQUE ("link");



ALTER TABLE ONLY "public"."saved_rooms"
    ADD CONSTRAINT "ei_typebomb_saved_rooms_pkey" PRIMARY KEY ("user_id", "room_id");



ALTER TABLE ONLY "public"."tags"
    ADD CONSTRAINT "ei_typebomb_tags_pkey1" PRIMARY KEY ("category");



ALTER TABLE ONLY "public"."user_profiles"
    ADD CONSTRAINT "ei_typebomb_user_profiles_pkey" PRIMARY KEY ("user_id");



ALTER TABLE ONLY "public"."user_profiles"
    ADD CONSTRAINT "ei_typebomb_user_profiles_username_key" UNIQUE ("username");



ALTER TABLE ONLY "public"."settings"
    ADD CONSTRAINT "ei_typebomb_user_settings_pkey" PRIMARY KEY ("user_id");



ALTER TABLE ONLY "public"."item_relations"
    ADD CONSTRAINT "item_relations_pkey" PRIMARY KEY ("item_a_id", "item_b_id");



ALTER TABLE ONLY "public"."item_tags"
    ADD CONSTRAINT "item_tags_pkey" PRIMARY KEY ("category");



CREATE INDEX "ei_typebomb_item_memory_last_reviewed_at_idx" ON "public"."item_memory" USING "btree" ("last_reviewed_at");



CREATE INDEX "ei_typebomb_item_memory_room_id_idx" ON "public"."item_memory" USING "btree" ("room_id");



CREATE INDEX "ei_typebomb_room_play_events_room_created_idx" ON "public"."room_play_events" USING "btree" ("room_id", "created_at" DESC);



CREATE INDEX "ei_typebomb_rooms_user_updated_idx" ON "public"."rooms" USING "btree" ("user_id", "updated_at" DESC);



CREATE INDEX "ei_typebomb_rooms_visibility_updated_idx" ON "public"."rooms" USING "btree" ("visibility", "updated_at" DESC);



CREATE INDEX "ei_typebomb_saved_rooms_room_id_idx" ON "public"."saved_rooms" USING "btree" ("room_id");



CREATE INDEX "item_relations_a_score_idx" ON "public"."item_relations" USING "btree" ("item_a_id", "score" DESC);



CREATE INDEX "item_relations_b_score_idx" ON "public"."item_relations" USING "btree" ("item_b_id", "score" DESC);



CREATE OR REPLACE TRIGGER "ei_typebomb_rooms_bump_edit_version" BEFORE UPDATE ON "public"."rooms" FOR EACH ROW EXECUTE FUNCTION "public"."bump_ei_typebomb_room_edit_version"();



CREATE OR REPLACE TRIGGER "ei_typebomb_rooms_sync_visibility_legacy" BEFORE INSERT OR UPDATE OF "is_public", "password", "visibility" ON "public"."rooms" FOR EACH ROW EXECUTE FUNCTION "public"."sync_ei_typebomb_room_visibility_legacy"();



CREATE OR REPLACE TRIGGER "update_gemini_usage_modtime" BEFORE UPDATE ON "public"."ai_usage" FOR EACH ROW EXECUTE FUNCTION "public"."update_modified_column"();



CREATE OR REPLACE TRIGGER "update_profile_timestamp" BEFORE UPDATE ON "public"."user_profiles" FOR EACH ROW EXECUTE FUNCTION "public"."etb_update_profile_timestamp"();



ALTER TABLE ONLY "public"."ai_usage"
    ADD CONSTRAINT "ei_type_bomb_gemini_usage_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."item_memory"
    ADD CONSTRAINT "ei_typebomb_item_memory_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."item_memory"
    ADD CONSTRAINT "ei_typebomb_item_memory_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."items"
    ADD CONSTRAINT "ei_typebomb_items_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."room_play_events"
    ADD CONSTRAINT "ei_typebomb_room_play_events_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."room_play_events"
    ADD CONSTRAINT "ei_typebomb_room_play_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."rooms"
    ADD CONSTRAINT "ei_typebomb_rooms_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."user_profiles"
    ADD CONSTRAINT "ei_typebomb_user_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."settings"
    ADD CONSTRAINT "ei_typebomb_user_settings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."item_relations"
    ADD CONSTRAINT "item_relations_item_a_id_fkey" FOREIGN KEY ("item_a_id") REFERENCES "public"."items"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."item_relations"
    ADD CONSTRAINT "item_relations_item_b_id_fkey" FOREIGN KEY ("item_b_id") REFERENCES "public"."items"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."saved_rooms"
    ADD CONSTRAINT "saved_rooms_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."saved_rooms"
    ADD CONSTRAINT "saved_rooms_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



CREATE POLICY "Allow public tag reads" ON "public"."tags" FOR SELECT TO "authenticated", "anon" USING (true);



CREATE POLICY "Public profiles are readable" ON "public"."user_profiles" FOR SELECT TO "authenticated", "anon" USING (true);



CREATE POLICY "Read items in an accessible room" ON "public"."items" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."rooms"
  WHERE ("rooms"."id" = "items"."room_id"))));



CREATE POLICY "Room access token can read its room" ON "public"."rooms" FOR SELECT TO "authenticated" USING ((("id")::"text" = ("auth"."jwt"() ->> 'id'::"text")));



CREATE POLICY "Users can create their own profile" ON "public"."user_profiles" FOR INSERT TO "authenticated" WITH CHECK ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can delete their own ETB memory" ON "public"."item_memory" FOR DELETE TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can delete their own profile" ON "public"."user_profiles" FOR DELETE TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can insert their own ETB memory" ON "public"."item_memory" FOR INSERT TO "authenticated" WITH CHECK ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can manage their own settings" ON "public"."settings" TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id")) WITH CHECK ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can read their own ETB memory" ON "public"."item_memory" FOR SELECT TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can save rooms" ON "public"."saved_rooms" FOR INSERT TO "authenticated" WITH CHECK ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can unsave rooms" ON "public"."saved_rooms" FOR DELETE TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can update their own ETB memory" ON "public"."item_memory" FOR UPDATE TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id")) WITH CHECK ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can update their own profile" ON "public"."user_profiles" FOR UPDATE TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id")) WITH CHECK ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can view their saved rooms" ON "public"."saved_rooms" FOR SELECT TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



ALTER TABLE "public"."ai_usage" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "etb_rooms_delete_own" ON "public"."rooms" FOR DELETE TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "etb_rooms_insert_own" ON "public"."rooms" FOR INSERT TO "authenticated" WITH CHECK ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "etb_rooms_select_own" ON "public"."rooms" FOR SELECT TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "etb_rooms_update_own" ON "public"."rooms" FOR UPDATE TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id")) WITH CHECK ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



ALTER TABLE "public"."ip_search_usage" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."item_memory" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."item_relations" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."item_tags" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."items" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."room_play_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."rooms" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."saved_rooms" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."search_requests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."tags" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_profiles" ENABLE ROW LEVEL SECURITY;


-- Normalize Supabase built-in grants before restoring the hosted ACLs.
REVOKE ALL ON FUNCTION "public"."broadcast_code_token_pairing"() FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."bump_ei_typebomb_room_edit_version"() FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."claim_room_tag_batch"("p_token" "text") FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."consume_gemini_generation"("p_user_id" "uuid", "p_limit" smallint) FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."custom_access_token_hook"("event" "jsonb") FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."etb_update_profile_timestamp"() FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."generate_room_link"() FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."get_ei_typebomb_public_room_recommendation_stats"("p_room_ids" "uuid"[]) FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."get_ei_typebomb_public_rooms"() FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."get_post_details_from_ids"("ids_input" "uuid"[], "current_user_id" "uuid") FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."get_posts_from_user"("user_id_input" "uuid", "current_user_id" "uuid") FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."get_room_tag_posthog_project_token"() FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."increment_cd_user_point"("p_user_id" "uuid", "p_delta" smallint) FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."increment_station_rank_count"("target_id" bigint) FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."read_room_for_tag_analysis"("p_room_id" "uuid") FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."record_ei_typebomb_room_play"("p_room_id" "uuid", "p_user_id" "uuid", "p_play_mode" "text") FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."redeem_ei_typebomb_join_grant"("p_token" "text") FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."reserve_room_search"("p_user_id" "uuid", "p_ip_hash" "text") FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."rls_auto_enable"() FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."room_item_data"("public"."rooms") FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."save_room_tag_analysis"("p_room_id" "uuid", "p_edit_version" "text", "p_tags" "jsonb") FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."sync_ei_typebomb_room_visibility_legacy"() FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."toggle_ei_typebomb_saved_room"("p_user_id" "uuid", "p_room_id" "uuid") FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."toggle_rc_save"("p_user_id" "uuid", "p_post_id" "uuid") FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."update_modified_column"() FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."update_train_melody_system_uuid"("p_token" "uuid", "p_melody_number" integer) FROM "anon", "authenticated", "service_role";
REVOKE ALL ON FUNCTION "public"."write_room"("p_room_id" "uuid", "p_user_id" "uuid", "p_expected_version" bigint, "p_patch" "jsonb") FROM "anon", "authenticated", "service_role";
REVOKE ALL ON TABLE "public"."ai_usage" FROM "anon", "authenticated", "service_role";
REVOKE ALL ON TABLE "public"."ei_type_bomb_gemini_usage" FROM "anon", "authenticated", "service_role";
REVOKE ALL ON TABLE "public"."ip_search_usage" FROM "anon", "authenticated", "service_role";
REVOKE ALL ON TABLE "public"."item_memory" FROM "anon", "authenticated", "service_role";
REVOKE ALL ON TABLE "public"."item_relations" FROM "anon", "authenticated", "service_role";
REVOKE ALL ON TABLE "public"."item_tags" FROM "anon", "authenticated", "service_role";
REVOKE ALL ON TABLE "public"."items" FROM "anon", "authenticated", "service_role";
REVOKE ALL ON TABLE "public"."room_play_events" FROM "anon", "authenticated", "service_role";
REVOKE ALL ON TABLE "public"."rooms" FROM "anon", "authenticated", "service_role";
REVOKE ALL ON TABLE "public"."saved_rooms" FROM "anon", "authenticated", "service_role";
REVOKE ALL ON TABLE "public"."search_requests" FROM "anon", "authenticated", "service_role";
REVOKE ALL ON TABLE "public"."settings" FROM "anon", "authenticated", "service_role";
REVOKE ALL ON TABLE "public"."tags" FROM "anon", "authenticated", "service_role";
REVOKE ALL ON TABLE "public"."user_profiles" FROM "anon", "authenticated", "service_role";

GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";
GRANT USAGE ON SCHEMA "public" TO "etb_server";
GRANT USAGE ON SCHEMA "public" TO "supabase_auth_admin";



REVOKE ALL ON FUNCTION "public"."broadcast_code_token_pairing"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."broadcast_code_token_pairing"() TO "service_role";



GRANT ALL ON FUNCTION "public"."bump_ei_typebomb_room_edit_version"() TO "anon";
GRANT ALL ON FUNCTION "public"."bump_ei_typebomb_room_edit_version"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."bump_ei_typebomb_room_edit_version"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."claim_room_tag_batch"("p_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."claim_room_tag_batch"("p_token" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."consume_gemini_generation"("p_user_id" "uuid", "p_limit" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."consume_gemini_generation"("p_user_id" "uuid", "p_limit" smallint) TO "service_role";



REVOKE ALL ON FUNCTION "public"."custom_access_token_hook"("event" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."custom_access_token_hook"("event" "jsonb") TO "anon";
GRANT ALL ON FUNCTION "public"."custom_access_token_hook"("event" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."custom_access_token_hook"("event" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."custom_access_token_hook"("event" "jsonb") TO "supabase_auth_admin";



GRANT ALL ON FUNCTION "public"."etb_update_profile_timestamp"() TO "anon";
GRANT ALL ON FUNCTION "public"."etb_update_profile_timestamp"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."etb_update_profile_timestamp"() TO "service_role";



GRANT ALL ON FUNCTION "public"."generate_room_link"() TO "anon";
GRANT ALL ON FUNCTION "public"."generate_room_link"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."generate_room_link"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_ei_typebomb_public_room_recommendation_stats"("p_room_ids" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_ei_typebomb_public_room_recommendation_stats"("p_room_ids" "uuid"[]) TO "anon";
GRANT ALL ON FUNCTION "public"."get_ei_typebomb_public_room_recommendation_stats"("p_room_ids" "uuid"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_ei_typebomb_public_room_recommendation_stats"("p_room_ids" "uuid"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_ei_typebomb_public_rooms"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_ei_typebomb_public_rooms"() TO "anon";
GRANT ALL ON FUNCTION "public"."get_ei_typebomb_public_rooms"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_ei_typebomb_public_rooms"() TO "service_role";



GRANT ALL ON FUNCTION "public"."get_post_details_from_ids"("ids_input" "uuid"[], "current_user_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."get_post_details_from_ids"("ids_input" "uuid"[], "current_user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_post_details_from_ids"("ids_input" "uuid"[], "current_user_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_posts_from_user"("user_id_input" "uuid", "current_user_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."get_posts_from_user"("user_id_input" "uuid", "current_user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_posts_from_user"("user_id_input" "uuid", "current_user_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_room_tag_posthog_project_token"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_room_tag_posthog_project_token"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."increment_cd_user_point"("p_user_id" "uuid", "p_delta" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."increment_cd_user_point"("p_user_id" "uuid", "p_delta" smallint) TO "service_role";



GRANT ALL ON FUNCTION "public"."increment_station_rank_count"("target_id" bigint) TO "anon";
GRANT ALL ON FUNCTION "public"."increment_station_rank_count"("target_id" bigint) TO "authenticated";
GRANT ALL ON FUNCTION "public"."increment_station_rank_count"("target_id" bigint) TO "service_role";



REVOKE ALL ON FUNCTION "public"."read_room_for_tag_analysis"("p_room_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."read_room_for_tag_analysis"("p_room_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."record_ei_typebomb_room_play"("p_room_id" "uuid", "p_user_id" "uuid", "p_play_mode" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."record_ei_typebomb_room_play"("p_room_id" "uuid", "p_user_id" "uuid", "p_play_mode" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."record_ei_typebomb_room_play"("p_room_id" "uuid", "p_user_id" "uuid", "p_play_mode" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."record_ei_typebomb_room_play"("p_room_id" "uuid", "p_user_id" "uuid", "p_play_mode" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."redeem_ei_typebomb_join_grant"("p_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."redeem_ei_typebomb_join_grant"("p_token" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."redeem_ei_typebomb_join_grant"("p_token" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."redeem_ei_typebomb_join_grant"("p_token" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."reserve_room_search"("p_user_id" "uuid", "p_ip_hash" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."reserve_room_search"("p_user_id" "uuid", "p_ip_hash" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."rls_auto_enable"() TO "anon";
GRANT ALL ON FUNCTION "public"."rls_auto_enable"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."rls_auto_enable"() TO "service_role";



GRANT SELECT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."rooms" TO "anon";
GRANT SELECT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."rooms" TO "authenticated";
GRANT ALL ON TABLE "public"."rooms" TO "service_role";
GRANT SELECT ON TABLE "public"."rooms" TO "etb_server";



GRANT INSERT("id"),UPDATE("id") ON TABLE "public"."rooms" TO "anon";
GRANT INSERT("id"),UPDATE("id") ON TABLE "public"."rooms" TO "authenticated";



GRANT INSERT("title"),UPDATE("title") ON TABLE "public"."rooms" TO "anon";
GRANT INSERT("title"),UPDATE("title") ON TABLE "public"."rooms" TO "authenticated";



GRANT INSERT("user_id"),UPDATE("user_id") ON TABLE "public"."rooms" TO "anon";
GRANT INSERT("user_id"),UPDATE("user_id") ON TABLE "public"."rooms" TO "authenticated";



GRANT INSERT("explanation"),UPDATE("explanation") ON TABLE "public"."rooms" TO "anon";
GRANT INSERT("explanation"),UPDATE("explanation") ON TABLE "public"."rooms" TO "authenticated";



GRANT INSERT("words"),UPDATE("words") ON TABLE "public"."rooms" TO "anon";
GRANT INSERT("words"),UPDATE("words") ON TABLE "public"."rooms" TO "authenticated";



GRANT INSERT("max_players"),UPDATE("max_players") ON TABLE "public"."rooms" TO "anon";
GRANT INSERT("max_players"),UPDATE("max_players") ON TABLE "public"."rooms" TO "authenticated";



GRANT INSERT("password"),UPDATE("password") ON TABLE "public"."rooms" TO "anon";
GRANT INSERT("password"),UPDATE("password") ON TABLE "public"."rooms" TO "authenticated";



GRANT INSERT("created_at"),UPDATE("created_at") ON TABLE "public"."rooms" TO "anon";
GRANT INSERT("created_at"),UPDATE("created_at") ON TABLE "public"."rooms" TO "authenticated";



GRANT INSERT("updated_at"),UPDATE("updated_at") ON TABLE "public"."rooms" TO "anon";
GRANT INSERT("updated_at"),UPDATE("updated_at") ON TABLE "public"."rooms" TO "authenticated";



GRANT INSERT("link"),UPDATE("link") ON TABLE "public"."rooms" TO "anon";
GRANT INSERT("link"),UPDATE("link") ON TABLE "public"."rooms" TO "authenticated";



GRANT INSERT("game_duration"),UPDATE("game_duration") ON TABLE "public"."rooms" TO "anon";
GRANT INSERT("game_duration"),UPDATE("game_duration") ON TABLE "public"."rooms" TO "authenticated";



GRANT INSERT("items"),UPDATE("items") ON TABLE "public"."rooms" TO "anon";
GRANT INSERT("items"),UPDATE("items") ON TABLE "public"."rooms" TO "authenticated";



GRANT INSERT("bomb_count"),UPDATE("bomb_count") ON TABLE "public"."rooms" TO "anon";
GRANT INSERT("bomb_count"),UPDATE("bomb_count") ON TABLE "public"."rooms" TO "authenticated";



GRANT INSERT("is_public"),UPDATE("is_public") ON TABLE "public"."rooms" TO "anon";
GRANT INSERT("is_public"),UPDATE("is_public") ON TABLE "public"."rooms" TO "authenticated";



GRANT INSERT("visibility"),UPDATE("visibility") ON TABLE "public"."rooms" TO "anon";
GRANT INSERT("visibility"),UPDATE("visibility") ON TABLE "public"."rooms" TO "authenticated";



GRANT INSERT("item_count"),UPDATE("item_count") ON TABLE "public"."rooms" TO "anon";
GRANT INSERT("item_count"),UPDATE("item_count") ON TABLE "public"."rooms" TO "authenticated";



GRANT INSERT("played_at"),UPDATE("played_at") ON TABLE "public"."rooms" TO "anon";
GRANT INSERT("played_at"),UPDATE("played_at") ON TABLE "public"."rooms" TO "authenticated";



GRANT INSERT("edit_version"),UPDATE("edit_version") ON TABLE "public"."rooms" TO "anon";
GRANT INSERT("edit_version"),UPDATE("edit_version") ON TABLE "public"."rooms" TO "authenticated";



REVOKE ALL ON FUNCTION "public"."room_item_data"("public"."rooms") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."room_item_data"("public"."rooms") TO "authenticated";
GRANT ALL ON FUNCTION "public"."room_item_data"("public"."rooms") TO "service_role";



REVOKE ALL ON FUNCTION "public"."save_room_tag_analysis"("p_room_id" "uuid", "p_edit_version" "text", "p_tags" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."save_room_tag_analysis"("p_room_id" "uuid", "p_edit_version" "text", "p_tags" "jsonb") TO "service_role";



GRANT ALL ON FUNCTION "public"."sync_ei_typebomb_room_visibility_legacy"() TO "anon";
GRANT ALL ON FUNCTION "public"."sync_ei_typebomb_room_visibility_legacy"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."sync_ei_typebomb_room_visibility_legacy"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."toggle_ei_typebomb_saved_room"("p_user_id" "uuid", "p_room_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."toggle_ei_typebomb_saved_room"("p_user_id" "uuid", "p_room_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."toggle_ei_typebomb_saved_room"("p_user_id" "uuid", "p_room_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."toggle_ei_typebomb_saved_room"("p_user_id" "uuid", "p_room_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."toggle_rc_save"("p_user_id" "uuid", "p_post_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."toggle_rc_save"("p_user_id" "uuid", "p_post_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."toggle_rc_save"("p_user_id" "uuid", "p_post_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."update_modified_column"() TO "anon";
GRANT ALL ON FUNCTION "public"."update_modified_column"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_modified_column"() TO "service_role";



GRANT ALL ON FUNCTION "public"."update_train_melody_system_uuid"("p_token" "uuid", "p_melody_number" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."update_train_melody_system_uuid"("p_token" "uuid", "p_melody_number" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_train_melody_system_uuid"("p_token" "uuid", "p_melody_number" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."write_room"("p_room_id" "uuid", "p_user_id" "uuid", "p_expected_version" bigint, "p_patch" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."write_room"("p_room_id" "uuid", "p_user_id" "uuid", "p_expected_version" bigint, "p_patch" "jsonb") TO "service_role";



GRANT ALL ON TABLE "public"."ai_usage" TO "service_role";



GRANT ALL ON TABLE "public"."ei_type_bomb_gemini_usage" TO "service_role";



GRANT ALL ON TABLE "public"."room_play_events" TO "anon";
GRANT ALL ON TABLE "public"."room_play_events" TO "authenticated";
GRANT ALL ON TABLE "public"."room_play_events" TO "service_role";



GRANT ALL ON SEQUENCE "public"."ei_typebomb_room_play_events_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."ei_typebomb_room_play_events_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."ei_typebomb_room_play_events_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."ip_search_usage" TO "service_role";



GRANT ALL ON TABLE "public"."item_memory" TO "anon";
GRANT ALL ON TABLE "public"."item_memory" TO "authenticated";
GRANT ALL ON TABLE "public"."item_memory" TO "service_role";



GRANT ALL ON TABLE "public"."item_relations" TO "service_role";



GRANT ALL ON TABLE "public"."item_tags" TO "service_role";



GRANT ALL ON TABLE "public"."items" TO "service_role";
GRANT SELECT ON TABLE "public"."items" TO "authenticated";



GRANT ALL ON TABLE "public"."saved_rooms" TO "anon";
GRANT ALL ON TABLE "public"."saved_rooms" TO "authenticated";
GRANT ALL ON TABLE "public"."saved_rooms" TO "service_role";



GRANT ALL ON TABLE "public"."search_requests" TO "service_role";



GRANT ALL ON TABLE "public"."settings" TO "service_role";
GRANT SELECT,INSERT,UPDATE ON TABLE "public"."settings" TO "authenticated";



GRANT SELECT ON TABLE "public"."tags" TO "service_role";
GRANT SELECT ON TABLE "public"."tags" TO "anon";
GRANT SELECT ON TABLE "public"."tags" TO "authenticated";



GRANT ALL ON TABLE "public"."user_profiles" TO "service_role";
GRANT SELECT ON TABLE "public"."user_profiles" TO "anon";
GRANT SELECT,DELETE ON TABLE "public"."user_profiles" TO "authenticated";



GRANT INSERT("username"),UPDATE("username") ON TABLE "public"."user_profiles" TO "authenticated";



GRANT INSERT("display_name"),UPDATE("display_name") ON TABLE "public"."user_profiles" TO "authenticated";



GRANT INSERT("bio"),UPDATE("bio") ON TABLE "public"."user_profiles" TO "authenticated";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";

-- Application-owned schemas outside public.
create schema etb_mcp_oauth;
create schema etb_private;
create schema etb_room_tag_jobs;
create schema homepage;
create schema room_item_internal;

grant usage on schema etb_mcp_oauth to etb_mcp_beta;
grant usage on schema etb_room_tag_jobs, room_item_internal to service_role;
grant usage on schema homepage to anon, authenticated, service_role;

create table etb_mcp_oauth.models (
    issuer text not null,
    model text not null,
    id text not null,
    payload text not null,
    expires_at timestamptz not null,
    consumed bigint,
    uid text,
    user_code text,
    grant_id text,
    account_id text,
    primary key (issuer, model, id)
);
create index models_expires_at_idx on etb_mcp_oauth.models using btree (expires_at);
create index models_issuer_grant_id_idx on etb_mcp_oauth.models using btree (issuer, grant_id);
create index models_issuer_model_account_id_idx on etb_mcp_oauth.models using btree (issuer, model, account_id);
create index models_issuer_model_uid_idx on etb_mcp_oauth.models using btree (issuer, model, uid);
create index models_issuer_model_user_code_idx on etb_mcp_oauth.models using btree (issuer, model, user_code);

create table etb_mcp_oauth.rate_limits (
    issuer text not null,
    bucket text not null,
    window_start timestamptz not null,
    count integer not null,
    primary key (issuer, bucket)
);
alter table etb_mcp_oauth.models enable row level security;
alter table etb_mcp_oauth.rate_limits enable row level security;
grant select, insert, update, delete on etb_mcp_oauth.models, etb_mcp_oauth.rate_limits to etb_mcp_beta;
create policy mcp_beta_access on etb_mcp_oauth.models to etb_mcp_beta using (true) with check (true);
create policy mcp_beta_access on etb_mcp_oauth.rate_limits to etb_mcp_beta using (true) with check (true);

create table etb_room_tag_jobs.dispatch_state (
    singleton boolean primary key default true,
    token_hash bytea,
    token_expires_at timestamptz,
    next_dispatch_at timestamptz,
    last_daily_dispatch date,
    room_limit integer not null default 16,
    constraint dispatch_state_room_limit_check check (room_limit in (1, 16)),
    constraint dispatch_state_singleton_check check (singleton)
);
create table etb_room_tag_jobs.room_attempts (
    room_id uuid primary key references public.rooms(id) on delete cascade,
    attempted_at timestamptz not null
);
alter table etb_room_tag_jobs.dispatch_state enable row level security;
alter table etb_room_tag_jobs.room_attempts enable row level security;
grant select, update on etb_room_tag_jobs.dispatch_state to service_role;
grant select, insert, update on etb_room_tag_jobs.room_attempts to service_role;
insert into etb_room_tag_jobs.dispatch_state (singleton) values (true);

create table homepage.comment (
    "to" text,
    sent_at date default now(),
    name text,
    body text not null,
    "timestamp" timestamptz default now(),
    id uuid primary key default gen_random_uuid()
);
create table homepage.feedback (
    id uuid primary key default gen_random_uuid(),
    send_at timestamptz not null default now(),
    "to" smallint,
    email text default '',
    body text default ''
);
alter table homepage.comment enable row level security;
alter table homepage.feedback enable row level security;
grant all on homepage.comment to anon, authenticated, service_role;
grant all on homepage.feedback to service_role;
alter default privileges for role postgres in schema homepage grant all on tables to service_role;
create policy "Allow select for all" on homepage.comment for select using (true);

CREATE OR REPLACE FUNCTION room_item_internal.replace_items(p_room_id uuid, p_items jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
    if jsonb_typeof(p_items) is distinct from 'array' then
        raise exception 'Invalid item array' using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_array_elements(p_items) e(item)
               where nullif(e.item->>'id', '') is null)
       or (select count(*) from jsonb_array_elements(p_items)) <>
          (select count(distinct e.item->>'id') from jsonb_array_elements(p_items) e(item)) then
        raise exception 'Item IDs must be nonempty and unique' using errcode = '22023';
    end if;
    -- Within one room, the source ID is the stable ID used by the editor and
    -- learning history. The database primary key remains stable across edits.
    delete from public.items i
    where i.room_id = p_room_id
      and not exists (
          select 1
          from jsonb_array_elements(p_items) as e(item)
          where e.item->>'id' = coalesce(i.source_item_id, i.id::text)
      );

    insert into public.items as stored (
        id, room_id, position, question, answer, source_item_id, readings, reading_version
    )
    select coalesce(i.id, gen_random_uuid()), p_room_id, (e.ordinality - 1)::integer,
        e.item->>'prompt', e.item->>'answer', e.item->>'id',
        case when e.item ? 'readings' then array(
            select reading
            from jsonb_array_elements_text(e.item->'readings')
                with ordinality as r(reading, ordinality)
            order by ordinality
        ) end,
        (e.item->>'reading_version')::integer
    from jsonb_array_elements(p_items) with ordinality as e(item, ordinality)
    left join public.items i
        on i.room_id = p_room_id and coalesce(i.source_item_id, i.id::text) = e.item->>'id'
    on conflict (id) do update set
        position = excluded.position,
        question = excluded.question,
        answer = excluded.answer,
        source_item_id = excluded.source_item_id,
        readings = excluded.readings,
        reading_version = excluded.reading_version,
        updated_at = now()
    where stored.room_id = excluded.room_id
      and (stored.position, stored.question, stored.answer, stored.source_item_id,
           stored.readings, stored.reading_version) is distinct from
          (excluded.position, excluded.question, excluded.answer, excluded.source_item_id,
           excluded.readings, excluded.reading_version);

    if (select public.room_item_data(r) from public.rooms r where r.id = p_room_id) is distinct from p_items then
        raise exception 'Room items cannot be represented by public.items'
            using errcode = '22023';
    end if;
end;
$function$;
revoke execute on function room_item_internal.replace_items(uuid, jsonb) from public;
grant execute on function room_item_internal.replace_items(uuid, jsonb) to service_role;

CREATE OR REPLACE FUNCTION etb_private.ensure_user_profile(profile_user_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
    alphabet constant text := 'abcdefghijklmnopqrstuvwxyz0123456789';
    candidate text;
begin
    for attempt in 1..16 loop
        if exists (
            select 1 from public.user_profiles
            where user_id = profile_user_id
        ) then
            return false;
        end if;

        select pg_catalog.string_agg(
            pg_catalog.substr(alphabet, pg_catalog.random(1, 36), 1),
            '' order by position
        )
        into candidate
        from pg_catalog.generate_series(1, 8) as positions(position);

        insert into public.user_profiles (user_id, username, display_name)
        values (profile_user_id, candidate, candidate)
        on conflict do nothing;

        if found then
            return true;
        end if;
    end loop;

    raise exception 'Could not allocate an ETB username';
end;
$function$;
revoke execute on function etb_private.ensure_user_profile(uuid) from public;

CREATE OR REPLACE FUNCTION etb_private.create_auth_user_profile()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
    perform etb_private.ensure_user_profile(new.id);
    return new;
end;
$function$;
revoke execute on function etb_private.create_auth_user_profile() from public;

create trigger etb_create_auth_user_profile
    after insert on auth.users for each row execute function etb_private.create_auth_user_profile();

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

-- Some Supabase images already install this event trigger.
do $$
begin
    if not exists (select from pg_event_trigger where evtname = 'ensure_rls') then
        create event trigger ensure_rls on ddl_command_end
            when tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
            execute function public.rls_auto_enable();
    end if;
end;
$$;

-- Shared search taxonomy. Test rooms are loaded separately, on demand.
insert into public.tags (category, tags, question_template, weight) values
    ('age',
     '["preschool","elementary school","middle school year 1","middle school year 2","middle school year 3","high school year 1","high school year 2","high school year 3","university","adult"]'::jsonb,
     'Is this room intended for learners at the "{{tag}}" stage in Japan?', 0.8),
    ('format',
     '["multiple choice","flashcard","typing"]'::jsonb,
     'Would {{tag}} be a suitable way to practice this room''s questions and answers?', 0.5),
    ('learning_goal',
     '["definitions","reading pronunciation","spelling","translation","formula recall","date recall","concept explanation"]'::jsonb,
     'Is practicing {{tag}} an intended learning goal of this room?', 1),
    ('level',
     '["introductory","basic","advanced"]'::jsonb,
     'Would "{{tag}}" accurately describe the difficulty of this material for learners of the subject?', 1),
    ('subject',
     '["japanese language arts","english language learning","foreign language learning","mathematics","science","physics","chemistry","biology","earth science","geography","history","civics","computer science","health and physical education","arts","home economics"]'::jsonb,
     'Is {{tag}} a subject this room is designed to teach?', 1),
    ('target_language',
     '["english","japanese","chinese","korean","french","german","spanish","italian"]'::jsonb,
     'Is improving the learner''s ability to understand or use {{tag}} an intended goal of this room?', 1),
    ('topic',
     '["language vocabulary learning","language grammar","reading comprehension","writing skills","listening comprehension","kanji study","literature","arithmetic","algebra","geometry","calculus","mathematical probability","statistics","classical mechanics","electricity","waves","thermodynamics","organic chemistry","inorganic chemistry","physical chemistry","colloids","cell biology","genetics","ecology","astronomy","geology","world history","japanese history","politics","economics","law","programming","computer networking","subject terminology","idioms","phrasal verbs","collocations","everyday conversation","travel conversation","classical japanese","kanbun","honorific language","equations and inequalities","functions and graphs","sequences","vectors","trigonometry","combinatorics","chemical reactions","acids and bases","oxidation and reduction","chemical bonding","solutions and concentrations","magnetism","human physiology","metabolism","evolution","reproduction and development","weather and climate","plate tectonics","natural hazards","countries and capitals","japanese prefectures","physical geography","human geography","historical figures","historical events","international relations","algorithms","data structures","databases","information security","data representation","information ethics","public health","disease prevention","mental health","sports rules","music theory","art history","nutrition"]'::jsonb,
     'Is understanding, remembering, or practicing {{tag}} an intended learning outcome of this room?', 1.5);

-- Bucket configuration only. Objects remain in their respective environments.
insert into storage.buckets (id, name, public) values
    ('Icons', 'Icons', true),
    ('Novera', 'Novera', false);

select cron.schedule(
    'cleanup-inactive-item-memory',
    '0 15 * * *',
    $job$delete from public.item_memory
where updated_at < now() - interval '7 days';$job$
);

-- Each hosted project sets its own endpoint. A fresh local stack has none.
select cron.schedule(
    'update-room-tags',
    '0 15 * * *',
    $job$select etb_room_tag_jobs.dispatch(endpoint)
from (select nullif(current_setting('etb.room_tag_endpoint', true), '') as endpoint) as config
where endpoint is not null;$job$
);
