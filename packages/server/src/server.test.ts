import { describe, it, expect, afterEach } from "vitest";
import { WebSocket } from "ws";
import { Client, TextOperation } from "@collab/ot-core";
import type { ServerMessage } from "@collab/protocol";
import { createSyncServer, type SyncServer } from "./server.js";

/** Drives one real WebSocket connection with a Client state machine. */
class Harness {
  private readonly ws: WebSocket;
  client!: Client;
  clientId = "";
  doc = "";
  readonly ready: Promise<void>;

  constructor(url: string, room: string, name: string) {
    this.ws = new WebSocket(url);
    this.ready = new Promise<void>((resolve, reject) => {
      this.ws.on("open", () => {
        this.ws.send(JSON.stringify({ type: "hello", room, name }));
      });
      this.ws.on("error", reject);
      this.ws.on("message", (raw) => {
        const m = JSON.parse(raw.toString()) as ServerMessage;
        switch (m.type) {
          case "welcome":
            this.clientId = m.clientId;
            this.doc = m.document;
            this.client = new Client(m.revision, {
              sendOperation: (revision, op) =>
                this.ws.send(
                  JSON.stringify({ type: "op", revision, operation: op.toJSON() }),
                ),
              applyOperation: (op) => {
                this.doc = op.apply(this.doc);
              },
            });
            resolve();
            break;
          case "ack":
            this.client.serverAck();
            break;
          case "op":
            this.client.applyServer(TextOperation.fromJSON(m.operation));
            break;
          // presence / peer events are irrelevant to convergence here.
        }
      });
    });
  }

  /** Insert `text` at the end of the local document. */
  append(text: string): void {
    const op = new TextOperation().retain(this.doc.length).insert(text);
    this.doc = op.apply(this.doc);
    this.client.applyClient(op);
  }

  /** Insert `text` at position `pos`. */
  insertAt(pos: number, text: string): void {
    const op = new TextOperation()
      .retain(pos)
      .insert(text)
      .retain(this.doc.length - pos);
    this.doc = op.apply(this.doc);
    this.client.applyClient(op);
  }

  close(): void {
    this.ws.close();
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitUntil(fn: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!fn()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting for condition");
    await wait(10);
  }
}

describe("Sync server over real WebSockets", () => {
  let server: SyncServer;

  afterEach(async () => {
    if (server) await server.close();
  });

  it("converges two clients editing the same room concurrently", async () => {
    server = createSyncServer();
    const port = await server.listen(0);
    const url = `ws://localhost:${port}`;

    const alice = new Harness(url, "demo", "Alice");
    const bob = new Harness(url, "demo", "Bob");
    await Promise.all([alice.ready, bob.ready]);

    // Concurrent edits from both clients, interleaved.
    alice.append("function ");
    bob.append("// header\n");
    await wait(30);
    alice.append("add(a, b) ");
    bob.insertAt(0, "'use strict'\n");
    await wait(30);
    alice.append("{ return a + b }");
    bob.append("const PI = 3.14");
    await wait(30);

    await waitUntil(
      () =>
        alice.client.stateName === "synchronized" &&
        bob.client.stateName === "synchronized" &&
        alice.doc === bob.doc,
    );

    const room = server.rooms.get("demo")!;
    expect(alice.doc).toBe(bob.doc);
    expect(alice.doc).toBe(room.doc.document);
    // Every character both clients typed survived, in some consistent order.
    for (const fragment of [
      "function ",
      "add(a, b) ",
      "{ return a + b }",
      "// header\n",
      "'use strict'\n",
      "const PI = 3.14",
    ]) {
      expect(alice.doc).toContain(fragment);
    }

    alice.close();
    bob.close();
  });

  it("serves a health endpoint", async () => {
    server = createSyncServer();
    const port = await server.listen(0);
    const res = await fetch(`http://localhost:${port}/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string };
    expect(body.status).toBe("ok");
  });
});
