var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// worker.js
var DEFAULT_SPACE = "https://aliyu0659-tinyproxy-space.hf.space";
var MAX_BODY = 1 << 20;
var cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
};
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...cors }
  });
}
__name(json, "json");
function spaceUrl(env) {
  return (env.SPACE_URL || DEFAULT_SPACE).replace(/\/+$/, "");
}
__name(spaceUrl, "spaceUrl");
async function probe(env, attempts = 3) {
  const started = Date.now();
  let last = { ok: false, status: 0, ms: 0 };
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(`${spaceUrl(env)}/gradio_api/info`, {
        method: "GET",
        signal: AbortSignal.timeout(3e4),
        headers: { "User-Agent": "tinyproxy-keepalive/1.1" }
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
      }
      last = { ok: awake, status: res.status, ms: Date.now() - started, endpoints, attempt: i + 1 };
      if (awake) return last;
    } catch (err) {
      last = { ok: false, status: 0, ms: Date.now() - started, attempt: i + 1, error: String(err) };
    }
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, 5e3 * (i + 1)));
  }
  return last;
}
__name(probe, "probe");
function tokenMap(env) {
  const map = /* @__PURE__ */ new Map();
  for (const pair of String(env.RELAY_TOKENS || "").split(",")) {
    const i = pair.indexOf(":");
    if (i > 0) map.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
  }
  if (env.RELAY_TOKEN) map.set("edge", env.RELAY_TOKEN);
  return map;
}
__name(tokenMap, "tokenMap");
async function relay(env, payload, token) {
  const base = `${spaceUrl(env)}/gradio_api/call/relay`;
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const start = await fetch(base, {
    method: "POST",
    headers,
    body: JSON.stringify({ data: payload }),
    signal: AbortSignal.timeout(3e4)
  });
  if (!start.ok) {
    return { error: `relay start failed: HTTP ${start.status}`, status: start.status };
  }
  const { event_id: eventId } = await start.json();
  if (!eventId) return { error: "no event_id returned" };
  const stream = await fetch(`${base}/${eventId}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(6e4)
  });
  const text = await stream.text();
  for (const line of text.split("\n")) {
    if (!line.startsWith("data: ")) continue;
    const parsed = JSON.parse(line.slice(6));
    return Array.isArray(parsed) ? parsed[0] : parsed;
  }
  return { error: "no data in event stream", raw: text.slice(0, 200) };
}
__name(relay, "relay");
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
__name(handleFetch, "handleFetch");
var worker_default = {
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
          body: JSON.stringify({ text: `tinyproxy Space unhealthy: ${JSON.stringify(p)}` })
        }).catch(() => {
        })
      );
    }
  }
};

// ../../../../../../home/openhands/.npm/_npx/c943b712072b77c4/node_modules/wrangler/templates/middleware/middleware-ensure-req-body-drained.ts
var drainBody = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } finally {
    try {
      if (request.body !== null && !request.bodyUsed) {
        const reader = request.body.getReader();
        while (!(await reader.read()).done) {
        }
      }
    } catch (e) {
      console.error("Failed to drain the unused request body.", e);
    }
  }
}, "drainBody");
var middleware_ensure_req_body_drained_default = drainBody;

// ../../../../../../home/openhands/.npm/_npx/c943b712072b77c4/node_modules/wrangler/templates/middleware/middleware-scheduled.ts
var scheduled = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  const url = new URL(request.url);
  if (url.pathname === "/__scheduled") {
    const cron = url.searchParams.get("cron") ?? "";
    await middlewareCtx.dispatch("scheduled", { cron });
    return new Response("Ran scheduled event");
  }
  const resp = await middlewareCtx.next(request, env);
  if (request.headers.get("referer")?.endsWith("/__scheduled") && url.pathname === "/favicon.ico" && resp.status === 500) {
    return new Response(null, { status: 404 });
  }
  return resp;
}, "scheduled");
var middleware_scheduled_default = scheduled;

// ../../../../../../home/openhands/.npm/_npx/c943b712072b77c4/node_modules/wrangler/templates/middleware/middleware-miniflare3-json-error.ts
function reduceError(e) {
  return {
    name: e?.name,
    message: e?.message ?? String(e),
    stack: e?.stack,
    cause: e?.cause === void 0 ? void 0 : reduceError(e.cause)
  };
}
__name(reduceError, "reduceError");
var jsonError = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } catch (e) {
    const error = reduceError(e);
    const body = JSON.stringify(error);
    const headers = {
      "Content-Type": "application/json",
      "MF-Experimental-Error-Stack": "true"
    };
    const encoded = encodeURIComponent(body);
    if (encoded.length <= 8192) {
      headers["MF-Experimental-Error-Stack-Payload"] = encoded;
    }
    return new Response(body, { status: 500, headers });
  }
}, "jsonError");
var middleware_miniflare3_json_error_default = jsonError;

// .wrangler/tmp/bundle-g01jex/middleware-insertion-facade.js
var __INTERNAL_WRANGLER_MIDDLEWARE__ = [
  middleware_ensure_req_body_drained_default,
  middleware_scheduled_default,
  middleware_miniflare3_json_error_default
];
var middleware_insertion_facade_default = worker_default;

// ../../../../../../home/openhands/.npm/_npx/c943b712072b77c4/node_modules/wrangler/templates/middleware/common.ts
var __facade_middleware__ = [];
function __facade_register__(...args) {
  __facade_middleware__.push(...args.flat());
}
__name(__facade_register__, "__facade_register__");
function __facade_invokeChain__(request, env, ctx, dispatch, middlewareChain) {
  const [head, ...tail] = middlewareChain;
  const middlewareCtx = {
    dispatch,
    next(newRequest, newEnv) {
      return __facade_invokeChain__(newRequest, newEnv, ctx, dispatch, tail);
    }
  };
  return head(request, env, ctx, middlewareCtx);
}
__name(__facade_invokeChain__, "__facade_invokeChain__");
function __facade_invoke__(request, env, ctx, dispatch, finalMiddleware) {
  return __facade_invokeChain__(request, env, ctx, dispatch, [
    ...__facade_middleware__,
    finalMiddleware
  ]);
}
__name(__facade_invoke__, "__facade_invoke__");

// .wrangler/tmp/bundle-g01jex/middleware-loader.entry.ts
var __Facade_ScheduledController__ = class ___Facade_ScheduledController__ {
  constructor(scheduledTime, cron, noRetry) {
    this.scheduledTime = scheduledTime;
    this.cron = cron;
    this.#noRetry = noRetry;
  }
  scheduledTime;
  cron;
  static {
    __name(this, "__Facade_ScheduledController__");
  }
  #noRetry;
  noRetry() {
    if (!(this instanceof ___Facade_ScheduledController__)) {
      throw new TypeError("Illegal invocation");
    }
    this.#noRetry();
  }
};
function wrapExportedHandler(worker) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return worker;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  const fetchDispatcher = /* @__PURE__ */ __name(function(request, env, ctx) {
    if (worker.fetch === void 0) {
      throw new Error("Handler does not export a fetch() function.");
    }
    return worker.fetch(request, env, ctx);
  }, "fetchDispatcher");
  return {
    ...worker,
    fetch(request, env, ctx) {
      const dispatcher = /* @__PURE__ */ __name(function(type, init) {
        if (type === "scheduled" && worker.scheduled !== void 0) {
          const controller = new __Facade_ScheduledController__(
            Date.now(),
            init.cron ?? "",
            () => {
            }
          );
          return worker.scheduled(controller, env, ctx);
        }
      }, "dispatcher");
      return __facade_invoke__(request, env, ctx, dispatcher, fetchDispatcher);
    }
  };
}
__name(wrapExportedHandler, "wrapExportedHandler");
function wrapWorkerEntrypoint(klass) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return klass;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  return class extends klass {
    #fetchDispatcher = /* @__PURE__ */ __name((request, env, ctx) => {
      this.env = env;
      this.ctx = ctx;
      if (super.fetch === void 0) {
        throw new Error("Entrypoint class does not define a fetch() function.");
      }
      return super.fetch(request);
    }, "#fetchDispatcher");
    #dispatcher = /* @__PURE__ */ __name((type, init) => {
      if (type === "scheduled" && super.scheduled !== void 0) {
        const controller = new __Facade_ScheduledController__(
          Date.now(),
          init.cron ?? "",
          () => {
          }
        );
        return super.scheduled(controller);
      }
    }, "#dispatcher");
    fetch(request) {
      return __facade_invoke__(
        request,
        this.env,
        this.ctx,
        this.#dispatcher,
        this.#fetchDispatcher
      );
    }
  };
}
__name(wrapWorkerEntrypoint, "wrapWorkerEntrypoint");
var WRAPPED_ENTRY;
if (typeof middleware_insertion_facade_default === "object") {
  WRAPPED_ENTRY = wrapExportedHandler(middleware_insertion_facade_default);
} else if (typeof middleware_insertion_facade_default === "function") {
  WRAPPED_ENTRY = wrapWorkerEntrypoint(middleware_insertion_facade_default);
}
var middleware_loader_entry_default = WRAPPED_ENTRY;
export {
  __INTERNAL_WRANGLER_MIDDLEWARE__,
  middleware_loader_entry_default as default
};
//# sourceMappingURL=worker.js.map
