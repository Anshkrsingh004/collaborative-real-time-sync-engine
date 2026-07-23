import fs from "node:fs";
import path from "node:path";
import { TextOperation, type Op } from "@collab/ot-core";

/** A room reloaded from storage: its starting text plus every applied op. */
export interface PersistedRoom {
  starter: string;
  ops: TextOperation[];
}

/**
 * DocumentStore — durable storage for rooms. The server writes an append-only
 * operation log per room; on startup a room is rebuilt by replaying its log.
 * Implementations must preserve operation order.
 */
export interface DocumentStore {
  /** Load a room, or null if it has never been persisted. */
  load(roomId: string): PersistedRoom | null;
  /** Record a brand-new room with its starting text. No-op if it exists. */
  create(roomId: string, starter: string): void;
  /** Append one applied operation at `revision` to the room's log. */
  appendOperation(roomId: string, revision: number, op: Op[]): void;
  /** Release any resources. */
  close(): void;
}

/** In-memory store: nothing is persisted. Useful for tests and ephemeral runs. */
export class MemoryStore implements DocumentStore {
  load(): PersistedRoom | null {
    return null;
  }
  create(): void {}
  appendOperation(): void {}
  close(): void {}
}

interface LogHeader {
  starter: string;
}
interface LogEntry {
  rev: number;
  op: Op[];
}

/**
 * FileStore — a durable, dependency-free store. Each room is one JSONL file:
 * the first line is the header (`{ starter }`), every subsequent line is one
 * applied operation (`{ rev, op }`). Appends are flushed synchronously so an
 * operation is durable the moment it is acknowledged.
 */
export class FileStore implements DocumentStore {
  constructor(private readonly dir: string) {
    fs.mkdirSync(dir, { recursive: true });
  }

  private fileFor(roomId: string): string {
    // base64url keeps arbitrary room names filesystem-safe and reversible.
    const safe = Buffer.from(roomId, "utf8").toString("base64url");
    return path.join(this.dir, `${safe}.jsonl`);
  }

  load(roomId: string): PersistedRoom | null {
    const file = this.fileFor(roomId);
    if (!fs.existsSync(file)) return null;

    const lines = fs
      .readFileSync(file, "utf8")
      .split("\n")
      .filter((l) => l.trim().length > 0);
    if (lines.length === 0) return null;

    const header = JSON.parse(lines[0]!) as LogHeader;
    const entries = lines.slice(1).map((l) => JSON.parse(l) as LogEntry);
    entries.sort((a, b) => a.rev - b.rev);

    return {
      starter: header.starter,
      ops: entries.map((e) => TextOperation.fromJSON(e.op)),
    };
  }

  create(roomId: string, starter: string): void {
    const file = this.fileFor(roomId);
    if (fs.existsSync(file)) return;
    const header: LogHeader = { starter };
    fs.writeFileSync(file, JSON.stringify(header) + "\n");
  }

  appendOperation(roomId: string, revision: number, op: Op[]): void {
    const entry: LogEntry = { rev: revision, op };
    fs.appendFileSync(this.fileFor(roomId), JSON.stringify(entry) + "\n");
  }

  close(): void {
    // Nothing buffered — every write is already flushed.
  }
}
