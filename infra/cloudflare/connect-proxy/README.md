# connect-proxy

A real HTTP `CONNECT` proxy. Cloudflare Workers cannot receive a `CONNECT`
method (inbound TCP needs paid Spectrum), so a local shim speaks the proxy
protocol to the client and carries bytes over a WebSocket to this Worker, which
opens the real TCP socket.

```
client --CONNECT--> wsproxy.py --WebSocket--> Worker --TCP--> target
```

## Worker

| | |
| --- | --- |
| Endpoint | `wss://connect-proxy.<subdomain>.workers.dev/apiws?dst=host:port` |
| Auth | `Authorization: Bearer $PROXY_TOKEN` |
| Blocks | private / loopback / link-local / CGNAT destinations |
| Egress | Cloudflare edge IPs |

Deploy: `npx wrangler@4 deploy` then `npx wrangler@4 secret put PROXY_TOKEN`.

## Shim

```bash
PROXY_TOKEN=... python3 wsproxy.py --port 8888
export HTTPS_PROXY=http://127.0.0.1:8888 HTTP_PROXY=http://127.0.0.1:8888
curl https://ifconfig.me/ip
```

Handles `CONNECT` (any TLS protocol) and plain absolute-URI HTTP. Retries the
WebSocket open with backoff, because the edge rate-limits connection churn.

## Measured

| | |
| --- | --- |
| Small request | ~306 ms median |
| 10 MB transfer | 2.3 s — **4.6 MB/s** |
| Egress | Cloudflare (often IPv6) |

## Caveats

- The shim runs where the client runs; it is not a public proxy.
- **Cloudflare Workers cannot open TCP to Cloudflare-fronted IPs** (loop
  prevention). `api.openai.com` and `api.anthropic.com` are Cloudflare-fronted,
  so the Worker returns `upstream connect failed` and the client sees `000`.
  This is not fixable in Worker configuration.
- Some sites block Cloudflare IP ranges outright (nodejs.org does, Google
  returns 403), which shows up as a TCP close right after the TLS ClientHello.
- Verified reachable through the tunnel: api.github.com, huggingface.co,
  www.google.com, httpbin.org, ifconfig.me, proof.ovh.net.
- Verified NOT reachable: api.openai.com, api.anthropic.com (CF-to-CF),
  nodejs.org, generativelanguage.googleapis.com (IP block).
- Free-plan WebSocket concurrency is limited; heavy parallel use needs a second
  Worker hostname.
- No HTTP/2 or WebSocket-over-proxy special cases beyond raw byte pumping.
