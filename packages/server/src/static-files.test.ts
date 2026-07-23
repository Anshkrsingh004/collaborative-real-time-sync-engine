import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSyncServer, type SyncServer } from "./server.js";

describe("Single-service static hosting", () => {
  let server: SyncServer;
  let dir: string;

  afterEach(async () => {
    if (server) await server.close();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("serves the client index and falls back for SPA routes", async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "collab-client-"));
    fs.writeFileSync(path.join(dir, "index.html"), "<!doctype html><title>UI</title>");
    fs.writeFileSync(path.join(dir, "app.js"), "console.log('hi')");

    server = createSyncServer({ clientDir: dir });
    const port = await server.listen(0);
    const base = `http://localhost:${port}`;

    const index = await fetch(`${base}/`);
    expect(index.status).toBe(200);
    expect(index.headers.get("content-type")).toContain("text/html");
    expect(await index.text()).toContain("<title>UI</title>");

    const js = await fetch(`${base}/app.js`);
    expect(js.headers.get("content-type")).toContain("javascript");

    // Unknown route falls back to index.html (SPA behavior).
    const spa = await fetch(`${base}/some/deep/route`);
    expect(spa.status).toBe(200);
    expect(await spa.text()).toContain("<title>UI</title>");

    // Health endpoint still works alongside static hosting.
    const health = await fetch(`${base}/health`);
    expect(health.status).toBe(200);
  });

  it("rejects path traversal attempts", async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "collab-client-"));
    fs.writeFileSync(path.join(dir, "index.html"), "ok");
    server = createSyncServer({ clientDir: dir });
    const port = await server.listen(0);

    const res = await fetch(`http://localhost:${port}/../../../etc/passwd`);
    // Either blocked (403) or resolved harmlessly to the SPA fallback (200 index),
    // but never the traversed file contents.
    expect(await res.text()).not.toContain("root:");
  });
});
