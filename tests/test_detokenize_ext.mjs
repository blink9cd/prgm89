/**
 * Unit tests for extended TI-68k AMS EStack token tables (`0xE4` instructions,
 * primary math/list/matrix functions) and `not` operator precedence.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PRGM_TAG, detokenizeProgram } from "../src/files/detokenize.js";
import { TAG } from "../src/files/tokens.js";

/** @param {number[]} estackBytes @returns {Uint8Array} */
function wrapProgram(estackBytes) {
  const bodySize = estackBytes.length + 1;
  const out = new Uint8Array(2 + bodySize);
  out[0] = (bodySize >>> 8) & 0xff;
  out[1] = bodySize & 0xff;
  out.set(estackBytes, 2);
  out[out.length - 1] = PRGM_TAG;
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
  return [...bytes, bytes.length, negative ? 0x20 : 0x1f];
}

/** @param {string} text @returns {number[]} */
function encStr(text) {
  return [0x00, ...Array.from(text, (ch) => ch.charCodeAt(0)), 0x00, 0x2d];
}

/** @param {number[]} exprBytes @returns {Uint8Array} */
function buildSingleLineFunc(exprBytes) {
  return wrapProgram([...exprBytes, 0xe5, 0x00, 0x01, 0x00]);
}

/** @param {number[][]} stmts @returns {Uint8Array} */
function buildPrgm(stmts) {
  const body = [0xe9, 0x12, 0xe4];
  for (let i = stmts.length - 1; i >= 0; i -= 1) {
    body.push(0x00, 0xe8, ...stmts[i]);
  }
  body.push(0x00, 0xe8, 0x19, 0xe4, 0xe5, 0x00, 0x01, 0x00);
  return wrapProgram(body);
}

/** @param {Uint8Array} payload @param {string} expected @param {"prgm" | "func"} [kind] */
function assertDetok(payload, expected, kind = "func") {
  const res = detokenizeProgram(payload, "t");
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.kind, kind);
    assert.equal(res.source, expected);
    assert.deepEqual(res.unknownTags, []);
  }
}

describe("extended 0xE4 instruction tags", () => {
  it("decodes control-flow and error-handling statements", () => {
    const payload = buildPrgm([
      [0x1f, TAG.EXT_INSTR], // Try
      [0x02, TAG.EXT_INSTR], // ClrErr
      [0x1a, TAG.EXT_INSTR], // PassErr
      [0x14, TAG.EXT_INSTR], // EndTry
      [0x00, 0x00, 0x05, TAG.EXT_INSTR], // Cycle (2-byte jump offset)
      [0x1b, TAG.EXT_INSTR], // Stop
      [0x04, TAG.EXT_INSTR], // Custom
      [0x0c, TAG.EXT_INSTR], // EndCustm
      [0x01, TAG.EXT_INSTR], // ClrHome
      [0x03, TAG.EXT_INSTR], // ClrTable
    ]);
    assertDetok(
      payload,
      [
        ":t()",
        ":Prgm",
        ":Try",
        ":ClrErr",
        ":PassErr",
        ":EndTry",
        ":Cycle",
        ":Stop",
        ":Custom",
        ":EndCustm",
        ":ClrHome",
        ":ClrTable",
        ":EndPrgm",
      ].join("\n"),
      "prgm",
    );
  });

  it("decodes I/O, pixel, picture, folder, and graph statements", () => {
    const a = 0x0b; // single-letter var 'a'
    const b = 0x0c; // single-letter var 'b'
    const c = 0x0d; // single-letter var 'c'
    const payload = buildPrgm([
      [TAG.END, a, ...encStr("Name"), 0x57, TAG.EXT_INSTR], // Request
      [b, ...encStr("Go"), 0x45, TAG.EXT_INSTR], // Item
      [c, b, a, 0x4e, TAG.EXT_INSTR], // Output
      [TAG.END, a, ...encStr("Val"), 0x58, TAG.EXT_INSTR], // Input
      [TAG.END, a, ...encStr("Str"), 0x59, TAG.EXT_INSTR], // InputStr
      [TAG.END, b, a, 0x5a, TAG.EXT_INSTR], // Prompt
      [b, a, 0x48, TAG.EXT_INSTR], // PxlOn
      [b, a, 0x47, TAG.EXT_INSTR], // PxlOff
      [b, a, 0x46, TAG.EXT_INSTR], // PxlChg
      [TAG.END, c, b, a, 0x78, TAG.EXT_INSTR], // PxlCrcl
      [a, 0x32, TAG.EXT_INSTR], // PxlHorz
      [b, 0x33, TAG.EXT_INSTR], // PxlVert
      [TAG.END, a, 0x5d, TAG.EXT_INSTR], // AndPic
      [TAG.END, b, a, 0x61, TAG.EXT_INSTR], // CyclePic
      [c, b, a, 0x4b, TAG.EXT_INSTR], // MoveVar
      [b, a, 0x40, TAG.EXT_INSTR], // Rename
      [a, 0x35, TAG.EXT_INSTR], // NewFold
      [TAG.END, a, 0x7e, TAG.EXT_INSTR], // DelFold
      [TAG.END, a, 0x83, TAG.EXT_INSTR], // SortD
      [b, a, 0x41, TAG.EXT_INSTR], // Fill
      [TAG.END, 0x85, TAG.EXT_INSTR], // FnOff
      [TAG.END, 0x86, TAG.EXT_INSTR], // FnOn
      [TAG.END, 0x87, TAG.EXT_INSTR], // PlotsOff
      [TAG.END, 0x88, TAG.EXT_INSTR], // PlotsOn
    ]);
    assertDetok(
      payload,
      [
        ":t()",
        ":Prgm",
        ':Request "Name",a',
        ':Item "Go",b',
        ":Output a,b,c",
        ':Input "Val",a',
        ':InputStr "Str",a',
        ":Prompt a,b",
        ":PxlOn a,b",
        ":PxlOff a,b",
        ":PxlChg a,b",
        ":PxlCrcl a,b,c",
        ":PxlHorz a",
        ":PxlVert b",
        ":AndPic a",
        ":CyclePic a,b",
        ":MoveVar a,b,c",
        ":Rename a,b",
        ":NewFold a",
        ":DelFold a",
        ":SortD a",
        ":Fill a,b",
        ":FnOff",
        ":FnOn",
        ":PlotsOff",
        ":PlotsOn",
        ":EndPrgm",
      ].join("\n"),
      "prgm",
    );
  });
});

describe("extended primary math, list, and matrix tags", () => {
  it("decodes unary, binary, and varargs math/list/matrix functions", () => {
    const x = 0x08; // 'x'
    const y = 0x09; // 'y'
    const unaryCases = [
      [[x, 0x44], "cos(x)"],
      [[x, 0x45], "sin(x)"],
      [[x, 0x46], "tan(x)"],
      [[x, 0x4d], "ceiling(x)"],
      [[x, 0x50], "sign(x)"],
      [[x, 0x51], "sqrt(x)"],
      [[x, 0x53], "ln(x)"],
      [[x, 0x54], "abs(x)"],
      [[x, 0x55], "floor(x)"],
      [[x, 0x57], "log(x)"],
      [[x, 0x61], "sum(x)"],
      [[x, 0x6a], "rowDim(x)"],
      [[x, 0x6b], "colDim(x)"],
    ];
    for (const [bytes, expected] of unaryCases) {
      assertDetok(
        buildSingleLineFunc(/** @type {number[]} */ (bytes)),
        `:t()\n:${expected}`,
      );
    }

    const binaryCases = [
      [[y, x, 0xa4], "max(x,y)"],
      [[y, x, 0xa5], "min(x,y)"],
      [[y, x, 0xa6], "mod(x,y)"],
      [[y, x, 0xa7], "remain(x,y)"],
      [[y, x, 0xac], "colAugment(x,y)"],
    ];
    for (const [bytes, expected] of binaryCases) {
      assertDetok(
        buildSingleLineFunc(/** @type {number[]} */ (bytes)),
        `:t()\n:${expected}`,
      );
    }

    const varargCases = [
      [[TAG.END, ...encInt(2n), x, 0xc0], "round(x,2)"],
      [[TAG.END, ...encStr("f2"), x, 0xc1], 'format(x,"f2")'],
      [[TAG.END, y, x, 0x2c, 0xc2], "when(true,x,y)"],
      [[TAG.END, ...encInt(2n), ...encInt(1n), x, 0xc3], "subMat(x,1,2)"],
      [[TAG.END, ...encInt(5n), ...encInt(1n), x, x, 0xd2], "seq(x,x,1,5)"],
      [
        [TAG.END, ...encStr("a"), ...encStr("cat"), 0x13, 0xe3],
        'inString("cat","a")',
      ],
    ];
    for (const [bytes, expected] of varargCases) {
      assertDetok(
        buildSingleLineFunc(/** @type {number[]} */ (bytes)),
        `:t()\n:${expected}`,
      );
    }
  });
});

describe("not operator precedence", () => {
  it("parenthesizes (not a)=b and omits redundant parens on not a=b", () => {
    const a = 0x0b;
    const b = 0x0c;
    // (not a) = b -> EStack: [b, a, 0x95(not), 0x87(=)]
    assertDetok(buildSingleLineFunc([b, a, 0x95, 0x87]), ":t()\n:(not a)=b");
    // not (a = b) -> EStack: [b, a, 0x87(=), 0x95(not)]
    assertDetok(buildSingleLineFunc([b, a, 0x87, 0x95]), ":t()\n:not a=b");
    // not (a and b) -> EStack: [a, b, 0x84(and), 0x95(not)] (and swaps operands)
    assertDetok(
      buildSingleLineFunc([a, b, 0x84, 0x95]),
      ":t()\n:not (a and b)",
    );
    // (not a) and b -> EStack: [a, 0x95(not), b, 0x84(and)]
    assertDetok(buildSingleLineFunc([a, 0x95, b, 0x84]), ":t()\n:not a and b");
  });
});
