import { describe, it, expect, afterEach } from "vitest";
import { WebSocket } from "ws";
import type { ServerMessage } from "@collab/protocol";
import { createSyncServer, type SyncServer } from "./server.js";
import { signToken } from "./auth.js";

const SECRET = "unit-test-secret";

function open(url: string): Promise<WebSocket> {
  const ws = new WebSocket(url);
  return new Promise((resolve, reject) => {
    ws.once("open", () => resolve(ws));
    ws.once("error", reject);
  });
}

function nextMessage(ws: WebSocket): Promise<ServerMessage> {
  return new Promise((resolve, reject) => {
    ws.once("message", (raw) => resolve(JSON.parse(raw.toString()) as ServerMessage));
    ws.once("error", reject);
  });
}

describe("Authenticated sync server", () => {
  let server: SyncServer;

  afterEach(async () => {
    if (server) await server.close();
  });

  it("rejects a join with no token when auth is required", async () => {
    server = createSyncServer({ auth: { secret: SECRET, required: true } });
    const port = await server.listen(0);
    const ws = await open(`ws://localhost:${port}`);

    ws.send(JSON.stringify({ type: "hello", room: "r1" }));
    const msg = await nextMessage(ws);
    expect(msg.type).toBe("error");
    if (msg.type === "error") expect(msg.message).toMatch(/auth/i);
    ws.close();
  });

  it("lets a holder of a write token edit", async () => {
    server = createSyncServer({ auth: { secret: SECRET, required: true } });
    const port = await server.listen(0);
    const ws = await open(`ws://localhost:${port}`);

    const token = signToken(
      { sub: "u1", name: "Writer", rooms: { r1: "write" } },
      SECRET,
    );
    ws.send(JSON.stringify({ type: "hello", room: "r1", token }));

    const welcome = await nextMessage(ws);
    expect(welcome.type).toBe("welcome");
    if (welcome.type === "welcome") {
      expect(welcome.role).toBe("write");
      expect(welcome.peers).toHaveLength(0);
    }

    // Insert "hi" into the empty document.
    ws.send(JSON.stringify({ type: "op", revision: 0, operation: ["hi"] }));
    const ack = await nextMessage(ws);
    expect(ack.type).toBe("ack");
    expect(server.rooms.get("r1")!.doc.document).toBe("hi");
    ws.close();
  });

  it("gives a read token view-only access and blocks its edits", async () => {
    server = createSyncServer({ auth: { secret: SECRET, required: true } });
    const port = await server.listen(0);
    const ws = await open(`ws://localhost:${port}`);

    const token = signToken(
      { sub: "u2", name: "Reader", rooms: { docs: "read" } },
      SECRET,
    );
    ws.send(JSON.stringify({ type: "hello", room: "docs", token }));

    const welcome = await nextMessage(ws);
    expect(welcome.type).toBe("welcome");
    if (welcome.type === "welcome") expect(welcome.role).toBe("read");

    ws.send(JSON.stringify({ type: "op", revision: 0, operation: ["nope"] }));
    const rejected = await nextMessage(ws);
    expect(rejected.type).toBe("error");
    if (rejected.type === "error") expect(rejected.message).toMatch(/read-only/i);
    expect(server.rooms.get("docs")!.doc.document).toBe("");
    ws.close();
  });

  it("rejects access to a room the token does not grant", async () => {
    server = createSyncServer({ auth: { secret: SECRET, required: true } });
    const port = await server.listen(0);
    const ws = await open(`ws://localhost:${port}`);

    const token = signToken(
      { sub: "u3", name: "Nomad", rooms: { allowed: "write" } },
      SECRET,
    );
    ws.send(JSON.stringify({ type: "hello", room: "forbidden", token }));
    const msg = await nextMessage(ws);
    expect(msg.type).toBe("error");
    if (msg.type === "error") expect(msg.message).toMatch(/no access/i);
    ws.close();
  });
});
