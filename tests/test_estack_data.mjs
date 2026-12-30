/**
 * Unit and property-based tests for TI-68k EStack `.89l` (List), `.89m`
 * (Matrix), and `.89e` (Expr/Number) decoders, archive unpacking, and VM
 * memory archive loading.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fc from "fast-check";
import {
  LINK_TYPE,
  decodeEStackExpr,
  decodeEStackList,
  decodeEStackMatrix,
  unpackArchive,
} from "../src/files/index.js";
import { TAG } from "../src/files/tokens.js";
import { createMemory } from "../src/vm/memory.js";

/** @param {number[]} estackBytes @returns {Uint8Array} */
function wrapEStack(estackBytes) {
  const size = estackBytes.length;
  const out = new Uint8Array(2 + size);
  out[0] = (size >>> 8) & 0xff;
  out[1] = size & 0xff;
  out.set(estackBytes, 2);
  return out;
}

/** @param {bigint} value @returns {number[]} */
function encInt(value) {
  const negative = value < 0n;
  let mag = negative ? -value : value;
  const bytes = [];
  while (mag > 0n) {
    bytes.push(Number(mag & 0xffn));
    mag >>= 8n;
  }
  return [...bytes, bytes.length, negative ? TAG.NEGINT : TAG.POSINT];
}

/** @param {boolean} neg @param {number} exp @param {string} digits @returns {number[]} */
function encFloat(neg, exp, digits) {
  const padded = digits.padEnd(14, "0").slice(0, 14);
  const mantissa = [];
  for (let i = 0; i < 14; i += 2) {
    mantissa.push((Number(padded[i]) << 4) | Number(padded[i + 1]));
  }
  const biased = exp === -0x4000 ? 0 : (exp + 0x4000) & 0x7fff;
  const rawExp = biased | (neg ? 0x8000 : 0);
  return [(rawExp >>> 8) & 0xff, rawExp & 0xff, ...mantissa, TAG.FLOAT];
}

/** @param {string} text @returns {number[]} */
function encStr(text) {
  return [0x00, ...Array.from(text, (ch) => ch.charCodeAt(0)), 0x00, TAG.STR];
}

/** @param {number[][]} items @returns {number[]} */
function encList(items) {
  const out = [TAG.END];
  for (let i = items.length - 1; i >= 0; i -= 1) {
    out.push(...items[i]);
  }
  out.push(TAG.LIST);
  return out;
}

/** @param {Uint8Array} buf @param {number} off @param {number} len @param {string} str */
function writeAscii(buf, off, len, str) {
  for (let i = 0; i < len; i += 1) {
    buf[off + i] = i < str.length ? str.charCodeAt(i) & 0x7f : 0;
  }
}

/** @param {Uint8Array} buf @param {number} off @param {number} val */
function writeUint16LE(buf, off, val) {
  buf[off] = val & 0xff;
  buf[off + 1] = (val >>> 8) & 0xff;
}

/** @param {Uint8Array} buf @param {number} off @param {number} val */
function writeUint32LE(buf, off, val) {
  buf[off] = val & 0xff;
  buf[off + 1] = (val >>> 8) & 0xff;
  buf[off + 2] = (val >>> 16) & 0xff;
  buf[off + 3] = (val >>> 24) & 0xff;
}

/**
 * @param {Array<{ name: string, typeId: number, payload: Uint8Array }>} entries
 * @returns {Uint8Array}
 */
function buildLinkFile(entries) {
  const tableEnd = 60 + entries.length * 16;
  const dataRegionStart = tableEnd + 6;
  const dataBytesLength = entries.reduce(
    (sum, e) => sum + 4 + e.payload.length + 2,
    0,
  );
  const totalSize = dataRegionStart + dataBytesLength;
  const bytes = new Uint8Array(totalSize);

  writeAscii(bytes, 0, 8, "**TI89**");
  bytes[8] = 0x01;
  writeAscii(bytes, 10, 8, "main");
  writeAscii(bytes, 18, 40, "EStack data test");
  writeUint16LE(bytes, 58, entries.length);

  let dataCursor = dataRegionStart;
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const tableOffset = 60 + i * 16;
    writeUint32LE(bytes, tableOffset, dataCursor);
    writeAscii(bytes, tableOffset + 4, 8, entry.name);
    bytes[tableOffset + 12] = entry.typeId;
    bytes.set(entry.payload, dataCursor + 4);
    const checksumOffset = dataCursor + 4 + entry.payload.length;
    let checksum = 0;
    for (let j = dataCursor; j < checksumOffset; j += 1) {
      checksum = (checksum + bytes[j]) & 0xffff;
    }
    writeUint16LE(bytes, checksumOffset, checksum);
    dataCursor = checksumOffset + 2;
  }

  writeUint32LE(bytes, tableEnd, totalSize);
  bytes[tableEnd + 4] = 0xa5;
  bytes[tableEnd + 5] = 0x5a;
  return bytes;
}

describe("decodeEStackList", () => {
  it("decodes mixed numeric, string, boolean, constant, negated, and nested lists", () => {
    const payload = wrapEStack(
      encList([
        encInt(42n),
        encInt(-7n),
        encFloat(false, 0, "314"),
        encFloat(true, -2, "5"),
        encFloat(false, -0x4000, "0"),
        encStr("hi"),
        [0x2c], // true
        [0x2b], // false
        [0x24], // pi
        [0x25], // e
        [0x28], // +inf
        [0x27], // -inf
        [...encInt(5n), 0x7a], // unary -5
        encList([encInt(1n), encInt(2n)]),
      ]),
    );
    const res = decodeEStackList(payload);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.items.length, 14);
      assert.deepEqual(res.items[0], { kind: "num", value: 42 });
      assert.deepEqual(res.items[1], { kind: "num", value: -7 });
      assert.deepEqual(res.items[2], { kind: "num", value: 3.14 });
      assert.deepEqual(res.items[3], { kind: "num", value: -0.05 });
      assert.deepEqual(res.items[4], { kind: "num", value: 0 });
      assert.deepEqual(res.items[5], { kind: "str", value: "hi" });
      assert.deepEqual(res.items[6], { kind: "bool", value: true });
      assert.deepEqual(res.items[7], { kind: "bool", value: false });
      assert.deepEqual(res.items[8], { kind: "num", value: Math.PI });
      assert.deepEqual(res.items[9], { kind: "num", value: Math.E });
      assert.deepEqual(res.items[10], { kind: "num", value: Infinity });
      assert.deepEqual(res.items[11], { kind: "num", value: -Infinity });
      assert.deepEqual(res.items[12], { kind: "num", value: -5 });
      assert.deepEqual(res.items[13], {
        kind: "list",
        items: [
          { kind: "num", value: 1 },
          { kind: "num", value: 2 },
        ],
      });
    }
  });

  it("rejects malformed, truncated, oversized-depth, and unsupported list payloads", () => {
    assert.equal(decodeEStackList(/** @type {any} */ (null)).ok, false);
    assert.equal(decodeEStackList(new Uint8Array([0, 1, 0xd9])).ok, false);
    assert.equal(
      decodeEStackList(new Uint8Array([0, 10, 0xe5, 0xd9])).ok,
      false,
    );
    assert.equal(decodeEStackList(wrapEStack([0xe5, 0x1f])).ok, false);
    // Missing END sentinel
    assert.equal(
      decodeEStackList(wrapEStack([...encInt(1n), TAG.LIST])).ok,
      false,
    );
    // Trailing garbage before END
    assert.equal(
      decodeEStackList(wrapEStack([0x01, TAG.END, TAG.LIST])).ok,
      false,
    );
    // Unsupported element tag
    assert.equal(
      decodeEStackList(wrapEStack([TAG.END, 0xff, TAG.LIST])).ok,
      false,
    );
    // Truncated int / float / string / unary-neg
    assert.equal(
      decodeEStackList(wrapEStack([TAG.END, TAG.POSINT, TAG.LIST])).ok,
      false,
    );
    assert.equal(
      decodeEStackList(wrapEStack([TAG.END, 0x05, TAG.POSINT, TAG.LIST])).ok,
      false,
    );
    assert.equal(
      decodeEStackList(wrapEStack([TAG.END, 0x00, TAG.FLOAT, TAG.LIST])).ok,
      false,
    );
    assert.equal(
      decodeEStackList(wrapEStack([TAG.END, TAG.STR, TAG.LIST])).ok,
      false,
    );
    assert.equal(
      decodeEStackList(wrapEStack([TAG.END, 0x00, TAG.STR, TAG.LIST])).ok,
      false,
    );
    assert.equal(
      decodeEStackList(wrapEStack([TAG.END, ...encStr("x"), 0x7a, TAG.LIST]))
        .ok,
      false,
    );
    // Max depth exceeded
    let deep = [TAG.END, TAG.LIST];
    for (let i = 0; i < 135; i += 1) {
      deep = [TAG.END, ...deep, TAG.LIST];
    }
    assert.equal(decodeEStackList(wrapEStack(deep)).ok, false);
  });
});

describe("decodeEStackMatrix", () => {
  it("decodes rectangular numeric matrices and rejects ragged/empty/non-numeric ones", () => {
    const mat = wrapEStack(
      encList([
        encList([encInt(1n), encInt(2n), encInt(3n)]),
        encList([encInt(4n), encInt(5n), encInt(6n)]),
      ]),
    );
    const res = decodeEStackMatrix(mat);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.rows, 2);
      assert.equal(res.cols, 3);
      assert.deepEqual(res.data, [1, 2, 3, 4, 5, 6]);
    }

    // Empty outer list
    assert.equal(decodeEStackMatrix(wrapEStack(encList([]))).ok, false);
    // Non-list row
    assert.equal(
      decodeEStackMatrix(wrapEStack(encList([encInt(1n)]))).ok,
      false,
    );
    // Empty row
    assert.equal(
      decodeEStackMatrix(wrapEStack(encList([encList([])]))).ok,
      false,
    );
    // Ragged rows
    assert.equal(
      decodeEStackMatrix(
        wrapEStack(
          encList([encList([encInt(1n)]), encList([encInt(2n), encInt(3n)])]),
        ),
      ).ok,
      false,
    );
    // Non-numeric cell
    assert.equal(
      decodeEStackMatrix(wrapEStack(encList([encList([encStr("a")])]))).ok,
      false,
    );
    // Invalid outer payload
    assert.equal(decodeEStackMatrix(new Uint8Array([0, 1, 0])).ok, false);
  });
});

describe("decodeEStackExpr", () => {
  it("decodes numeric scalars and symbolic expressions, rejecting malformed payloads", () => {
    const numInt = decodeEStackExpr(wrapEStack(encInt(123n)));
    assert.deepEqual(numInt, { ok: true, kind: "num", value: 123 });

    const numFloat = decodeEStackExpr(wrapEStack(encFloat(false, 1, "25")));
    assert.deepEqual(numFloat, { ok: true, kind: "num", value: 25 });

    // x + 1 -> EStack: [x, 1, 0x8b] (0x8B pops right=1 first, left=x second -> x+1)
    const sym = decodeEStackExpr(wrapEStack([0x08, ...encInt(1n), 0x8b]));
    assert.deepEqual(sym, { ok: true, kind: "expr", source: "x+1" });

    // Invalid inputs
    assert.equal(decodeEStackExpr(/** @type {any} */ (null)).ok, false);
    assert.equal(decodeEStackExpr(new Uint8Array([0, 0])).ok, false);
    assert.equal(decodeEStackExpr(new Uint8Array([0, 5, 0x1f])).ok, false);
    // Unknown tag falls back to error
    assert.equal(decodeEStackExpr(wrapEStack([0xff])).ok, false);
    // Leftover bytes
    assert.equal(decodeEStackExpr(wrapEStack([0x08, ...encInt(1n)])).ok, false);
    // Empty text (NOTHING_TAG 0x1E)
    assert.equal(decodeEStackExpr(wrapEStack([0x1e])).ok, false);
    // Truncated single-byte primitives (cur.idx < BODY_START)
    assert.equal(decodeEStackExpr(wrapEStack([TAG.POSINT])).ok, false);
    assert.equal(decodeEStackExpr(wrapEStack([TAG.STR])).ok, false);
    assert.equal(decodeEStackExpr(wrapEStack([0x7a])).ok, false);
    // Malformed BCD nibbles (> 9) clamp to 0 cleanly
    assert.deepEqual(
      decodeEStackExpr(
        wrapEStack([
          0x40,
          0x00,
          0xab,
          0x10,
          0x00,
          0x00,
          0x00,
          0x00,
          0x00,
          TAG.FLOAT,
        ]),
      ),
      { ok: true, kind: "num", value: 0.01 },
    );
    // Max depth exceeded in detokenizeEStackExpr
    const deepNeg = [0x08, ...Array(135).fill(0x7a)];
    const deepRes = decodeEStackExpr(wrapEStack(deepNeg));
    assert.equal(deepRes.ok, false);
    if (!deepRes.ok) {
      assert.equal(deepRes.error.code, "MAX_DEPTH_EXCEEDED");
    }
  });
});

describe("unpackArchive and memory integration for .89l/.89m/.89e", () => {
  it("unpacks list, mat, num, expr, and malformed fallbacks and loads into memory", () => {
    const archive = buildLinkFile([
      {
        name: "mylist",
        typeId: LINK_TYPE.LIST,
        payload: wrapEStack(encList([encInt(10n), encStr("ok")])),
      },
      {
        name: "mymat",
        typeId: LINK_TYPE.MATRIX,
        payload: wrapEStack(
          encList([
            encList([encInt(1n), encInt(2n)]),
            encList([encInt(3n), encInt(4n)]),
          ]),
        ),
      },
      {
        name: "mynum",
        typeId: LINK_TYPE.EXPR,
        payload: wrapEStack(encInt(99n)),
      },
      {
        name: "myexpr",
        typeId: LINK_TYPE.EXPR,
        payload: wrapEStack([0x08, ...encInt(1n), 0x8b]),
      },
      {
        name: "badlist",
        typeId: LINK_TYPE.LIST,
        payload: new Uint8Array([0, 1, 0xff]),
      },
      {
        name: "badmat",
        typeId: LINK_TYPE.MATRIX,
        payload: new Uint8Array([0, 1, 0xff]),
      },
      {
        name: "badexpr",
        typeId: LINK_TYPE.EXPR,
        payload: new Uint8Array([0, 1, 0xff]),
      },
    ]);

    const res = unpackArchive(archive);
    assert.equal(res.ok, true);
    if (!res.ok) return;

    assert.equal(res.entries[0].kind, "list");
    assert.equal(res.entries[1].kind, "mat");
    assert.equal(res.entries[2].kind, "num");
    assert.equal(res.entries[3].kind, "expr");
    assert.equal(res.entries[4].kind, "raw");
    assert.equal(res.entries[5].kind, "raw");
    assert.equal(res.entries[6].kind, "raw");

    const mem = createMemory();
    mem.loadArchiveEntries(res.entries);
    assert.deepEqual(mem.getVar("mylist"), {
      kind: "list",
      items: [
        { kind: "num", value: 10 },
        { kind: "str", value: "ok" },
      ],
    });
    assert.deepEqual(mem.getVar("mymat"), {
      kind: "mat",
      rows: 2,
      cols: 2,
      data: [1, 2, 3, 4],
    });
    assert.deepEqual(mem.getVar("mynum"), { kind: "num", value: 99 });
    assert.equal(mem.getVar("myexpr"), undefined);
  });

  it("never throws on arbitrary byte arrays (fast-check)", () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 64 }), (bytes) => {
        const l = decodeEStackList(bytes);
        const m = decodeEStackMatrix(bytes);
        const e = decodeEStackExpr(bytes);
        assert.equal(typeof l.ok, "boolean");
        assert.equal(typeof m.ok, "boolean");
        assert.equal(typeof e.ok, "boolean");
      }),
      { numRuns: 200 },
    );
  });
});
