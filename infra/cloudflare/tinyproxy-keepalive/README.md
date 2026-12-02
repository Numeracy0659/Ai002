# tinyproxy-keepalive

Cloudflare Worker that keeps the tinyproxy Space awake and gives agents a
single-call REST surface.

| Route | Auth | Purpose |
| --- | --- | --- |
| `GET /health` | none | live probe of the Space, `200` when awake |
| `POST /fetch` | `Authorization: Bearer $RELAY_TOKEN` | one-call relay: `{"url","method","headers","body"}` |
| cron `*/5 * * * *` | — | pings the Space so HF never idles it |

`/fetch` hides Gradio's two-step call API, so a client is one request instead of
three. The relay still runs through tinyproxy inside the Space.

## Deploy

```bash
wrangler deploy
wrangler secret put RELAY_TOKEN     # an agent token from proxymgr
wrangler secret put ALERT_WEBHOOK   # optional
```

## Verify

```bash
curl -s https://tinyproxy-keepalive.<subdomain>.workers.dev/health
curl -s -X POST https://tinyproxy-keepalive.<subdomain>.workers.dev/fetch \
  -H "Authorization: Bearer $RELAY_TOKEN" -H 'Content-Type: application/json' \
  -d '{"url":"https://ifconfig.me/ip"}'
```
