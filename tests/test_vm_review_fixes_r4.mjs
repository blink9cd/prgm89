/**
 * Regression tests for Round 9 Pro Review VM findings:
 * - R9 L1: `parseDialogSpec` and `popup` wait snapshots validate variable names via `parseVarRef`
 * - R9 L2: `deserializeVmValue` validates `name` and `folder` via `isSafeKey` on `prgm`/`func`/`asm`
 * - R9 L3: `memory.resetSave` ignores invalid/forbidden folder keys without touching storage
 * - R9 m1: `vm.load` compiles programs against the active folder (`rt.mem.getFold()`)
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createBasicBackend } from "../src/vm/index.js";
import { executeCommand } from "../src/vm/commands.js";
import { formatValuePreview } from "../src/vm/debug_view.js";
import {
  MAX_LIST_DEPTH,
  MAX_LIST_NODES,
  countListNodes,
} from "../src/vm/matrix_ops.js";
import { createMemory } from "../src/vm/memory.js";
import { deserializeVmValue } from "../src/vm/snapshot_codec.js";
import { deserializeWaitState } from "../src/vm/snapshot_wait.js";

describe("Round 9 L1: dialog and popup wait snapshots validate target variables", () => {
  it("rejects invalid request and dropdown variable names in dialog wait snapshots", () => {
    const badVars = ["__proto__", "constructor", "a\\b\\c", ""];
    for (const variable of badVars) {
      const reqWait = deserializeWaitState({
        kind: "dialog",
        spec: {
          items: [{ type: "request", prompt: "Name", variable }],
        },
        state: {
          focusIndex: 0,
          values: [[variable, ""]],
        },
      });
      assert.equal(reqWait, undefined, `request variable: ${variable}`);

      const dropWait = deserializeWaitState({
        kind: "dialog",
        spec: {
          items: [{ type: "dropdown", prompt: "Pick", choices: [], variable }],
        },
        state: {
          focusIndex: 0,
          values: [],
        },
      });
      assert.equal(dropWait, undefined, `dropdown variable: ${variable}`);
    }
  });

  it("rejects invalid targetVar names in popup wait snapshots", () => {
    for (const targetVar of ["__proto__", "constructor", "a\\b\\c", ""]) {
      const popupWait = deserializeWaitState({
        kind: "popup",
        spec: { items: ["One", "Two"], targetVar },
        selectedIndex: 0,
      });
      assert.equal(popupWait, undefined, `popup targetVar: ${targetVar}`);
    }

    const validPopup = deserializeWaitState({
      kind: "popup",
      spec: { items: ["One", "Two"], targetVar: "save\\choice" },
      selectedIndex: 0,
    });
    assert.deepEqual(validPopup, {
      kind: "popup",
      spec: { items: ["One", "Two"], targetVar: "save\\choice" },
      selectedIndex: 0,
    });
  });
});

describe("Round 9 L2: deserializeVmValue validates name and folder via isSafeKey", () => {
  it("rejects forbidden or backslash name/folder on prgm, func, and asm values", () => {
    for (const bad of ["__proto__", "constructor", "a\\b", ""]) {
      for (const kind of ["prgm", "func"]) {
        assert.equal(
          deserializeVmValue({ kind, name: bad, folder: "main", source: "" }),
          null,
          `${kind} bad name: ${bad}`,
        );
        assert.equal(
          deserializeVmValue({ kind, name: "ok", folder: bad, source: "" }),
          null,
          `${kind} bad folder: ${bad}`,
        );
      }

      assert.equal(
        deserializeVmValue({
          kind: "asm",
          name: bad,
          folder: "main",
          size: 0,
          data: [],
        }),
        null,
        `asm bad name: ${bad}`,
      );
      assert.equal(
        deserializeVmValue({
          kind: "asm",
          name: "ok",
          folder: bad,
          size: 0,
          data: [],
        }),
        null,
        `asm bad folder: ${bad}`,
      );
    }

    assert.deepEqual(
      deserializeVmValue({
        kind: "prgm",
        name: "demo",
        folder: "main",
        source: ":Prgm\n:EndPrgm",
      }),
      {
        kind: "prgm",
        name: "demo",
        folder: "main",
        source: ":Prgm\n:EndPrgm",
      },
    );
  });
});

describe("Round 9 L3: resetSave ignores forbidden and backslash folder keys", () => {
  it("does not call storage.removeItem for __proto__ or a\\b", () => {
    /** @type {string[]} */
    const removed = [];
    const mem = createMemory({
      storagePrefix: "test:",
      storage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: (k) => {
          removed.push(k);
        },
      },
    });

    mem.resetSave("__proto__");
    mem.resetSave("a\\b");
    assert.deepEqual(removed, []);

    mem.resetSave("main");
    assert.deepEqual(removed, ["test:main"]);
  });
});

describe("Round 9 m1: vm.load compiles against active folder", () => {
  it("uses rt.mem.getFold() when raw archive defaultFolder is rejected by setFold", () => {
    const vm = createBasicBackend();
    const entry = {
      folder: "",
      name: "t",
      typeId: 0x12,
      attributes: 0,
      kind: /** @type {const} */ ("prgm"),
      source: "t()\n:Prgm\n:Pause\n:EndPrgm",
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
    const snap = vm.exportSnapshot();
    const restored = vm.importSnapshot(snap);
    assert.equal(restored.ok, true);
  });
});

describe("Round 10 L1: rebuildLoadedArchive restricts matchedEntry to runnable entries", () => {
  it("does not let a static str or pic shadow a runnable program across folders on restore + reset", () => {
    const vm = createBasicBackend();
    const prgmEntry = {
      folder: "main",
      name: "demo",
      typeId: 0x12,
      attributes: 0,
      kind: /** @type {const} */ ("prgm"),
      source: [
        "demo()",
        ":Prgm",
        ":7→score",
        ':setFold("other")',
        ':Pause "HOLD"',
        ":EndPrgm",
      ].join("\n"),
      unknownTags: [],
    };
    const strEntry = {
      folder: "other",
      name: "demo",
      typeId: 0x0c,
      attributes: 0,
      kind: /** @type {const} */ ("str"),
      value: "not a program",
      unknownTags: [],
    };
    const loaded = vm.load(
      {
        ok: true,
        magic: "**TI89**",
        defaultFolder: "main",
        comment: "",
        entries: [prgmEntry, strEntry],
      },
      prgmEntry,
    );
    assert.equal(loaded.ok, true);
    const stepRes = vm.step(100);
    assert.equal(stepRes.state, "waiting_pause");
    assert.equal(vm.getDebugState().folder, "other");

    const snap = vm.exportSnapshot();
    const vm2 = createBasicBackend();
    assert.deepEqual(vm2.importSnapshot(snap), { ok: true });

    // reset() must reload runnable main\demo, not static str other\demo
    vm2.reset();
    const afterReset = vm2.step(100);
    assert.equal(afterReset.state, "waiting_pause");
    assert.equal(vm2.getDebugState().program, "demo");
  });
});

describe("Round 13 VM review regressions (M1, L3)", () => {
  it("M1: BasicBackend.load is transactional on parse and compile errors", () => {
    const vm = createBasicBackend();
    const goodEntry = {
      folder: "main",
      name: "runner",
      typeId: 0x12,
      attributes: 0,
      kind: /** @type {const} */ ("prgm"),
      source: [
        "runner()",
        ":Prgm",
        ":42→score",
        ':Pause "ALIVE"',
        ":score+1→score",
        ":EndPrgm",
      ].join("\n"),
      unknownTags: [],
    };
    const goodArchive = {
      ok: /** @type {const} */ (true),
      magic: "**TI89**",
      defaultFolder: "main",
      comment: "",
      entries: [goodEntry],
    };
    assert.deepEqual(vm.load(goodArchive, goodEntry), { ok: true });
    assert.equal(vm.step(100).state, "waiting_pause");

    const badParse = {
      ...goodEntry,
      name: "badparse",
      source: "badparse(\n:Prgm\n:EndPrgm",
    };
    const badParseRes = vm.load(
      { ...goodArchive, entries: [badParse] },
      badParse,
    );
    assert.equal(badParseRes.ok, false);

    const badCompile = {
      ...goodEntry,
      name: "badcomp",
      source: "badcomp()\n:Prgm\n:Exit\n:EndPrgm",
    };
    const badCompRes = vm.load(
      { ...goodArchive, entries: [badCompile] },
      badCompile,
    );
    assert.equal(badCompRes.ok, false);

    // Previous program's status, call stack, and memory remain intact
    const dbg = vm.getDebugState();
    assert.equal(dbg.program, "runner");
    assert.equal(dbg.state, "waiting_pause");
    const snapBefore = /** @type {any} */ (vm.exportSnapshot());
    assert.equal(snapBefore.status, "running");
    assert.equal(snapBefore.callStack.length, 1);
    assert.equal(snapBefore.memory.folders.main.score.value.value, 42);
    assert.equal(vm.step(10).state, "waiting_pause");

    vm.sendKey(13);
    assert.equal(vm.step(100).state, "halted");
    const snapAfter = /** @type {any} */ (vm.exportSnapshot());
    assert.equal(snapAfter.memory.folders.main.score.value.value, 43);
  });

  it("L3: executeCommand ignores Object.prototype keys in PIC_MODES", () => {
    const res = executeCommand("constructor", [], /** @type {any} */ ({}));
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.code, "UNIMPLEMENTED_COMMAND");
    }
  });
});

describe("Stage 7 Security #1: nested-list DAG DoS and bounded preview", () => {
  /** @param {string[]} bodyLines */
  function runPrgm(bodyLines) {
    const vm = createBasicBackend();
    const entry = {
      folder: "main",
      name: "sec1",
      typeId: 0x12,
      attributes: 0,
      kind: /** @type {const} */ ("prgm"),
      source: ["sec1()", ":Prgm", ...bodyLines, ":EndPrgm"].join("\n"),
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
    return vm.step(5000);
  }

  it("stops {a,a}→a exponential DAG growth with DOMAIN_ERROR in milliseconds", () => {
    const t0 = performance.now();
    const status = runPrgm([':{"x"}→a', ":For i,1,30", ":{a,a}→a", ":EndFor"]);
    const elapsedMs = performance.now() - t0;
    assert.equal(status.state, "error");
    assert.equal(status.error?.code, "DOMAIN_ERROR");
    assert.ok(elapsedMs < 500, `Expected < 500ms, took ${elapsedMs}ms`);
  });

  it("enforces list node and depth budgets in store and augment", () => {
    // Depth limit on local fresh[1] store and existing list element store
    const nestLines = [":Local a,b", ':{"x"}→a'];
    for (let i = 1; i < MAX_LIST_DEPTH; i += 1) {
      nestLines.push(":{a}→a");
    }
    const freshStore = runPrgm([...nestLines, ":a→b[1]"]);
    assert.equal(freshStore.state, "error");
    assert.equal(freshStore.error?.code, "DOMAIN_ERROR");

    const existingStore = runPrgm([...nestLines, ':{"y"}→b', ":a→b[1]"]);
    assert.equal(existingStore.state, "error");
    assert.equal(existingStore.error?.code, "DOMAIN_ERROR");

    // Node budget in augment()
    const augStatus = runPrgm([
      ':{"x"}→a',
      ":For i,1,11",
      ":{a,a}→a",
      ":EndFor",
      ":augment(a,a)→b",
      ":augment(b,b)→c",
    ]);
    assert.equal(augStatus.state, "error");
    assert.equal(augStatus.error?.code, "DOMAIN_ERROR");

    // Direct countListNodes boundary checks
    assert.equal(countListNodes({ kind: "num", value: 1 }), 1);
    assert.equal(
      countListNodes(
        { kind: "list", items: [{ kind: "num", value: 1 }] },
        MAX_LIST_NODES,
        1,
      ),
      2,
    );
    assert.equal(
      countListNodes(
        {
          kind: "list",
          items: [{ kind: "list", items: [{ kind: "num", value: 1 }] }],
        },
        MAX_LIST_NODES,
        1,
      ),
      -1,
    );
  });

  it("bounds formatValuePreview on huge lists without formatting every element", () => {
    const hugeList = /** @type {import("../src/vm/memory.js").VmValue} */ ({
      kind: "list",
      items: Array.from({ length: 50000 }, (_, i) => ({
        kind: "num",
        value: i,
      })),
    });
    const t0 = performance.now();
    const preview = formatValuePreview(hugeList);
    const elapsedMs = performance.now() - t0;
    assert.ok(preview.endsWith("...}"));
    assert.ok(preview.length <= 40);
    assert.ok(elapsedMs < 50, `Expected < 50ms, took ${elapsedMs}ms`);
  });
});
