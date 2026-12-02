/**
 * connect-proxy - raw TCP over WebSocket.
 *
 * Workers cannot receive a CONNECT method, so a local shim speaks CONNECT to
 * the client and bridges bytes here. This Worker opens the real TCP socket and
 * is the egress.
 *
 *   wss://<host>/apiws?dst=host:port   Authorization: Bearer <PROXY_TOKEN>
 */
import { connect } from "cloudflare:sockets";

const PRIVATE =
  /^(localhost$|127\.|10\.|192\.168\.|169\.254\.|0\.|::1$|\[::1\]|172\.(1[6-9]|2\d|3[01])\.)/i;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/apiws") {
      return new Response("connect-proxy", { status: 404 });
    }
    const auth = request.headers.get("Authorization") || "";
    if (!env.PROXY_TOKEN || auth !== `Bearer ${env.PROXY_TOKEN}`) {
      return new Response("unauthorized", { status: 401 });
    }
    if ((request.headers.get("Upgrade") || "").toLowerCase() !== "websocket") {
      return new Response("expected websocket", { status: 426 });
    }

    const dst = url.searchParams.get("dst") || "";
    const m = /^([A-Za-z0-9.\-_]+):(\d{1,5})$/.exec(dst);
    if (!m) return new Response("bad dst", { status: 400 });
    const hostname = m[1];
    const port = Number(m[2]);
    if (PRIVATE.test(hostname)) {
      return new Response("blocked destination", { status: 403 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();

    let socket;
    try {
      socket = connect({ hostname, port }, { allowHalfOpen: true });
      await socket.opened;
    } catch (err) {
      try {
        server.close(1011, "upstream connect failed");
      } catch {}
      return new Response(null, { status: 101, webSocket: client });
    }

    const reader = socket.readable.getReader();
    const writer = socket.writable.getWriter();

    server.addEventListener("message", async (event) => {
      try {
        const data =
          typeof event.data === "string"
            ? new TextEncoder().encode(event.data)
            : new Uint8Array(event.data);
        await writer.write(data);
      } catch {
        try {
          server.close(1011, "write failed");
        } catch {}
      }
    });

    server.addEventListener("close", async () => {
      try {
        await writer.close();
      } catch {}
      try {
        socket.close();
      } catch {}
    });

    (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value) server.send(value);
        }
      } catch {
      } finally {
        try {
          server.close();
        } catch {}
        try {
          reader.releaseLock();
        } catch {}
      }
    })();

    return new Response(null, { status: 101, webSocket: client });
  },
};
