# Browser connection diagnostics

The game UI exposes **only two connection messages**, independent of the server's
internal error text:

- **接続中…**: reconnecting, waiting for authentication or a usable snapshot
- **現在はプレイできません。時間をおいて再度お試しください。**:
  non-retryable failure or unavailable credentials

Details are logged in the **browser DevTools Console** (not displayed to
students). The logger accepts only an allowlist of public diagnostic fields;
it never prints JWTs, session tokens, room/player IDs, display names, input
content, or raw server errors. No additional server-side disk writes are added.

| Prefix         | Examples                                                                                                                                               | Level                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| `[CONNECTION]` | Resolving authoritative server / Route lookup rejected / Socket handshake failed                                                                       | `log` for normal status, `error` for failures |
| `[CONNECTED]`  | Connected to primary/secondary/fallback server                                                                                                         | `log`                                         |
| `[AUTH]`       | Sending authentication request / Authentication succeeded / Credentials unavailable                                                                    | `log` or `error`                              |
| `[FALLBACK]`   | Starting connection recovery / Requesting ownership verification / Ownership verification rejected / Connection recovered / Automatic recovery stopped | `log` or `error`                              |

## Diagnosing background tab recovery

Filter the Console for `[FALLBACK]` and inspect the structured object next to
each message. `recoveryId` identifies the interruption. `previousOwner`,
`server`, `httpStatus`, `code`, `revision`, `durationMs`, and
`heartbeatAgeMs` help distinguish a suspended browser tab from a missing
checkpoint. Check the adjacent `[CONNECTION]` lines for routing failures.

- **HTTP 200, same owner**: the server reports that the current owner remains
  authoritative. This is **not** an election refusal error.
- **HTTP 409 and `CHECKPOINT_UNAVAILABLE`**: the receiving server could not
  read the requested room checkpoint. The client stops if there is no
  recoverable authoritative route.
- **HTTP 503, `OWNER_TRANSFER_NOT_APPROVED`**: the current owner
  explicitly declined a transfer. This is retryable; no takeover is permitted.
- **Other HTTP 503 / transport error**: the ownership check could not be
  completed. Look at owner/peer server logs for the underlying reason.
- **`heartbeat_timeout`** after returning to a background tab: the client
  timed out; it does **not** by itself establish a server crash.

The logging change does not modify the existing quorum, election, rejoin grace
period, or checkpoint safety rules. If a user copies console logs into a bug
report, confirm they have not manually added secrets from the Network panel.

## Authentication diagnostics

For a rejected route, report or socket authentication, inspect the Console's
`diagnosticId` and `phase` (room_token, session_token, room_access). Search for the
same ID in Node's existing structured server.log (collected by Vector/Better
Stack) or Worker logs. Vercel logs separately record credential issuance and
cookie validation failures. A browser session-action failure can be redacted
by Next.js, so use the matching time and phase in Vercel logs for those failures.

Server records contain an allowlisted `diagnosticCode`, e.g. JWT_EXPIRED,
JWT_INVALID_SIGNATURE, JWT_UNKNOWN_KID, JWT_INVALID_ISSUER, JWT_INVALID_AUDIENCE,
JWT_CONFIG_INVALID, ROOM_ACCESS_DENIED or ROOM_ACCESS_HTTP_ERROR. For Supabase
HTTP failures the server record also contains the HTTP status and an allowlisted
PostgREST code. In particular the room JWT (not the tab session JWT) is forwarded
as the Bearer credential to Supabase's playable_rooms view; a successful local
signature check does not prove the database accepts that JWT.

Detailed causes stay in trusted server logs; public responses retain AUTH_FAILED
and contain only the phase and a random diagnostic ID. No JWT, signing key,
claim values, room/player IDs or arbitrary upstream error text are added to
these records. Existing routing statuses and quorum/election rules are unchanged;
Worker socket authentication now explicitly reports terminal credential failures
like the Node runtime instead of waiting indefinitely. No new telemetry vendor
or logging dependency is required.

On Node's interactive dashboard, authentication failures are red ERROR rows
with the safe cause, phase, operation and upstream HTTP/code when available.
Adjacent events with the same context and displayed cause are grouped as xN;
the timestamp and diagnostic ID are the latest occurrence. Different causes
or intervening visible events start a new row. The persistent JSON log still
contains every occurrence with its own ID and ERROR level; expected auth
rejections do not trigger automatic incident reporting.
