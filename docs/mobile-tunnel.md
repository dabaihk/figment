# Pair an iPhone through an outbound tunnel

Use a [Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) for a short trial. Use a [named tunnel](#stable-named-tunnel) to keep a phone paired across restarts. Neither needs an inbound firewall opening or a router port forward.

## Quick start

Use a checkout with the mobile server and Settings UI, Node 22.18 or newer, and [cloudflared](https://developers.cloudflare.com/tunnel/downloads/). On macOS install the connector with `brew install cloudflared`. From the repository root, prepare the checkout once with `npm ci` and `npm run build`.

```sh
ops/mobile.ts
```

This **starts its own Figment** with the usual environment and data directory. Run it instead of `npm start`, in a private terminal. Keep unrelated credentials out of the shell. Never run two servers on the same data. For a separate trial use a free port and a fresh directory, for example `FIGMENT_PORT=8792 FIGMENT_DATA="$(mktemp -d)" ops/mobile.ts`.

1. Wait for the mobile origin and local sign-in instructions. With default settings, open `http://localhost:8790/local` **on the server** and enter the printed token. From another machine, use [SSH forwarding](deploy.md#through-ssh). An existing trusted certificate admin site also works.
2. Open **Settings → Phones → Pair a phone**. Confirm the HTTPS origin matches the launcher. Scan the one-use QR in Figment for iPhone within five minutes. Treat the code like a password. A paired phone gets access to all projects.
3. Turn off Wi-Fi on the phone. Check that the project loads and that a live change arrives without refreshing. To remove a phone, use **Revoke** in the trusted Settings page. Confirm the phone loses access, including open WebSockets.
4. Stop with Ctrl-C. This closes the tunnel **and Figment**. A new run gets a new hostname. Follow [rotation](#rotation-and-recovery) before discarding an address.

The launcher isolates the connector from saved configuration and tunnel environment overrides. It checks the local port, requests a random HTTPS hostname, waits for a registered connection, then sets `FIGMENT_MOBILE_ORIGIN` for the new server. The connector points to a private loopback TCP relay which opens only after that child reports a successful bind. This keeps an existing listener out of the tunnel and passes HTTP and WebSocket upgrades unchanged. Startup times out after 90 seconds. A child exit stops its sibling. No account, API token, connector token or DNS administration is needed. Quick Tunnels are temporary, have no availability guarantee and [limit concurrency and exclude SSE](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/).

## Test without Figment

```sh
ops/mobile.ts --check
```

This starts a separate Quick Tunnel with an ephemeral loopback probe. It never starts Figment or uses its database, port or login. The probe checks a TLS-verified HTTPS POST and a bidirectional WSS exchange through the public name. Both must arrive with the original `Host` and a random dummy bearer, and the POST must carry `x-figment: 1`. Look for `PASS` and exit code 0. It allows about a minute for DNS and edge propagation and cleans up on success or failure. This checks transport only. Each run requests a new hostname.

## Trust and routing

- The phone verifies a public certificate using normal system trust. [TLS terminates at Cloudflare](https://developers.cloudflare.com/ssl/concepts/). Cloudflare can see traffic, including pairing codes, tokens and project data. The [outbound connector](https://developers.cloudflare.com/tunnel/) uses an encrypted connection to the edge. The final HTTP hop stays on `127.0.0.1` on the same machine. Never disable TLS checks or publish the local port.
- Keep the mobile hostname distinct from the certificate admin hostname (`FIGMENT_HOSTNAME`). Keep `/local` and local tokens on loopback. Only trusted local or certificate admins can list devices, issue invitations and revoke other devices. Leave the existing admin certificate rules in place.
- Set `FIGMENT_MOBILE_ORIGIN=https://mobile.example.com` with **no path, trailing slash, query or fragment**. Keep the incoming [Host header](https://developers.cloudflare.com/tunnel/reference/origin-parameters/) unchanged. Leave `httpHostHeader`, `--http-host-header` and host rewrites unset. Forward the entire site, including `/api`, assets and [WebSocket](https://developers.cloudflare.com/network/websockets/) upgrades at `/ws`. Preserve Authorization, Origin, cookies and `x-figment`. Bypass caching for this host. Avoid interactive edge login challenges on the mobile route.
- The device exchanges its code at `POST /api/mobile/pair`. It uses a bearer for API and WSS. Writes, including pairing, need `x-figment: 1`. A bearer-authenticated `POST /api/mobile/session` issues the short-lived host-only Secure, HttpOnly, SameSite=Strict cookie for WKWebView. Never put tokens in URLs or logs. Debug HTTP is limited to `http://localhost:port` or `http://127.0.0.1:port` on loopback without a tunnel.

## Stable named tunnel

Use a dedicated hostname under your control. Have the zone owner provision the tunnel, proxied DNS route to `<UUID>.cfargotunnel.com` and valid edge certificate first. See [Cloudflare's locally managed setup](https://developers.cloudflare.com/tunnel/features/locally-managed-tunnels/create-local-tunnel/). These steps assume the route and credentials already exist. The Quick Tunnel launcher is unnecessary here.

For a **locally managed** tunnel with a proxied route already created, the checkout launcher can run the connector and Figment together. Store the tunnel JSON outside the checkout with mode 0600. Stop other connectors for this tunnel first. Run the check before launching the service.

```sh
ops/mobile.ts --check --named mobile.example.com "$HOME/.cloudflared/credentials.json"
ops/mobile.ts --named mobile.example.com "$HOME/.cloudflared/credentials.json"
```

The launcher derives a temporary ingress config from the credential's TunnelID and the hostname, with a 404 fallback. The check uses the public hostname only for a disposable probe and stops the connector afterwards. The second command starts Figment and supplies its origin automatically. Pair from the admin page as in the quick start. Use the same name and credentials on subsequent launches.

### Separate services

1. Add `FIGMENT_MOBILE_ORIGIN=https://mobile.example.com` to the regular Figment service environment. Keep the existing admin configuration. Plan a normal restart for the setting to take effect. For a standalone checkout use `FIGMENT_MOBILE_ORIGIN=https://mobile.example.com npm start`.
2. On the same machine, give only the connector access to the tunnel-specific JSON credential. For a dedicated **locally managed** tunnel, use this [configuration](https://developers.cloudflare.com/tunnel/features/locally-managed-tunnels/configuration-file/) in `/etc/cloudflared/mobile.yml`, replacing both sample UUIDs, the hostname and the port as needed.

   ```yaml
   tunnel: 11111111-2222-4333-8444-555555555555
   credentials-file: /etc/cloudflared/11111111-2222-4333-8444-555555555555.json
   ingress:
     - hostname: mobile.example.com
       service: http://127.0.0.1:8790
     - service: http_status:404
   ```

3. Validate the file. The first URL should select the loopback service and the second the 404 fallback. Once Figment owns the port, run the connector under supervision. Stop the connector before repurposing that port.

   ```sh
   cloudflared tunnel --config /etc/cloudflared/mobile.yml ingress validate
   cloudflared tunnel --config /etc/cloudflared/mobile.yml ingress rule https://mobile.example.com/ws
   cloudflared tunnel --config /etc/cloudflared/mobile.yml ingress rule https://admin.example.com/local
   cloudflared tunnel --config /etc/cloudflared/mobile.yml run
   ```

4. Confirm unauthenticated requests to `https://mobile.example.com/local` and `/api/mobile` return 403. Pair and test over cellular as above. Reconnecting the same hostname keeps valid device pairings.

For a **remotely managed** tunnel, configure the equivalent public hostname and HTTP service in Cloudflare and use its [connector token](https://developers.cloudflare.com/tunnel/reference/tunnel-tokens/) in the connector's secret store. That credential only belongs with the connector. Neither form of named tunnel needs a Cloudflare management API token in Figment. The separate [certificate-admin setup](deploy.md#on-the-web-behind-cloudflare-client-certificates) manages zone rules and is outside this procedure.

## Rotation and recovery

- Before changing or releasing a hostname, revoke its devices and remove the old server from phones while you still control the address. A phone may otherwise keep sending credentials to a reassigned hostname. For a lost tunnel, remove the saved server offline and revoke from trusted Settings. Host changes require fresh QR codes. Old device records can remain until revoked or expired. Do not copy tokens between hosts.
- To disable mobile access, revoke devices, stop the mobile connector, unset `FIGMENT_MOBILE_ORIGIN` and restart Figment in a maintenance window. The trusted `GET /api/mobile` should report an empty origin.
- For provisioning HTTP 429 or timeout, back off and retry the disposable check later. Avoid restart loops. Check DNS, outbound HTTPS and [port 7844](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/tunnel-with-firewall/) over UDP (QUIC) or TCP (HTTP/2). If a hostname has already been issued, allow time for DNS propagation.
- For 502, check the loopback listener and service port. For 403 during pairing, compare the displayed origin, preserved Host, write header and QR expiry. For missing live updates, check WebSocket upgrades and bearer forwarding. Reconnect after network or edge interruptions.
