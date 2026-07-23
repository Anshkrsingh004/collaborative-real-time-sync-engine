# Deploying the Collaborative Real-Time Sync Engine

Everything here fits within free tiers. One container serves **both** the
WebSocket API and the web UI, so a single free instance runs the whole product.

## Run the production image locally

```bash
docker build -t syncforge .
docker run --rm -p 8080:8080 -v collab_data:/data syncforge
# open http://localhost:8080
```

The server serves the built UI at `/`, the WebSocket on the same port, and
`/health` for health checks. Documents are written to the `/data` volume.

## Option A — Fly.io (recommended: durable, WebSocket-friendly, free budget)

Fly supports WebSockets and persistent volumes, so documents survive restarts.

```bash
# 1. Install flyctl and sign in (do this yourself in your terminal):
#    https://fly.io/docs/hextra/getting-started/  →  fly auth login

# 2. From the repo root — the included fly.toml is preconfigured:
fly launch --no-deploy --copy-config --name syncforge-collab

# 3. Create the durable volume for operation logs (once):
fly volumes create collab_data --size 1 --region iad

# 4. (Optional) require auth on the public instance:
fly secrets set AUTH_SECRET="$(openssl rand -hex 32)"

# 5. Ship it:
fly deploy
```

Your app is live at `https://syncforge-collab.fly.dev`. Open it in two windows
to collaborate. Because `force_https` is on, the client automatically uses `wss`.

## Option B — Render (quickest, but ephemeral on free)

Render's free web service filesystem resets on restart, so documents are not
durable there. Good for a quick public demo.

1. Push this repo to GitHub.
2. In Render: **New → Web Service → Build from a Dockerfile**, or use the
   included `render.yaml` Blueprint.
3. Deploy. Health check path is `/health`.

For durability on Render, attach a paid disk or point `DATA_DIR` at a database.

## Configuration reference

| Env var       | Purpose                                        | Default        |
|---------------|------------------------------------------------|----------------|
| `PORT`        | HTTP + WebSocket port                          | `8080`         |
| `DATA_DIR`    | Where operation logs are persisted             | `./data`       |
| `CLIENT_DIR`  | Built client to serve (single-service deploy)  | *(none)*       |
| `AUTH_SECRET` | If set, a valid token is required to join      | *(open)*       |

---

## Scaling to multiple instances (the honest version)

This engine is **authoritative per document**: one process owns a room's
`ServerDocument`, applies operations in a single order, and assigns revisions.
That single-writer property is what makes convergence provable. A single small
instance handles **many** rooms and a large number of connections comfortably,
because the work per keystroke is tiny.

To scale *horizontally* you cannot naively run two instances that both own the
same room — they would diverge (split brain). The correct patterns are:

1. **Room-sticky routing (simplest).** Put a proxy in front that hashes each
   room to exactly one instance (consistent hashing / sticky sessions). Every
   connection for a room lands on its owner. Instances are independent; add more
   to handle more rooms. This needs no shared state for correctness.

2. **Shared authoritative log.** Move the ordering point into a shared store
   (e.g. a Redis stream, or a Postgres table with an atomic revision counter).
   Any instance can accept an operation, but it must atomically claim the next
   revision from the shared log before broadcasting. Instances subscribe to the
   log (Redis pub/sub) to fan out operations to their local connections.

The code is already structured for this: persistence sits behind the
`DocumentStore` interface, so a `RedisStore` / `PostgresStore` can replace
`FileStore` without touching the OT core. Presence fan-out across instances
would similarly go through a pub/sub broker. Until you outgrow one instance,
you don't need any of it — and one instance is free.
