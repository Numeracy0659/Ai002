# Space tunnel

A real `CONNECT` proxy whose egress is the Hugging Face Space (AWS).

## Why this exists

| Egress | Reaches OpenAI/Anthropic? | Why |
| --- | --- | --- |
| Cloudflare Worker (`connect-proxy`) | no | Workers cannot open TCP to Cloudflare-fronted IPs |
| Hugging Face Space (this) | **yes** | AWS egress, no such restriction |

The Space cannot accept `CONNECT` itself, so `app.py` exposes a TCP session over
Gradio's call API (`open`/`read`/`write`/`close`, base64 payloads, token-gated,
SSRF-checked). `spaceproxy.py` terminates `CONNECT` locally and drives it.

```
client --CONNECT--> spaceproxy.py --Gradio call API--> Space --TCP--> target
```

## Use

```bash
PROXY_TOKEN=<agent token> ./spaceproxy.py --port 8890
curl -x http://127.0.0.1:8890 https://api.openai.com/v1/models   # 401 = reachable
```

## Measured (2026-12-02)

| | |
| --- | --- |
| `api.openai.com` | 401 (reachable) |
| `api.anthropic.com` | 405 (reachable) |
| `api.github.com` | 200 |
| POST with JSON body | intact, echo verified |
| Latency | ~719 ms median (keep-alive) |
| Throughput | ~299 KB/s |
| Egress | 18.224.137.117 (AWS) |

## Run it as a service

```bash
./proxyctl proxy up --backend space      # pidfile-managed
./proxyctl proxy status
./proxyctl proxy down

sudo PROXY_TOKEN=... ./deploy/install.sh # systemd, survives reboot
```

## Trade-offs

- ~3x slower than the Cloudflare tunnel (306 ms) because every hop is an HTTP
  round trip through Gradio's queue.
- Fine for API calls and control traffic; poor for bulk transfer. Use
  `proxyctl download --parallel 4` (22.6 MiB/s) for files.
- The session lives in the Space's memory; a Space restart drops open tunnels.
