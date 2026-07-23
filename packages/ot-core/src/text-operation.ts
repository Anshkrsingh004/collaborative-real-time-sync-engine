/**
 * TextOperation — an Operational Transformation engine for plain text.
 *
 * An operation is an ordered list of "components" that together describe a
 * transformation from one document string to another:
 *
 *   - retain(n): keep the next `n` characters unchanged   (stored as  +n)
 *   - insert(s): insert the string `s` at the cursor       (stored as  "s")
 *   - delete(n): delete the next `n` characters            (stored as  -n)
 *
 * Every operation has a `baseLength` (the length of the document it can be
 * applied to) and a `targetLength` (the length of the document it produces).
 *
 * The two theorems that make real-time collaboration correct:
 *
 *   compose:   apply(apply(doc, a), b)  ===  apply(doc, compose(a, b))
 *   TP1:       apply(apply(doc, a), b') ===  apply(apply(doc, b), a')
 *              where [a', b'] = transform(a, b)
 *
 * TP1 is the convergence guarantee: if two users edit the same document
 * concurrently, transforming each edit against the other lets both arrive at
 * the same final document regardless of arrival order.
 *
 * The algorithm follows the well-known model popularized by ot.js
 * (Tim Baumann, MIT). Reimplemented here in strict TypeScript.
 */

/** A single component of an operation. */
export type Op = number | string;

/** True for a retain component (a positive integer). */
function isRetain(op: Op | undefined): op is number {
  return typeof op === "number" && op > 0;
}

/** True for a delete component (a negative integer). */
function isDelete(op: Op | undefined): op is number {
  return typeof op === "number" && op < 0;
}

/** True for an insert component (a string). */
function isInsert(op: Op | undefined): op is string {
  return typeof op === "string";
}

export class TextOperation {
  /** The ordered components of this operation. */
  readonly ops: Op[] = [];

  /** Length of the document this operation expects as input. */
  baseLength = 0;

  /** Length of the document this operation produces as output. */
  targetLength = 0;

  /** Skip over `n` characters, keeping them unchanged. */
  retain(n: number): this {
    if (n === 0) return this;
    if (n < 0) throw new Error("retain expects a non-negative integer");
    this.baseLength += n;
    this.targetLength += n;
    const last = this.ops[this.ops.length - 1];
    if (isRetain(last)) {
      // Merge with the previous retain.
      this.ops[this.ops.length - 1] = last + n;
    } else {
      this.ops.push(n);
    }
    return this;
  }

  /** Insert the string `s` at the current position. */
  insert(s: string): this {
    if (s === "") return this;
    this.targetLength += s.length;
    const ops = this.ops;
    const last = ops[ops.length - 1];
    if (isInsert(last)) {
      // Merge consecutive inserts.
      ops[ops.length - 1] = last + s;
    } else if (isDelete(last)) {
      // Keep inserts before deletes to make operations canonical, so that
      // (delete, insert) and (insert, delete) never both appear.
      const beforeLast = ops[ops.length - 2];
      if (isInsert(beforeLast)) {
        ops[ops.length - 2] = beforeLast + s;
      } else {
        ops[ops.length - 1] = s;
        ops.push(last);
      }
    } else {
      ops.push(s);
    }
    return this;
  }

  /** Delete `n` characters (accepts the count, or the string being deleted). */
  delete(n: number | string): this {
    const count = typeof n === "string" ? n.length : n;
    if (count === 0) return this;
    if (count < 0) throw new Error("delete expects a non-negative integer");
    this.baseLength += count;
    const last = this.ops[this.ops.length - 1];
    if (isDelete(last)) {
      this.ops[this.ops.length - 1] = last - count;
    } else {
      this.ops.push(-count);
    }
    return this;
  }

  /** True if this operation leaves every document unchanged. */
  isNoop(): boolean {
    return this.ops.length === 0 || (this.ops.length === 1 && isRetain(this.ops[0]));
  }

  /** Apply this operation to a document string, returning the new document. */
  apply(doc: string): string {
    if (doc.length !== this.baseLength) {
      throw new Error(
        `operation baseLength (${this.baseLength}) does not match document length (${doc.length})`,
      );
    }
    const parts: string[] = [];
    let cursor = 0;
    for (const op of this.ops) {
      if (isRetain(op)) {
        if (cursor + op > doc.length) {
          throw new Error("operation retains past the end of the document");
        }
        parts.push(doc.slice(cursor, cursor + op));
        cursor += op;
      } else if (isInsert(op)) {
        parts.push(op);
      } else {
        // delete
        cursor -= op; // op is negative
      }
    }
    if (cursor !== doc.length) {
      throw new Error("operation did not consume the whole document");
    }
    return parts.join("");
  }

  /**
   * Produce the inverse of this operation relative to `doc` (the document it
   * was applied to). `apply(apply(doc, op), op.invert(doc)) === doc`.
   * Useful for undo and for op-log rewinding.
   */
  invert(doc: string): TextOperation {
    const inverse = new TextOperation();
    let cursor = 0;
    for (const op of this.ops) {
      if (isRetain(op)) {
        inverse.retain(op);
        cursor += op;
      } else if (isInsert(op)) {
        inverse.delete(op.length);
      } else {
        // delete -> re-insert the removed text
        inverse.insert(doc.slice(cursor, cursor - op));
        cursor -= op;
      }
    }
    return inverse;
  }

  /**
   * Compose this operation with a subsequent operation `second`, producing a
   * single operation with the same effect as applying both in sequence.
   */
  compose(second: TextOperation): TextOperation {
    if (this.targetLength !== second.baseLength) {
      throw new Error(
        "the base length of the second operation must equal the target length of the first",
      );
    }
    const result = new TextOperation();
    const a = this.ops;
    const b = second.ops;
    let i = 0;
    let j = 0;
    let opA: Op | undefined = a[i++];
    let opB: Op | undefined = b[j++];

    while (opA !== undefined || opB !== undefined) {
      if (isDelete(opA)) {
        result.delete(-opA);
        opA = a[i++];
        continue;
      }
      if (isInsert(opB)) {
        result.insert(opB);
        opB = b[j++];
        continue;
      }
      if (opA === undefined) {
        throw new Error("cannot compose: first operation is too short");
      }
      if (opB === undefined) {
        throw new Error("cannot compose: first operation is too long");
      }

      if (isRetain(opA) && isRetain(opB)) {
        if (opA > opB) {
          result.retain(opB);
          opA = opA - opB;
          opB = b[j++];
        } else if (opA === opB) {
          result.retain(opA);
          opA = a[i++];
          opB = b[j++];
        } else {
          result.retain(opA);
          opB = opB - opA;
          opA = a[i++];
        }
      } else if (isInsert(opA) && isDelete(opB)) {
        if (opA.length > -opB) {
          opA = opA.slice(-opB);
          opB = b[j++];
        } else if (opA.length === -opB) {
          opA = a[i++];
          opB = b[j++];
        } else {
          opB = opB + opA.length; // opB negative, shrink the delete
          opA = a[i++];
        }
      } else if (isInsert(opA) && isRetain(opB)) {
        if (opA.length > opB) {
          result.insert(opA.slice(0, opB));
          opA = opA.slice(opB);
          opB = b[j++];
        } else if (opA.length === opB) {
          result.insert(opA);
          opA = a[i++];
          opB = b[j++];
        } else {
          result.insert(opA);
          opB = opB - opA.length;
          opA = a[i++];
        }
      } else if (isRetain(opA) && isDelete(opB)) {
        if (opA > -opB) {
          result.delete(-opB);
          opA = opA + opB; // shrink the retain
          opB = b[j++];
        } else if (opA === -opB) {
          result.delete(-opB);
          opA = a[i++];
          opB = b[j++];
        } else {
          result.delete(opA);
          opB = opB + opA; // opB negative
          opA = a[i++];
        }
      } else {
        throw new Error(
          "compose reached an unreachable state — operations are malformed",
        );
      }
    }
    return result;
  }

  /**
   * Transform two concurrent operations `a` and `b`, both defined against the
   * same base document, into `[a', b']` such that:
   *
   *   compose(a, b')  ===  compose(b, a')
   *
   * i.e. applying a then b', or b then a', yields the same document. This is
   * the core of conflict-free concurrent editing.
   */
  static transform(
    a: TextOperation,
    b: TextOperation,
  ): [TextOperation, TextOperation] {
    if (a.baseLength !== b.baseLength) {
      throw new Error("transform expects operations over the same base document");
    }
    const aPrime = new TextOperation();
    const bPrime = new TextOperation();
    const opsA = a.ops;
    const opsB = b.ops;
    let i = 0;
    let j = 0;
    let opA: Op | undefined = opsA[i++];
    let opB: Op | undefined = opsB[j++];

    while (opA !== undefined || opB !== undefined) {
      // Inserts are handled first; a's insert wins ordering over b's insert
      // (a consistent tie-break both sides agree on keeps them convergent).
      if (isInsert(opA)) {
        aPrime.insert(opA);
        bPrime.retain(opA.length);
        opA = opsA[i++];
        continue;
      }
      if (isInsert(opB)) {
        aPrime.retain(opB.length);
        bPrime.insert(opB);
        opB = opsB[j++];
        continue;
      }
      if (opA === undefined) {
        throw new Error("cannot transform: first operation is too short");
      }
      if (opB === undefined) {
        throw new Error("cannot transform: first operation is too long");
      }

      if (isRetain(opA) && isRetain(opB)) {
        let minl: number;
        if (opA > opB) {
          minl = opB;
          opA = opA - opB;
          opB = opsB[j++];
        } else if (opA === opB) {
          minl = opB;
          opA = opsA[i++];
          opB = opsB[j++];
        } else {
          minl = opA;
          opB = opB - opA;
          opA = opsA[i++];
        }
        aPrime.retain(minl);
        bPrime.retain(minl);
      } else if (isDelete(opA) && isDelete(opB)) {
        // Both delete the same region — the deletion is not duplicated.
        if (-opA > -opB) {
          opA = opA - opB; // opA, opB negative -> shrinks opA toward 0
          opB = opsB[j++];
        } else if (opA === opB) {
          opA = opsA[i++];
          opB = opsB[j++];
        } else {
          opB = opB - opA;
          opA = opsA[i++];
        }
      } else if (isDelete(opA) && isRetain(opB)) {
        let minl: number;
        if (-opA > opB) {
          minl = opB;
          opA = opA + opB; // opA negative, opB positive -> toward 0
          opB = opsB[j++];
        } else if (-opA === opB) {
          minl = opB;
          opA = opsA[i++];
          opB = opsB[j++];
        } else {
          minl = -opA;
          opB = opB + opA;
          opA = opsA[i++];
        }
        aPrime.delete(minl);
      } else if (isRetain(opA) && isDelete(opB)) {
        let minl: number;
        if (opA > -opB) {
          minl = -opB;
          opA = opA + opB;
          opB = opsB[j++];
        } else if (opA === -opB) {
          minl = opA;
          opA = opsA[i++];
          opB = opsB[j++];
        } else {
          minl = opA;
          opB = opB + opA;
          opA = opsA[i++];
        }
        bPrime.delete(minl);
      } else {
        throw new Error(
          "transform reached an unreachable state — operations are malformed",
        );
      }
    }
    return [aPrime, bPrime];
  }

  /** Structural equality against another operation. */
  equals(other: TextOperation): boolean {
    if (this.baseLength !== other.baseLength) return false;
    if (this.targetLength !== other.targetLength) return false;
    if (this.ops.length !== other.ops.length) return false;
    return this.ops.every((op, idx) => op === other.ops[idx]);
  }

  /** Serialize to a plain JSON array (safe to send over the wire). */
  toJSON(): Op[] {
    return [...this.ops];
  }

  /** Rebuild an operation from its JSON array form. */
  static fromJSON(ops: readonly Op[]): TextOperation {
    const operation = new TextOperation();
    for (const op of ops) {
      if (typeof op === "number") {
        if (op > 0) operation.retain(op);
        else if (op < 0) operation.delete(-op);
        // op === 0 is a no-op component; skip it.
      } else if (typeof op === "string") {
        operation.insert(op);
      } else {
        throw new Error(`invalid operation component: ${JSON.stringify(op)}`);
      }
    }
    return operation;
  }

  toString(): string {
    return this.ops
      .map((op) => {
        if (isRetain(op)) return `retain(${op})`;
        if (isInsert(op)) return `insert(${JSON.stringify(op)})`;
        return `delete(${-op})`;
      })
      .join(", ");
  }
}
