/**
 * Tests for the TI-89 BASIC expression evaluator and built-in function library.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { createFramebuffer } from "../src/display/framebuffer.js";
import { parseExpression } from "../src/parser/index.js";
import { evalExpression, isTruthy, toDisplayString } from "../src/vm/eval.js";
import { createMemory } from "../src/vm/memory.js";

/** @param {Partial<import("../src/vm/eval.js").EvalContext>} [overrides] */
function makeCtx(overrides = {}) {
  return {
    mem: createMemory({}),
    fb: createFramebuffer(),
    locals: null,
    keyQueue: [],
    rng: () => 0.5,
    okFlag: 1,
    ...overrides,
  };
}

/** @param {string} src @param {import("../src/vm/eval.js").EvalContext} [ctx] */
function runExpr(src, ctx = makeCtx()) {
  const parsed = parseExpression(src);
  assert.equal(parsed.ok, true, `Failed to parse: ${src}`);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return evalExpression(parsed.expr, ctx);
}

/** @param {number} value */
const num = (value) => ({ kind: "num", value });
/** @param {string} value */
const str = (value) => ({ kind: "str", value });
/** @param {boolean} value */
const bool = (value) => ({ kind: "bool", value });
/** @param {number[]} nums */
const numList = (...nums) => ({ kind: "list", items: nums.map(num) });
/** @param {number} rows @param {number} cols @param {number[]} data */
const mat = (rows, cols, data) => ({ kind: "mat", rows, cols, data });

/** @param {string} src @param {unknown} expected @param {import("../src/vm/eval.js").EvalContext} [ctx] */
function expectVal(src, expected, ctx = makeCtx()) {
  assert.deepEqual(runExpr(src, ctx), { ok: true, value: expected });
}

/** @param {string} src @param {string} [code] @param {import("../src/vm/eval.js").EvalContext} [ctx] */
function expectErr(src, code, ctx = makeCtx()) {
  const res = runExpr(src, ctx);
  assert.equal(res.ok, false, `Expected error for: ${src}`);
  if (code && !res.ok) assert.equal(res.error.code, code);
}

test("evalExpression evaluates strings, expr(), and string() composition", () => {
  expectVal('"Score:" & string(expr("40+2"))', str("Score:42"));
});

test("literals, identifiers, ok system variable, and indirection", () => {
  const ctx = makeCtx({ okFlag: 0 });
  expectVal("42", num(42), ctx);
  expectVal("true", bool(true), ctx);
  expectVal("ok", num(0), ctx);
  expectVal("ok", num(1), makeCtx({ okFlag: undefined }));

  ctx.mem.setVar("score", num(99));
  expectVal("score", num(99), ctx);
  expectVal('#("score")', num(99), ctx);

  const locals = new Map([["score", num(7)]]);
  expectVal("score", num(7), makeCtx({ mem: ctx.mem, locals }));

  expectErr("missingVar", "UNDEFINED_VAR", ctx);
  expectErr("#(123)", "TYPE_ERROR", ctx);
  expectErr("#(missingVar)", "UNDEFINED_VAR", ctx);
});

test("unary and postfix operators", () => {
  expectVal("-5", num(-5));
  expectVal("+5", num(5));
  expectVal("not false", bool(true));
  expectVal("-{1,-2}", numList(-1, 2));
  expectVal("-[1,2;3,4]", mat(2, 2, [-1, -2, -3, -4]));
  expectVal("+{1,2}", numList(1, 2));
  expectVal("50%", num(0.5));
  expectVal("5!", num(120));
  expectVal("0!", num(1));

  for (const bad of [
    '-"a"',
    '+"a"',
    "not missingVar",
    '-{"a"}',
    '"a"%',
    '"a"!',
    "(-1)!",
    "2.5!",
    "missingVar!",
  ]) {
    expectErr(bad);
  }
});

test("binary arithmetic, element-wise list/matrix ops, and errors", () => {
  expectVal("2+3*4-6/2", num(11));
  expectVal("2^3^2", num(512));
  expectVal("3 .^ 2", num(9));
  expectVal("{1,2}+{3,4}", numList(4, 6));
  expectVal("{2,4}.*3", numList(6, 12));
  expectVal("10.-{1,4}", numList(9, 6));
  expectVal("[1,2;3,4]+[5,6;7,8]", mat(2, 2, [6, 8, 10, 12]));
  expectVal("[2,4]*2", mat(1, 2, [4, 8]));
  expectVal("2*[3,4]", mat(1, 2, [6, 8]));

  expectErr("1/0", "DIVIDE_BY_ZERO");
  for (const bad of [
    "[1,2]./[1,0]",
    "[1,2]/0",
    "1/[1,0]",
    "{1,2}+{3}",
    "[1,2]+[1;2]",
    '1+"a"',
    '{"a"}+1',
    '1+{"a"}',
    '{1,"a"}+{1,2}',
    '"a"&1',
    "1+missingVar",
    "missingVar+1",
  ]) {
    expectErr(bad);
  }
});

test("comparisons, pxlTest bool/string equality, and logical short-circuiting", () => {
  const ctx = makeCtx();
  ctx.mem.setVar("sux", num(10));
  ctx.fb.pxlOn(25, 12);

  expectVal('pxlTest(25,sux+2)="true"', bool(true), ctx);
  expectVal('"false"=pxlTest(25,sux+2)', bool(false), ctx);
  expectVal('pxlTest(25,sux+2)≠"false"', bool(true), ctx);
  expectVal('true="other"', bool(false), ctx);
  expectVal("true=true", bool(true), ctx);
  expectVal('"abc"="abc"', bool(true), ctx);
  expectVal("{1,2}={1,2}", bool(true), ctx);
  expectVal("{1,2}={1}", bool(false), ctx);
  expectVal("[1,2;3,4]=[1,2;3,4]", bool(true), ctx);
  expectVal("[1,2]=[1,3]", bool(false), ctx);
  expectVal("[1,2]=[1;2]", bool(false), ctx);
  expectVal('1="1"', bool(false), ctx);

  ctx.mem.setVar("p1", {
    kind: "pic",
    width: 1,
    height: 1,
    pixels: new Uint8Array(1),
  });
  expectVal("p1=p1", bool(false), ctx);

  expectVal("2<3 and 3≤3 and 4>3 and 4≥4", bool(true), ctx);
  expectVal('"a"<"b" and "b"≥"b"', bool(true), ctx);
  expectErr('1<"2"', "TYPE_ERROR", ctx);

  // Short-circuiting and/or + xor
  expectVal("false and missingVar", bool(false), ctx);
  expectVal("true or missingVar", bool(true), ctx);
  expectVal("false or true", bool(true), ctx);
  expectVal("true xor false", bool(true), ctx);
  for (const bad of [
    "missingVar and true",
    "true and missingVar",
    "missingVar or true",
    "false or missingVar",
    "missingVar xor true",
    "true xor missingVar",
  ]) {
    expectErr(bad, "UNDEFINED_VAR", ctx);
  }
});

test("lists, matrices, and 1-based indexing", () => {
  const ctx = makeCtx();
  ctx.mem.setVar("lst", numList(10, 20));
  ctx.mem.setVar("mat", mat(2, 2, [1, 2, 3, 4]));

  expectVal("lst[2]", num(20), ctx);
  expectVal("mat[2,1]", num(3), ctx);
  expectVal("mat[2]", numList(3, 4), ctx);

  for (const bad of [
    "lst[0]",
    "lst[3]",
    "lst[1,2]",
    "mat[0,1]",
    "mat[1,3]",
    "mat[3]",
    "mat[1,1,1]",
    'lst["a"]',
    "lst[1.5]",
    "42[1]",
    "missingVar[1]",
    "lst[missingVar]",
    "{missingVar}",
    "[1,2;3]",
    '["a"]',
    "[missingVar]",
  ]) {
    expectErr(bad, undefined, ctx);
  }
});

test("math built-ins: rand, int, abs, round, mod", () => {
  const ctx = makeCtx({ rng: () => 0.5 });
  expectVal("rand()", num(0.5), ctx);
  expectVal("rand(10)", num(6), ctx);
  expectVal("rand(-10)", num(-6), ctx);
  assert.equal(runExpr("rand()", makeCtx({ rng: undefined })).ok, true);

  expectVal("int(-2.3)", num(-3), ctx);
  expectVal("abs(-7)", num(7), ctx);
  expectVal("round(3.14159,2)", num(3.14), ctx);
  expectVal("round(3.6)", num(4), ctx);
  expectVal("mod(7,3)", num(1), ctx);
  expectVal("mod(-1,5)", num(4), ctx);

  for (const bad of [
    "rand(0)",
    "rand(1.5)",
    "rand(1,2)",
    "mod(5,0)",
    'mod("a",2)',
    'mod(2,"b")',
    "round(1,2,3)",
    'round("a")',
    "round(1,1.5)",
    'int("a")',
    'abs("a")',
    "abs()",
  ]) {
    expectErr(bad, undefined, ctx);
  }
});

test("string, list, and matrix built-ins", () => {
  expectVal("dim({1,2,3})", num(3));
  expectVal('dim("hello")', num(5));
  expectVal("dim([1,2,3;4,5,6])", numList(2, 3));
  expectVal('left("abcdef",3)', str("abc"));
  expectVal("left({1,2,3},2)", numList(1, 2));
  expectVal('right("abcdef",2)', str("ef"));
  expectVal('right("abcdef",0)', str(""));
  expectVal("right({1,2,3},2)", numList(2, 3));
  expectVal("right({1,2,3},0)", numList());
  expectVal('mid("abcdef",2,3)', str("bcd"));
  expectVal('mid("abcdef",4)', str("def"));
  expectVal("mid({10,20,30,40},2,2)", numList(20, 30));
  expectVal("mid({10,20,30},2)", numList(20, 30));
  expectVal("char(65)", str("A"));
  expectVal('ord("A")', num(65));
  expectVal("newList(3)", numList(0, 0, 0));
  expectVal("newMat(2,2)", mat(2, 2, [0, 0, 0, 0]));
  expectVal("augment({1,2},{3,4})", numList(1, 2, 3, 4));
  expectVal("augment([1,2;3,4],[5;6])", mat(2, 3, [1, 2, 5, 3, 4, 6]));

  for (const bad of [
    "dim(42)",
    "left(42,1)",
    'left("a","b")',
    'left("a",-1)',
    "right(42,1)",
    'mid("a","b")',
    'mid("a",0)',
    'mid("a",1,"b")',
    'mid("a",1,-1)',
    'mid("a",1,2,3)',
    "mid(42,1)",
    'char("a")',
    "char(-1)",
    "char(300)",
    'ord("")',
    "ord(1)",
    'newList("a")',
    "newList(-1)",
    'newMat("a",2)',
    'newMat(2,"b")',
    "newMat(0,2)",
    "newMat(2,0)",
    "augment([1,2],[3;4])",
    "augment(1,2)",
  ]) {
    expectErr(bad);
  }
});

test("system built-ins: getType, expr, getKey, setFold, getFold, setGraph, setMode", () => {
  const ctx = makeCtx({
    keyQueue: [338],
    emptyKeyReads: 0,
    graphSettings: new Map(),
    modeSettings: new Map(),
  });

  expectVal("getType(undefVar)", str("NONE"), ctx);
  ctx.mem.setVar("n", num(5));
  expectVal("getType(n)", str("NUM"), ctx);
  expectVal('getType(#("n"))', str("NUM"), ctx);
  expectVal("getType(1+2)", str("NUM"), ctx);
  for (const bad of [
    "getType(#(123))",
    "getType(#(undefVar))",
    "getType(1+undefVar)",
    "getType()",
  ]) {
    expectErr(bad, undefined, ctx);
  }

  expectVal("getKey()", num(338), ctx);
  expectVal("getKey()", num(0), ctx);
  assert.equal(ctx.emptyKeyReads, 1);
  expectVal("getKey()", num(0), makeCtx());

  expectVal("setFold(bebjsv10)", str("main"), ctx);
  expectVal("getFold()", str("bebjsv10"), ctx);
  ctx.mem.setVar("oldfold", str("main"));
  expectVal("setFold(#oldfold)", str("bebjsv10"), ctx);
  expectVal("getFold()", str("main"), ctx);
  expectVal('setFold("bebjsv10")', str("main"), ctx);
  expectVal('setFold("main")', str("bebjsv10"), ctx);
  for (const bad of [
    "setFold(123)",
    "setFold(#(123))",
    "setFold(#undefVar)",
    "setFold(1+undefVar)",
    "setFold()",
  ]) {
    expectErr(bad, undefined, ctx);
  }

  expectVal('setGraph("Axes","OFF")', str(""), ctx);
  expectVal('setGraph("Axes","ON")', str("OFF"), ctx);
  expectVal('setMode("Graph","FUNCTION")', str(""), ctx);
  expectVal('setMode("Graph","PARAMETRIC")', str("FUNCTION"), ctx);
  expectVal('setGraph("Axes","OFF")', str(""), makeCtx());
  expectVal('setMode("Angle","RADIAN")', str(""), makeCtx());

  expectErr("expr(123)", "TYPE_ERROR", ctx);
  expectErr('expr("1+")', "SYNTAX_ERROR", ctx);
  expectErr('expr("1")', "MAX_DEPTH", makeCtx({ exprDepth: 16 }));
  expectErr('setGraph(1,"ON")', "TYPE_ERROR", ctx);
  expectErr('setGraph("Axes",1)', "TYPE_ERROR", ctx);
  expectErr('pxlTest("a",1)', "TYPE_ERROR", ctx);
  expectErr('pxlTest(1,"b")', "TYPE_ERROR", ctx);
  expectErr("noSuchFunc(1)", "UNKNOWN_FUNCTION", ctx);
  expectErr("constructor()", "UNKNOWN_FUNCTION", ctx);
  expectErr("abs(undefVar)", "UNDEFINED_VAR", ctx);
});

test("toDisplayString and isTruthy cover all VmValue kinds", () => {
  assert.equal(toDisplayString(num(42)), "42");
  assert.equal(toDisplayString(str("hi")), "hi");
  assert.equal(toDisplayString(bool(true)), "true");
  assert.equal(toDisplayString(bool(false)), "false");
  assert.equal(toDisplayString(numList(1, 2)), "{1,2}");
  assert.equal(toDisplayString(mat(2, 2, [1, 2, 3, 4])), "[1,2;3,4]");
  assert.equal(
    toDisplayString({
      kind: "pic",
      width: 2,
      height: 2,
      pixels: new Uint8Array(4),
    }),
    "[pic]",
  );
  assert.equal(
    toDisplayString({ kind: "prgm", name: "demo", folder: "main", source: "" }),
    "demo",
  );
  assert.equal(
    toDisplayString({ kind: "func", name: "f1", folder: "main", source: "" }),
    "f1",
  );
  assert.equal(
    toDisplayString({
      kind: "asm",
      name: "bin",
      folder: "main",
      size: 1,
      data: new Uint8Array(1),
    }),
    "bin",
  );

  assert.equal(isTruthy(bool(true)), true);
  assert.equal(isTruthy(bool(false)), false);
  assert.equal(isTruthy(num(1)), true);
  assert.equal(isTruthy(num(0)), false);
  assert.equal(isTruthy(str("x")), true);
  assert.equal(isTruthy(str("")), false);
  assert.equal(isTruthy(numList()), false);
  assert.equal(isTruthy(numList(1)), true);
  assert.equal(isTruthy(mat(0, 0, [])), false);
  assert.equal(
    isTruthy({ kind: "pic", width: 1, height: 1, pixels: new Uint8Array(1) }),
    true,
  );
});

test("rectangular nested numeric lists coerce to matrix values", () => {
  const ctx = makeCtx();
  expectVal("{{1,2,3},{4,5,6}}", mat(2, 3, [1, 2, 3, 4, 5, 6]), ctx);
  expectVal(
    "{{1,2},{3}}",
    {
      kind: "list",
      items: [numList(1, 2), numList(3)],
    },
    ctx,
  );
  expectVal(
    '{{"a"},{"b"}}',
    {
      kind: "list",
      items: [
        { kind: "list", items: [str("a")] },
        { kind: "list", items: [str("b")] },
      ],
    },
    ctx,
  );
  expectVal("{{}}", { kind: "list", items: [numList()] }, ctx);
  expectVal("{{1},2}", { kind: "list", items: [numList(1), num(2)] }, ctx);
});

test("postfix factorial short-circuits huge integers to Infinity", () => {
  expectVal("(10^15)!", num(Number.POSITIVE_INFINITY));
  expectVal("171!", num(Number.POSITIVE_INFINITY));
});
