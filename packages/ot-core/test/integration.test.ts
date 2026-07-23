import { describe, it, expect } from "vitest";
import { TextOperation } from "../src/text-operation.js";
import { ServerDocument } from "../src/server-document.js";
import { Client, type ClientSink } from "../src/client.js";

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A message the server sends down a client's single ordered connection. */
type ServerMessage = { kind: "ack" } | { kind: "op"; op: TextOperation };

/**
 * A test harness modelling one collaborating peer: a local document, a Client
 * state machine, an outbox of operations queued toward the server, and a single
 * ordered inbox of server messages (as a real WebSocket connection delivers).
 */
class Peer {
  doc: string;
  readonly client: Client;
  readonly toServer: Array<{ revision: number; op: TextOperation }> = [];
  readonly inbox: ServerMessage[] = [];

  constructor(revision: number, initial: string) {
    this.doc = initial;
    const sink: ClientSink = {
      sendOperation: (revision, op) => {
        this.toServer.push({ revision, op });
      },
      applyOperation: (op) => {
        this.doc = op.apply(this.doc);
      },
    };
    this.client = new Client(revision, sink);
  }

  /** The user of this peer makes a local edit. */
  edit(op: TextOperation): void {
    this.doc = op.apply(this.doc);
    this.client.applyClient(op);
  }

  /** Deliver the next server message from this peer's ordered inbox. */
  deliver(): boolean {
    const msg = this.inbox.shift();
    if (!msg) return false;
    if (msg.kind === "ack") this.client.serverAck();
    else this.client.applyServer(msg.op);
    return true;
  }
}

/** Make a random operation that inserts or deletes somewhere in `doc`. */
function randomEdit(rng: () => number, doc: string): TextOperation {
  const op = new TextOperation();
  const pos = Math.floor(rng() * (doc.length + 1));
  const rest = doc.length - pos;
  op.retain(pos);
  if (rest === 0 || rng() < 0.6) {
    const letters = "XYZ0123";
    op.insert(letters[Math.floor(rng() * letters.length)]!);
    op.retain(rest);
  } else {
    const del = 1 + Math.floor(rng() * rest);
    op.delete(del);
    op.retain(rest - del);
  }
  return op;
}

describe("End-to-end: two clients through a server converge", () => {
  const RUNS = 500;

  it(`converges under randomized message ordering over ${RUNS} runs`, () => {
    for (let run = 0; run < RUNS; run++) {
      const rng = mulberry32(0xbeef + run * 7919);
      const initial = "start";
      const server = new ServerDocument(initial);
      const alice = new Peer(0, initial);
      const bob = new Peer(0, initial);

      // Server processes one outbound op from `from`, acks it, broadcasts to `other`.
      const serverProcess = (from: Peer, other: Peer): boolean => {
        const next = from.toServer.shift();
        if (!next) return false;
        const applied = server.receiveOperation(next.revision, next.op);
        from.inbox.push({ kind: "ack" });
        other.inbox.push({ kind: "op", op: applied });
        return true;
      };

      const steps = 40 + Math.floor(rng() * 60);
      for (let s = 0; s < steps; s++) {
        const c = rng();
        if (c < 0.28) alice.edit(randomEdit(rng, alice.doc));
        else if (c < 0.56) bob.edit(randomEdit(rng, bob.doc));
        else if (c < 0.68) serverProcess(alice, bob);
        else if (c < 0.8) serverProcess(bob, alice);
        else if (c < 0.9) alice.deliver();
        else bob.deliver();
      }

      // Drain everything in a valid order until the system is fully settled.
      let progress = true;
      while (progress) {
        progress =
          serverProcess(alice, bob) ||
          serverProcess(bob, alice) ||
          alice.deliver() ||
          bob.deliver();
      }

      expect(alice.doc, `run ${run}: alice vs server`).toBe(server.document);
      expect(bob.doc, `run ${run}: bob vs server`).toBe(server.document);
      expect(alice.client.stateName).toBe("synchronized");
      expect(bob.client.stateName).toBe("synchronized");
    }
  });
});
