# ETB environment variables (ETB-136)

Infisical is the source of truth. Populate the final names directly; do not add application-level aliases or a public/secret mapping layer.

| Previous name                          | Canonical name                              |
| -------------------------------------- | ------------------------------------------- |
| `GEMINI_API_KEY`                       | `ETB_API_GEMINI_SECRET`                     |
| `JEV_API_KEY`                          | `ETB_API_TYPESAFE_SECRET`                   |
| `NEXT_PUBLIC_POSTHOG_HOST`             | `NEXT_PUBLIC_ETB_API_POSTHOG_URL`           |
| `NEXT_PUBLIC_POSTHOG_KEY`              | `NEXT_PUBLIC_ETB_API_POSTHOG_PUBLISHABLE`   |
| `POSTHOG_PERSONAL_API_KEY`             | `ETB_API_POSTHOG_SECRET`                    |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY`        | `NEXT_PUBLIC_ETB_API_SUPABASE_PUBLISHABLE`  |
| `NEXT_PUBLIC_SUPABASE_URL`             | `NEXT_PUBLIC_ETB_API_SUPABASE_URL`          |
| `SUPABASE_SERVICE_ROLE_KEY`            | `ETB_API_SUPABASE_SECRET`                   |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY`       | `NEXT_PUBLIC_ETB_API_TURNSTILE_PUBLISHABLE` |
| `TURNSTILE_SECRET_KEY`                 | `ETB_API_TURNSTILE_SECRET`                  |
| `UPSTASH_REDIS_REST_TOKEN`             | `ETB_API_UPSTASH_SECRET`                    |
| `UPSTASH_REDIS_REST_URL`               | `ETB_API_UPSTASH_URL`                       |
| `ETB_CLUSTER_CONFIG`                   | `ETB_GAME_CONFIG`                           |
| `JWT_PRIVATE_KEY`                      | `ETB_GAME_JWT_PRIVATE`                      |
| `JWT_PUBLIC_KEY`                       | `ETB_GAME_JWT_PUBLIC`                       |
| `ETB_MCP_COOKIE_KEYS`                  | `ETB_MCP_COOKIE_SIGNING_KEYS`               |
| `ETB_MCP_SIGNING_JWKS`                 | `ETB_MCP_JWT_SIGNING_JWKS`                  |
| `ETB_MCP_STORAGE_KEY`                  | `ETB_MCP_STORAGE_ENCRYPTION_KEY`            |
| `ETB_BASE_URL`                         | `ETB_PUBLIC_URL`                            |
| `NEXT_PUBLIC_GEMINI_DAILY_LIMIT`       | `NEXT_PUBLIC_ETB_API_GEMINI_DAILY_LIMIT`    |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `NEXT_PUBLIC_ETB_API_SUPABASE_PUBLISHABLE`  |
| `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN`    | `NEXT_PUBLIC_ETB_API_POSTHOG_PUBLISHABLE`   |
| `POSTHOG_PROJECT_TOKEN`                | `NEXT_PUBLIC_ETB_API_POSTHOG_PUBLISHABLE`   |
| `POSTHOG_HOST`                         | `NEXT_PUBLIC_ETB_API_POSTHOG_URL`           |

## Rollout (do not remove the previous names before validation)

1. In Infisical, prepare the new names for each environment and the matching distribution targets. Copy existing values for MCP encryption/signing, JWT keys, game configuration and other renames; do **not** regenerate or rotate them. Preserve each environment's original scope.
2. For Supabase, obtain the actual `sb_publishable_` and `sb_secret_` credentials for the correct project, rather than copying legacy JWT credentials under the new names. Keep old keys enabled during migration. The public key is for browser/client access; only privileged server components receive the secret key. Do not put the secret in any `NEXT_PUBLIC_` setting.
3. Sync the renamed variables to Vercel (including build-time public variables), Node (Primary/Render), Cloudflare Worker, and Supabase Edge Functions as appropriate. Distribute only the game JWT **public** key to game servers. The provider-injected Supabase `SUPABASE_URL`, `SUPABASE_SECRET_KEYS` and legacy `SUPABASE_SERVICE_ROLE_KEY` used for existing item-worker dispatch authentication are platform-owned, not ETB-managed names. The room worker uses the new secret for outbound Data API requests. Confirm existing item-worker dispatches still authenticate; retire legacy ingress only after its callers have migrated.
4. Deploy and validate preview/staging first: anonymous and signed-in Supabase reads, auth refresh and privileged RPCs; Turnstile; Gemini and TypeSafe tag jobs; PostHog browser/proxy and server events; Upstash cache; all game-server transports and JWT verification; MCP existing OAuth sessions, encrypted records and fresh authorization. Validate both Edge Function tag jobs and their existing dispatch authentication. Do not log credential values.
5. During the production maintenance window, verify the new variables are available before deploying, then deploy/restart the matching frontend and backend versions, and repeat the smoke tests. Retain old variables and prior deployments for rollback until verification succeeds.
6. Remove old **ETB-managed** names only after all environments and consumers have passed verification. Disabling Supabase legacy keys is a separate step, gated on all legacy dispatchers and other clients having migrated.

`ETB_MCP_DATABASE_URL`, `ETB_MCP_OAUTH_ENABLED` and environment-detection variables are unchanged. The PostHog project-token and host aliases were consolidated into the canonical names; keep the effective existing token and host if old values differed. The default US browser ingestion proxy remains available.

Run `node scripts/check-env-names.mjs` from the repository root to detect legacy references in active code, scripts and CI. This check does not verify remote configuration or secret values.
