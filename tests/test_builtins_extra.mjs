/**
 * Tests for Milestone 7 Task 2 math, angle-mode, setup commands, and extra built-ins.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { createFramebuffer } from "../src/display/framebuffer.js";
import { createBasicBackend } from "../src/index.js";
import { parseExpression } from "../src/parser/index.js";
import { createProgramCache } from "../src/vm/compiler.js";
import { evalExpression } from "../src/vm/eval.js";
import { createMemory } from "../src/vm/memory.js";

/** @param {Partial<import("../src/vm/eval.js").EvalContext>} [overrides] */
function makeCtx(overrides = {}) {
  return {
    mem: createMemory(),
    fb: createFramebuffer(),
    locals: null,
    keyQueue: [],
    modeSettings: new Map(),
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

/**
 * @param {string} body
 */
function runProg(body) {
  /** @type {Map<string, string>} */
  const map = new Map();
  const storage = {
    getItem: (/** @type {string} */ k) =>
      map.has(k) ? /** @type {string} */ (map.get(k)) : null,
    setItem: (/** @type {string} */ k, /** @type {string} */ v) => {
      map.set(k, v);
    },
    removeItem: (/** @type {string} */ k) => {
      map.delete(k);
    },
  };
  const backend = createBasicBackend({ storage });
  /** @type {import("../src/files/index.js").DecodedEntry} */
  const entry = {
    folder: "demo",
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
      defaultFolder: "demo",
      comment: "",
      entries: [entry],
    },
    entry,
  );
  assert.equal(loaded.ok, true);
  const status = backend.step(1000);
  const raw = map.get("prgm89_save_demo");
  const saved = raw ? JSON.parse(raw).vars : {};
  return { status, saved, backend };
}

test("angle mode (DEGREE vs RADIAN) governs sin, cos, tan and getMode/setMode", () => {
  const ctx = makeCtx();
  assert.deepEqual(runExpr('getMode("Angle")', ctx), {
    ok: true,
    value: { kind: "str", value: "RADIAN" },
  });
  assert.deepEqual(runExpr('setMode("Angle", "DEGREE")', ctx), {
    ok: true,
    value: { kind: "str", value: "" },
  });
  assert.deepEqual(runExpr('getMode("angle")', ctx), {
    ok: true,
    value: { kind: "str", value: "DEGREE" },
  });

  const s90 = runExpr("sin(90)", ctx);
  assert.equal(s90.ok, true);
  if (s90.ok && s90.value.kind === "num") {
    assert.ok(Math.abs(s90.value.value - 1) < 1e-12);
  }
  const c180 = runExpr("cos(180)", ctx);
  assert.equal(c180.ok, true);
  if (c180.ok && c180.value.kind === "num") {
    assert.ok(Math.abs(c180.value.value + 1) < 1e-12);
  }
  const t45 = runExpr("tan(45)", ctx);
  assert.equal(t45.ok, true);
  if (t45.ok && t45.value.kind === "num") {
    assert.ok(Math.abs(t45.value.value - 1) < 1e-12);
  }

  // 1-arg list setMode & varargs even-pair setMode
  const rList = runExpr(
    'setMode({"Angle","RADIAN","Graph","PARAMETRIC"})',
    ctx,
  );
  assert.deepEqual(rList, {
    ok: true,
    value: {
      kind: "list",
      items: [
        { kind: "str", value: "DEGREE" },
        { kind: "str", value: "" },
      ],
    },
  });
  const rVar = runExpr('setMode("Angle","DEGREE","Graph","FUNCTION")', ctx);
  assert.deepEqual(rVar, {
    ok: true,
    value: {
      kind: "list",
      items: [
        { kind: "str", value: "RADIAN" },
        { kind: "str", value: "PARAMETRIC" },
      ],
    },
  });

  assert.equal(runExpr('setMode("Angle","DEGREE","Odd")', ctx).ok, false);
  assert.equal(runExpr('setMode({"OnlyOne"})', ctx).ok, false);
  assert.equal(runExpr("setMode(123)", ctx).ok, false);
  assert.equal(runExpr("getMode(123)", ctx).ok, false);
});

test("element-wise unary math functions work on lists and matrices", () => {
  assert.deepEqual(runExpr("abs({-1, 2, -3})"), {
    ok: true,
    value: {
      kind: "list",
      items: [
        { kind: "num", value: 1 },
        { kind: "num", value: 2 },
        { kind: "num", value: 3 },
      ],
    },
  });
  assert.deepEqual(runExpr("int([1.9, -1.2; 3.5, 0.1])"), {
    ok: true,
    value: { kind: "mat", rows: 2, cols: 2, data: [1, -2, 3, 0] },
  });
  assert.deepEqual(runExpr("sqrt({4, 9})"), {
    ok: true,
    value: {
      kind: "list",
      items: [
        { kind: "num", value: 2 },
        { kind: "num", value: 3 },
      ],
    },
  });
  assert.deepEqual(runExpr("round({1.234, 5.678}, 1)"), {
    ok: true,
    value: {
      kind: "list",
      items: [
        { kind: "num", value: 1.2 },
        { kind: "num", value: 5.7 },
      ],
    },
  });
  assert.deepEqual(runExpr("floor({1.7, -1.2})"), {
    ok: true,
    value: {
      kind: "list",
      items: [
        { kind: "num", value: 1 },
        { kind: "num", value: -2 },
      ],
    },
  });
  assert.deepEqual(runExpr("ceiling([1.1, 2.0])"), {
    ok: true,
    value: { kind: "mat", rows: 1, cols: 2, data: [2, 2] },
  });
  assert.deepEqual(runExpr("sign({-5, 0, 5})"), {
    ok: true,
    value: {
      kind: "list",
      items: [
        { kind: "num", value: -1 },
        { kind: "num", value: 0 },
        { kind: "num", value: 1 },
      ],
    },
  });
  assert.deepEqual(runExpr("iPart({2.9, -2.9})"), {
    ok: true,
    value: {
      kind: "list",
      items: [
        { kind: "num", value: 2 },
        { kind: "num", value: -2 },
      ],
    },
  });
  assert.equal(runExpr("sqrt({4, -1})").ok, false);
  assert.equal(runExpr("ln([1, 0])").ok, false);
});

test("when(), remain(), format(), ptTest(), list▶mat(), mat▶list(), and optional subMat bounds", () => {
  // Lazy when(): does not evaluate false branch
  assert.deepEqual(runExpr("when(1=1, 42, 1/0)"), {
    ok: true,
    value: { kind: "num", value: 42 },
  });
  assert.deepEqual(runExpr("when(1=2, 1/0, 99)"), {
    ok: true,
    value: { kind: "num", value: 99 },
  });
  assert.equal(runExpr("when(1, 2)").ok, false);

  // remain()
  assert.deepEqual(runExpr("remain(-7, 3)"), {
    ok: true,
    value: { kind: "num", value: -1 },
  });
  assert.deepEqual(runExpr("remain(7, 3)"), {
    ok: true,
    value: { kind: "num", value: 1 },
  });
  assert.equal(runExpr("remain(7, 0)").ok, false);

  // format()
  assert.deepEqual(runExpr('format(3.14159, "F2")'), {
    ok: true,
    value: { kind: "str", value: "3.14" },
  });
  assert.deepEqual(runExpr('format(1234, "S2")'), {
    ok: true,
    value: { kind: "str", value: "1.23e+3" },
  });
  assert.deepEqual(runExpr('format(42, "G")'), {
    ok: true,
    value: { kind: "str", value: "42" },
  });
  assert.deepEqual(runExpr("format(42)"), {
    ok: true,
    value: { kind: "str", value: "42" },
  });
  assert.equal(runExpr('format(42, "Z9")').ok, false);

  // ptTest()
  const rPt = runProg(
    ":ClrDraw\n:PtOn 0, 0\n:ptTest(0, 0)→hit\n:ptTest(5, 5)→miss",
  );
  assert.equal(rPt.status.state, "halted");
  assert.equal(rPt.saved.hit.value.value, true);
  assert.equal(rPt.saved.miss.value.value, false);

  // list▶mat and mat▶list
  assert.deepEqual(runExpr("list▶mat({1,2,3,4,5}, 2)"), {
    ok: true,
    value: { kind: "mat", rows: 3, cols: 2, data: [1, 2, 3, 4, 5, 0] },
  });
  assert.deepEqual(runExpr("list▶mat({1,2,3})"), {
    ok: true,
    value: { kind: "mat", rows: 1, cols: 3, data: [1, 2, 3] },
  });
  assert.deepEqual(runExpr("mat▶list([1,2;3,4])"), {
    ok: true,
    value: {
      kind: "list",
      items: [
        { kind: "num", value: 1 },
        { kind: "num", value: 2 },
        { kind: "num", value: 3 },
        { kind: "num", value: 4 },
      ],
    },
  });

  // subMat optional trailing bounds
  assert.deepEqual(runExpr("subMat([1,2,3;4,5,6], 2, 2)"), {
    ok: true,
    value: { kind: "mat", rows: 1, cols: 2, data: [5, 6] },
  });
  assert.deepEqual(runExpr("subMat([1,2,3;4,5,6], 2)"), {
    ok: true,
    value: { kind: "mat", rows: 1, cols: 3, data: [4, 5, 6] },
  });
  assert.deepEqual(runExpr("subMat([1,2;3,4])"), {
    ok: true,
    value: { kind: "mat", rows: 2, cols: 2, data: [1, 2, 3, 4] },
  });
});

test("FnOff/FnOn/PlotsOff/PlotsOn/ZoomStd/Fill/Lock/Unlock and RandSeed", () => {
  const r = runProg(
    [
      ":FnOff",
      ":FnOn 1",
      ":PlotsOff",
      ":PlotsOn 1",
      ":0→xmin",
      ":5→xmax",
      ":ZoomStd",
      ":{1,2,3}→lst",
      ":Fill 9, lst",
      ":[[1,2][3,4]]→m",
      ":Fill 5, m",
      ":10→v",
      ":Lock v",
      ":Try",
      ":  20→v",
      ":Else",
      ":  errornum→lockerr",
      ":  ClrErr",
      ":EndTry",
      ":Unlock v",
      ":20→v",
      ":RandSeed 12345",
      ":rand()→r1",
      ":RandSeed 12345",
      ":rand()→r2",
    ].join("\n"),
  );
  assert.equal(r.status.state, "halted");
  assert.equal(r.saved.xmin.value.value, -10);
  assert.equal(r.saved.xmax.value.value, 10);
  assert.equal(r.saved.ymin.value.value, -10);
  assert.equal(r.saved.ymax.value.value, 10);
  assert.deepEqual(r.saved.lst.value, {
    kind: "list",
    items: [
      { kind: "num", value: 9 },
      { kind: "num", value: 9 },
      { kind: "num", value: 9 },
    ],
  });
  assert.deepEqual(r.saved.m.value, {
    kind: "mat",
    rows: 2,
    cols: 2,
    data: [5, 5, 5, 5],
  });
  assert.equal(r.saved.lockerr.value.value, 290);
  assert.equal(r.saved.v.value.value, 20);
  assert.equal(r.saved.r1.value.value, r.saved.r2.value.value);
});

test("edge and error branches for extra built-ins, setup commands, matrix mul, and program cache", () => {
  const ctx = makeCtx();
  // getMode unset non-angle key & missing modeSettings
  assert.deepEqual(runExpr('getMode("Graph")', ctx), {
    ok: true,
    value: { kind: "str", value: "" },
  });
  assert.deepEqual(
    runExpr('getMode("Angle")', makeCtx({ modeSettings: undefined })),
    {
      ok: true,
      value: { kind: "str", value: "RADIAN" },
    },
  );
  // setMode non-string key/value & missing modeSettings
  assert.equal(runExpr('setMode("Angle", 1)', ctx).ok, false);
  assert.equal(runExpr('setMode(1, "DEGREE")', ctx).ok, false);
  assert.equal(runExpr('setMode({"Angle", 1})', ctx).ok, false);
  assert.deepEqual(
    runExpr('setMode("Angle", "DEGREE")', makeCtx({ modeSettings: undefined })),
    { ok: true, value: { kind: "str", value: "" } },
  );

  // when() condition error
  assert.equal(runExpr("when(undefVar, 1, 2)", ctx).ok, false);
  // ptTest() errors & degenerate window
  assert.equal(runExpr('ptTest("a", 0)', ctx).ok, false);
  assert.equal(runExpr('ptTest(0, "b")', ctx).ok, false);
  const degenCtx = makeCtx();
  degenCtx.mem.setVar("xmin", { kind: "num", value: 5 });
  degenCtx.mem.setVar("xmax", { kind: "num", value: 5 });
  assert.deepEqual(runExpr("ptTest(5, 0)", degenCtx), {
    ok: true,
    value: { kind: "bool", value: false },
  });

  // remain() type errors
  assert.equal(runExpr('remain("a", 2)', ctx).ok, false);
  assert.equal(runExpr('remain(2, "b")', ctx).ok, false);

  // format() edge & error cases
  assert.equal(runExpr('format("a", "F2")', ctx).ok, false);
  assert.equal(runExpr("format(1, 2)", ctx).ok, false);
  assert.equal(runExpr('format(1, "F15")', ctx).ok, false);
  assert.deepEqual(runExpr('format(7, "")', ctx), {
    ok: true,
    value: { kind: "str", value: "7" },
  });

  // randSeed() built-in function form & type error
  let seeded = 0;
  const seedCtx = makeCtx({
    seedRng: (s) => {
      seeded = s;
    },
  });
  assert.deepEqual(runExpr("randSeed(77)", seedCtx), {
    ok: true,
    value: { kind: "num", value: 77 },
  });
  assert.equal(seeded, 77);
  assert.equal(runExpr("randSeed(77)", makeCtx()).ok, true);
  assert.equal(runExpr('randSeed("x")', ctx).ok, false);

  // list▶mat and mat▶list error paths
  for (const bad of [
    "list▶mat(42)",
    "list▶mat({})",
    'list▶mat({"a"})',
    "list▶mat({1,2}, 0)",
    "list▶mat({1,2}, 1.5)",
    'list▶mat({1,2}, "a")',
    "list▶mat(newList(200), 1)",
    "list▶mat({1,2}, 200)",
    "mat▶list(42)",
    "mat▶list(newMat(65, 65))",
  ]) {
    assert.equal(runExpr(bad, ctx).ok, false, `expected error for ${bad}`);
  }

  // Matrix multiply overflow & infinity operand
  assert.equal(runExpr("[1e308]*[1e308]", ctx).ok, false);
  assert.deepEqual(runExpr("[∞]*[2]", ctx), {
    ok: true,
    value: { kind: "mat", rows: 1, cols: 1, data: [Number.POSITIVE_INFINITY] },
  });
  assert.deepEqual(runExpr("[2]*[∞]", ctx), {
    ok: true,
    value: { kind: "mat", rows: 1, cols: 1, data: [Number.POSITIVE_INFINITY] },
  });

  // Setup command error paths: Fill, Lock/Unlock, ZoomStd, FnOff, RandSeed
  for (const bad of [
    ":FnOff badvar",
    ":0→xmin\n:Archive xmin\n:ZoomStd",
    ":Fill 1",
    ":Fill badvar, x",
    ":Fill 1, #(1)",
    ":Fill 1, missing",
    ":5→n\n:Fill 1, n",
    ':[[1,2][3,4]]→m\n:Fill "a", m',
    ":Lock",
    ":Lock #(1)",
    ":Lock missing",
    ":Unlock missing",
    ":RandSeed",
    ":RandSeed badvar",
    ':RandSeed "a"',
  ]) {
    assert.equal(
      runProg(bad).status.state,
      "error",
      `expected error for ${bad}`,
    );
  }

  // createProgramCache invalidates when source changes under same folder\name
  const cache = createProgramCache();
  const c1 = cache.get("main", "p", "p()\n:Prgm\n:1→a\n:EndPrgm");
  const c2 = cache.get("main", "p", "p()\n:Prgm\n:1→a\n:EndPrgm");
  const c3 = cache.get("main", "p", "p()\n:Prgm\n:2→a\n:EndPrgm");
  assert.equal(c1.ok && c2.ok && c3.ok, true);
  if (c1.ok && c2.ok && c3.ok) {
    assert.equal(c1.program, c2.program);
    assert.notEqual(c1.program, c3.program);
  }
});
