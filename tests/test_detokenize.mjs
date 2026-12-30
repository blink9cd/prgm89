/**
 * Unit and property-based tests for the TI-68k AMS EStack RPN bytecode
 * detokenizer.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fc from "fast-check";
import { PRGM_TAG, detokenizeProgram } from "../src/files/detokenize.js";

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

/** @param {string} text @returns {number[]} */
function asciiBytes(text) {
  return Array.from(text, (ch) => ch.charCodeAt(0));
}

/** @param {string} name @returns {number[]} */
function encVar(name) {
  return [0x00, ...asciiBytes(name), 0x00];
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

/** @param {boolean} neg @param {number} exp @param {string} digits @returns {number[]} */
function encFloat(neg, exp, digits) {
  const padded = digits.padEnd(14, "0").slice(0, 14);
  const mantissa = [];
  for (let i = 0; i < 14; i += 2) {
    mantissa.push((Number(padded[i]) << 4) | Number(padded[i + 1]));
  }
  const biased = exp === -0x4000 ? 0 : (exp + 0x4000) & 0x7fff;
  const rawExp = biased | (neg ? 0x8000 : 0);
  return [(rawExp >>> 8) & 0xff, rawExp & 0xff, ...mantissa, 0x23];
}

/** @param {string} text @returns {number[]} */
function encStr(text) {
  return [0x00, ...asciiBytes(text), 0x00, 0x2d];
}

/** @param {string} text @returns {number[]} */
function encComment(text) {
  return [0x00, ...asciiBytes(text), 0x00, 0xe6];
}

/** @param {string[]} params @returns {number[]} */
function encParams(params) {
  const out = [0xe5];
  for (let i = params.length - 1; i >= 0; i -= 1) {
    out.push(...encVar(params[i]));
  }
  out.push(0x00, 0x01, 0x00);
  return out;
}

/** @param {number[]} exprBytes @param {string[]} [params] @returns {Uint8Array} */
function buildSingleLineFunc(exprBytes, params = []) {
  return wrapProgram([...exprBytes, ...encParams(params)]);
}

/**
 * Build a real TI-68k `Prgm...EndPrgm` or `Func...EndFunc` block payload.
 *
 * @param {"prgm" | "func"} kind
 * @param {number[][]} stmts - Statements in top-to-bottom source order.
 * @param {string[]} [params]
 * @returns {Uint8Array}
 */
function buildBlock(kind, stmts, params = []) {
  const openSub = kind === "prgm" ? 0x19 : 0x17;
  const closeSub = kind === "prgm" ? 0x12 : 0x0f;
  const body = [0xe9, closeSub, 0xe4];
  for (let i = stmts.length - 1; i >= 0; i -= 1) {
    body.push(0x00, 0xe8, ...stmts[i]);
  }
  body.push(0x00, 0xe8, openSub, 0xe4);
  return wrapProgram([...body, ...encParams(params)]);
}

/** @param {any} result @param {string} expectedCode */
function assertError(result, expectedCode) {
  assert.equal(result.ok, false);
  assert.equal(result.error.code, expectedCode);
}

/** @param {Uint8Array} payload @param {string | undefined} name @param {string} expected @param {"prgm" | "func"} [kind] */
function assertDetokenized(payload, name, expected, kind = "func") {
  const res = detokenizeProgram(payload, name);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.kind, kind);
    assert.equal(res.source, expected);
    assert.deepEqual(res.unknownTags, []);
  }
}

describe("detokenize constants and input validation", () => {
  it("exports PRGM_TAG as 0xDC", () => {
    assert.equal(PRGM_TAG, 0xdc);
  });

  it("rejects non-Uint8Array, short, mismatched-size, and non-0xDC inputs", () => {
    assertError(
      detokenizeProgram(/** @type {any} */ (null), "p"),
      "INVALID_INPUT",
    );
    assertError(
      detokenizeProgram(/** @type {any} */ ("abc"), "p"),
      "INVALID_INPUT",
    );
    assertError(
      detokenizeProgram(/** @type {any} */ ([0, 4, 0, 0, 0, 0xdc]), "p"),
      "INVALID_INPUT",
    );
    assertError(detokenizeProgram(new Uint8Array(0), "p"), "TRUNCATED_PROGRAM");
    assertError(detokenizeProgram(new Uint8Array(5), "p"), "TRUNCATED_PROGRAM");
    assertError(
      detokenizeProgram(
        new Uint8Array([0x00, 0x10, 0xe5, 0x00, 0x1f, 0xdc]),
        "p",
      ),
      "PROGRAM_SIZE_MISMATCH",
    );
    assertError(
      detokenizeProgram(
        new Uint8Array([0x00, 0x04, 0xe5, 0x00, 0x1f, 0x2d]),
        "p",
      ),
      "INVALID_PROGRAM_TAG",
    );
  });
});

describe("detokenize primitives", () => {
  it("decodes exact positive and negative integers including BigInt", () => {
    const bigPos = 10n ** 24n + 42n;
    const bigNeg = -(10n ** 24n + 99n);
    const cases = [
      [0n, "0"],
      [42n, "42"],
      [258n, "258"],
      [bigPos, bigPos.toString()],
      [-42n, "-42"],
      [bigNeg, bigNeg.toString()],
    ];
    for (const [val, expected] of cases) {
      assertDetokenized(
        buildSingleLineFunc(encInt(/** @type {bigint} */ (val))),
        "f",
        `:f()\n:${expected}`,
      );
    }
  });

  it("decodes TI-68k 9-byte forward big-endian BCD floats across ranges", () => {
    const cases = [
      [false, -0x4000, "0", "0."],
      [false, 0, "17", "1.7"],
      [false, 0, "314", "3.14"],
      [false, 2, "12", "120."],
      [false, -3, "5", "0.005"],
      [true, -6, "25", "-2.5E-6"],
      [false, 20, "15", "1.5E20"],
      [false, 15, "7", "7E15"],
    ];
    for (const [neg, exp, digits, expected] of cases) {
      assertDetokenized(
        buildSingleLineFunc(
          encFloat(
            /** @type {boolean} */ (neg),
            /** @type {number} */ (exp),
            /** @type {string} */ (digits),
          ),
        ),
        "f",
        `:f()\n:${expected}`,
      );
    }
  });

  it("decodes strings, symbols, single-letter vars, sys vars, local refs, constants, and lists", () => {
    assertDetokenized(
      buildSingleLineFunc(encStr("HELLO")),
      "s",
      ':s()\n:"HELLO"',
    );
    assertDetokenized(buildSingleLineFunc(encStr('A"B')), "s", ':s()\n:"A""B"');
    assertDetokenized(
      buildSingleLineFunc(encVar("score")),
      "f",
      ":f()\n:score",
    );
    // Single-letter vars: 0x0B='a', 0x1B='q', 0x02='r', 0x0A='z', plus 0xF0 local ref
    assertDetokenized(
      buildSingleLineFunc([0xe5, 0x0a, 0x02, 0x1b, 0x0b, 0xf0, 0xd9]),
      "f",
      ":f()\n:{a,q,r,z}",
    );
    assertDetokenized(buildSingleLineFunc([0x5a, 0x1c]), "f", ":f()\n:ok");
    assertDetokenized(buildSingleLineFunc([0x24]), "f", ":f()\n:π");
    assertDetokenized(buildSingleLineFunc([0xe5, 0xd9]), "f", ":f()\n:{}");
    assertDetokenized(
      buildSingleLineFunc([
        0xe5,
        ...encInt(3n),
        ...encInt(2n),
        ...encInt(1n),
        0xd9,
      ]),
      "f",
      ":f()\n:{1,2,3}",
    );
  });
});

describe("detokenize operators, calls, and indexing", () => {
  it("decodes binary, unary, postfix, store, and right-associative ^/.^ with parentheses", () => {
    // (a+b)*c: * (0x8F) is non-swapped ([right][left]0x8F), + (0x8B) is swapped ([left][right]0x8B)
    assertDetokenized(
      buildSingleLineFunc([0x0d, 0x0b, 0x0c, 0x8b, 0x8f], ["a", "b", "c"]),
      "calc",
      ":calc(a,b,c)\n:(a+b)*c",
    );
    // a+b*c
    assertDetokenized(
      buildSingleLineFunc([0x0b, 0x0d, 0x0c, 0x8f, 0x8b]),
      "calc",
      ":calc()\n:a+b*c",
    );
    // a-(b+c)
    assertDetokenized(
      buildSingleLineFunc([0x0b, 0x0c, 0x0d, 0x8b, 0x8d]),
      "calc",
      ":calc()\n:a-(b+c)",
    );
    // Right-associative ^ (0x93, non-swapped: [right][left]0x93):
    // (a^b)^c -> [c] ([b] [a] ^) ^
    assertDetokenized(
      buildSingleLineFunc([0x0d, 0x0c, 0x0b, 0x93, 0x93]),
      "pow",
      ":pow()\n:(a^b)^c",
    );
    // a^(b^c) -> ([c] [b] ^) [a] ^ -> prints a^b^c without redundant parens
    assertDetokenized(
      buildSingleLineFunc([0x0d, 0x0c, 0x93, 0x0b, 0x93]),
      "pow",
      ":pow()\n:a^b^c",
    );
    // a^(b+c) -> ([b] [c] +) [a] ^ -> keeps parens around lower-prec right child
    assertDetokenized(
      buildSingleLineFunc([0x0c, 0x0d, 0x8b, 0x0b, 0x93]),
      "pow",
      ":pow()\n:a^(b+c)",
    );
    // Postfix & prefix
    assertDetokenized(
      buildSingleLineFunc([0x0b, 0x0c, 0x8b, 0x96]),
      "calc",
      ":calc()\n:(a+b)!",
    );
    assertDetokenized(
      buildSingleLineFunc([...encInt(1n), 0x08, 0x87, 0x95]),
      "f",
      ":f()\n:not x=1",
    );
    assertDetokenized(
      buildSingleLineFunc([0x0b, 0x0c, 0x8b, 0x7a]),
      "f",
      ":f()\n:-(a+b)",
    );
    assertDetokenized(buildSingleLineFunc([0x08, 0x7a]), "f", ":f()\n:-x");
    assertDetokenized(buildSingleLineFunc([0x08, 0x96]), "f", ":f()\n:x!");
    // Store: 5→x ([5] [x] 0x80)
    assertDetokenized(
      buildSingleLineFunc([...encInt(5n), 0x08, 0x80]),
      "f",
      ":f()\n:5→x",
    );
    // String concat & indirection: #("card"&string(m))
    assertDetokenized(
      buildSingleLineFunc([
        ...encStr("card"),
        0x17,
        0x09,
        0xe3,
        0x14,
        0xe3,
        0x01,
        0xe3,
      ]),
      "f",
      ':f()\n:#("card"&string(m))',
    );
  });

  it("decodes user function calls, built-in functions, and indexing", () => {
    assertDetokenized(
      buildSingleLineFunc([0xe5, 0x08, ...encInt(1n), ...encVar("foo"), 0xda]),
      "f",
      ":f()\n:foo(1,x)",
    );
    assertDetokenized(
      buildSingleLineFunc([0xe5, 0x0d, 0x02, 0x17, 0xd5]),
      "f",
      ":f()\n:m[r,c]",
    );
    assertDetokenized(buildSingleLineFunc([0x08, 0x6c]), "f", ":f()\n:dim(x)");
    assertDetokenized(
      buildSingleLineFunc([0xe5, ...encInt(3n), 0x0b, 0xce]),
      "f",
      ":f()\n:left(a,3)",
    );
    assertDetokenized(
      buildSingleLineFunc([0xe5, 0x02, 0xe3]),
      "f",
      ":f()\n:getKey()",
    );
  });
});

describe("detokenize Prgm and Func blocks", () => {
  it("decodes a Prgm block with statements, jump offsets, If...Then, and comments", () => {
    const payload = buildBlock(
      "prgm",
      [
        [0x67, 0xe4], // ClrIO
        encComment("hello"),
        [0xe5, ...encStr("HI"), 0x68, 0xe4], // Disp "HI"
        [...encInt(1n), 0x0b, 0x87, 0x3b, 0xe4], // If a=1 Then
        [0x0f, 0x00, 0x0e, 0xe4], // EndFor (with 2-byte jump offset)
        [0x10, 0xe4], // EndIf
      ],
      ["r", "c"],
    );
    assertDetokenized(
      payload,
      "demo",
      [
        ":demo(r,c)",
        ":Prgm",
        ":ClrIO",
        ":©hello",
        ':Disp "HI"',
        ":If a=1 Then",
        ":EndFor",
        ":EndIf",
        ":EndPrgm",
      ].join("\n"),
      "prgm",
    );
  });

  it("decodes a Func block with Return, default name, empty/colon separators", () => {
    assertDetokenized(
      buildBlock("func", [[0xe5, 0x08, 0x52, 0xe4]], ["x"]),
      undefined,
      [":unnamed(x)", ":Func", ":Return x", ":EndFunc"].join("\n"),
      "func",
    );

    // Inline colon separator (0x00 0xE7) and empty-token (0x1E)
    const inlineColon = buildBlock("prgm", [[0x1e, 0x00, 0xe7, 0x67, 0xe4]]);
    assertDetokenized(
      inlineColon,
      "p",
      ":p()\n:Prgm\n:ClrIO\n:EndPrgm",
      "prgm",
    );
  });
});

describe("unknown tags, depth guard, and malformed resilience", () => {
  it("records unknown primary, extended, and system variable tags without crashing", () => {
    const r1 = detokenizeProgram(
      buildSingleLineFunc([0xe5, 0xfe, 0xfe, 0xd9]),
      "u",
    );
    assert.equal(r1.ok, true);
    if (r1.ok) {
      assert.equal(r1.source, ":u()\n:{__TAG_0xFE__,__TAG_0xFE__}");
      assert.deepEqual(r1.unknownTags, [0xfe]);
    }

    const r2 = detokenizeProgram(
      buildSingleLineFunc([0xe5, 0xff, 0xe4, 0xff, 0xe4, 0xd9]),
      "u",
    );
    assert.equal(r2.ok, true);
    if (r2.ok) {
      assert.equal(r2.source, ":u()\n:{__EXT_0xE4_0xFF__,__EXT_0xE4_0xFF__}");
      assert.deepEqual(r2.unknownTags, [0xe4ff]);
    }

    const r3 = detokenizeProgram(
      buildSingleLineFunc([0xe5, 0x99, 0x1c, 0x99, 0x1c, 0xd9]),
      "u",
    );
    assert.equal(r3.ok, true);
    if (r3.ok) {
      assert.equal(r3.source, ":u()\n:{__SYS_0x1C_0x99__,__SYS_0x1C_0x99__}");
      assert.deepEqual(r3.unknownTags, [0x1c99]);
    }
  });

  it("enforces MAX_DEPTH recursion guard in body and parameter list", () => {
    const deep = [0x08, ...Array(140).fill(0x7a), 0xe5, 0x00, 0x01, 0x00];
    assertError(
      detokenizeProgram(wrapProgram(deep), "deep"),
      "MAX_DEPTH_EXCEEDED",
    );

    const deepParams = [0x24, 0xe5, 0x08, ...Array(140).fill(0x7a)];
    assertError(
      detokenizeProgram(wrapProgram(deepParams), "deep"),
      "MAX_DEPTH_EXCEEDED",
    );
  });

  it("handles truncated primitives and malformed BCD nibbles cleanly", () => {
    assert.equal(
      detokenizeProgram(wrapProgram([0x40, 0x00, 0x23, 0xe5]), "t").ok,
      true,
    );
    assertDetokenized(
      buildSingleLineFunc([
        0x40, 0x00, 0xab, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x23,
      ]),
      "t",
      ":t()\n:0.",
    );
    assertDetokenized(
      wrapProgram([0x1f, ...encInt(1n), 0x8b, 0xe5]),
      "t",
      ":t()\n:0+1",
    );
    assert.equal(
      detokenizeProgram(wrapProgram([0x0a, 0x1f, 0xe5]), "t").ok,
      true,
    );
    for (const tag of [0xe4, 0x1c]) {
      const trunc = detokenizeProgram(
        wrapProgram([tag, ...encInt(1n), 0x8b, 0xe5]),
        "t",
      );
      assert.equal(trunc.ok, true);
      if (trunc.ok) {
        assert.deepEqual(trunc.unknownTags, [tag]);
      }
    }
    assert.equal(
      detokenizeProgram(wrapProgram([0x7a, ...encInt(1n), 0x8b, 0xe5]), "t").ok,
      true,
    );
    assertDetokenized(wrapProgram([0x00, 0x41, 0x2d, 0xe5]), "t", ':t()\n:"A"');
  });

  it("never throws on 300 arbitrary byte arrays (fast-check)", () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 512 }), (bytes) => {
        const res = detokenizeProgram(bytes, "fuzz");
        assert.equal(typeof res.ok, "boolean");
        if (res.ok) {
          assert.ok(res.kind === "prgm" || res.kind === "func");
          assert.equal(typeof res.source, "string");
          assert.ok(Array.isArray(res.unknownTags));
        } else {
          assert.equal(typeof res.error.code, "string");
          assert.equal(typeof res.error.message, "string");
        }
      }),
      { numRuns: 300 },
    );
  });
});
