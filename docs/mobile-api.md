# Mobile access

Pair only a phone you trust with the server account. A paired device can use the ordinary Figment API, including terminals and files, across projects. Pairing management is restricted to existing local and certificate logins.

## Server and tunnel

Leave `FIGMENT_MOBILE_ORIGIN` unset or empty to keep mobile access off. To enable it, give the server a dedicated origin such as `https://phone.example.com`. Use a canonical HTTPS origin with no trailing slash, path, credentials, query, fragment or explicit default port. Use a different hostname from `FIGMENT_HOSTNAME`. An invalid setting stops startup.

On an installation configured with `LONEVOYAGER_*`, you can add `FIGMENT_MOBILE_ORIGIN` alone and keep the existing admin credentials, edge headers, port and data directory. It overrides `LONEVOYAGER_MOBILE_ORIGIN` even when explicitly empty. Choose a hostname different from `LONEVOYAGER_HOSTNAME`.

Route only that hostname through the tunnel to the loopback listener. Terminate HTTPS at the trusted edge, reject other authorities, preserve the original `Host` including any non-default port, and forward HTTP and WebSocket upgrades. Preserve `Authorization`, `Origin`, cookies and `x-figment`. Disable shared caching and credential logging. Never rewrite a remote request to a local or certificate Host. Figment selects the access method from Host and ignores forwarded host values for routing. Keep the existing certificate checks on the admin host.

For local debugging use `http://localhost:8790` for mobile and `http://127.0.0.1:8790` for admin, or reverse the names. Substitute the actual port. These HTTP exceptions are for direct loopback connections only. Session cookies still require Secure support. Use HTTPS to test WebViews that reject them over HTTP.

## Requests

All times are Unix milliseconds. Successful calls return HTTP 200 with JSON and `Cache-Control: no-store`. Send JSON and **`x-figment: 1` on every write**, including pairing and DELETE. Pairing and session endpoints accept at most 2048 bytes. A DELETE can have an empty body or `{}`.

On mobile, every supplied Origin must match the configured origin exactly. Cross-site requests are refused. Native pairing and bearer requests may omit Origin. Cookie writes and cookie WebSocket upgrades require it. The mobile host never accepts local or certificate authentication. Hooks and `/local` are unavailable there. The pairing POST requires an invite code. All other requests, including static pages and assets, require device authentication.

### Local or certificate admin

| Request | Result |
| --- | --- |
| `GET /api/mobile` | `{origin, devices: [{id, name, created, expires}]}`. The origin is an empty string when disabled. Unexpired devices from previous origins remain listed for revocation. |
| `POST /api/mobile/invite` with `{}` | `{qr, expires}`. Display the exact string in `qr` as the QR payload. It is JSON of the form `{"v":1,"origin":"https://phone.example.com","code":"…"}`. |
| `DELETE /api/mobile/devices/:id` | `{}`. Immediately invalidates the device token and all its sessions and terminates its open sockets. |

Treat the QR as a secret. Each invitation works once and expires in five minutes. A new invitation does not cancel an earlier one. Pairing and revocation emit the usual WebSocket `changed` notification with `mobile` in `what`. Refresh the list on that event.

### Mobile host

| Request | Result |
| --- | --- |
| `POST /api/mobile/pair` with `{code, name}` | `{id, token, expires}`. Use a nonblank device name of at most 80 UTF-16 units without control or bidirectional formatting characters. |
| `POST /api/mobile/session` with `{}` and bearer | `{expires}` and a host-only `Set-Cookie` for `__Host-figment_mobile` with `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/` and `Max-Age` up to 900 seconds. |
| `DELETE /api/mobile/self` with bearer | `{}`. Revokes this device just like an admin deletion. |

The code and device token are independent random 32-byte values encoded as 43 unpadded base64url characters. Store the token in Keychain with its origin. Use `Authorization: Bearer <token>` for the regular API and the upgrade to `/ws`. Never put credentials in URLs, forward them to a redirect, or inject the token into JavaScript. `GET /api/state` identifies the device as `who: {name, via: "mobile"}`.

For WKWebView, install the returned cookie in its cookie store before loading the mobile origin. The cookie opens the app, API and WebSocket. Only a bearer can renew the session or revoke itself. An invalid Authorization header fails even with a valid cookie. Sessions last up to 15 minutes, capped by the device expiry. Sockets close at credential expiry. Obtain a fresh session and reconnect as needed.

Device tokens expire after 90 days. Figment stores their SHA-256 hashes and origin in its private SQLite database. Changing origin requires new pairing there. Restoring a previous origin can reactivate its unexpired, unrevoked tokens. Invites and sessions are held by hash in memory and end on server restart.

Errors have the form `{error: string}`. Invalid input returns 400, oversized bodies 413, unknown device deletions 404 and invitations while disabled 409. Missing, expired, reused or revoked credentials and unauthorized requests return 403. On a rejected cookie, try a fresh session with the bearer. If the bearer itself is rejected on the correct origin, pair again.
