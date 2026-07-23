import path from "node:path";
import { createSyncServer } from "./server.js";
import { FileStore } from "./store.js";

const PORT = Number(process.env.PORT ?? 8080);
const DATA_DIR = process.env.DATA_DIR ?? path.resolve(process.cwd(), "data");
const AUTH_SECRET = process.env.AUTH_SECRET;
const CLIENT_DIR = process.env.CLIENT_DIR; // built client to serve (single-service deploy)

const server = createSyncServer({
  starterText: "// Start collaborating — open this room in another window.\n",
  store: new FileStore(DATA_DIR),
  auth: AUTH_SECRET ? { secret: AUTH_SECRET, required: true } : undefined,
  clientDir: CLIENT_DIR,
});

server.listen(PORT).then((port) => {
  console.log(`[collab] sync server listening on ws://localhost:${port}`);
  console.log(`[collab] health check at http://localhost:${port}/health`);
  console.log(`[collab] persisting rooms to ${DATA_DIR}`);
  console.log(
    AUTH_SECRET
      ? "[collab] auth: ENABLED (valid token required to join)"
      : "[collab] auth: open (set AUTH_SECRET to require tokens)",
  );
  if (CLIENT_DIR) console.log(`[collab] serving client UI from ${CLIENT_DIR}`);
});

const shutdown = () => {
  console.log("\n[collab] shutting down…");
  server.close().then(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
