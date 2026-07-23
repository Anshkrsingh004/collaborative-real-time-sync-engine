# Collaborative Real-Time Sync Engine

A real-time collaborative coding backend that synchronizes edits from multiple
developers with minimal conflicts, using **Operational Transformation (OT)** over
WebSockets for instant, scalable collaboration.

Built entirely on free and open-source software — no paid services required.

## Why this is interesting

When two people edit the same document at the same time, their edits can
conflict: "insert at position 5" means different things depending on what the
other person just did. This engine solves that with **Operational
Transformation** — every edit is *transformed* against the concurrent edits it
didn't see, so all clients provably converge on identical text regardless of
network timing.

The core correctness guarantee (the **TP1** convergence property) is verified by
randomized property tests running thousands of concurrent-edit scenarios.

## Architecture

The OT algorithm runs **identically on client and server** — clients apply edits
optimistically for instant feedback, the server is the authority, and both
transform operations the same way. That shared core lives in one package:

```
packages/
├── ot-core/     Pure, isomorphic OT engine (TextOperation, Client, ServerDocument)
├── protocol/    Shared WebSocket message contract
├── server/      WebSocket sync server: rooms, presence, OT authority
└── client/      Browser demo editor  (in progress)
```

### How a round-trip works

```
 Alice types 'x'                          Bob types 'y' at the same spot
        │                                          │
        │ optimistically applies locally           │ optimistically applies locally
        │ (Client: Synchronized → AwaitingConfirm) │
        ▼                                          ▼
   {op, revision} ──────────►  Server  ◄────────── {op, revision}
                                  │
                    ServerDocument.receiveOperation:
                    transform each op against the ops
                    the sender hadn't seen, apply, append
                                  │
        ┌─────────────────────────┴─────────────────────────┐
        ▼ ack                                          broadcast ▼
   Alice: serverAck()                             Bob: applyServer(op')
   both documents now identical ─────────────────────────────────►
```

## Status

| Phase | Deliverable | State |
|-------|-------------|-------|
| 1 | OT engine: `transform` / `compose` / `apply` / `invert` + property tests | ✅ Done |
| 2 | Protocol + WebSocket server: rooms, presence, live convergence | ✅ Done |
| 5 | Client demo: CodeMirror 6 editor with live multi-cursor | ✅ Done |
| 3 | Persistence: durable append-only op log, reload on restart | ✅ Done |
| 4 | Auth: HS256 JWT tokens, per-room read/write access control | ✅ Done |
| 6 | Deploy: single-service Docker image, Fly.io/Render config, scaling design | ✅ Done |

**All six phases are complete.** 30 automated tests pass. See
[DEPLOY.md](DEPLOY.md) for shipping it live on a free tier.

## Getting started

```bash
npm install            # install workspace deps
npm test               # run every package's tests
npm run build          # compile all packages

npm run dev:server     # start the sync server on ws://localhost:8080
npm run dev:client     # start the editor UI on http://localhost:5173
```

Open <http://localhost:5173> in two browser windows to collaborate. Add
`?room=myroom` to pick a room. Documents are persisted to `packages/server/data/`
(override with the `DATA_DIR` env var) and reloaded on restart.

Health check: `curl http://localhost:8080/health`

### Authentication (optional)

The server is open by default. Set `AUTH_SECRET` to require a signed token to
join any room:

```bash
AUTH_SECRET=super-secret npm run dev:server

# mint a token (write access to "demo", read-only to "docs"):
AUTH_SECRET=super-secret npm run mint --workspace @collab/server -- \
  --name "Ada" --rooms "demo:write,docs:read"

# the client passes it through the URL:
#   http://localhost:5173/?room=demo&token=<TOKEN>
```

Tokens are HS256 JWTs (implemented with Node's built-in crypto — no library).
Read-only clients receive updates and see cursors but cannot edit; the editor
enforces this automatically.

### Running the tests

```bash
npm run test:ot        # OT engine + end-to-end convergence simulation
npm test               # everything, including the live WebSocket server test
```

The suite includes:

- **2,000×** randomized TP1 convergence checks (`transform`)
- **2,000×** randomized compose + invert checks
- **500×** full two-client-through-a-server simulation with shuffled delivery
- A live server test that drives two real WebSocket clients to convergence

## Tech stack (all free)

| Concern | Choice |
|---------|--------|
| Language | TypeScript / Node.js 20+ |
| Transport | `ws` (WebSockets) |
| Sync algorithm | Hand-written OT (`@collab/ot-core`) |
| Tests | Vitest |
| Dev runner | tsx |
| Persistence *(planned)* | SQLite → Postgres |
| Scale *(planned)* | Redis pub/sub |
| Deploy *(planned)* | Fly.io / Render free tier |

## License

MIT
