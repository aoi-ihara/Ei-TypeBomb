#!/usr/bin/env bash
set -euo pipefail

: "${SUPABASE_ACCESS_TOKEN:?}" "${SUPABASE_DB_PASSWORD:?}"
[[ "${SUPABASE_PROJECT_ID:-}" =~ ^[a-z]{20}$ ]] || {
    echo "Set SUPABASE_PROJECT_ID to the environment's project ref." >&2
    exit 1
}

remote="--remote=$SUPABASE_PROJECT_ID"
baseline=$(supabase db query "$remote" --read-only --output-format json \
    "select exists (select from supabase_migrations.schema_migrations where version = '20261206131309') as registered")
if ! jq -e '(if type == "array" then . else .rows end)[0].registered == true' <<< "$baseline" > /dev/null; then
    echo "Baseline 20261206131309 must be registered after schema and history reconciliation." >&2
    exit 1
fi

supabase db push "$remote" --skip-vault --dry-run
if [[ "${APPLY:-false}" == true ]]; then
    supabase db push "$remote" --skip-vault --yes
fi
