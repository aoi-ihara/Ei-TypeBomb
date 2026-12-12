# Frontend CI

- `npm run test:build`: the nine existing deployment regression suites.
- `npm run build:app`: Next.js build only.
- `npm run build`: safe default, runs both. Keep the default deployment guard until the production environment is confirmed to require successful CI for the exact deployed commit (including merge/direct-push commits). Then configure the Vercel Build Command to `npm run build:app`. Do not switch it merely because a PR passed.
- Frontend CI always emits its `input` aggregate check. Documentation-only changes skip tests; PRs changing only a recognized isolated test file run the corresponding suite plus typecheck. Unknown/shared/runtime changes and non-documentation main pushes run all suites. Existing MCP, online-memory and backend workflows remain independent.
- GitHub Job Summary shows per-command wall time. Failed browser runs retain screenshots, traces (including browser console events), and HTML reports for 7 days. These use local synthetic browser fixtures, not deployed environments.
- CI caches browser binaries and Next.js compiler data, not built apps or runtime fetch caches. Compiler cache reuse depends on Next.js and cache compatibility. Vercel's own build-cache policy is unchanged.
