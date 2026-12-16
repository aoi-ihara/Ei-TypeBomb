-- One row per object. Hash definitions so workflow logs cannot expose SQL
-- bodies, security policy expressions, or environment-specific values.
with
app_schemas as (
    select oid, nspname, nspowner, nspacl
    from pg_namespace
    where nspname in ('public', 'etb_mcp_oauth', 'etb_private',
                      'etb_room_tag_jobs', 'etb_item_similarity', 'homepage', 'room_item_internal', 'private')
),
app_relations as (
    select c.*, n.nspname, format('%I.%I', n.nspname, c.relname) as qualified_name
    from pg_class c join app_schemas n on n.oid = c.relnamespace
    where c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
),
app_functions as (
    select p.*, format('%I.%I(%s)', n.nspname, p.proname,
                        pg_get_function_identity_arguments(p.oid)) as qualified_name
    from pg_proc p join app_schemas n on n.oid = p.pronamespace
    where p.prokind in ('f', 'p', 'w')
),
custom_roles as (
    select * from pg_roles where rolname like 'etb\_%' escape '\'
),
objects as (
    select 'schema ' || nspname as object,
           jsonb_build_array(nspowner::regrole::text, array(select a::text from unnest(coalesce(nspacl, acldefault('n', nspowner))) a order by a::text)) as definition
    from app_schemas
    union all
    select 'relation ' || qualified_name,
           jsonb_build_array(relkind, relowner::regrole::text, relrowsecurity, relforcerowsecurity, reloptions,
               case when relkind in ('v', 'm') then pg_get_viewdef(oid) end,
               case when relkind = 'p' then pg_get_partkeydef(oid) end,
               pg_get_expr(relpartbound, oid),
               array(select a::text from unnest(coalesce(relacl, acldefault(case when relkind = 'S' then 's'::"char" else 'r'::"char" end, relowner))) a order by a::text))
    from app_relations
    union all
    select 'column ' || c.qualified_name || '.' || quote_ident(a.attname),
           jsonb_build_array(format_type(a.atttypid, a.atttypmod), a.attnotnull, a.attidentity,
               a.attgenerated, a.attcollation::regcollation::text, pg_get_expr(d.adbin, d.adrelid),
               array(select acl::text from unnest(a.attacl) acl order by acl::text))
    from app_relations c
    join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    union all
    select format('type %I.%I', n.nspname, t.typname),
           jsonb_build_array(t.typtype, t.typowner::regrole::text, format_type(t.typbasetype, t.typtypmod),
               t.typnotnull, t.typdefault, t.typcollation::regcollation::text,
               array(select acl::text from unnest(coalesce(t.typacl, acldefault('T', t.typowner))) acl order by acl::text),
               array(select enumlabel from pg_enum where enumtypid = t.oid order by enumsortorder),
               array(select pg_get_constraintdef(oid) from pg_constraint where contypid = t.oid order by conname),
               (select jsonb_agg(jsonb_build_array(attname, format_type(atttypid, atttypmod)) order by attnum)
                from pg_attribute where attrelid = t.typrelid and attnum > 0 and not attisdropped))
    from pg_type t join app_schemas n on n.oid = t.typnamespace
    left join pg_class c on c.oid = t.typrelid
    where t.typtype in ('d', 'e') or c.relkind = 'c'
    union all
    select 'sequence ' || c.qualified_name, to_jsonb(s) - 'seqrelid'
    from pg_sequence s join app_relations c on c.oid = s.seqrelid
    union all
    select 'constraint ' || c.qualified_name || '.' || quote_ident(k.conname),
           jsonb_build_array(pg_get_constraintdef(k.oid), k.convalidated)
    from app_relations c join pg_constraint k on k.conrelid = c.oid
    union all
    select 'index ' || c.qualified_name || '.' || quote_ident(i.relname),
           jsonb_build_array(pg_get_indexdef(x.indexrelid), x.indisvalid, x.indisreplident)
    from app_relations c join pg_index x on x.indrelid = c.oid
    join pg_class i on i.oid = x.indexrelid
    union all
    select 'function ' || qualified_name,
           jsonb_build_array(pg_get_functiondef(oid), proowner::regrole::text,
               array(select a::text from unnest(coalesce(proacl, acldefault('f', proowner))) a order by a::text))
    from app_functions
    union all
    select format('policy %I.%I.%I', schemaname, tablename, policyname),
           jsonb_build_array(permissive, cmd, qual, with_check, array(select unnest(roles) order by 1))
    from pg_policies where schemaname in (select nspname from app_schemas) or schemaname in ('auth', 'storage')
    union all
    select format('trigger %I.%I.%I', n.nspname, c.relname, t.tgname),
           jsonb_build_array(pg_get_triggerdef(t.oid), t.tgenabled)
    from pg_trigger t join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where not t.tgisinternal and (c.oid in (select oid from app_relations)
        or (n.nspname in ('auth', 'storage') and t.tgfoid in (select oid from app_functions)))
    union all
    select 'event trigger ' || e.evtname,
           jsonb_build_array(e.evtevent, e.evtenabled, array(select unnest(e.evttags) order by 1),
               e.evtfoid::regprocedure::text, e.evtowner::regrole::text)
    from pg_event_trigger e where e.evtfoid in (select oid from app_functions)
    union all
    select format('default ACL %s %s %s', d.defaclrole::regrole, n.nspname, d.defaclobjtype),
           to_jsonb(array(select a::text from unnest(d.defaclacl) a order by a::text))
    from pg_default_acl d join app_schemas n on n.oid = d.defaclnamespace
    union all
    select format('default ACL %s <global> %s', d.defaclrole::regrole, d.defaclobjtype),
           to_jsonb(array(select a::text from unnest(d.defaclacl) a order by a::text))
    from pg_default_acl d
    where d.defaclnamespace = 0 and d.defaclrole in (
        select nspowner from app_schemas
        union select relowner from app_relations
        union select proowner from app_functions
        union select oid from custom_roles
        union select oid from pg_roles where rolname = 'postgres'
    )
    union all
    select 'extension ' || extname, to_jsonb(extnamespace::regnamespace::text)
    from pg_extension where extname not in ('plpgsql', 'plpgsql_check')
    union all
    select 'role ' || rolname, to_jsonb(r) - 'rolpassword' - 'oid' from custom_roles r
    union all
    select format('membership %s -> %s by %s', roleid::regrole, member::regrole, grantor::regrole),
           jsonb_build_array(admin_option, inherit_option, set_option)
    from pg_auth_members where roleid in (select oid from custom_roles) or member in (select oid from custom_roles)
    union all
    select format('publication member %I %I.%I', pubname, schemaname, tablename),
           jsonb_build_array(attnames, rowfilter)
    from pg_publication_tables where schemaname in (select nspname from app_schemas)
    union all
    select 'storage bucket ' || id, jsonb_build_array(name, public, file_size_limit,
               array(select unnest(allowed_mime_types) order by 1),
               to_jsonb(b) -> 'versioning_status', to_jsonb(b) -> 'lifecycle_configuration')
    from storage.buckets b
    union all
    select 'tag category ' || category, jsonb_build_array(tags, question_template, weight) from public.tags
    union all
    select 'cron job ' || jobname, jsonb_build_array(schedule, active, command, username, database)
    from cron.job where jobname in ('cleanup-inactive-item-memory', 'update-room-tags')
)
select object, md5(definition::text) as fingerprint from objects order by object collate "C";
