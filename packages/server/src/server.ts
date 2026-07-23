import http from "node:http";
import { randomUUID } from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";
import { ServerDocument } from "@collab/ot-core";
import { parseClientMessage } from "@collab/protocol";
import { Room, type Connection } from "./room.js";
import { MemoryStore, type DocumentStore } from "./store.js";
import { verifyToken, roleForRoom, type Role } from "./auth.js";
import { serveStatic } from "./static-files.js";

export interface AuthOptions {
  /** Shared secret used to verify HS256 access tokens. */
  secret: string;
  /** If true, a valid token is required to join any room. Default true. */
  required?: boolean;
}

export interface SyncServerOptions {
  /** Starter text for a room the first time it is created. */
  starterText?: string;
  /** Durable store for rooms. Defaults to an in-memory (non-persistent) store. */
  store?: DocumentStore;
  /** Enable token-based access control. Omit for an open server. */
  auth?: AuthOptions;
  /** Directory of built client files to serve over HTTP (single-service deploy). */
  clientDir?: string;
}

export interface SyncServer {
  readonly httpServer: http.Server;
  readonly wss: WebSocketServer;
  readonly rooms: Map<string, Room>;
  listen(port: number): Promise<number>;
  close(): Promise<void>;
}

/**
 * Build a collaborative sync server. Each WebSocket connection joins exactly
 * one room (a document). The server is authoritative: it applies every
 * operation through OT and fans out acks, transformed ops, and presence.
 */
export function createSyncServer(options: SyncServerOptions = {}): SyncServer {
  const rooms = new Map<string, Room>();
  const store = options.store ?? new MemoryStore();
  const starterText = options.starterText ?? "";

  const getRoom = (id: string): Room => {
    let room = rooms.get(id);
    if (!room) {
      const persisted = store.load(id);
      let doc: ServerDocument;
      if (persisted) {
        doc = ServerDocument.hydrate(persisted.starter, persisted.ops);
      } else {
        doc = new ServerDocument(starterText);
        store.create(id, starterText);
      }
      room = new Room(id, doc, store);
      rooms.set(id, room);
    }
    return room;
  };

  const httpServer = http.createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "ok", rooms: rooms.size }));
      return;
    }
    if (options.clientDir && req.method === "GET") {
      if (serveStatic(options.clientDir, req.url ?? "/", res)) return;
    }
    res.writeHead(404);
    res.end();
  });

  const wss = new WebSocketServer({ server: httpServer });

  wss.on("connection", (ws: WebSocket) => {
    let room: Room | null = null;
    let conn: Connection | null = null;

    const send = (data: unknown): void => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
    };

    ws.on("message", (raw) => {
      let message;
      try {
        message = parseClientMessage(raw.toString());
      } catch {
        send({ type: "error", message: "malformed message" });
        return;
      }

      switch (message.type) {
        case "hello": {
          if (conn) return; // already joined a room on this socket

          // Resolve identity and access role (open server => write for all).
          let role: Role = "write";
          let name = message.name?.trim() || "Anonymous";
          if (options.auth) {
            const required = options.auth.required ?? true;
            if (!message.token) {
              if (required) {
                send({ type: "error", message: "authentication required" });
                ws.close();
                return;
              }
            } else {
              try {
                const claims = verifyToken(message.token, options.auth.secret);
                const granted = roleForRoom(claims, message.room);
                if (!granted) {
                  send({ type: "error", message: "no access to this room" });
                  ws.close();
                  return;
                }
                role = granted;
                name = claims.name || name;
              } catch (err) {
                send({
                  type: "error",
                  message: err instanceof Error ? err.message : "invalid token",
                });
                ws.close();
                return;
              }
            }
          }

          room = getRoom(message.room);
          const id = randomUUID();
          const activeRoom = room;
          conn = {
            id,
            name,
            color: activeRoom.nextColor(),
            role,
            selection: [],
            send,
          };
          // Welcome first (peers list excludes self), then announce to others.
          send({
            type: "welcome",
            clientId: id,
            color: conn.color,
            revision: activeRoom.doc.revision,
            document: activeRoom.doc.document,
            peers: activeRoom.peers(),
            role,
          });
          activeRoom.join(conn);
          break;
        }
        case "op": {
          if (!room || !conn) return;
          try {
            room.receiveOperation(conn, message.revision, message.operation);
          } catch (err) {
            send({
              type: "error",
              message: err instanceof Error ? err.message : "operation rejected",
            });
          }
          break;
        }
        case "selection": {
          if (!room || !conn) return;
          room.updateSelection(conn, message.ranges);
          break;
        }
      }
    });

    ws.on("close", () => {
      if (room && conn) {
        room.leave(conn);
        // Empty rooms are kept in memory so the document survives brief
        // disconnects. Phase 3 replaces this with durable persistence.
      }
    });
  });

  return {
    httpServer,
    wss,
    rooms,
    listen: (port) =>
      new Promise((resolve) => {
        httpServer.listen(port, () => {
          const addr = httpServer.address();
          const actual = typeof addr === "object" && addr ? addr.port : port;
          resolve(actual);
        });
      }),
    close: () =>
      new Promise((resolve, reject) => {
        wss.close();
        store.close();
        httpServer.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
