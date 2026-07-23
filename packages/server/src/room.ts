import { ServerDocument, TextOperation, type Op } from "@collab/ot-core";
import type {
  PeerInfo,
  SelectionRange,
  ServerMessage,
} from "@collab/protocol";
import type { DocumentStore } from "./store.js";

/** One connected client within a room. */
export interface Connection {
  readonly id: string;
  name: string;
  readonly color: string;
  /** Access level: "write" may edit, "read" is view-only. */
  readonly role: "read" | "write";
  selection: SelectionRange[];
  /** Send a server message down this client's socket. */
  send(message: ServerMessage): void;
}

const PALETTE = [
  "#ef4444", "#f97316", "#eab308", "#22c55e",
  "#06b6d4", "#3b82f6", "#8b5cf6", "#ec4899",
];

/**
 * Room — the authoritative hub for one document. It owns a ServerDocument and
 * the set of connected clients, applies incoming operations through OT, and
 * fans out acks, transformed operations, and presence to the right peers.
 */
export class Room {
  private readonly connections = new Map<string, Connection>();
  private colorCursor = 0;

  constructor(
    readonly id: string,
    readonly doc: ServerDocument,
    private readonly store: DocumentStore,
  ) {}

  get size(): number {
    return this.connections.size;
  }

  /** Allocate the next color for a joining client. */
  nextColor(): string {
    const color = PALETTE[this.colorCursor % PALETTE.length]!;
    this.colorCursor++;
    return color;
  }

  /** Register a connection and announce it to existing peers. */
  join(conn: Connection): void {
    // Tell existing peers someone joined.
    this.broadcast(
      { type: "peer_joined", peer: this.peerInfo(conn) },
      conn.id,
    );
    this.connections.set(conn.id, conn);
  }

  /** Remove a connection and announce the departure. */
  leave(conn: Connection): void {
    if (!this.connections.delete(conn.id)) return;
    this.broadcast({ type: "peer_left", clientId: conn.id }, conn.id);
  }

  /** Snapshot of every currently connected peer. */
  peers(): PeerInfo[] {
    return [...this.connections.values()].map((c) => this.peerInfo(c));
  }

  private peerInfo(conn: Connection): PeerInfo {
    return {
      clientId: conn.id,
      name: conn.name,
      color: conn.color,
      selection: conn.selection,
    };
  }

  /**
   * Apply an operation received from `conn` (composed against `revision`),
   * ack the sender, and broadcast the transformed operation to everyone else.
   */
  receiveOperation(conn: Connection, revision: number, operation: Op[]): void {
    if (conn.role !== "write") {
      conn.send({ type: "error", message: "read-only: you cannot edit this room" });
      return;
    }
    const incoming = TextOperation.fromJSON(operation);
    const applied = this.doc.receiveOperation(revision, incoming);
    const newRevision = this.doc.revision;

    // Persist before acknowledging: the op is durable once the client is told.
    this.store.appendOperation(this.id, newRevision, applied.toJSON());

    conn.send({ type: "ack", revision: newRevision });
    this.broadcast(
      {
        type: "op",
        clientId: conn.id,
        revision: newRevision,
        operation: applied.toJSON(),
      },
      conn.id,
    );
  }

  /** Update a client's selection and relay it to peers as presence. */
  updateSelection(conn: Connection, ranges: SelectionRange[]): void {
    conn.selection = ranges;
    this.broadcast(
      { type: "presence", clientId: conn.id, ranges },
      conn.id,
    );
  }

  /** Send a message to every connection except `exceptId` (if given). */
  private broadcast(message: ServerMessage, exceptId?: string): void {
    for (const [id, conn] of this.connections) {
      if (id === exceptId) continue;
      conn.send(message);
    }
  }
}
