#!/usr/bin/env python3
"""HTTP CONNECT proxy whose egress is the Hugging Face Space (AWS).

Cloudflare Workers cannot reach Cloudflare-fronted APIs, and the Space cannot
accept a CONNECT method. So the Space exposes a TCP session over Gradio's call
API and this shim terminates CONNECT locally.

    PROXY_TOKEN=... ./spaceproxy.py --port 8890
    curl -x http://127.0.0.1:8890 https://api.openai.com/v1/models
"""

import argparse
import base64
import json
import os
import socket
import sys
import threading
import urllib.request

SPACE = os.environ.get(
    "SPACE_TUNNEL_URL",
    "https://aliyu0659-tinyproxy-space.hf.space/gradio_api/call/tunnel",
)
TOKEN = os.environ.get("PROXY_TOKEN", "")
UA = {"User-Agent": "spaceproxy/1.0"}
CHUNK = 65536


def log(*a):
    print("[spaceproxy]", *a, flush=True)


def space_call(op, tid="", payload=""):
    body = json.dumps({"data": [op, tid, payload, TOKEN]}).encode()
    req = urllib.request.Request(
        SPACE, data=body, method="POST",
        headers={"Content-Type": "application/json", **UA})
    event_id = json.load(urllib.request.urlopen(req, timeout=60))["event_id"]
    raw = urllib.request.urlopen(f"{SPACE}/{event_id}", timeout=120).read().decode()
    for line in raw.splitlines():
        if line.startswith("data: "):
            data = json.loads(line[6:])
            return data[0] if isinstance(data, list) else data
    return {"error": "no data in stream"}


def handle(client):
    stop = threading.Event()
    try:
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = client.recv(CHUNK)
            if not chunk:
                return
            buf += chunk
        head, _, rest = buf.partition(b"\r\n\r\n")
        parts = head.split(b"\r\n", 1)[0].decode("latin-1").split()
        if len(parts) < 3 or parts[0].upper() != "CONNECT":
            client.sendall(b"HTTP/1.1 405 Use CONNECT\r\n\r\n")
            return
        host, _, port = parts[1].rpartition(":")

        opened = space_call("open", "", f"{host}:{port}")
        tid = opened.get("id")
        if not tid:
            log("open failed:", opened.get("error"))
            client.sendall(b"HTTP/1.1 502 Bad Gateway\r\n\r\n")
            return
        client.sendall(b"HTTP/1.1 200 Connection Established\r\n\r\n")
        if rest:
            space_call("write", tid, base64.b64encode(rest).decode())

        def downstream():
            while not stop.is_set():
                r = space_call("read", tid)
                if r.get("error") or r.get("eof"):
                    break
                data = r.get("data") or ""
                if data:
                    try:
                        client.sendall(base64.b64decode(data))
                    except OSError:
                        break
            stop.set()
            try:
                client.shutdown(socket.SHUT_WR)
            except OSError:
                pass

        threading.Thread(target=downstream, daemon=True).start()
        while not stop.is_set():
            chunk = client.recv(CHUNK)
            if not chunk:
                break
            space_call("write", tid, base64.b64encode(chunk).decode())
    except Exception as exc:
        log("error:", exc)
    finally:
        stop.set()
        try:
            if "tid" in dir():
                space_call("close", tid)
        except Exception:
            pass
        try:
            client.close()
        except Exception:
            pass


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8890)
    ap.add_argument("--host", default="127.0.0.1")
    args = ap.parse_args()
    if not TOKEN:
        sys.exit("PROXY_TOKEN is required")
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind((args.host, args.port))
    srv.listen(64)
    log(f"CONNECT proxy on {args.host}:{args.port} -> {SPACE}")
    while True:
        conn, _ = srv.accept()
        threading.Thread(target=handle, args=(conn,), daemon=True).start()


if __name__ == "__main__":
    main()
