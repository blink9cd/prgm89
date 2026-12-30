/**
 * Tests for extended TI-89 BASIC math, string, list, matrix, and folder built-ins.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { createFramebuffer } from "../src/display/framebuffer.js";
import { createBasicBackend } from "../src/index.js";
import { parseExpression } from "../src/parser/index.js";
import { evalExpression } from "../src/vm/eval.js";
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
/** @param {number[]} nums */
const numList = (...nums) => ({ kind: "list", items: nums.map(num) });
/** @param {number} rows @param {number} cols @param {number[]} data */
const mat = (rows, cols, data) => ({ kind: "mat", rows, cols, data });

/** @param {string} src @param {unknown} expected @param {import("../src/vm/eval.js").EvalContext} [ctx] */
function expectVal(src, expected, ctx = makeCtx()) {
  assert.deepEqual(runExpr(src, ctx), { ok: true, value: expected });
}

/** @param {string} src @param {number} expected @param {number} [eps] */
function expectClose(src, expected, eps = 1e-9) {
  const res = runExpr(src);
  assert.equal(res.ok, true, `Expected ok for: ${src}`);
  if (res.ok) {
    assert.equal(res.value.kind, "num");
    if (res.value.kind === "num") {
      assert.ok(
        Math.abs(res.value.value - expected) <= eps,
        `Expected ${src} ≈ ${expected}, got ${res.value.value}`,
      );
    }
  }
}

/** @param {string} src @param {string} code @param {import("../src/vm/eval.js").EvalContext} [ctx] */
function expectErr(src, code, ctx = makeCtx()) {
  const res = runExpr(src, ctx);
  assert.equal(res.ok, false, `Expected error for: ${src}`);
  if (!res.ok) assert.equal(res.error.code, code);
}

/** @param {string} body */
function runPrgm(body) {
  const backend = createBasicBackend();
  /** @type {import("../src/files/index.js").DecodedEntry} */
  const entry = {
    folder: "main",
    name: "main",
    typeId: 0x12,
    attributes: 0,
    kind: "prgm",
    source: `main()\n:Prgm\n${body}\n:EndPrgm`,
    unknownTags: [],
  };
  const loaded = backend.load(
    {
      ok: true,
      magic: "**TI89**",
      defaultFolder: "main",
      comment: "",
      entries: [entry],
    },
    entry,
  );
  assert.equal(loaded.ok, true);
  return { status: backend.step(500), backend };
}

test("sqrt and √ evaluate non-negative roots, implicit mul, and reject invalid inputs", () => {
  expectVal("sqrt(9)", num(3));
  expectVal("sqrt(0)", num(0));
  expectVal("√(16)", num(4));
  expectVal("2√(9)", num(6));
  expectErr("sqrt(-1)", "DOMAIN_ERROR");
  expectErr("√(-4)", "DOMAIN_ERROR");
  expectErr('sqrt("9")', "TYPE_ERROR");
  expectErr("sqrt()", "ARITY_ERROR");
});

test("trig, log, rounding, sign, exact, and approx built-ins", () => {
  expectClose("sin(0)", 0);
  expectClose("cos(0)", 1);
  expectClose("tan(0)", 0);
  expectClose("sin(1)", Math.sin(1));
  expectClose("cos(1)", Math.cos(1));
  expectClose("tan(1)", Math.tan(1));
  expectClose("ln(1)", 0);
  expectClose("log(100)", 2);
  expectClose("fPart(3.75)", 0.75);
  expectClose("fPart(-3.75)", -0.75);
  expectVal("iPart(3.75)", num(3));
  expectVal("iPart(-3.75)", num(-3));
  expectVal("floor(3.7)", num(3));
  expectVal("floor(-3.2)", num(-4));
  expectVal("ceiling(3.2)", num(4));
  expectVal("ceiling(-3.7)", num(-3));
  expectVal("sign(-5)", num(-1));
  expectVal("sign(0)", num(0));
  expectVal("sign(5)", num(1));

  expectVal("exact(42)", num(42));
  expectVal("approx({1,2})", numList(1, 2));
  expectVal("exact([1,2;3,4])", mat(2, 2, [1, 2, 3, 4]));

  expectErr("ln(0)", "DOMAIN_ERROR");
  expectErr("ln(-2)", "DOMAIN_ERROR");
  expectErr("log(0)", "DOMAIN_ERROR");
  expectErr("log(-10)", "DOMAIN_ERROR");
  expectErr('sin("a")', "TYPE_ERROR");
  expectErr('ln("a")', "TYPE_ERROR");
  expectErr('log("a")', "TYPE_ERROR");
  expectErr('exact("a")', "TYPE_ERROR");
  expectErr('approx("a")', "TYPE_ERROR");
});

test("randMat generates bounded integer matrices in -9..9", () => {
  const seq = [0, 0.5, 0.9999, 0.1];
  let idx = 0;
  const ctx = makeCtx({ rng: () => seq[idx++ % seq.length] });
  expectVal("randMat(2,2)", mat(2, 2, [-9, 0, 9, -8]), ctx);

  // Default Math.random fallback when ctx.rng is omitted.
  const noRngCtx = makeCtx({ rng: undefined });
  const randRes = runExpr("randMat(2,3)", noRngCtx);
  assert.equal(randRes.ok, true);
  if (randRes.ok && randRes.value.kind === "mat") {
    assert.equal(randRes.value.rows, 2);
    assert.equal(randRes.value.cols, 3);
    assert.equal(randRes.value.data.length, 6);
    for (const v of randRes.value.data) {
      assert.ok(Number.isInteger(v) && v >= -9 && v <= 9);
    }
  }

  expectErr("randMat(0,2)", "DOMAIN_ERROR");
  expectErr("randMat(2,0)", "DOMAIN_ERROR");
  expectErr("randMat(65,1)", "DOMAIN_ERROR");
  expectErr("randMat(1,65)", "DOMAIN_ERROR");
  expectErr("randMat(1.5,2)", "DOMAIN_ERROR");
  expectErr("randMat(2,1.5)", "DOMAIN_ERROR");
  expectErr("randMat(2)", "ARITY_ERROR");
});

test("inString locates 1-based substrings with optional start", () => {
  expectVal('inString("banana","an")', num(2));
  expectVal('inString("banana","an",3)', num(4));
  expectVal('inString("banana","z")', num(0));
  expectVal('inString("banana","an",10)', num(0));
  expectVal('inString("abc","",2)', num(2));
  expectErr('inString("abc","a",0)', "DOMAIN_ERROR");
  expectErr('inString("abc","a",1.5)', "DOMAIN_ERROR");
  expectErr('inString(123,"a")', "TYPE_ERROR");
  expectErr('inString("abc",1)', "TYPE_ERROR");
  expectErr('inString("abc")', "ARITY_ERROR");
});

test("seq evaluates expressions over bounded ranges without clobbering outer locals", () => {
  const locals = new Map([
    ["x", num(99)],
    ["k", num(10)],
  ]);
  const ctx = makeCtx({ locals });
  expectVal("seq(x^2+k,x,1,4)", numList(11, 14, 19, 26), ctx);
  assert.deepEqual(locals.get("x"), num(99));

  expectVal("seq(x,x,1,5,2)", numList(1, 3, 5));
  expectVal("seq(x,x,5,1,-2)", numList(5, 3, 1));
  expectVal("seq(x,x,5,1,1)", numList());
  expectVal("seq(x,x,1,5,-1)", numList());

  expectErr("seq(x,1,1,3)", "TYPE_ERROR");
  expectErr("seq(x,main\\x,1,3)", "TYPE_ERROR");
  expectErr("seq(x,x,1/0,3)", "DIVIDE_BY_ZERO");
  expectErr("seq(x,x,1,1/0)", "DIVIDE_BY_ZERO");
  expectErr("seq(x,x,1,3,1/0)", "DIVIDE_BY_ZERO");
  expectErr('seq(x,x,"a",3)', "TYPE_ERROR");
  expectErr('seq(x,x,1,"b")', "TYPE_ERROR");
  expectErr('seq(x,x,1,3,"c")', "TYPE_ERROR");
  expectErr("seq(x,x,1,3,0)", "DOMAIN_ERROR");
  expectErr("seq(x,x,1,1005,1)", "DOMAIN_ERROR");
  expectErr("seq(1/0,x,1,2)", "DIVIDE_BY_ZERO");
  expectErr("seq(x,x,1)", "ARITY_ERROR");
});

test("sum, max, min, and mean operate on numeric lists and pairs", () => {
  expectVal("sum({1,2,3,4})", num(10));
  expectVal("sum({})", num(0));
  expectVal("max({3,9,1})", num(9));
  expectVal("min({3,9,1})", num(1));
  expectVal("max(4,7)", num(7));
  expectVal("min(4,7)", num(4));
  expectVal("mean({2,4,6})", num(4));

  expectErr("sum(5)", "TYPE_ERROR");
  expectErr('sum({1,"a"})', "TYPE_ERROR");
  expectErr("max({})", "DOMAIN_ERROR");
  expectErr("min({})", "DOMAIN_ERROR");
  expectErr("mean({})", "DOMAIN_ERROR");
  expectErr("max(5)", "TYPE_ERROR");
  expectErr('max({1,"a"})', "TYPE_ERROR");
  expectErr('max("a",2)', "TYPE_ERROR");
  expectErr('max(2,"a")', "TYPE_ERROR");
  expectErr('min("a",2)', "TYPE_ERROR");
  expectErr("mean(5)", "TYPE_ERROR");
  expectErr('mean({1,"a"})', "TYPE_ERROR");
});

test("rowDim, colDim, subMat, and colAugment inspect and transform matrices", () => {
  expectVal("rowDim([1,2,3;4,5,6])", num(2));
  expectVal("colDim([1,2,3;4,5,6])", num(3));
  expectVal("subMat([1,2,3;4,5,6;7,8,9],2,2,3,3)", mat(2, 2, [5, 6, 8, 9]));
  expectVal("subMat([1,2;3,4],1,2,1,2)", mat(1, 1, [2]));
  expectVal("colAugment([1,2;3,4],[5,6])", mat(3, 2, [1, 2, 3, 4, 5, 6]));

  expectErr("rowDim({1,2})", "TYPE_ERROR");
  expectErr("colDim({1,2})", "TYPE_ERROR");
  expectErr("subMat({1,2},1,1,1,1)", "TYPE_ERROR");
  expectErr("subMat([1,2;3,4],1.5,1,2,2)", "DOMAIN_ERROR");
  expectErr("subMat([1,2;3,4],1,1.5,2,2)", "DOMAIN_ERROR");
  expectErr("subMat([1,2;3,4],1,1,2.5,2)", "DOMAIN_ERROR");
  expectErr("subMat([1,2;3,4],1,1,2,2.5)", "DOMAIN_ERROR");
  expectErr("subMat([1,2;3,4],0,1,2,2)", "INDEX_OUT_OF_BOUNDS");
  expectErr("subMat([1,2;3,4],1,0,2,2)", "INDEX_OUT_OF_BOUNDS");
  expectErr("subMat([1,2;3,4],2,1,1,2)", "INDEX_OUT_OF_BOUNDS");
  expectErr("subMat([1,2;3,4],1,1,3,2)", "INDEX_OUT_OF_BOUNDS");
  expectErr("subMat([1,2;3,4],1,2,2,1)", "INDEX_OUT_OF_BOUNDS");
  expectErr("subMat([1,2;3,4],1,1,2,3)", "INDEX_OUT_OF_BOUNDS");
  expectErr("colAugment([1,2],[1,2,3])", "DIMENSION_MISMATCH");
  expectErr("colAugment({1,2},[1,2])", "TYPE_ERROR");
  expectErr("colAugment([1,2],{1,2})", "TYPE_ERROR");
});

test("MoveVar, Rename, NewFold, and DelFold manage folders and respect Archive", () => {
  const okRun = runPrgm(
    [
      "NewFold sub",
      "42→a",
      "Rename a,b",
      "MoveVar b,main\\c",
      "DelFold sub",
      'If getFold()≠"main" or c≠42 Then',
      "1/0",
      "EndIf",
    ].join("\n"),
  );
  assert.equal(okRun.status.state, "halted");

  // MoveVar onto self is a no-op; NewFold on existing folder switches cleanly.
  const sameRun = runPrgm(
    ["7→x", "MoveVar x,x", "NewFold main", "If x≠7 Then", "1/0", "EndIf"].join(
      "\n",
    ),
  );
  assert.equal(sameRun.status.state, "halted");

  // 3-arg TI-89 MoveVar varName, oldFolder, newFolder.
  const threeArgRun = runPrgm(
    [
      "NewFold srcf",
      "99→item",
      "NewFold dstf",
      "MoveVar item,srcf,dstf",
      "DelFold srcf",
      "If dstf\\item≠99 Then",
      "1/0",
      "EndIf",
    ].join("\n"),
  );
  assert.equal(threeArgRun.status.state, "halted");
  assert.equal(runPrgm("MoveVar a,b,c,d").status.state, "error");
  assert.equal(runPrgm("MoveVar a,main,1").status.state, "error");

  // MoveVar error cases: missing src, archived src, archived dst, bad targets, arity.
  assert.equal(runPrgm("MoveVar missing,y").status.state, "error");
  assert.equal(runPrgm("1→a\nArchive a\nMoveVar a,b").status.state, "error");
  assert.equal(
    runPrgm("1→a\n2→b\nArchive b\nMoveVar a,b").status.state,
    "error",
  );
  assert.equal(runPrgm("MoveVar a").status.state, "error");
  assert.equal(runPrgm("MoveVar 1,b").status.state, "error");
  assert.equal(runPrgm("MoveVar a,1").status.state, "error");

  // Rename error cases: missing old, archived old, existing new, archived new, qualified, arity.
  assert.equal(runPrgm("Rename missing,b").status.state, "error");
  assert.equal(runPrgm("1→a\nArchive a\nRename a,b").status.state, "error");
  assert.equal(runPrgm("1→a\n2→b\nRename a,b").status.state, "error");
  assert.equal(
    runPrgm("1→a\n2→b\nArchive b\nRename a,b").status.state,
    "error",
  );
  assert.equal(runPrgm("1→a\nRename main\\a,b").status.state, "error");
  assert.equal(runPrgm("Rename a").status.state, "error");

  // NewFold / DelFold error cases: invalid name, bad target, main, missing, non-empty, archived, arity.
  assert.equal(runPrgm("NewFold").status.state, "error");
  assert.equal(runPrgm('NewFold ""').status.state, "error");
  assert.equal(runPrgm("NewFold 1").status.state, "error");
  assert.equal(runPrgm("DelFold").status.state, "error");
  assert.equal(runPrgm("DelFold 1").status.state, "error");
  assert.equal(runPrgm("DelFold main").status.state, "error");
  assert.equal(runPrgm("DelFold ghost").status.state, "error");
  assert.equal(runPrgm("NewFold f1\n1→v\nDelFold f1").status.state, "error");
  assert.equal(
    runPrgm("NewFold f2\n1→v\nArchive v\nDelFold f2").status.state,
    "error",
  );
});

test("memory folder API edge cases directly", () => {
  const mem = createMemory();
  const locals = new Map([["lv", num(5)]]);
  assert.equal(mem.moveVar("lv", "gv", locals).ok, true);
  assert.equal(locals.has("lv"), false);
  assert.deepEqual(mem.getVar("gv"), num(5));

  assert.equal(mem.moveVar("a\\b\\c", "x").ok, false);
  assert.equal(mem.moveVar("gv", "a\\b\\c").ok, false);
  assert.equal(mem.renameVar("", "b").ok, false);
  assert.equal(mem.renameVar("gv", "a\\b").ok, false);
  assert.equal(mem.newFold("a\\b").ok, false);
  assert.equal(mem.delFold("").ok, false);
  assert.equal(mem.delFold("a\\b").ok, false);

  // MoveVar same local variable is a no-op.
  locals.set("same", num(11));
  assert.equal(mem.moveVar("same", "same", locals).ok, true);
  assert.deepEqual(locals.get("same"), num(11));

  // Deleting an inactive empty folder preserves active folder.
  assert.equal(mem.newFold("f1").ok, true);
  assert.equal(mem.newFold("f2").ok, true);
  assert.equal(mem.getFold(), "f2");
  assert.equal(mem.delFold("f1").ok, true);
  assert.equal(mem.getFold(), "f2");
});
