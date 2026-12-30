/**
 * Regression tests for Round 6, Round 7, and Round 8 Pro Review VM findings:
 * - R6 M1: `sum()` and `mean()` reject NaN and finite-operand overflow via `guardFinite`
 * - R6 L1: `parseVarRef`, `parseSimpleName`, and `Local` reject prototype-pollution keys
 * - R7 M1: `For`-loop increment guards against NaN and finite-operand overflow
 * - R7 L1: `setFold` rejects empty, backslash, and prototype-pollution folder names
 * - R7 L2: compiler rejects prototype-pollution parameter names
 * - R7 L3: `loadArchiveEntries` and `restoreFolder` skip invalid/forbidden keys
 * - R7 L4: `°` and `ʳ` angle conversions avoid intermediate overflow and guard non-finite results
 * - R8 L1: `round()` guards finite-input division overflow to Infinity
 * - R8 L2: `restoreFolder`/`persistFolder` reject bad folder keys; `vm.load` restores active folder
 * - R8 L3: compiler params and `Local` reject backslash-qualified identifiers
 * - R8 L4: `isSafeKey` rejects backslashes while dialog wait snapshots allow valid `folder\var`
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createFramebuffer } from "../src/display/framebuffer.js";
import { parseExpression } from "../src/parser/index.js";
import { evalExpression } from "../src/vm/eval.js";
import { parseVarRef } from "../src/vm/folder_ops.js";
import { createBasicBackend } from "../src/vm/index.js";
import { createMemory } from "../src/vm/memory.js";

/** @param {string} src @param {Map<string, string>} [modeSettings] */
function evalSrc(src, modeSettings) {
  const parsed = parseExpression(src);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) throw new Error("unreachable");
  return evalExpression(parsed.expr, {
    mem: createMemory(),
    fb: createFramebuffer(),
    locals: null,
    keyQueue: [],
    modeSettings,
  });
}

/** @param {string} source */
function runProgram(source) {
  const vm = createBasicBackend();
  const entry = {
    folder: "main",
    name: "t",
    typeId: 0x12,
    attributes: 0,
    kind: /** @type {const} */ ("prgm"),
    source,
    unknownTags: [],
  };
  const loaded = vm.load(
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
  const status = vm.step(1000);
  return { vm, status };
}

describe("Round 6 M1: sum() and mean() finite/NaN guards", () => {
  it("returns DOMAIN_ERROR for NaN and finite-overflow outcomes", () => {
    for (const expr of [
      "sum({-∞, ∞})",
      "mean({-∞, ∞})",
      "sum({1e308, 1e308})",
      "mean({1e308, 1e308})",
    ]) {
      const r = evalSrc(expr);
      assert.equal(r.ok, false, expr);
      if (!r.ok) assert.equal(r.error.code, "DOMAIN_ERROR", expr);
    }
  });

  it("still returns expected finite sums and means", () => {
    const s = evalSrc("sum({1, 2, 3})");
    assert.equal(s.ok, true);
    if (s.ok && s.value.kind === "num") assert.equal(s.value.value, 6);

    const m = evalSrc("mean({2, 4})");
    assert.equal(m.ok, true);
    if (m.ok && m.value.kind === "num") assert.equal(m.value.value, 3);
  });
});

describe("Round 6 L1: forbidden prototype-pollution keys rejected cleanly", () => {
  it("rejects forbidden keys in indirect store, Local, and NewFold while keeping snapshots importable", () => {
    const cases = [
      '1→#("__proto__")',
      "Local constructor",
      'NewFold "prototype"',
    ];
    for (const stmt of cases) {
      const { vm, status } = runProgram(`t()\n:Prgm\n:${stmt}\n:EndPrgm`);
      assert.equal(status.state, "error", stmt);
      if (status.state === "error") {
        assert.equal(status.error.code, "INVALID_VAR_NAME", stmt);
      }
      const snap = vm.exportSnapshot();
      const restored = vm.importSnapshot(snap);
      assert.equal(restored.ok, true, `snapshot round-trip after: ${stmt}`);
    }
  });

  it("rejects forbidden keys in qualified and unqualified parseVarRef calls", () => {
    assert.equal(parseVarRef("__proto__", "main"), null);
    assert.equal(parseVarRef("constructor", "main"), null);
    assert.equal(parseVarRef("prototype\\x", "main"), null);
    assert.equal(parseVarRef("main\\__proto__", "main"), null);
  });
});

describe("Round 7 M1: For-loop increment finite/NaN guard", () => {
  it("returns DOMAIN_ERROR on NaN or finite-overflow For step", () => {
    for (const header of ["For i, -∞, 0, ∞", "For i, 1e308, 1e308, 1e308"]) {
      const { status } = runProgram(
        `t()\n:Prgm\n:${header}\n:EndFor\n:EndPrgm`,
      );
      assert.equal(status.state, "error", header);
      if (status.state === "error") {
        assert.equal(status.error.code, "DOMAIN_ERROR", header);
      }
    }
  });
});

describe("Round 7 L1: setFold rejects forbidden, backslash, and empty names", () => {
  it("rejects invalid folder names in setFold built-in", () => {
    for (const expr of [
      'setFold("__proto__")',
      "setFold(__proto__)",
      'setFold("a\\b")',
      'setFold("")',
    ]) {
      const r = evalSrc(expr);
      assert.equal(r.ok, false, expr);
      if (!r.ok) assert.equal(r.error.code, "INVALID_VAR_NAME", expr);
    }
  });

  it("ignores forbidden and backslash folder names in memory.setFold", () => {
    const mem = createMemory();
    assert.equal(mem.setFold("__proto__"), "main");
    assert.equal(mem.getFold(), "main");
    assert.equal(mem.setFold("a\\b"), "main");
    assert.equal(mem.getFold(), "main");
  });
});

describe("Round 7 L2: compiler rejects forbidden parameter names", () => {
  it("returns INVALID_VAR_NAME for __proto__ and constructor params", () => {
    for (const src of [
      ":foo(__proto__)\n:Prgm\n:EndPrgm",
      ":bar(constructor)\n:Prgm\n:EndPrgm",
    ]) {
      const vm = createBasicBackend();
      const entry = {
        folder: "main",
        name: "t",
        typeId: 0x12,
        attributes: 0,
        kind: /** @type {const} */ ("prgm"),
        source: src,
        unknownTags: [],
      };
      const loaded = vm.load(
        {
          ok: true,
          magic: "**TI89**",
          defaultFolder: "main",
          comment: "",
          entries: [entry],
        },
        entry,
      );
      assert.equal(loaded.ok, false, src);
      if (!loaded.ok) assert.equal(loaded.error.code, "INVALID_VAR_NAME", src);
    }
  });
});

describe("Round 7 L3: loadArchiveEntries and restoreFolder skip invalid keys", () => {
  it("skips forbidden and backslash names/folders in loadArchiveEntries", () => {
    const mem = createMemory();
    /** @type {import("../src/files/index.js").DecodedEntry[]} */
    const entries = [
      {
        folder: "main",
        name: "__proto__",
        typeId: 0x12,
        attributes: 0,
        kind: "prgm",
        source: ":Prgm\n:EndPrgm",
        unknownTags: [],
      },
      {
        folder: "main",
        name: "a\\b",
        typeId: 0x12,
        attributes: 0,
        kind: "prgm",
        source: ":Prgm\n:EndPrgm",
        unknownTags: [],
      },
      {
        folder: "constructor",
        name: "ok1",
        typeId: 0x12,
        attributes: 0,
        kind: "prgm",
        source: ":Prgm\n:EndPrgm",
        unknownTags: [],
      },
      {
        folder: "x\\y",
        name: "ok2",
        typeId: 0x12,
        attributes: 0,
        kind: "prgm",
        source: ":Prgm\n:EndPrgm",
        unknownTags: [],
      },
      {
        folder: "main",
        name: "validp",
        typeId: 0x12,
        attributes: 0,
        kind: "prgm",
        source: ":Prgm\n:EndPrgm",
        unknownTags: [],
      },
    ];
    mem.loadArchiveEntries(entries);
    assert.deepEqual([...mem.exportState().folders.keys()], ["main"]);
    assert.equal(mem.getVar("validp")?.kind, "prgm");
    assert.equal(mem.getVar("ok1"), undefined);
    assert.deepEqual(
      mem.listVars("main").map((v) => v.name),
      ["validp"],
    );
  });

  it("skips forbidden and backslash keys in restoreFolder", () => {
    const store = new Map([
      [
        "test:main",
        '{"version":1,"vars":{"__proto__":{"value":{"kind":"num","value":1},"archived":false},"constructor":{"value":{"kind":"num","value":2},"archived":false},"a\\\\b":{"value":{"kind":"num","value":3},"archived":false},"good":{"value":{"kind":"num","value":42},"archived":false}}}',
      ],
    ]);
    const mem = createMemory({
      storagePrefix: "test:",
      storage: {
        getItem: (k) => store.get(k) ?? null,
        setItem: (k, v) => {
          store.set(k, v);
        },
        removeItem: (k) => {
          store.delete(k);
        },
      },
    });
    assert.equal(mem.restoreFolder("main"), true);
    assert.deepEqual(mem.getVar("good"), { kind: "num", value: 42 });
    assert.deepEqual(
      mem.listVars("main").map((v) => v.name),
      ["good"],
    );
  });
});

describe("Round 7 L4: angle conversion overflow and non-finite guards", () => {
  it("computes 1e308° in RADIAN and 1e306ʳ in DEGREE finitely, and rejects 1e307ʳ in DEGREE", () => {
    const radMode = new Map([["angle", "RADIAN"]]);
    const degMode = new Map([["angle", "DEGREE"]]);

    const r1 = evalSrc("1e308°", radMode);
    assert.equal(r1.ok, true);
    if (r1.ok && r1.value.kind === "num") {
      assert.equal(Number.isFinite(r1.value.value), true);
    }

    const r2 = evalSrc("1e306ʳ", degMode);
    assert.equal(r2.ok, true);
    if (r2.ok && r2.value.kind === "num") {
      assert.equal(Number.isFinite(r2.value.value), true);
    }

    const r3 = evalSrc("1e307ʳ", degMode);
    assert.equal(r3.ok, false);
    if (!r3.ok) assert.equal(r3.error.code, "DOMAIN_ERROR");
  });
});

describe("Round 8 L1: round() guards finite-input overflow", () => {
  it("returns DOMAIN_ERROR when Math.round(scaled) / factor overflows to Infinity", () => {
    const r = evalSrc("round(1.79e308, -308)");
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.error.code, "DOMAIN_ERROR");

    const ok = evalSrc("round(1.234, 2)");
    assert.equal(ok.ok, true);
    if (ok.ok && ok.value.kind === "num") assert.equal(ok.value.value, 1.23);
  });
});

describe("Round 8 L2: folder persistence guards and vm.load active-folder restore", () => {
  it("rejects forbidden and backslash folder names in restoreFolder and persistFolder", () => {
    /** @type {string[]} */
    const accessed = [];
    const store = new Map();
    const mem = createMemory({
      storagePrefix: "test:",
      storage: {
        getItem: (k) => {
          accessed.push(`get:${k}`);
          return store.get(k) ?? null;
        },
        setItem: (k, v) => {
          accessed.push(`set:${k}`);
          store.set(k, v);
        },
        removeItem: (k) => {
          store.delete(k);
        },
      },
    });
    assert.equal(mem.restoreFolder("__proto__"), false);
    assert.equal(mem.restoreFolder("a\\b"), false);
    assert.equal(mem.persistFolder("__proto__"), false);
    assert.equal(mem.persistFolder("a\\b"), false);
    assert.deepEqual(accessed, []);
    assert.deepEqual([...mem.exportState().folders.keys()], ["main"]);
  });

  it("restores the active folder (not raw invalid defaultFolder) in vm.load", () => {
    /** @type {string[]} */
    const reads = [];
    const store = new Map([
      [
        "prgm89_save_main",
        '{"version":1,"vars":{"score":{"value":{"kind":"num","value":99},"archived":false}}}',
      ],
    ]);
    const vm = createBasicBackend({
      storage: {
        getItem: (k) => {
          reads.push(k);
          return store.get(k) ?? null;
        },
        setItem: (k, v) => {
          store.set(k, v);
        },
        removeItem: (k) => {
          store.delete(k);
        },
      },
    });
    const entry = {
      folder: "",
      name: "t",
      typeId: 0x12,
      attributes: 0,
      kind: /** @type {const} */ ("prgm"),
      source: "t()\n:Prgm\n:Disp score\n:EndPrgm",
      unknownTags: [],
    };
    const loaded = vm.load(
      {
        ok: true,
        magic: "**TI89**",
        defaultFolder: "__proto__",
        comment: "",
        entries: [entry],
      },
      entry,
    );
    assert.equal(loaded.ok, true);
    assert.deepEqual(reads, ["prgm89_save_main"]);
  });
});

describe("Round 8 L3: params and Local reject backslash-qualified names", () => {
  it("rejects backslash parameter names at compile time and Local names at runtime", () => {
    const vm = createBasicBackend();
    const entry = {
      folder: "main",
      name: "t",
      typeId: 0x12,
      attributes: 0,
      kind: /** @type {const} */ ("prgm"),
      source: ":foo(a\\b)\n:Prgm\n:EndPrgm",
      unknownTags: [],
    };
    const loaded = vm.load(
      {
        ok: true,
        magic: "**TI89**",
        defaultFolder: "main",
        comment: "",
        entries: [entry],
      },
      entry,
    );
    assert.equal(loaded.ok, false);
    if (!loaded.ok) assert.equal(loaded.error.code, "INVALID_VAR_NAME");

    const { status } = runProgram("t()\n:Prgm\n:Local a\\b\n:EndPrgm");
    assert.equal(status.state, "error");
    if (status.state === "error") {
      assert.equal(status.error.code, "INVALID_VAR_NAME");
    }
  });
});

describe("Round 8 L4: snapshot key backslash guards and dialog folder\\var round-trip", () => {
  it("rejects backslash in snapshot folder, variable, and local keys", () => {
    const { vm } = runProgram("t()\n:Prgm\n:Local x\n:1→x\n:Pause\n:EndPrgm");
    const base = vm.exportSnapshot();

    const badFolder = structuredClone(base);
    /** @type {any} */ (badFolder.memory).folders["a\\b"] = {};
    assert.equal(vm.importSnapshot(badFolder).ok, false);

    const badVar = structuredClone(base);
    /** @type {any} */ (badVar.memory).folders.main["a\\b"] = {
      value: { kind: "num", value: 1 },
      archived: false,
      isStatic: false,
      isStaticCode: false,
    };
    assert.equal(vm.importSnapshot(badVar).ok, false);

    const badLocal = structuredClone(base);
    /** @type {any} */ (badLocal.callStack)[0].locals["a\\b"] = {
      kind: "num",
      value: 1,
    };
    assert.equal(vm.importSnapshot(badLocal).ok, false);
  });

  it("round-trips a save\\name dialog wait snapshot and rejects malformed dialog keys", () => {
    const { vm, status } = runProgram(
      't()\n:Prgm\n:Dialog\n:Request "Name",save\\name\n:EndDlog\n:EndPrgm',
    );
    assert.equal(status.state, "waiting_dialog");
    const snap = vm.exportSnapshot();
    const restored = vm.importSnapshot(snap);
    assert.equal(restored.ok, true);

    const badDialog = structuredClone(snap);
    /** @type {any} */ (badDialog.waitState).state.values = [["a\\b\\c", ""]];
    assert.equal(vm.importSnapshot(badDialog).ok, false);
  });
});
