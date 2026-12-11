# `hermes-edge` — Hybrid Rust Front Door for Interfrange + Hermes

Status: Active design, 2026-12-10.
Crate location: `apps/edge/` (in `sifatbhatia/frange`, keeping the `hermes-agent` fork clean for wholesale upstream merges).

---

## 1. Problem Statement (Measured on Live Host)

Measured directly against live `Hermes_Gateway` (`Python 3.14.9`, 16 multiplexed profiles, `state.db = 1.1 GB` WAL):

- **45–60s restart blackout**: restarting `Hermes_Gateway` takes `:8787` completely offline while Python boots (`~699 MB RSS`, `102 threads`, MCP discovery, plugin loading).
- **GIL / event-loop stalls**: `errors.log` recorded 23 event-loop stalls (`8.6s`–`41.1s` during active work). While Python's loop is stalled, `/health`, SSE push, and `/api/media/*` freeze, pushing Interfrange into reconnect loops.
- **Warm Python routes are already fast (`16–58 ms`)**: normal warm API traffic does not need a full Python rewrite; writes, LLM turns, MCP, and Python plugins stay in Python (`single-writer` safety on `state.db`).

---

## 2. Target Topology

```text
Windows / iOS / Android Interfrange clients
        │  http://<host>:8787  (same bearer token in ~/.hermes-companion/bridge.json)
        ▼
┌──────────────────────────────────────────────────────────┐
│  hermes-edge.exe  (Rust / tokio / axum / hyper / SQLite) │
│  0.0.0.0:8787  (~15–20 MB RAM, <30 ms cold start)        │
├──────────────────────────────────────────────────────────┤
│  Rust-native hot I/O (zero GIL, always online):          │
│   • GET  /health               (background 2s probe)     │
│   • GET  /api/frange/events    (broadcast SSE fanout)    │
│   • GET  /api/media/{id}       (native lossless WebP,    │
│                                 ETag/304, Range 206)     │
│   • POST /api/uploads          (disk + .meta.json sidecar│
│                                 shared with Python)      │
│  WAL SQLite read-only fallback (when :8788 is down):     │
│   • GET  /api/sessions         (sessions table)          │
│   • GET  /api/rooms            (hosted_rooms table)      │
│   • POST /api/threads/open     (read-only messages)      │
│  Zero-buffer streaming reverse proxy (everything else):  │
│   • /copilotkit/* (AG-UI SSE), /api/bots/*, /api/rooms/* │
│   • /api/browser/live/* (MJPEG + long-poll + takeover)   │
│   • /api/providers*, /api/automation*, /api/rpc, etc.    │
└──────────────────────────┬───────────────────────────────┘
                           │  http://127.0.0.1:8788
                           ▼
┌──────────────────────────────────────────────────────────┐
│  Hermes_Gateway (Python, frange.host=127.0.0.1:8788)     │
│  Sole writer to state.db, runs LLM turns, tools, MCP,    │
│  Telegram, Photon 2.0, AppPush, hosted rooms, browser    │
└──────────────────────────────────────────────────────────┘
```

---

## 3. Anti-Drift Design Principles

1. **Zero re-pairing**: reads `~/.hermes-companion/bridge.json` (or `HERMES_FRANGE_TOKEN` / `HERMES_COMPANION_DIR`), identical constant-time Bearer + `?token=` auth and CORS headers to `tui_gateway/frange/app.py`.
2. **Strict single-writer SQLite**: `hermes-edge` opens `state.db` with `SQLITE_OPEN_READ_ONLY` + `PRAGMA query_only = ON` + `PRAGMA busy_timeout = 2000`. It NEVER writes to `state.db`.
3. **Online = canonical Python; Offline = WAL SQLite fallback**: when Python `:8788` is healthy, `/api/sessions`, `/api/rooms`, and `/api/threads/open` proxy to Python so live in-memory `running` flags, fences, and upstream transcript projections stay 100% canonical with zero schema drift. When `:8788` is unreachable (during the 49s restart), `hermes-edge` seamlessly falls back to read-only WAL SQLite (`X-Hermes-Edge-Fallback: sqlite-wal`) so Interfrange remains browsable instead of erroring out.
4. **Pure-Rust lossless WebP**: uses `image` + `image-webp` (100% pure Rust, zero `ffmpeg.exe` spawns, zero external C/vcpkg dependencies) with per-key async dedup and shared `~/.hermes-companion/media-cache/<hash>.lossless.webp`.
5. **Upload handoff contract**: `POST /api/uploads` writes `<temp>/hermes-companion-uploads/<uuid>` + `<uuid>.meta.json` off the Python GIL. Python's `UploadStore.take()` checks in-memory `_meta` first, then falls back to `<uuid>.meta.json`, keeping both direct and edge-proxied uploads compatible.
6. **Persistent SSE fanout**: `hermes-edge` keeps a single background subscriber attached to `http://127.0.0.1:8788/api/frange/events` (reconnecting automatically with backoff), broadcasts events to all connected clients via `tokio::sync::broadcast`, sends `: ping` every 20s, and emits a synthetic `machines` / `gateway.reconnected` change event whenever `:8788` transitions from down → up.

---

## 4. Phased Rollout

- **Phase 1 (this build)**: `apps/edge/` Rust crate (`hermes-edge.exe`), Python `UploadStore.take` `.meta.json` fallback, Windows Scheduled Task `Hermes_Edge` on `0.0.0.0:8787`, `config.yaml` `frange: { host: "127.0.0.1", port: 8788 }`.
- **Phase 2 (next, after Phase 1 is proven live)**: Native Rust Photon 2.0 Socket.IO + REST durable inbound queue inside `hermes-edge` so iMessages arriving during Python restarts or GIL stalls are ACKed immediately and replayed to Python once healthy.

---

## 5. Rollback Plan (30 seconds)

1. Stop Scheduled Task `Hermes_Edge`.
2. In `C:\Users\sifat\AppData\Local\hermes\config.yaml`, change `frange.host` back to `0.0.0.0` (or remove) and `frange.port` back to `8787`.
3. Restart Scheduled Task `Hermes_Gateway`.
