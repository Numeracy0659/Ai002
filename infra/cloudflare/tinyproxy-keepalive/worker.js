/**
 * tinyproxy-keepalive
 *
 * Keeps the Hugging Face Space warm and gives agents a single-call REST surface
 * in front of the relay, so a client does not have to speak Gradio's two-step
 * call API.
 *
 *   GET  /health            open   - live probe of the Space
 *   POST /fetch             bearer - one-call relay through tinyproxy
 *   scheduled (cron)        - ping the Space so it never sleeps
 */

const DEFAULT_SPACE = "https://aliyu0659-tinyproxy-space.hf.space";
const MAX_BODY = 1 << 20; // 1 MiB request body guard

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...cors },
  });
}

function spaceUrl(env) {
  return (env.SPACE_URL || DEFAULT_SPACE).replace(/\/+$/, "");
}

/**
 * Deep liveness probe.
 *
 * The Space root answers 200 even while the app is paused (HF serves a
 * "sleeping" page), so status alone proves nothing. /gradio_api/info is served
 * by the app itself and returns JSON with named_endpoints only when it is
 * actually running. Retries absorb a cold start.
 */
async function probe(env, attempts = 3) {
  const started = Date.now();
  let last = { ok: false, status: 0, ms: 0 };
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(`${spaceUrl(env)}/gradio_api/info`, {
        method: "GET",
        signal: AbortSignal.timeout(30000),
        headers: { "User-Agent": "tinyproxy-keepalive/1.1" },
      });
      const body = await res.text();
      let awake = false;
      let endpoints = 0;
      try {
        const info = JSON.parse(body);
        const named = info && info.named_endpoints;
        if (res.status === 200 && named && typeof named === "object") {
          awake = true;
          endpoints = Object.keys(named).length;
        }
      } catch {
        /* not JSON: the sleeping page or a proxy error */
      }
      last = { ok: awake, status: res.status, ms: Date.now() - started, endpoints, attempt: i + 1 };
      if (awake) return last;
    } catch (err) {
      last = { ok: false, status: 0, ms: Date.now() - started, attempt: i + 1, error: String(err) };
    }
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, 5000 * (i + 1)));
  }
  return last;
}

/** name:token,name:token -> Map, plus the legacy single RELAY_TOKEN. */
function tokenMap(env) {
  const map = new Map();
  for (const pair of String(env.RELAY_TOKENS || "").split(",")) {
    const i = pair.indexOf(":");
    if (i > 0) map.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
  }
  if (env.RELAY_TOKEN) map.set("edge", env.RELAY_TOKEN);
  return map;
}

/** Run one relay call through the Space and return the parsed JSON result. */
async function relay(env, payload, token) {
  const base = `${spaceUrl(env)}/gradio_api/call/relay`;
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;

  const start = await fetch(base, {
    method: "POST",
    headers,
    body: JSON.stringify({ data: payload }),
    signal: AbortSignal.timeout(30000),
  });
  if (!start.ok) {
    return { error: `relay start failed: HTTP ${start.status}`, status: start.status };
  }
  const { event_id: eventId } = await start.json();
  if (!eventId) return { error: "no event_id returned" };

  const stream = await fetch(`${base}/${eventId}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(60000),
  });
  const text = await stream.text();
  for (const line of text.split("\n")) {
    if (!line.startsWith("data: ")) continue;
    const parsed = JSON.parse(line.slice(6));
    return Array.isArray(parsed) ? parsed[0] : parsed;
  }
  return { error: "no data in event stream", raw: text.slice(0, 200) };
}

async function handleFetch(request, env) {
  const auth = request.headers.get("Authorization") || "";
  const presented = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const map = tokenMap(env);
  let agent = null;
  for (const [name, token] of map) {
    if (token === presented) {
      agent = name;
      break;
    }
  }
  if (!agent) return json({ error: "unauthorized" }, 401);
  const raw = await request.text();
  if (raw.length > MAX_BODY) return json({ error: "request body too large" }, 413);

  let body;
  try {
    body = JSON.parse(raw || "{}");
  } catch {
    return json({ error: "body must be JSON" }, 400);
  }
  if (!body.url) return json({ error: "url is required" }, 400);

  const headers = body.headers ? JSON.stringify(body.headers) : "";
  const result = await relay(env, [body.url, body.method || "GET", headers, body.body || "", ""], presented);
  const status = result.status === 403 ? 403 : result.error ? 502 : 200;
  return json({ ...result, edge_agent: agent }, status);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });

    if (url.pathname === "/health") {
      const p = await probe(env);
      return json({ ready: p.ok, ...p, space: spaceUrl(env) }, p.ok ? 200 : 503);
    }
    if (url.pathname === "/fetch" && request.method === "POST") {
      return handleFetch(request, env);
    }
    return json({ service: "tinyproxy-keepalive", routes: ["/health", "/fetch"] });
  },

  async scheduled(event, env, ctx) {
    const p = await probe(env);
    console.log(JSON.stringify({ event: "keepalive", cron: event.cron, ...p }));
    if (!p.ok && env.ALERT_WEBHOOK) {
      ctx.waitUntil(
        fetch(env.ALERT_WEBHOOK, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: `tinyproxy Space unhealthy: ${JSON.stringify(p)}` }),
        }).catch(() => {})
      );
    }
  },
};
