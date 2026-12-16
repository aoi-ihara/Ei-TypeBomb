#!/usr/bin/env bash
set -euo pipefail

# Retry only environment setup commands; never retry or mask test failures.
if (( $# == 0 )); then
    echo 'Usage: ci-retry.sh command [args...]' >&2
    exit 2
fi

for attempt in 1 2 3; do
    if "$@"; then
        exit 0
    else
        status=$?
    fi
    if (( attempt == 3 )); then
        exit "$status"
    fi
    delay=$((attempt * 5))
    echo "Setup failed (exit $status); retrying in ${delay}s ($attempt/3)." >&2
    sleep "$delay"
done
