# MCP-Diet operator notes

Run `node --test` and `node src/server.mjs` with Node 22.13 or newer. No package installation is needed. Set `SITE_ORIGIN=http://127.0.0.1:18120` for a local browser trial. The production default is `https://aai.wwxx.uk`.

The service template expects the repository at `/opt/mcp-diet` and Node at `/usr/bin/node`. Systemd creates a private state directory for SQLite. Preserve this directory across upgrades. Optional overrides in `/etc/mcp-diet.env` include `HOST`, `PORT`, `DATABASE`, `SITE_ORIGIN`, `PAY_TO` and `FACILITATOR`. Use a trusted HTTPS facilitator. Only enable `TRUST_PROXY=1` behind the loopback Caddy proxy which overwrites forwarded client addresses.

Configure `ACME_EMAIL`, `ZEROSSL_EAB_KID` and `ZEROSSL_EAB_HMAC` in Caddy's environment. Validate the site fragment with the installed Caddy version before reloading. Keep credentials out of source control.

## API behavior

- `GET /api/catalog` returns `{servers}`. Each `/api/catalog/:slug` includes representative sample tools. Counts are illustrative assumptions. Monthly cost projects 100,000 uncached turns.
- `POST /api/try` accepts `{"slug":"github","mode":"safe"}` or a `payload` in place of `slug`. It returns `{audit,diet}`. The rolling limit of 30 trials per IP per hour is process-local and resets on restart. Browser origin checks do not authenticate non-browser clients.
- `POST /v1/audit` returns the audit directly. `POST /v1/diet` returns `{audit,diet}`. Both accept raw tool lists or a `payload` wrapper. The maximum JSON body is 1 MiB with 64 nesting levels and 4096 tools.
- HTTP 402 responses include v1 offers in the body and base64 JSON v2 offers in `PAYMENT-REQUIRED`. Retry with one of `X-PAYMENT` or `PAYMENT-SIGNATURE`. The service sends payment data and requirements to the facilitator. Tool schemas stay on the server. A settlement timeout may still mean a transfer occurred. Check settlement before issuing a fresh payment. Replay protection retains hashes for 24 hours.
- `GET /api/health` reports degraded status when payment support is unavailable. Discovery is available at `/.well-known/x402`, `/.well-known/x402.json` and `/openapi.json`.

Token counts sum compact normalized tools individually. The heuristic was calibrated against cl100k_base on the included English samples. Model wrappers, caching, localization and unusual schemas can change actual usage. Scan results show the first match per rule per tool. Treat excerpts and returned schemas as untrusted text. Review trimmed output before use, especially for dialect-specific schemas, multiline instructions and aggressive truncation.
