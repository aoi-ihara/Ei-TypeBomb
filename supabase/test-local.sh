#!/usr/bin/env bash
set -euo pipefail

# Stream fixtures into the local container. Every fixture rolls back its data.
for fixture in "$(dirname "${BASH_SOURCE[0]}")"/tests/*.sql; do
    printf 'Testing %s\n' "$fixture"
    docker exec -i -e PGOPTIONS='-c role=postgres' supabase_db_Ei-TypeBomb \
        psql -X -U supabase_admin -d postgres -q -v ON_ERROR_STOP=1 < "$fixture"
done
