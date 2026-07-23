import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { Client, TextOperation } from "@collab/ot-core";
import type { ServerMessage } from "@collab/protocol";
import { createSyncServer, type SyncServer } from "./server.js";
import { FileStore } from "./store.js";

/** Minimal client harness driving one WebSocket with a Client state machine. */
class Harness {
  private readonly ws: WebSocket;
  client!: Client;
  doc = "";
  readonly ready: Promise<void>;

  constructor(url: string, room: string, name: string) {
    this.ws = new WebSocket(url);
    this.ready = new Promise<void>((resolve, reject) => {
      this.ws.on("error", reject);
      this.ws.on("open", () =>
        this.ws.send(JSON.stringify({ type: "hello", room, name })),
      );
      this.ws.on("message", (raw) => {
        const m = JSON.parse(raw.toString()) as ServerMessage;
        if (m.type === "welcome") {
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
        } else if (m.type === "ack") this.client.serverAck();
        else if (m.type === "op") this.client.applyServer(TextOperation.fromJSON(m.operation));
      });
    });
  }

  append(text: string): void {
    const op = new TextOperation().retain(this.doc.length).insert(text);
    this.doc = op.apply(this.doc);
    this.client.applyClient(op);
  }

  close(): void {
    this.ws.close();
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("Persistence across server restarts", () => {
  let dataDir: string;
  let server: SyncServer | null = null;

  afterEach(async () => {
    if (server) await server.close();
    server = null;
    if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it("reloads a room's document after the server restarts", async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "collab-persist-"));

    // --- First server instance: create content, then shut down. ---
    server = createSyncServer({ store: new FileStore(dataDir) });
    let port = await server.listen(0);
    let url = `ws://localhost:${port}`;

    const author = new Harness(url, "project-x", "Author");
    await author.ready;
    author.append("export const answer = 42;\n");
    author.append("// persisted across restarts\n");
    await wait(60);
    const before = author.doc;
    author.close();
    await server.close();
    server = null;

    expect(before).toContain("answer = 42");

    // --- Second server instance: same data dir, brand-new process state. ---
    server = createSyncServer({ store: new FileStore(dataDir) });
    port = await server.listen(0);
    url = `ws://localhost:${port}`;

    const reader = new Harness(url, "project-x", "Reader");
    await reader.ready;

    // The freshly started server rebuilt the document from the op log.
    expect(reader.doc).toBe(before);
    expect(server.rooms.get("project-x")!.doc.document).toBe(before);
    reader.close();
  });

  it("keeps separate rooms independent on disk", async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "collab-persist-"));
    server = createSyncServer({ store: new FileStore(dataDir) });
    const port = await server.listen(0);
    const url = `ws://localhost:${port}`;

    const a = new Harness(url, "alpha", "A");
    const b = new Harness(url, "beta", "B");
    await Promise.all([a.ready, b.ready]);
    a.append("alpha content");
    b.append("beta content");
    await wait(60);

    a.close();
    b.close();
    await server.close();

    const restarted = createSyncServer({ store: new FileStore(dataDir) });
    server = restarted;
    const port2 = await restarted.listen(0);
    const url2 = `ws://localhost:${port2}`;

    const a2 = new Harness(url2, "alpha", "A2");
    const b2 = new Harness(url2, "beta", "B2");
    await Promise.all([a2.ready, b2.ready]);

    expect(a2.doc).toBe("alpha content");
    expect(b2.doc).toBe("beta content");
    a2.close();
    b2.close();
  });
});
