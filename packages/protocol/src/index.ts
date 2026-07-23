/**
 * The wire protocol shared by the sync server and every client.
 *
 * Operations travel as their compact JSON array form (`Op[]` from
 * @collab/ot-core): positive number = retain, negative number = delete,
 * string = insert.
 */
import type { Op } from "@collab/ot-core";

/** A cursor / selection range, expressed as character offsets. */
export interface SelectionRange {
  anchor: number;
  head: number;
}

/** Public information about a connected peer. */
export interface PeerInfo {
  clientId: string;
  name: string;
  color: string;
  selection?: SelectionRange[];
}

// ---------------------------------------------------------------------------
// Client -> Server
// ---------------------------------------------------------------------------

/** Join a document room. Sent once, right after the socket opens. */
export interface HelloMessage {
  type: "hello";
  room: string;
  name?: string;
  /** Optional JWT for authenticated rooms (Phase 4). */
  token?: string;
}

/** Submit a local operation, tagged with the server revision it was based on. */
export interface ClientOpMessage {
  type: "op";
  revision: number;
  operation: Op[];
}

/** Broadcast this client's cursor / selection to peers. */
export interface SelectionMessage {
  type: "selection";
  ranges: SelectionRange[];
}

export type ClientMessage = HelloMessage | ClientOpMessage | SelectionMessage;

// ---------------------------------------------------------------------------
// Server -> Client
// ---------------------------------------------------------------------------

/** Sent in reply to `hello`: the current document state and who else is here. */
export interface WelcomeMessage {
  type: "welcome";
  clientId: string;
  color: string;
  revision: number;
  document: string;
  peers: PeerInfo[];
  /** This client's access level in the room. */
  role: "read" | "write";
}

/** Acknowledges that this client's outstanding operation was applied. */
export interface AckMessage {
  type: "ack";
  revision: number;
}

/** A peer's operation, already transformed onto the server's current state. */
export interface ServerOpMessage {
  type: "op";
  clientId: string;
  revision: number;
  operation: Op[];
}

/** A peer's cursor / selection changed. */
export interface PresenceMessage {
  type: "presence";
  clientId: string;
  ranges: SelectionRange[];
}

export interface PeerJoinedMessage {
  type: "peer_joined";
  peer: PeerInfo;
}

export interface PeerLeftMessage {
  type: "peer_left";
  clientId: string;
}

export interface ErrorMessage {
  type: "error";
  message: string;
}

export type ServerMessage =
  | WelcomeMessage
  | AckMessage
  | ServerOpMessage
  | PresenceMessage
  | PeerJoinedMessage
  | PeerLeftMessage
  | ErrorMessage;

/** Parse a raw socket payload into a ClientMessage, or throw on malformed input. */
export function parseClientMessage(raw: string): ClientMessage {
  const data = JSON.parse(raw) as unknown;
  if (typeof data !== "object" || data === null || !("type" in data)) {
    throw new Error("message is missing a type");
  }
  const type = (data as { type: unknown }).type;
  if (type !== "hello" && type !== "op" && type !== "selection") {
    throw new Error(`unknown client message type: ${String(type)}`);
  }
  return data as ClientMessage;
}
