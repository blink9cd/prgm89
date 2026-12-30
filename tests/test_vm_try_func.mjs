/**
 * Unit and integration tests for `Try...Else...EndTry`, `ClrErr`, `PassErr`,
 * TI-89 `errornum` mapping, and synchronous user-defined `Func...EndFunc`
 * invocation inside expressions.
 */

import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { createFramebuffer } from "../src/display/framebuffer.js";
import { parseExpression, parseProgram } from "../src/parser/index.js";
import { compileProgram } from "../src/vm/compiler.js";
import {
  DEFAULT_ERRORNUM,
  errorCodeToNum,
  unwindToTryHandler,
} from "../src/vm/errors.js";
import { evalExpression } from "../src/vm/eval.js";
import { MAX_FUNC_STEPS } from "../src/vm/func_eval.js";
import { createMemory } from "../src/vm/memory.js";
import { createBasicBackend } from "../src/vm/vm.js";

/** @typedef {import("../src/files/index.js").DecodedEntry} DecodedEntry */
/** @typedef {import("../src/files/index.js").UnpackArchiveResult} UnpackArchiveResult */
/** @typedef {import("../src/vm/memory.js").StorageLike} StorageLike */

/** @returns {StorageLike} */
function makeMemStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? /** @type {string} */ (data.get(k)) : null),
    setItem: (k, v) => {
      data.set(k, v);
    },
    removeItem: (k) => {
      data.delete(k);
    },
  };
}

/** @param {DecodedEntry[]} entries @param {number} [budget] */
function runProgram(entries, budget = 2000) {
  const storage = makeMemStorage();
  const vm = createBasicBackend({ storage });
  const loadRes = vm.load(
    { ok: true, format: "89g", defaultFolder: "main", entries },
    entries[0],
  );
  assert.equal(loadRes.ok, true);
  const status = vm.step(budget);
  const raw = storage.getItem("prgm89_save_main");
  const saved = raw ? JSON.parse(raw).vars : {};
  return { status, saved, vm };
}

/** @param {string} name @param {string} source @returns {DecodedEntry} */
function makePrgm(name, source) {
  return { kind: "prgm", name, folder: "main", source, warnings: [] };
}

/** @param {string} name @param {string} source @returns {DecodedEntry} */
function makeFunc(name, source) {
  return { kind: "func", name, folder: "main", source, warnings: [] };
}

test("errorCodeToNum maps TI-89 error codes and falls back to 999", () => {
  assert.equal(errorCodeToNum("UNDEFINED_VAR"), 180);
  assert.equal(errorCodeToNum("DIVIDE_BY_ZERO"), 210);
  assert.equal(errorCodeToNum("DIV_BY_ZERO"), 210);
  assert.equal(errorCodeToNum("INDEX_OUT_OF_BOUNDS"), 250);
  assert.equal(errorCodeToNum("TYPE_ERROR"), 260);
  assert.equal(errorCodeToNum("ARCHIVED_VAR"), 290);
  assert.equal(errorCodeToNum("SYNTAX_ERROR"), 910);
  assert.equal(errorCodeToNum("UNMAPPED_CODE"), DEFAULT_ERRORNUM);
  assert.equal(errorCodeToNum("constructor"), DEFAULT_ERRORNUM);
  assert.equal(DEFAULT_ERRORNUM, 999);
});

test("unwindToTryHandler unwinds down to minDepth only", () => {
  const emptyProg = {
    name: "p",
    kind: /** @type {const} */ ("prgm"),
    params: [],
    ops: [],
    labels: new Map(),
    labelTryDepth: new Map(),
  };
  const f0 = {
    program: emptyProg,
    pc: 1,
    locals: new Map(),
    forStates: new Map(),
    tryStack: [7],
  };
  const f1 = {
    program: emptyProg,
    pc: 2,
    locals: new Map(),
    forStates: new Map(),
    tryStack: [],
  };
  const stack = [f0, f1];
  assert.equal(unwindToTryHandler(stack, 1), false);
  assert.equal(stack.length, 2);
  assert.equal(unwindToTryHandler(stack, 0), true);
  assert.equal(stack.length, 1);
  assert.equal(f0.pc, 7);
  assert.equal(f0.tryStack.length, 0);
});

test("evalExpression exposes errornum (shadowable) and invokes callUserFunc", () => {
  const mem = createMemory();
  const fb = createFramebuffer();
  const parsedErr = parseExpression("errornum");
  assert.equal(parsedErr.ok, true);
  if (!parsedErr.ok) return;

  const r0 = evalExpression(parsedErr.expr, {
    mem,
    fb,
    locals: null,
    keyQueue: [],
  });
  assert.deepEqual(r0, { ok: true, value: { kind: "num", value: 0 } });

  const r210 = evalExpression(parsedErr.expr, {
    mem,
    fb,
    locals: null,
    keyQueue: [],
    errornum: 210,
  });
  assert.deepEqual(r210, { ok: true, value: { kind: "num", value: 210 } });

  const locals = new Map([
    ["errornum", /** @type {const} */ ({ kind: "num", value: 42 })],
  ]);
  const rShadow = evalExpression(parsedErr.expr, {
    mem,
    fb,
    locals,
    keyQueue: [],
    errornum: 210,
  });
  assert.deepEqual(rShadow, { ok: true, value: { kind: "num", value: 42 } });

  const parsedCall = parseExpression("myfn(2, 3)");
  assert.equal(parsedCall.ok, true);
  if (!parsedCall.ok) return;
  const rUser = evalExpression(parsedCall.expr, {
    mem,
    fb,
    locals: null,
    keyQueue: [],
    callUserFunc: (name, args) => {
      assert.equal(name, "myfn");
      const a = args[0].kind === "num" ? args[0].value : 0;
      const b = args[1].kind === "num" ? args[1].value : 0;
      return { ok: true, value: { kind: "num", value: a + b } };
    },
  });
  assert.deepEqual(rUser, { ok: true, value: { kind: "num", value: 5 } });

  const parsedBadArg = parseExpression("myfn(nope)");
  assert.equal(parsedBadArg.ok, true);
  if (!parsedBadArg.ok) return;
  const rBadArg = evalExpression(parsedBadArg.expr, {
    mem,
    fb,
    locals: null,
    keyQueue: [],
    callUserFunc: () => ({ ok: true, value: { kind: "num", value: 0 } }),
  });
  assert.equal(rBadArg.ok, false);
  if (!rBadArg.ok) assert.equal(rBadArg.error.code, "UNDEFINED_VAR");
});

test("compiler propagates errors inside Try and Else bodies", () => {
  for (const src of [
    "Prgm\nTry\nExit\nElse\nEndTry\nEndPrgm",
    "Prgm\nTry\nElse\nExit\nEndTry\nEndPrgm",
  ]) {
    const parsed = parseProgram(src);
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      const comp = compileProgram(parsed.ast, "p");
      assert.equal(comp.ok, false);
      if (!comp.ok) assert.equal(comp.error.code, "SYNTAX_ERROR");
    }
  }
});

test("Try...Else...EndTry catches runtime errors, sets errornum, and handles ClrErr/PassErr", () => {
  const { status, saved } = runProgram([
    makePrgm(
      "main",
      [
        "Prgm",
        "0→okrun",
        "Try",
        "  1→okrun",
        "Else",
        "  99→okrun",
        "EndTry",
        "Try",
        "  undefvar→a",
        "Else",
        "  errornum→eundef",
        "  ClrErr",
        "  errornum→ecleared",
        "  PassErr",
        "EndTry",
        "Try",
        "  1/0→b",
        "Else",
        "  errornum→ediv",
        "  ClrErr",
        "EndTry",
        "{1,2}→lst",
        "Try",
        "  lst[5]→c",
        "Else",
        "  errornum→ebounds",
        "  ClrErr",
        "EndTry",
        "1→locked",
        "Archive locked",
        "Try",
        "  2→locked",
        "Else",
        "  errornum→earch",
        "  ClrErr",
        "EndTry",
        "Try",
        '  expr("1+")→d',
        "Else",
        "  errornum→esyn",
        "  ClrErr",
        "EndTry",
        "EndPrgm",
      ].join("\n"),
    ),
  ]);
  assert.equal(status.state, "halted");
  assert.equal(saved.okrun.value.value, 1);
  assert.equal(saved.eundef.value.value, 180);
  assert.equal(saved.ecleared.value.value, 0);
  assert.equal(saved.ediv.value.value, 210);
  assert.equal(saved.ebounds.value.value, 250);
  assert.equal(saved.earch.value.value, 290);
  assert.equal(saved.esyn.value.value, 910);
});

test("PassErr re-throws to outer Try and halts VM when uncaught, and unwinds subprograms", () => {
  const nested = runProgram([
    makePrgm(
      "main",
      [
        "Prgm",
        "Try",
        "  Try",
        "    boom()",
        "  Else",
        "    PassErr",
        "  EndTry",
        "Else",
        "  errornum→caught",
        "  ClrErr",
        "EndTry",
        "EndPrgm",
      ].join("\n"),
    ),
    makePrgm("boom", "boom()\nPrgm\n1/0→x\nEndPrgm"),
  ]);
  assert.equal(nested.status.state, "halted");
  assert.equal(nested.saved.caught.value.value, 210);

  const uncaught = runProgram([
    makePrgm(
      "main",
      ["Prgm", "Try", "  1/0→x", "Else", "  PassErr", "EndTry", "EndPrgm"].join(
        "\n",
      ),
    ),
  ]);
  assert.equal(uncaught.status.state, "error");
  if (uncaught.status.state === "error") {
    assert.equal(uncaught.status.error.code, "DIVIDE_BY_ZERO");
  }
});

test("User-defined Func...EndFunc evaluates in expressions with recursion, Try, and subprograms", () => {
  const { status, saved } = runProgram([
    makePrgm(
      "main",
      [
        "Prgm",
        "double(21)+1→r1",
        "fact(5)→r2",
        "safeDiv(10, 0)→r3",
        "safeDiv(10, 2)→r4",
        "withSub(3)→r5",
        "errDiv(10, 0)+errornum→r7",
        "ClrErr",
        "Try",
        "  rethrowDiv(0)→r6",
        "Else",
        "  errornum→e6",
        "  ClrErr",
        "EndTry",
        "EndPrgm",
      ].join("\n"),
    ),
    makeFunc("double", "double(x)\nFunc\nReturn x*2\nEndFunc"),
    makeFunc(
      "fact",
      [
        "fact(n)",
        "Func",
        "If n≤1 Then",
        "  Return 1",
        "EndIf",
        "Return n*fact(n-1)",
        "EndFunc",
      ].join("\n"),
    ),
    makeFunc(
      "safeDiv",
      [
        "safeDiv(a,b)",
        "Func",
        "Try",
        "  Return a/b",
        "Else",
        "  ClrErr",
        "  Return -1",
        "EndTry",
        "EndFunc",
      ].join("\n"),
    ),
    makeFunc(
      "rethrowDiv",
      [
        "rethrowDiv(x)",
        "Func",
        "Try",
        "  Return 1/x",
        "Else",
        "  PassErr",
        "EndTry",
        "EndFunc",
      ].join("\n"),
    ),
    makeFunc(
      "withSub",
      ["withSub(x)", "Func", "helper(x)", "Return gval+1", "EndFunc"].join(
        "\n",
      ),
    ),
    makePrgm("helper", "helper(v)\nPrgm\nv*10→gval\nEndPrgm"),
    makeFunc(
      "errDiv",
      "errDiv(a,b)\nFunc\nTry\nReturn a/b\nElse\nReturn -1\nEndTry\nEndFunc",
    ),
  ]);
  assert.equal(status.state, "halted");
  assert.equal(saved.r1.value.value, 43);
  assert.equal(saved.r2.value.value, 120);
  assert.equal(saved.r3.value.value, -1);
  assert.equal(saved.r4.value.value, 5);
  assert.equal(saved.r5.value.value, 31);
  assert.equal(saved.r7.value.value, 209);
  assert.equal(saved.e6.value.value, 210);
});

test("User-defined Func enforces arity, compile errors, depth, step budget, return, and no-UI", () => {
  /** @param {string} call @param {string | null} fn @param {string} code @returns {[string, DecodedEntry[], string]} */
  const c = (call, fn, code) => [
    call,
    fn
      ? [
          makePrgm("main", `Prgm\n${call}→x\nEndPrgm`),
          makeFunc(call.split("(")[0], fn),
        ]
      : [makePrgm("main", `Prgm\n${call}→x\nEndPrgm`)],
    code,
  ];
  /** @type {Array<[string, DecodedEntry[], string]>} */
  const cases = [
    c("nosuch(1)", null, "UNKNOWN_FUNCTION"),
    [
      "prgm in expr",
      [
        makePrgm("main", "Prgm\nmyprgm()→x\nEndPrgm"),
        makePrgm("myprgm", "myprgm()\nPrgm\n1→a\nEndPrgm"),
      ],
      "UNKNOWN_FUNCTION",
    ],
    c("dbl(1,2)", "dbl(a)\nFunc\nReturn a*2\nEndFunc", "ARITY_ERROR"),
    c("bad()", "bad()\nFunc\n1→2\nEndFunc", "SYNTAX_ERROR"),
    c("inf(1)", "inf(n)\nFunc\nReturn inf(n+1)\nEndFunc", "MAX_CALL_DEPTH"),
    c("spin()", "spin()\nFunc\nLoop\nEndLoop\nEndFunc", "RUNTIME_ERROR"),
    c("noret()", "noret()\nFunc\n1→a\nEndFunc", "RUNTIME_ERROR"),
    c("emptyret()", "emptyret()\nFunc\nReturn\nEndFunc", "RUNTIME_ERROR"),
    c("badret()", "badret()\nFunc\nReturn 1/0\nEndFunc", "DIVIDE_BY_ZERO"),
    c("stopf()", "stopf()\nFunc\nStop\nEndFunc", "RUNTIME_ERROR"),
    c("pausef()", "pausef()\nFunc\nPause\nReturn 1\nEndFunc", "RUNTIME_ERROR"),
    c(
      "popupf()",
      'popupf()\nFunc\nPopUp {"A"},c\nReturn c\nEndFunc',
      "RUNTIME_ERROR",
    ),
    c(
      "inputf()",
      'inputf()\nFunc\nInputStr "Name?", n\nReturn n\nEndFunc',
      "RUNTIME_ERROR",
    ),
  ];

  assert.equal(MAX_FUNC_STEPS, 5000);
  for (const [label, entries, expectedCode] of cases) {
    const { status } = runProgram(entries);
    assert.equal(status.state, "error", `Expected error for ${label}`);
    if (status.state === "error") {
      assert.equal(
        status.error.code,
        expectedCode,
        `Unexpected error code for ${label}: ${status.error.message}`,
      );
    }
  }
});

test("Exit and Cycle inside Try pop inner tryStack without breaking outer Try", () => {
  const exitRes = runProgram([
    makePrgm(
      "main",
      "Prgm\n0→inner\nFor i,1,3\nTry\nExit\nElse\n1→inner\nEndTry\nEndFor\n1/0→boom\nEndPrgm",
    ),
  ]);
  assert.equal(exitRes.status.state, "error");
  assert.equal(exitRes.saved.inner, undefined);

  const cycleRes = runProgram([
    makePrgm(
      "main",
      "Prgm\n0→inner\nTry\nFor i,1,3\nTry\nCycle\nElse\n1→inner\nEndTry\nEndFor\n1/0→boom\nElse\nerrornum→outer\nClrErr\nEndTry\nEndPrgm",
    ),
  ]);
  assert.equal(cycleRes.status.state, "halted");
  assert.equal(cycleRes.saved.inner.value.value, 0);
  assert.equal(cycleRes.saved.outer.value.value, 210);
});

test("Branching Func recursion shares MAX_FUNC_STEPS budget and fails fast", () => {
  const { status } = runProgram([
    makePrgm("main", "Prgm\nbranch(15)→x\nEndPrgm"),
    makeFunc(
      "branch",
      "branch(n)\nFunc\nIf n≤0 Then\nReturn 1\nEndIf\nReturn branch(n-1)+branch(n-1)\nEndFunc",
    ),
  ]);
  assert.equal(status.state, "error");
  if (status.state === "error") {
    assert.equal(status.error.code, "RUNTIME_ERROR");
  }
});

test("parseProgram never throws on Try/Func keyword combinations (fast-check)", () => {
  const tokens = [
    "Try",
    "Else",
    "EndTry",
    "ClrErr",
    "PassErr",
    "Func",
    "EndFunc",
    "Return",
    "errornum",
    "1/0",
    "x→a",
    "\n",
    ":",
  ];
  fc.assert(
    fc.property(
      fc.array(fc.constantFrom(...tokens), { maxLength: 30 }),
      (parts) => {
        const res = parseProgram(parts.join(" "));
        assert.equal(typeof res.ok, "boolean");
      },
    ),
    { numRuns: 200 },
  );
});
