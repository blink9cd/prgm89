/**
 * Hardening tests for TI-89 BASIC VM execution safety, control-flow unwinding,
 * matrix/expression semantics, memory persistence, shims, and UI edge cases.
 */

import assert from "node:assert/strict";
import test from "node:test";
import {
  createFramebuffer,
  LCD_WIDTH,
  TOOLBAR_HEIGHT,
} from "../src/display/framebuffer.js";
import { createBasicBackend, TI89_KEYS } from "../src/index.js";
import { parseExpression } from "../src/parser/index.js";
import { errorCodeToNum } from "../src/vm/errors.js";
import { evalExpression } from "../src/vm/eval.js";
import { createMemory } from "../src/vm/memory.js";

/**
 * @param {import("../src/files/index.js").DecodedEntry[]} entries
 * @param {string} [defaultFolder]
 * @returns {import("../src/files/index.js").UnpackArchiveResult}
 */
function makeArchive(entries, defaultFolder = "demo") {
  return {
    ok: true,
    magic: "**TI89**",
    defaultFolder,
    comment: "",
    entries,
  };
}

/**
 * @param {string} name
 * @param {string} source
 * @param {string} [folder]
 * @returns {import("../src/files/index.js").DecodedEntry}
 */
function prgm(name, source, folder = "demo") {
  return {
    folder,
    name,
    typeId: 0x12,
    attributes: 0,
    kind: "prgm",
    source,
    unknownTags: [],
  };
}

/** @returns {{ map: Map<string, string>, storage: import("../src/vm/memory.js").StorageLike }} */
function makeStorage() {
  /** @type {Map<string, string>} */
  const map = new Map();
  return {
    map,
    storage: {
      getItem: (k) => (map.has(k) ? /** @type {string} */ (map.get(k)) : null),
      setItem: (k, v) => {
        map.set(k, v);
      },
      removeItem: (k) => {
        map.delete(k);
      },
    },
  };
}

/**
 * @param {string} body
 * @param {import("../src/files/index.js").DecodedEntry[]} [extra]
 */
function runProg(body, extra = []) {
  const { map, storage } = makeStorage();
  const backend = createBasicBackend({ storage });
  const entry = prgm("main", `main()\n:Prgm\n${body}\n:EndPrgm`);
  const loaded = backend.load(makeArchive([entry, ...extra]), entry);
  assert.equal(loaded.ok, true);
  const status = backend.step(2000);
  const raw = map.get("prgm89_save_demo");
  const saved = raw ? JSON.parse(raw).vars : {};
  return { status, saved, backend, map, storage };
}

/** @param {string} src @param {Partial<import("../src/vm/eval.js").EvalContext>} [overrides] */
function runExpr(src, overrides = {}) {
  const parsed = parseExpression(src);
  assert.equal(parsed.ok, true, `Failed to parse: ${src}`);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return evalExpression(parsed.expr, {
    mem: createMemory(),
    fb: createFramebuffer(),
    locals: null,
    keyQueue: [],
    ...overrides,
  });
}

test("errorCodeToNum maps INVALID_VAR_NAME, MAX_CALL_DEPTH, and MAX_DEPTH/MAX_DEPTH_EXCEEDED", () => {
  assert.equal(errorCodeToNum("INVALID_VAR_NAME"), 750);
  assert.equal(errorCodeToNum("MAX_CALL_DEPTH"), 670);
  assert.equal(errorCodeToNum("MAX_DEPTH"), 830);
  assert.equal(errorCodeToNum("MAX_DEPTH_EXCEEDED"), 830);
});

test("Goto and Toolbar unwind frame.tryStack when jumping out of Try blocks", () => {
  // Goto out of Try: subsequent error must NOT be caught by the exited Try's Else
  const r1 = runProg(
    [
      ":0→caught",
      ":Try",
      ":  Goto escaped",
      ":Else",
      ":  1→caught",
      ":EndTry",
      ":Lbl escaped",
      ":1/0→boom",
    ].join("\n"),
  );
  assert.equal(r1.status.state, "error");
  assert.equal(r1.saved.caught?.value?.value ?? 0, 0);

  // Goto out of nested Try into outer Try keeps outer Try active
  const r2 = runProg(
    [
      ":0→inner",
      ":0→outer",
      ":Try",
      ":  Try",
      ":    Goto mid",
      ":  Else",
      ":    1→inner",
      ":  EndTry",
      ":  Lbl mid",
      ":  1/0→boom",
      ":Else",
      ":  errornum→outer",
      ":  ClrErr",
      ":EndTry",
    ].join("\n"),
  );
  assert.equal(r2.status.state, "halted");
  assert.equal(r2.saved.inner.value.value, 0);
  assert.equal(r2.saved.outer.value.value, 210);

  // selectToolbar out of Try also unwinds tryStack
  const { map, storage } = makeStorage();
  const backend = createBasicBackend({ storage });
  const entry = prgm(
    "main",
    [
      "main()",
      ":Prgm",
      ":0→caught",
      ":Try",
      ":  Toolbar",
      ':    Title "Go", outlbl',
      ":  EndTbar",
      ":Else",
      ":  1→caught",
      ":EndTry",
      ":Lbl outlbl",
      ":1/0→boom",
      ":EndPrgm",
    ].join("\n"),
  );
  assert.equal(backend.load(makeArchive([entry]), entry).ok, true);
  assert.equal(backend.step(100).state, "waiting_toolbar");
  backend.selectToolbar("outlbl");
  const st = backend.step(100);
  assert.equal(st.state, "error");
  const raw = map.get("prgm89_save_demo");
  const saved = raw ? JSON.parse(raw).vars : {};
  assert.equal(saved.caught.value.value, 0);
});

test("For loop rejects step === 0 with DOMAIN_ERROR instead of hanging", () => {
  const r = runProg(":For i, 1, 5, 0\n:EndFor");
  assert.equal(r.status.state, "error");
  if (r.status.state === "error") {
    assert.equal(r.status.error.code, "DOMAIN_ERROR");
  }
});

test("allocation caps bound newList, newMat, augment, colAugment, and string &", () => {
  const rList = runExpr("newList(4097)");
  assert.equal(rList.ok, false);
  if (!rList.ok) assert.equal(rList.error.code, "DOMAIN_ERROR");

  const rMat1 = runExpr("newMat(129, 1)");
  assert.equal(rMat1.ok, false);
  if (!rMat1.ok) assert.equal(rMat1.error.code, "DOMAIN_ERROR");

  const rMat2 = runExpr("newMat(1, 129)");
  assert.equal(rMat2.ok, false);
  if (!rMat2.ok) assert.equal(rMat2.error.code, "DOMAIN_ERROR");

  const rAugList = runExpr("augment(newList(3000), newList(2000))");
  assert.equal(rAugList.ok, false);
  if (!rAugList.ok) assert.equal(rAugList.error.code, "DOMAIN_ERROR");

  const rAugMat = runExpr("augment(newMat(1, 100), newMat(1, 30))");
  assert.equal(rAugMat.ok, false);
  if (!rAugMat.ok) assert.equal(rAugMat.error.code, "DOMAIN_ERROR");

  const rColAug = runExpr("colAugment(newMat(100, 1), newMat(30, 1))");
  assert.equal(rColAug.ok, false);
  if (!rColAug.ok) assert.equal(rColAug.error.code, "DOMAIN_ERROR");

  const mem = createMemory();
  mem.setVar("big", { kind: "str", value: "a".repeat(40000) });
  const rStr = runExpr("big & big", { mem });
  assert.equal(rStr.ok, false);
  if (!rStr.ok) assert.equal(rStr.error.code, "DOMAIN_ERROR");
});

test("true matrix multiplication A * B vs element-wise A .* B and 1D matrix row assignment", () => {
  const mul = runExpr("[1,2,3;4,5,6]*[7,8;9,10;11,12]");
  assert.deepEqual(mul, {
    ok: true,
    value: { kind: "mat", rows: 2, cols: 2, data: [58, 64, 139, 154] },
  });

  const elem = runExpr("[1,2;3,4].*[5,6;7,8]");
  assert.deepEqual(elem, {
    ok: true,
    value: { kind: "mat", rows: 2, cols: 2, data: [5, 12, 21, 32] },
  });

  const badMul = runExpr("[1,2]*[1,2]");
  assert.equal(badMul.ok, false);
  if (!badMul.ok) assert.equal(badMul.error.code, "DIMENSION_MISMATCH");

  const r = runProg(":[[1,2,3][4,5,6]]→m\n:{7,8,9}→m[2]");
  assert.equal(r.status.state, "halted");
  assert.deepEqual(r.saved.m.value, {
    kind: "mat",
    rows: 2,
    cols: 3,
    data: [1, 2, 3, 7, 8, 9],
  });

  const badLen = runProg(":[[1,2,3][4,5,6]]→m\n:{7,8}→m[2]");
  assert.equal(badLen.status.state, "error");
  if (badLen.status.state === "error") {
    assert.equal(badLen.status.error.code, "DIMENSION_MISMATCH");
  }

  const badRow = runProg(":[[1,2][3,4]]→m\n:{7,8}→m[3]");
  assert.equal(badRow.status.state, "error");
  if (badRow.status.state === "error") {
    assert.equal(badRow.status.error.code, "INDEX_OUT_OF_BOUNDS");
  }

  const badItem = runProg(':[[1,2][3,4]]→m\n:{"a",2}→m[1]');
  assert.equal(badItem.status.state, "error");
  if (badItem.status.state === "error") {
    assert.equal(badItem.status.error.code, "TYPE_ERROR");
  }
});

test("expr() evaluates store nodes, built-in constants π/e/∞/undef, and non-finite arithmetic guard", () => {
  const mem = createMemory();
  const rStore = runExpr('expr("5→x") + x', { mem });
  assert.deepEqual(rStore, { ok: true, value: { kind: "num", value: 10 } });
  assert.deepEqual(mem.getVar("x"), { kind: "num", value: 5 });

  assert.deepEqual(runExpr("π"), {
    ok: true,
    value: { kind: "num", value: Math.PI },
  });
  assert.deepEqual(runExpr("e"), {
    ok: true,
    value: { kind: "num", value: Math.E },
  });
  assert.deepEqual(runExpr("∞"), {
    ok: true,
    value: { kind: "num", value: Number.POSITIVE_INFINITY },
  });
  assert.deepEqual(runExpr("undef"), {
    ok: true,
    value: { kind: "str", value: "undef" },
  });

  // Local/user variable shadows constants
  const locals = new Map([
    ["e", /** @type {const} */ ({ kind: "num", value: 42 })],
  ]);
  assert.deepEqual(runExpr("e", { locals }), {
    ok: true,
    value: { kind: "num", value: 42 },
  });

  // Non-finite arithmetic guard
  const rNan = runExpr("(-1)^0.5");
  assert.equal(rNan.ok, false);
  if (!rNan.ok) assert.equal(rNan.error.code, "DOMAIN_ERROR");

  const rOverflow = runExpr("10^309");
  assert.equal(rOverflow.ok, false);
  if (!rOverflow.ok) assert.equal(rOverflow.error.code, "DOMAIN_ERROR");

  // Operations starting from ∞ remain Infinity (except indeterminate NaN)
  assert.deepEqual(runExpr("∞ + 1"), {
    ok: true,
    value: { kind: "num", value: Number.POSITIVE_INFINITY },
  });
  const rInfNan = runExpr("∞ - ∞");
  assert.equal(rInfNan.ok, false);
  if (!rInfNan.ok) assert.equal(rInfNan.error.code, "DOMAIN_ERROR");
});

test("folder-qualified ASM shim calls (main\\zrand, util\\flib) resolve cleanly", () => {
  const r = runProg(':main\\zrand("deck")\n:dim(deck)→n');
  assert.equal(r.status.state, "halted");
  assert.equal(r.saved.n.value.value, 52);
});

test("archive-initialized data persists/restores user mutations while protecting static code", () => {
  const { storage } = makeStorage();
  /** @type {import("../src/files/index.js").DecodedEntry[]} */
  const entries = [
    prgm("main", "main()\n:Prgm\n:high+10→high\n:EndPrgm", "game"),
    {
      folder: "game",
      name: "high",
      typeId: 0x00,
      attributes: 0,
      kind: "num",
      value: 100,
    },
  ];
  const vm1 = createBasicBackend({ storage });
  assert.equal(vm1.load(makeArchive(entries, "game"), entries[0]).ok, true);
  assert.equal(vm1.step(200).state, "halted");

  // Second run restores user-modified `high` (110) over archive default (100) -> 120
  const vm2 = createBasicBackend({ storage });
  assert.equal(vm2.load(makeArchive(entries, "game"), entries[0]).ok, true);
  assert.equal(vm2.step(200).state, "halted");
  const saved = JSON.parse(
    /** @type {string} */ (storage.getItem("prgm89_save_game")),
  );
  assert.equal(saved.vars.high.value.value, 120);
});

test("cross-folder saves persist all dirty folders and auto-restore on access/setFold", () => {
  const { storage } = makeStorage();
  const entry = prgm(
    "main",
    [
      "main()",
      ":Prgm",
      ":setFold(saves)→oldf",
      ':If getType(slot1)="NONE" Then',
      ":  1→slot1",
      ":Else",
      ":  slot1+1→slot1",
      ":EndIf",
      ":setFold(#oldf)",
      ":99→other\\flag",
      ":EndPrgm",
    ].join("\n"),
    "demo",
  );

  const vm1 = createBasicBackend({ storage });
  assert.equal(vm1.load(makeArchive([entry], "demo"), entry).ok, true);
  assert.equal(vm1.step(500).state, "halted");
  assert.ok(storage.getItem("prgm89_save_saves"));
  assert.ok(storage.getItem("prgm89_save_other"));

  // Second run auto-restores `saves\slot1` (1 -> 2)
  const vm2 = createBasicBackend({ storage });
  assert.equal(vm2.load(makeArchive([entry], "demo"), entry).ok, true);
  assert.equal(vm2.step(500).state, "halted");
  const saved = JSON.parse(
    /** @type {string} */ (storage.getItem("prgm89_save_saves")),
  );
  assert.equal(saved.vars.slot1.value.value, 2);
});

test("compiledCache invalidates when a subprogram entry is replaced via CopyVar", () => {
  const r = runProg(
    [":sub()", ":a→first", ":CopyVar sub2, sub", ":sub()", ":a→second"].join(
      "\n",
    ),
    [
      prgm("sub", "sub()\n:Prgm\n:1→a\n:EndPrgm"),
      prgm("sub2", "sub2()\n:Prgm\n:2→a\n:EndPrgm"),
    ],
  );
  assert.equal(r.status.state, "halted");
  assert.equal(r.saved.first.value.value, 1);
  assert.equal(r.saved.second.value.value, 2);
});

test("Dialog and PopUp surface mem.setVar errors on archived targets", () => {
  const backend1 = createBasicBackend();
  const e1 = prgm(
    "main",
    'main()\n:Prgm\n:"init"→x\n:Archive x\n:Dialog\n:Request "X",x\n:EndDlog\n:EndPrgm',
  );
  assert.equal(backend1.load(makeArchive([e1]), e1).ok, true);
  assert.equal(backend1.step(100).state, "waiting_dialog");
  backend1.submitDialog({ ok: true, values: new Map([["x", "new"]]) });
  const st1 = backend1.step(100);
  assert.equal(st1.state, "error");
  if (st1.state === "error") assert.equal(st1.error.code, "ARCHIVED_VAR");

  const backend2 = createBasicBackend();
  const e2 = prgm(
    "main",
    'main()\n:Prgm\n:1→p\n:Archive p\n:PopUp {"A","B"},p\n:EndPrgm',
  );
  assert.equal(backend2.load(makeArchive([e2]), e2).ok, true);
  assert.equal(backend2.step(100).state, "waiting_popup");
  backend2.selectPopup(2);
  const st2 = backend2.step(100);
  assert.equal(st2.state, "error");
  if (st2.state === "error") assert.equal(st2.error.code, "ARCHIVED_VAR");
});

test("empty 1-arg Title in Toolbar is a safe no-op on F-key and Enter", () => {
  const backend = createBasicBackend();
  const entry = prgm(
    "main",
    [
      "main()",
      ":Prgm",
      ":Toolbar",
      ':Title "Menu"',
      ':Item "Go", done',
      ':Title "Empty"',
      ":EndTbar",
      ":Lbl done",
      ":EndPrgm",
    ].join("\n"),
  );
  assert.equal(backend.load(makeArchive([entry]), entry).ok, true);
  assert.equal(backend.step(100).state, "waiting_toolbar");
  backend.sendKey(TI89_KEYS.F2);
  assert.equal(backend.step(10).state, "waiting_toolbar");
  backend.sendKey(TI89_KEYS.F1);
  backend.sendKey(TI89_KEYS.RIGHT);
  backend.sendKey(TI89_KEYS.ENTER);
  assert.equal(backend.step(10).state, "waiting_toolbar");
});

test("CyclePic steps intermediate frames across VM ticks", () => {
  const backend = createBasicBackend();
  const entry = prgm(
    "main",
    [
      "main()",
      ":Prgm",
      ":ClrDraw",
      ":PxlOn 5, 5",
      ":StoPic f1",
      ":ClrDraw",
      ":PxlOn 10, 10",
      ":StoPic f2",
      ":ClrDraw",
      ':CyclePic "f", 2',
      ":EndPrgm",
    ].join("\n"),
  );
  assert.equal(backend.load(makeArchive([entry]), entry).ok, true);
  // Large per-frame budget (100) still yields after frame 1 so intermediate frames are visible
  assert.equal(backend.step(100).state, "running");
  const fb1 = backend.getFramebuffer();
  const px = (
    /** @type {Uint8Array} */ p,
    /** @type {number} */ r,
    /** @type {number} */ c,
  ) => p[(TOOLBAR_HEIGHT + r) * LCD_WIDTH + c];
  assert.equal(px(fb1.pixels, 5, 5), 1);
  assert.equal(px(fb1.pixels, 10, 10), 0);

  // Next step(100) blits frame 2 and yields before halting
  assert.equal(backend.step(100).state, "running");
  const fb2 = backend.getFramebuffer();
  assert.equal(px(fb2.pixels, 10, 10), 1);
  assert.equal(px(fb2.pixels, 5, 5), 0);
  assert.equal(backend.step(100).state, "halted");
});
