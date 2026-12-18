#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
db="etb_backfill_test_$$"
createdb "$db"
trap 'dropdb "$db"' EXIT
sql() { psql -XqAt -v ON_ERROR_STOP=1 -d "$db" "$@"; }
sql -c "create table ei_typebomb_rooms(id uuid primary key, items jsonb not null, user_id uuid not null default gen_random_uuid())"
sql -f ../supabase/migrations_legacy/20261113000000_add_room_edit_version.sql
sql -c 'alter table ei_typebomb_rooms rename to rooms'
sql <<'SQL'
-- The app SQL regression exercises the real normalized projection separately.
create function public.room_item_data(public.rooms) returns jsonb
language sql stable as $$ select $1.items $$;
-- Isolate the script's RPC contract here; normalized persistence is exercised
-- by supabase/tests/room_items.sql.
create function public.write_room(p_room_id uuid, p_user_id uuid, p_expected_version bigint, p_patch jsonb)
returns jsonb language sql as $$
    update public.rooms set items = p_patch->'items'
    where id = p_room_id and user_id = p_user_id and edit_version = p_expected_version
    returning jsonb_build_object('id', id)
$$;
insert into rooms (id, items)
select gen_random_uuid(), '[{"id":"1","type":"typed_recall","prompt":"問","answer":"凝析"}]'::jsonb
from generate_series(1,101);
SQL
run() { PGHOST="${PGHOST:-/tmp}" DATABASE_URL="postgresql:///$db" ./node_modules/.bin/tsx scripts/backfill-readings.mts "$1"; }
run --dry-run
[[ $(sql -c "select sum(edit_version) from rooms") == 0 ]]
run --apply
run --apply
[[ $(sql -c "select count(*) from rooms where edit_version=1 and items->0->'reading_version'='2' and items->0->'readings'->>0='ぎょうせき'") == 101 ]]
