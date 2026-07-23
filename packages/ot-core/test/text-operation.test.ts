import { describe, it, expect } from "vitest";
import { TextOperation } from "../src/text-operation.js";

// ---------------------------------------------------------------------------
// Deterministic random generator so failures are reproducible.
// ---------------------------------------------------------------------------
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

const randomString = (rng: () => number, len: number): string => {
  const alphabet = "abcdefghijklmnopqrstuvwxyz \n";
  let out = "";
  for (let i = 0; i < len; i++) {
    out += alphabet[Math.floor(rng() * alphabet.length)];
  }
  return out;
};

/** Build a random valid operation over a document of the given length. */
function randomOperation(rng: () => number, doc: string): TextOperation {
  const op = new TextOperation();
  let remaining = doc.length;
  while (remaining > 0 || rng() < 0.1) {
    const choice = rng();
    if (remaining === 0) {
      // Only inserts are legal once the document is consumed.
      op.insert(randomString(rng, 1 + Math.floor(rng() * 5)));
      if (rng() < 0.6) break;
      continue;
    }
    if (choice < 0.4) {
      const n = 1 + Math.floor(rng() * remaining);
      op.retain(n);
      remaining -= n;
    } else if (choice < 0.7) {
      op.insert(randomString(rng, 1 + Math.floor(rng() * 5)));
    } else {
      const n = 1 + Math.floor(rng() * remaining);
      op.delete(n);
      remaining -= n;
    }
  }
  return op;
}

describe("TextOperation — basics", () => {
  it("applies a simple insert", () => {
    const op = new TextOperation().retain(5).insert(" world").retain(1);
    expect(op.apply("hello!")).toBe("hello world!");
  });

  it("applies a delete", () => {
    const op = new TextOperation().retain(6).delete(5); // "hello world" -> "hello "
    expect(op.apply("hello world")).toBe("hello ");
  });

  it("tracks base and target length", () => {
    const op = new TextOperation().retain(3).insert("XY").delete(2);
    expect(op.baseLength).toBe(5);
    expect(op.targetLength).toBe(5); // 3 retained + 2 inserted
  });

  it("rejects a mismatched document length", () => {
    const op = new TextOperation().retain(3);
    expect(() => op.apply("hi")).toThrow();
  });

  it("merges consecutive components", () => {
    const op = new TextOperation().retain(2).retain(3).insert("a").insert("b");
    expect(op.ops).toEqual([5, "ab"]);
  });

  it("keeps inserts before deletes (canonical form)", () => {
    const op = new TextOperation().delete(2).insert("x");
    expect(op.ops).toEqual(["x", -2]);
  });

  it("round-trips through JSON", () => {
    const op = new TextOperation().retain(2).insert("hi").delete(3);
    const clone = TextOperation.fromJSON(op.toJSON());
    expect(clone.equals(op)).toBe(true);
  });
});

describe("TextOperation — invert", () => {
  it("undoes an operation", () => {
    const doc = "the quick brown fox";
    const op = new TextOperation().retain(4).delete(6).insert("slow").retain(9);
    const applied = op.apply(doc);
    const inverse = op.invert(doc);
    expect(inverse.apply(applied)).toBe(doc);
  });
});

describe("TextOperation — compose", () => {
  it("composes two sequential operations", () => {
    const doc = "abc";
    const a = new TextOperation().retain(3).insert("d"); // "abcd"
    const b = new TextOperation().insert("X").retain(4); // "Xabcd"
    const composed = a.compose(b);
    expect(composed.apply(doc)).toBe(b.apply(a.apply(doc)));
    expect(composed.apply(doc)).toBe("Xabcd");
  });
});

describe("TextOperation — transform (TP1 convergence)", () => {
  it("converges on a hand-written concurrent edit", () => {
    const doc = "hello";
    // Alice inserts " there" after "hello".
    const a = new TextOperation().retain(5).insert(" there");
    // Bob capitalises by deleting "h" and inserting "H".
    const b = new TextOperation().delete(1).insert("H").retain(4);
    const [aPrime, bPrime] = TextOperation.transform(a, b);
    const viaA = bPrime.apply(a.apply(doc));
    const viaB = aPrime.apply(b.apply(doc));
    expect(viaA).toBe(viaB);
    expect(viaA).toBe("Hello there");
  });
});

describe("TextOperation — randomized property tests", () => {
  const ITERATIONS = 2000;

  it(`compose theorem holds over ${ITERATIONS} random cases`, () => {
    const rng = mulberry32(0xc0ffee);
    for (let n = 0; n < ITERATIONS; n++) {
      const doc = randomString(rng, Math.floor(rng() * 40));
      const a = randomOperation(rng, doc);
      const afterA = a.apply(doc);
      const b = randomOperation(rng, afterA);
      const composed = a.compose(b);
      expect(composed.apply(doc)).toBe(b.apply(afterA));
    }
  });

  it(`TP1 convergence holds over ${ITERATIONS} random cases`, () => {
    const rng = mulberry32(0x1234abcd);
    for (let n = 0; n < ITERATIONS; n++) {
      const doc = randomString(rng, Math.floor(rng() * 40));
      const a = randomOperation(rng, doc);
      const b = randomOperation(rng, doc);
      const [aPrime, bPrime] = TextOperation.transform(a, b);
      const viaA = bPrime.apply(a.apply(doc));
      const viaB = aPrime.apply(b.apply(doc));
      expect(viaA).toBe(viaB);
    }
  });

  it(`invert theorem holds over ${ITERATIONS} random cases`, () => {
    const rng = mulberry32(0x55aa55aa);
    for (let n = 0; n < ITERATIONS; n++) {
      const doc = randomString(rng, Math.floor(rng() * 40));
      const a = randomOperation(rng, doc);
      const applied = a.apply(doc);
      expect(a.invert(doc).apply(applied)).toBe(doc);
    }
  });
});
