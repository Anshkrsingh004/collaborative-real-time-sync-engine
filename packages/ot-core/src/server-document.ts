import { TextOperation } from "./text-operation.js";

/**
 * ServerDocument — the authoritative server-side model of one document.
 *
 * The server keeps the canonical document text plus the full history of
 * operations that produced it. The length of that history is the document's
 * "revision" number. Clients send operations tagged with the revision they
 * were composed against; if the server has applied other operations since
 * then, it transforms the incoming operation against those concurrent
 * operations before applying it. This is what lets every client converge on
 * the same text regardless of network ordering.
 */
export class ServerDocument {
  /** The canonical text. */
  document: string;

  /** Every operation ever applied, in order. history.length === revision. */
  private readonly history: TextOperation[] = [];

  constructor(initial = "") {
    this.document = initial;
  }

  /**
   * Rebuild a document from its persisted starting text and ordered operation
   * log. Each operation is a canonical server operation, so it is replayed
   * directly (no transformation) to reproduce both the text and the history.
   */
  static hydrate(starter: string, ops: TextOperation[]): ServerDocument {
    const doc = new ServerDocument(starter);
    for (const op of ops) {
      doc.document = op.apply(doc.document);
      doc.history.push(op);
    }
    return doc;
  }

  /** The current revision (number of operations applied so far). */
  get revision(): number {
    return this.history.length;
  }

  /**
   * Receive an operation from a client that was composed against revision
   * `revision`. Returns the operation as it was actually applied to the
   * canonical document (transformed against any concurrent operations). That
   * transformed operation is what should be broadcast to the other clients.
   */
  receiveOperation(revision: number, operation: TextOperation): TextOperation {
    if (revision < 0 || revision > this.history.length) {
      throw new Error(
        `invalid revision ${revision} (server is at ${this.history.length})`,
      );
    }

    // Transform the incoming operation against every operation the client had
    // not yet seen when it composed this one.
    let transformed = operation;
    for (let i = revision; i < this.history.length; i++) {
      const concurrent = this.history[i]!;
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const [prime] = TextOperation.transform(transformed, concurrent);
      transformed = prime;
    }

    this.document = transformed.apply(this.document);
    this.history.push(transformed);
    return transformed;
  }

  /** Operations from `revision` onward — used to catch a client up on reconnect. */
  operationsSince(revision: number): TextOperation[] {
    if (revision < 0 || revision > this.history.length) {
      throw new Error(`invalid revision ${revision}`);
    }
    return this.history.slice(revision);
  }
}
