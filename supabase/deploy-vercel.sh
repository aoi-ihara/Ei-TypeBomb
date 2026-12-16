#!/usr/bin/env bash
set -euo pipefail

: "${VERCEL_TOKEN:?}" "${VERCEL_TEAM_ID:?}" "${VERCEL_PROJECT_ID:?}"
[[ "$VERCEL_TEAM_ID" =~ ^team_[a-zA-Z0-9]+$ ]]
[[ "$VERCEL_PROJECT_ID" =~ ^prj_[a-zA-Z0-9]+$ ]]
api=https://api.vercel.com
auth="Authorization: Bearer $VERCEL_TOKEN"
if [[ "${1:-}" == check ]]; then
    response=$(curl --silent --show-error --fail --max-time 30 -H "$auth" \
        "$api/v10/projects/$VERCEL_PROJECT_ID/env?teamId=$VERCEL_TEAM_ID&decrypt=false")
    if ! jq -e '
        def covers($target): (.target // []) | index($target) != null;
        .envs as $envs |
        ["NEXT_PUBLIC_ETB_API_SUPABASE_URL", "NEXT_PUBLIC_ETB_API_SUPABASE_PUBLISHABLE",
         "ETB_API_SUPABASE_SECRET", "ETB_MCP_DATABASE_URL"] |
        all(. as $key |
            [$envs[] | select(.key == $key)] as $entries |
            any($entries[]; covers("production")) and
            any($entries[]; covers("preview") and ((.gitBranch // "main") == "main")) and
            all($entries[]; (covers("preview") and covers("production")) | not))
    ' <<< "$response" > /dev/null; then
        echo "::error::Configure separate Vercel Production and main Preview DB variables, including ETB_MCP_DATABASE_URL."
        exit 1
    fi
    exit 0
fi

: "${VERCEL_EXPECTED_ALIAS:?}"
[[ "$GIT_REPO_ID" =~ ^[0-9]+$ ]]
[[ "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ ]]

current_sha=$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/$GITHUB_REF_NAME" --jq .object.sha)
if [[ "$current_sha" != "$GITHUB_SHA" ]]; then
    echo "The branch advanced after database deployment. The newer run will release the app."
    exit 0
fi

payload=$(jq -n \
    --arg project "$VERCEL_PROJECT_ID" --arg ref "$GITHUB_REF_NAME" \
    --arg sha "$GITHUB_SHA" --argjson repo "$GIT_REPO_ID" '
    { name: "ei-typebomb", project: $project,
      gitSource: { type: "github", ref: $ref, sha: $sha, repoId: $repo } }
    + if $ref == "production" then { target: "production" } else {} end')
response=$(curl --silent --show-error --fail --max-time 60 \
    -H "$auth" -H 'Content-Type: application/json' -d "$payload" \
    "$api/v13/deployments?teamId=$VERCEL_TEAM_ID")
deployment=$(jq -er '.id | select(test("^dpl_[a-zA-Z0-9]+$"))' <<< "$response")
echo "Vercel accepted deployment $deployment."

for attempt in {1..100}; do
    response=$(curl --silent --show-error --fail --max-time 15 \
        -H "$auth" "$api/v13/deployments/$deployment?teamId=$VERCEL_TEAM_ID&withGitRepoInfo=true")
    case "$(jq -er .readyState <<< "$response")" in
        READY)
            jq -e --arg sha "$GITHUB_SHA" --arg ref "$GITHUB_REF_NAME" '
                (.gitSource.sha // .meta.githubCommitSha) == $sha and
                (if $ref == "production" then .target == "production" else .target != "production" end)
            ' <<< "$response" > /dev/null
            if jq -e --arg alias "$VERCEL_EXPECTED_ALIAS" '(.alias // []) | index($alias) != null' <<< "$response" > /dev/null; then
                echo "Vercel is ready at $VERCEL_EXPECTED_ALIAS."
                exit 0
            fi
            if jq -e '.aliasError != null' <<< "$response" > /dev/null; then
                echo "::error::Vercel could not assign the release domain."
                exit 1
            fi ;;
        ERROR|CANCELED) echo "::error::Vercel deployment failed."; exit 1 ;;
    esac
    sleep 15
done
echo "::error::Timed out waiting for Vercel deployment $deployment."
exit 1
