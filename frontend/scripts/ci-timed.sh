#!/usr/bin/env bash
set -euo pipefail

label="$1"
shift
start=$SECONDS
finish() {
    local status=$?
    trap - EXIT
    local elapsed=$((SECONDS - start))
    local result="passed"
    if (( status != 0 )); then result="failed ($status)"; fi
    printf '%s: %ss (%s)\n' "$label" "$elapsed" "$result"
    if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
        printf -- '- **%s**: %ss — %s\n' "$label" "$elapsed" "$result" >> "$GITHUB_STEP_SUMMARY"
    fi
    exit "$status"
}
trap finish EXIT
"$@"
