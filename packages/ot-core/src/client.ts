import { TextOperation } from "./text-operation.js";

/**
 * The environment a Client talks to: how to send an operation to the server
 * and how to apply an operation the server sent back to the local document.
 */
export interface ClientSink {
  /** Transmit `operation` to the server, tagged with the `revision` it targets. */
  sendOperation(revision: number, operation: TextOperation): void;
  /** Apply a server-originated `operation` to the local document / editor. */
  applyOperation(operation: TextOperation): void;
}

/**
 * Client — the client-side OT synchronization state machine.
 *
 * A collaborative client cannot block on the server for every keystroke, so it
 * applies local edits optimistically and keeps at most one operation "in
 * flight" to the server at a time, buffering anything typed while it waits.
 * There are exactly three states:
 *
 *   Synchronized       — no local edits are outstanding.
 *   AwaitingConfirm    — one operation was sent; waiting for the server's ack.
 *   AwaitingWithBuffer — one operation is in flight AND more was typed since.
 *
 * The algorithm is the classic ot.js client controller, reimplemented in
 * TypeScript. It guarantees the client converges with the server after every
 * exchange.
 */
export class Client {
  revision: number;
  private state: ClientState;

  constructor(
    revision: number,
    private readonly sink: ClientSink,
  ) {
    this.revision = revision;
    this.state = synchronized;
  }

  /** Human-readable current state name (for debugging / metrics). */
  get stateName(): "synchronized" | "awaitingConfirm" | "awaitingWithBuffer" {
    return this.state.name;
  }

  /** The user made a local edit. */
  applyClient(operation: TextOperation): void {
    this.state = this.state.applyClient(this, operation);
  }

  /** An operation arrived from the server. */
  applyServer(operation: TextOperation): void {
    this.revision++;
    this.state = this.state.applyServer(this, operation);
  }

  /** The server acknowledged our outstanding operation. */
  serverAck(): void {
    this.revision++;
    this.state = this.state.serverAck(this);
  }

  /** Internal: hand an operation to the transport. */
  sendOperation(revision: number, operation: TextOperation): void {
    this.sink.sendOperation(revision, operation);
  }

  /** Internal: apply a (transformed) server operation locally. */
  applyOperation(operation: TextOperation): void {
    this.sink.applyOperation(operation);
  }
}

interface ClientState {
  readonly name: "synchronized" | "awaitingConfirm" | "awaitingWithBuffer";
  applyClient(client: Client, operation: TextOperation): ClientState;
  applyServer(client: Client, operation: TextOperation): ClientState;
  serverAck(client: Client): ClientState;
}

/** No operations are in flight; the client is up to date with the server. */
const synchronized: ClientState = {
  name: "synchronized",
  applyClient(client, operation) {
    client.sendOperation(client.revision, operation);
    return new AwaitingConfirm(operation);
  },
  applyServer(client, operation) {
    client.applyOperation(operation);
    return synchronized;
  },
  serverAck() {
    throw new Error("serverAck in synchronized state: nothing was sent");
  },
};

/** One operation has been sent to the server; awaiting its acknowledgement. */
class AwaitingConfirm implements ClientState {
  readonly name = "awaitingConfirm" as const;
  constructor(private readonly outstanding: TextOperation) {}

  applyClient(_client: Client, operation: TextOperation): ClientState {
    return new AwaitingWithBuffer(this.outstanding, operation);
  }

  applyServer(client: Client, operation: TextOperation): ClientState {
    // The server op is concurrent with our outstanding op. Transform both so
    // the server op can be applied locally and the server can still ack ours.
    const [outstandingPrime, operationPrime] = TextOperation.transform(
      this.outstanding,
      operation,
    );
    client.applyOperation(operationPrime);
    return new AwaitingConfirm(outstandingPrime);
  }

  serverAck(): ClientState {
    return synchronized;
  }
}

/** One operation is in flight and further local edits are buffered behind it. */
class AwaitingWithBuffer implements ClientState {
  readonly name = "awaitingWithBuffer" as const;
  constructor(
    private readonly outstanding: TextOperation,
    private readonly buffer: TextOperation,
  ) {}

  applyClient(_client: Client, operation: TextOperation): ClientState {
    // Compose the new edit onto the buffer; still only one op in flight.
    return new AwaitingWithBuffer(this.outstanding, this.buffer.compose(operation));
  }

  applyServer(client: Client, operation: TextOperation): ClientState {
    const [outstandingPrime, operation1] = TextOperation.transform(
      this.outstanding,
      operation,
    );
    const [bufferPrime, operation2] = TextOperation.transform(this.buffer, operation1);
    client.applyOperation(operation2);
    return new AwaitingWithBuffer(outstandingPrime, bufferPrime);
  }

  serverAck(client: Client): ClientState {
    // Our outstanding op was accepted; now send the buffer.
    client.sendOperation(client.revision, this.buffer);
    return new AwaitingConfirm(this.buffer);
  }
}
