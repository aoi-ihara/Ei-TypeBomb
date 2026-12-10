#!/usr/bin/env bash
set -euo pipefail

: "${SUPABASE_ACCESS_TOKEN:?}"
[[ "${SUPABASE_PROJECT_ID:-}" =~ ^[a-z]{20}$ ]] || {
    echo "Set SUPABASE_PROJECT_ID to the environment's project ref." >&2
    exit 1
}

fingerprint="$(dirname "${BASH_SOURCE[0]}")/schema-fingerprint.sql"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
supabase db query --read-only --output-format json --file "$fingerprint" > "$scratch/local.json"
supabase db query --read-only --output-format json --file "$fingerprint" \
    "--remote=$SUPABASE_PROJECT_ID" > "$scratch/remote.json"

differences=$(jq -ers '
    def index_objects:
        (if type == "array" then . else .rows end) | if type == "array" and length > 0 then INDEX(.object) else error("Missing schema inventory") end;
    (.[0] | index_objects) as $local | (.[1] | index_objects) as $remote |
    [($local + $remote | keys[]) as $name |
        if $local[$name] == null then "Unexpected in remote: \($name)"
        elif $remote[$name] == null then "Missing from remote: \($name)"
        elif $local[$name].fingerprint != $remote[$name].fingerprint then "Changed in remote: \($name)"
        else empty end]
    | join("\n")
' "$scratch/local.json" "$scratch/remote.json")
if [[ -n "$differences" ]]; then
    # Prefix every line so identifiers cannot be interpreted as workflow commands.
    printf '%s\n' "$differences" | sed 's/^/  /'
    exit 1
fi
echo "The managed schema matches Git."
