import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// Check tracked code, scripts and CI without printing values.
const legacy = [
    "GEMINI_API_KEY",
    "JEV_API_KEY",
    "NEXT_PUBLIC_POSTHOG_HOST",
    "NEXT_PUBLIC_POSTHOG_KEY",
    "POSTHOG_PERSONAL_API_KEY",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    "NEXT_PUBLIC_SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
    "TURNSTILE_SECRET_KEY",
    "UPSTASH_REDIS_REST_TOKEN",
    "UPSTASH_REDIS_REST_URL",
    "ETB_CLUSTER_CONFIG",
    "JWT_PRIVATE_KEY",
    "JWT_PUBLIC_KEY",
    "ETB_MCP_COOKIE_KEYS",
    "ETB_MCP_SIGNING_JWKS",
    "ETB_MCP_STORAGE_KEY",
    "ETB_BASE_URL",
    "NEXT_PUBLIC_GEMINI_DAILY_LIMIT",
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN",
    "POSTHOG_PROJECT_TOKEN",
    "POSTHOG_HOST"
];
const pattern = new RegExp("\\b(" + legacy.join("|") + ")\\b", "g");
const publicSecret = /\bNEXT_PUBLIC_ETB_[A-Z0-9_]*(?:SECRET|PRIVATE|ENCRYPTION_KEY|SIGNING_KEYS|SIGNING_JWKS)\b/g;
const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0");
let count = 0;
for (const path of files) {
    if (path === "scripts/check-env-names.mjs") continue;
    if (!/^(frontend\/|backend\/|supabase\/edge-functions\/|supabase\/[^/]+\.sh$|\.github\/)/.test(path)) continue;
    if (!/\.(?:[cm]?[jt]sx?|[cm]?[jt]s|sh|ya?ml|jsonc?|toml)$/.test(path) || /(?:^|\/)package-lock\.json$/.test(path)) continue;
    const lines = readFileSync(path, "utf8").split("\n");
    for (const [index, line] of lines.entries()) {
        for (const match of [...line.matchAll(pattern), ...line.matchAll(publicSecret)]) {
            // Platform-owned legacy credential for existing item-worker dispatch.
            if (path === "supabase/edge-functions/update-item-tags/index.ts" &&
                match[0] === "SUPABASE_SERVICE_ROLE_KEY" &&
                line.includes('env("SUPABASE_SERVICE_ROLE_KEY")')) continue;
            console.error(path + ":" + (index + 1) + ": " + match[0]);
            count++;
        }
    }
}
if (count) process.exitCode = 1;
else console.log("ETB environment variable names: OK");
