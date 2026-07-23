import { EditorView, type ViewUpdate } from "@codemirror/view";
import { Annotation, ChangeSet, Text, type ChangeSpec } from "@codemirror/state";
import { Client, TextOperation } from "@collab/ot-core";
import type { ServerMessage } from "@collab/protocol";
import { setRemotePeers, type RemotePeer } from "./remote-cursors.js";

/** Marks transactions that came from the network, so we don't echo them back. */
const remoteAnnotation = Annotation.define<boolean>();

/** Convert a CodeMirror change (over `oldDoc`) into a TextOperation. */
export function changeSetToOp(oldDoc: Text, changes: ChangeSet): TextOperation {
  const op = new TextOperation();
  let pos = 0;
  changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    if (fromA > pos) op.retain(fromA - pos);
    if (toA > fromA) op.delete(toA - fromA);
    const text = inserted.toString();
    if (text.length > 0) op.insert(text);
    pos = toA;
  });
  if (oldDoc.length > pos) op.retain(oldDoc.length - pos);
  return op;
}

/** Convert a TextOperation into CodeMirror changes over the current document. */
export function opToChangeSpec(op: TextOperation): ChangeSpec {
  const changes: { from: number; to?: number; insert?: string }[] = [];
  let pos = 0;
  for (const component of op.ops) {
    if (typeof component === "number") {
      if (component > 0) {
        pos += component; // retain
      } else {
        changes.push({ from: pos, to: pos - component }); // delete
        pos -= component;
      }
    } else {
      changes.push({ from: pos, to: pos, insert: component }); // insert
    }
  }
  return changes;
}

export type ConnectionStatus = "connecting" | "connected" | "disconnected";

export interface CollabCallbacks {
  onStatus(status: ConnectionStatus): void;
  onWelcome(info: {
    clientId: string;
    color: string;
    revision: number;
    role: "read" | "write";
  }): void;
  onPeers(others: RemotePeer[]): void;
  onSync(state: string, revision: number): void;
}

export interface CollabOptions {
  url: string;
  room: string;
  name: string;
  /** Optional access token for authenticated servers. */
  token?: string;
  callbacks: CollabCallbacks;
}

/**
 * CollabConnection binds one CodeMirror editor to the sync server: it turns
 * local edits into operations for the OT Client state machine, applies remote
 * operations back into the editor, and relays cursor presence both ways.
 */
export class CollabConnection {
  private ws: WebSocket | null = null;
  private view: EditorView | null = null;
  private client: Client | null = null;
  private clientId = "";
  private readonly peers = new Map<string, RemotePeer>();
  private reconnectDelay = 500;
  private selectionTimer: number | null = null;

  constructor(private readonly opts: CollabOptions) {}

  /** Attach the editor view. Call before `start()`. */
  setView(view: EditorView): void {
    this.view = view;
  }

  /** Open the connection and join the room. */
  start(): void {
    this.opts.callbacks.onStatus("connecting");
    const ws = new WebSocket(this.opts.url);
    this.ws = ws;

    ws.onopen = () => {
      this.send({
        type: "hello",
        room: this.opts.room,
        name: this.opts.name,
        token: this.opts.token,
      });
    };
    ws.onmessage = (ev) => {
      this.handleMessage(JSON.parse(ev.data as string) as ServerMessage);
    };
    ws.onclose = () => {
      this.opts.callbacks.onStatus("disconnected");
      this.client = null;
      this.scheduleReconnect();
    };
    ws.onerror = () => ws.close();
  }

  private scheduleReconnect(): void {
    const delay = Math.min(this.reconnectDelay, 8000);
    this.reconnectDelay = delay * 2;
    setTimeout(() => this.start(), delay);
  }

  /** Wired into the editor via updateListener. */
  handleUpdate(update: ViewUpdate): void {
    for (const tr of update.transactions) {
      if (tr.docChanged && !tr.annotation(remoteAnnotation)) {
        const op = changeSetToOp(tr.startState.doc, tr.changes);
        this.client?.applyClient(op);
        if (this.client) {
          this.opts.callbacks.onSync(this.client.stateName, this.client.revision);
        }
      }
    }
    if (update.selectionSet || update.docChanged) {
      this.scheduleSelection();
    }
  }

  private handleMessage(message: ServerMessage): void {
    const cb = this.opts.callbacks;
    switch (message.type) {
      case "welcome": {
        this.clientId = message.clientId;
        this.reconnectDelay = 500;
        this.client = new Client(message.revision, {
          sendOperation: (revision, op) =>
            this.send({ type: "op", revision, operation: op.toJSON() }),
          applyOperation: (op) => this.applyRemoteOp(op),
        });
        this.replaceDocument(message.document);
        this.peers.clear();
        for (const p of message.peers) {
          this.peers.set(p.clientId, {
            clientId: p.clientId,
            name: p.name,
            color: p.color,
            ranges: p.selection ?? [],
          });
        }
        cb.onWelcome({
          clientId: message.clientId,
          color: message.color,
          revision: message.revision,
          role: message.role,
        });
        cb.onStatus("connected");
        cb.onPeers(this.otherPeers());
        cb.onSync(this.client.stateName, this.client.revision);
        this.pushRemoteCursors();
        break;
      }
      case "ack":
        this.client?.serverAck();
        if (this.client) cb.onSync(this.client.stateName, this.client.revision);
        break;
      case "op":
        this.client?.applyServer(TextOperation.fromJSON(message.operation));
        if (this.client) cb.onSync(this.client.stateName, this.client.revision);
        break;
      case "presence": {
        const peer = this.peers.get(message.clientId);
        if (peer) {
          peer.ranges = message.ranges;
          this.pushRemoteCursors();
        }
        break;
      }
      case "peer_joined":
        this.peers.set(message.peer.clientId, {
          clientId: message.peer.clientId,
          name: message.peer.name,
          color: message.peer.color,
          ranges: message.peer.selection ?? [],
        });
        cb.onPeers(this.otherPeers());
        this.pushRemoteCursors();
        break;
      case "peer_left":
        this.peers.delete(message.clientId);
        cb.onPeers(this.otherPeers());
        this.pushRemoteCursors();
        break;
      case "error":
        console.error("[collab] server error:", message.message);
        break;
    }
  }

  private otherPeers(): RemotePeer[] {
    return [...this.peers.values()].filter((p) => p.clientId !== this.clientId);
  }

  private replaceDocument(text: string): void {
    if (!this.view) return;
    this.view.dispatch({
      changes: { from: 0, to: this.view.state.doc.length, insert: text },
      annotations: remoteAnnotation.of(true),
    });
  }

  private applyRemoteOp(op: TextOperation): void {
    if (!this.view) return;
    this.view.dispatch({
      changes: opToChangeSpec(op),
      annotations: remoteAnnotation.of(true),
    });
  }

  private pushRemoteCursors(): void {
    if (!this.view) return;
    this.view.dispatch({ effects: setRemotePeers.of(this.otherPeers()) });
  }

  /** Coalesce rapid selection changes into one presence message per frame. */
  private scheduleSelection(): void {
    if (this.selectionTimer !== null) return;
    this.selectionTimer = window.setTimeout(() => {
      this.selectionTimer = null;
      if (!this.view) return;
      const ranges = this.view.state.selection.ranges.map((r) => ({
        anchor: r.anchor,
        head: r.head,
      }));
      this.send({ type: "selection", ranges });
    }, 40);
  }

  private send(message: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
    }
  }
}
