# Backend

```text
backend/
├── server/       # Current Node.js / Socket.IO runtime
├── shared/       # Runtime-independent game, protocol and backend utilities
└── cloudflare/   # Native WebSocket Worker + Durable Object runtime
```

The Node server imports TypeScript directly from the adjacent `shared/`
directory. Shared code depends on neither Node.js nor Cloudflare APIs.

## Current Node commands

Run from the repository root:

| Task        | Command                                     |
| ----------- | ------------------------------------------- |
| Install     | `npm ci --prefix backend/server`            |
| Development | `npm run dev --prefix backend/server`       |
| Tests       | `npm test --prefix backend/server`          |
| Typecheck   | `npm run typecheck --prefix backend/server` |
| Build       | `npm run build --prefix backend/server`     |

The shared source has its own editor configuration at
`backend/shared/tsconfig.json` and requires no separate install.

## Node deployment

`npm start --prefix backend/server` runs the source with tsx.
For compiled deployment, copy the complete `server/dist/` directory and
the server's production dependencies/configuration. Start from the server
working directory with `node dist/index.js`. The build includes the
imported shared code inside `dist/`.

## Cloudflare runtime

`backend/cloudflare/` implements native WebSocket handling, verified JWT room
authorization, RLS-scoped Supabase room loading, Durable Object state storage,
and alarm scheduling. It uses the same `backend/shared/` game core as Node.

This is a standalone backend: no active-match migration, persistent client
identities, or cross-server synchronization yet. See [Cloudflare](cloudflare/README.md).

See [Node](server/README.md) and [shared](shared/README.md).

分散サーバーの構成、所有権・復元保証、必要なSQLとsecret、テスト手順は
[分散ルーム運用ガイド](DISTRIBUTED.md)を参照してください。

## JWT signing keys

Use a separate ES256 (EC P-256) signing key pair for each Supabase project and
its matching Vercel, Node and Worker deployments. The room JWT is forwarded
unchanged to that project's PostgREST API, so Supabase must trust the signing
key and its kid. A valid local signature alone is not sufficient.

- Vercel: ETB_GAME_JWT_PRIVATE is the private JWK JSON (including d and kid).
  ETB_GAME_JWT_PUBLIC is the corresponding public JWK JSON (without d).
- Node (Primary/Render) and Worker: ETB_GAME_JWT_PUBLIC only; never distribute d.
- JWT_KEY_ID is optional when the public JWK contains kid; if both are set they
  must match. Legacy JWKs without kid still require JWT_KEY_ID.
- Existing PEM private keys remain supported during migration. No PEM conversion
  is required when configuring a private JWK. Do not commit real key material.

To migrate, deploy the compatible code first, configure the matching public
and private JWKs in the intended environment and verify room access against
that Supabase project before removing the old JWT_KEY_ID or retiring old keys.
Production and Beta must not share signing credentials.

### JWT configuration diagnostics

If a room token cannot be issued or verified, inspect the server-side
`authentication_failed` record. The client still receives a generic error.
Common diagnostic codes:

- `JWT_CONFIG_KID_MISMATCH`: public JWK kid differs from legacy JWT_KEY_ID.
  Remove the legacy setting only for environments whose JWK contains kid,
  or make the values match. Do not remove a shared production setting blindly.
- `JWT_CONFIG_PRIVATE_KID_MISMATCH`: private JWK kid differs from the public key ID.
- `JWT_CONFIG_KEY_PAIR_MISMATCH`: public/private coordinates differ.
- `JWT_CONFIG_PUBLIC_JSON_INVALID` / `JWT_CONFIG_PRIVATE_JSON_INVALID`: malformed JSON.
- `JWT_CONFIG_PUBLIC_IMPORT_FAILED` / `JWT_CONFIG_PRIVATE_IMPORT_FAILED`: crypto import failed.

No key material, raw parser errors, or tokens are logged.
