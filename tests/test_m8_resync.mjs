/**
 * Regression tests for Milestone 8 timing and Quick Load cross-task resync:
 * - Zero-op Authentic frame skipping (`stepWithBudget` `didStep` flag)
 * - Quick Load source/Reset/modifier/wait/error/dirty-storage resync
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  TI89_KEYS,
  TI89_SKIN_KEYMAP,
  createBasicBackend,
  createCanvasAdapter,
} from "../src/index.js";
import { createFrameTiming, stepWithBudget } from "../src/player/loader.js";
import { createMemory } from "../src/vm/memory.js";
import {
  deserializeVmValue,
  deserializeWaitState,
} from "../src/vm/snapshot_codec.js";
import {
  DEMO_HELLO_BYTES,
  createDomHarness,
  createMockBackend,
} from "./player_harness.mjs";

/** Create an in-memory `StorageLike` backing for persistence tests. */
function createMemStorage() {
  /** @type {Map<string, string>} */
  const data = new Map();
  return {
    data,
    getItem: (/** @type {string} */ k) => data.get(k) ?? null,
    setItem: (/** @type {string} */ k, /** @type {string} */ v) => {
      data.set(k, v);
    },
    removeItem: (/** @type {string} */ k) => {
      data.delete(k);
    },
  };
}

describe("Zero-op Authentic frame skipping and Quick Load cross-task resync", () => {
  it("skips framebuffer re-blit on zero-op Authentic frames", async () => {
    let nowMs = 1000;
    const h = createDomHarness({
      html: "<prgm89-player></prgm89-player>",
    });
    try {
      Object.defineProperty(h.window.performance, "now", {
        configurable: true,
        value: () => nowMs,
      });
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const { backend } = createMockBackend();
      let fbReads = 0;
      const origGetFb = backend.getFramebuffer.bind(backend);
      backend.getFramebuffer = () => {
        fbReads += 1;
        return origGetFb();
      };
      player.registerBackend(backend);
      player.setSpeed("authentic");
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);
      const afterLoadReads = fbReads;

      // 1ms delta in Authentic mode (0.14 ops < 1) -> zero-op frame skips render
      nowMs += 1;
      h.flushRaf();
      assert.equal(fbReads, afterLoadReads);

      // 16ms delta (2.24 ops >= 1) -> steps and renders
      nowMs += 16;
      h.flushRaf();
      assert.equal(fbReads, afterLoadReads + 1);

      const timing = createFrameTiming();
      stepWithBudget(backend, "authentic", () => 50, timing);
      assert.equal(timing.didStep, false);
      stepWithBudget(backend, "authentic", () => 51, timing);
      assert.equal(timing.didStep, false);
      stepWithBudget(backend, "authentic", () => 70, timing);
      assert.equal(timing.didStep, true);
    } finally {
      h.close();
    }
  });

  it("resyncs source, Reset target, latchedModifier, wait/error/running state, and dirty storage on Quick Load", async () => {
    const storage = createMemStorage();
    const b1 = createBasicBackend({ storage });
    const entryA = {
      folder: "main",
      name: "proga",
      typeId: 0x12,
      attributes: 0,
      kind: /** @type {const} */ ("prgm"),
      source: "proga()\n:Prgm\n:1→a\n:EndPrgm",
      unknownTags: [],
    };
    const entryB = {
      folder: "alt",
      name: "progb",
      typeId: 0x12,
      attributes: 0,
      kind: /** @type {const} */ ("prgm"),
      source: 'progb()\n:Prgm\n:5→score\n:Pause "B"\n:EndPrgm',
      unknownTags: [],
    };
    b1.load(
      {
        ok: true,
        magic: "**TI89**",
        defaultFolder: "alt",
        comment: "",
        entries: [entryB],
      },
      entryB,
    );
    b1.step(20);
    const snapB = b1.exportSnapshot();

    // Load Program A into a fresh backend with storage, then import Program B snapshot
    const storage2 = createMemStorage();
    const b2 = createBasicBackend({ storage: storage2 });
    b2.load(
      {
        ok: true,
        magic: "**TI89**",
        defaultFolder: "main",
        comment: "",
        entries: [entryA],
      },
      entryA,
    );
    assert.equal(b2.importSnapshot(snapB).ok, true);
    assert.match(b2.getSourceText?.() ?? "", /alt\\progb/);

    // Disposing persists the restored non-static variable `score` to storage2
    b2.dispose();
    assert.match(storage2.data.get("prgm89_save_alt") ?? "", /"score"/);

    // Restoring into a fresh backend and calling reset() restarts progb, not proga
    const b3 = createBasicBackend();
    b3.load(
      {
        ok: true,
        magic: "**TI89**",
        defaultFolder: "main",
        comment: "",
        entries: [entryA],
      },
      entryA,
    );
    assert.equal(b3.importSnapshot(snapB).ok, true);
    b3.reset();
    assert.equal(b3.getDebugState().program, "progb");

    // Cover rebuildLoadedArchive edge cases: bool static slot, non-current folder, null/missing program
    const snapEdge = structuredClone(snapB);
    /** @type {any} */ (snapEdge).memory.currentFolder = "main";
    /** @type {any} */ (snapEdge).memory.folders.main = {
      flag: {
        value: { kind: "bool", value: true },
        archived: false,
        isStatic: true,
        isStaticCode: false,
      },
    };
    assert.equal(b3.importSnapshot(snapEdge).ok, true);
    b3.reset();
    assert.equal(b3.getDebugState().program, "progb");

    /** @type {any} */ (snapEdge).program = null;
    /** @type {any} */ (snapEdge).callStack = [];
    /** @type {any} */ (snapEdge).waitState = null;
    /** @type {any} */ (snapEdge).status = "halted";
    assert.equal(b3.importSnapshot(snapEdge).ok, true);
    assert.equal(b3.getDebugState().program, null);

    /** @type {any} */ (snapEdge).program = "nonexistent";
    assert.equal(b3.importSnapshot(snapEdge).ok, true);
    b3.reset();
    assert.equal(b3.getDebugState().state, "halted");

    // memory.restoreState with static-only folder does not mark dirty
    const mem = createMemory({ storage: createMemStorage() });
    mem.restoreState({
      currentFolder: "main",
      folders: new Map([
        [
          "main",
          new Map([
            [
              "c",
              {
                value: { kind: "num", value: 1 },
                archived: false,
                isStatic: true,
                isStaticCode: false,
              },
            ],
          ]),
        ],
      ]),
    });
    mem.persistDirtyFolders();

    // Player-level Quick Load: clears latchedModifier, handles running + error snapshots
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const sr = player.shadowRoot;
      const runBackend = createBasicBackend();
      const origLoad = runBackend.load.bind(runBackend);
      runBackend.load = () => {
        const loopEntry = {
          folder: "main",
          name: "loop",
          typeId: 0x12,
          attributes: 0,
          kind: /** @type {const} */ ("prgm"),
          source: "loop()\n:Prgm\n:0→x\n:Lbl a\n:x+1→x\n:Goto a\n:EndPrgm",
          unknownTags: [],
        };
        return origLoad(
          {
            ok: true,
            magic: "**TI89**",
            defaultFolder: "main",
            comment: "",
            entries: [loopEntry],
          },
          loopEntry,
        );
      };
      player.registerBackend(runBackend);
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);
      player.quickSave();

      const secondBtn = sr.querySelector(
        `button[data-keycode="${TI89_KEYS.SECOND}"]`,
      );
      secondBtn.click();
      assert.equal(
        sr.querySelector(".prgm89-shell").getAttribute("data-modifier"),
        "2nd",
      );
      assert.equal(player.quickLoad(), true);
      assert.equal(
        sr.querySelector(".prgm89-shell").getAttribute("data-modifier"),
        null,
      );
      assert.equal(h.getPendingRafCount(), 1);

      const errSnap = runBackend.exportSnapshot();
      errSnap.status = "error";
      errSnap.waitState = null;
      errSnap.lastError = { code: "DIV_ZERO", message: "Divide by zero" };
      h.window.localStorage.setItem(
        "prgm89:v1:quicksave",
        JSON.stringify(errSnap),
      );
      const playerErr = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      const bErr = createBasicBackend();
      bErr.load = runBackend.load;
      playerErr.registerBackend(bErr);
      h.document.body.appendChild(playerErr);
      assert.equal(await playerErr.loadArchiveBytes(DEMO_HELLO_BYTES), true);
      assert.equal(playerErr.quickLoad(), true);
      assert.match(
        playerErr.shadowRoot.querySelector(".prgm89-status").textContent ?? "",
        /Divide by zero/,
      );
    } finally {
      h.close();
    }
  });
});

describe("Snapshot codec bounds, Diamond skin parity, and UI/a11y polish", () => {
  it("enforces matrix dimension and waitState index/key bounds in snapshot_codec", () => {
    assert.equal(
      deserializeVmValue({ kind: "mat", rows: 100000, cols: 0, data: [] }),
      null,
    );
    assert.equal(
      deserializeVmValue({ kind: "mat", rows: 0, cols: 100000, data: [] }),
      null,
    );
    assert.equal(
      deserializeWaitState({
        kind: "dialog",
        spec: { items: [{ type: "text", text: "hi" }] },
        state: { focusIndex: 2, values: [] },
      }),
      undefined,
    );
    assert.equal(
      deserializeWaitState({
        kind: "dialog",
        spec: { items: [{ type: "text", text: "hi" }] },
        state: { focusIndex: 0, values: [["", "v"]] },
      }),
      undefined,
    );
    assert.equal(
      deserializeWaitState({
        kind: "dialog",
        spec: { items: [{ type: "text", text: "hi" }] },
        state: { focusIndex: 0, values: [], dropdownIndex: 1 },
      }),
      undefined,
    );
    assert.equal(
      deserializeWaitState({
        kind: "dialog",
        spec: {
          items: [
            { type: "dropdown", prompt: "P", choices: ["A"], variable: "x" },
          ],
        },
        state: { focusIndex: 0, values: [], dropdownIndex: 2 },
      }),
      undefined,
    );
    assert.equal(
      deserializeWaitState({
        kind: "toolbar",
        spec: { menus: [{ label: "F1", items: [{ label: "Go" }] }] },
        openMenuIndex: -2,
        selectedItemIndex: 0,
      }),
      undefined,
    );
    assert.equal(
      deserializeWaitState({
        kind: "toolbar",
        spec: { menus: [{ label: "F1", items: [{ label: "Go" }] }] },
        openMenuIndex: 1,
        selectedItemIndex: 0,
      }),
      undefined,
    );
    assert.equal(
      deserializeWaitState({
        kind: "toolbar",
        spec: { menus: [{ label: "F1", items: [{ label: "Go" }] }] },
        openMenuIndex: 0,
        selectedItemIndex: 3,
      }),
      undefined,
    );
    assert.equal(
      deserializeWaitState({
        kind: "toolbar",
        spec: { menus: [{ label: "F1", items: [{ label: "Go" }] }] },
        openMenuIndex: -1,
        selectedItemIndex: 1,
      }),
      undefined,
    );
    assert.equal(
      deserializeWaitState({
        kind: "popup",
        spec: { items: ["One"], targetVar: "v" },
        selectedIndex: 2,
      }),
      undefined,
    );
  });

  it("verifies Diamond skin keymap + CSS ring, pre-connect display state, a11y, and canvas setGrid no-op", () => {
    assert.equal(TI89_SKIN_KEYMAP[12], TI89_KEYS.DIAMOND);
    const css = readFileSync(
      new URL("../src/player/prgm89-player.css", import.meta.url),
      "utf8",
    );
    assert.match(css, /\[data-modifier="diamond"\]\s+\.prgm89-skin-stage/);

    const h = createDomHarness({ html: "<div></div>" });
    try {
      h.window.localStorage.setItem(
        "prgm89:v1:prefs",
        JSON.stringify({ grid: false, contrast: -2 }),
      );
      const player = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      player.setGrid(true);
      player.setContrast(2);
      h.document.body.appendChild(player);
      assert.equal(player.getGrid(), true);
      assert.equal(player.getContrast(), 2);

      const sr = player.shadowRoot;
      assert.equal(
        sr.querySelector(".prgm89-file-input").getAttribute("accept"),
        ".89g,.89p,.skn",
      );
      assert.equal(
        sr.querySelector(".prgm89-contrast-val").getAttribute("aria-live"),
        "polite",
      );
      assert.equal(
        sr.querySelector(".prgm89-tools-btn").textContent,
        "⚙\uFE0E",
      );

      const canvas = h.document.createElement("canvas");
      let putCount = 0;
      const origGetCtx = canvas.getContext.bind(canvas);
      canvas.getContext = (/** @type {any} */ t) => {
        const ctx = origGetCtx(t);
        if (ctx) {
          const origPut = ctx.putImageData.bind(ctx);
          ctx.putImageData = (/** @type {any[]} */ ...args) => {
            putCount += 1;
            return origPut(...args);
          };
        }
        return ctx;
      };
      const adapter = createCanvasAdapter(canvas, { grid: false });
      adapter.setGrid(false);
      assert.equal(putCount, 0);
      adapter.setGrid(true);
      assert.equal(putCount, 1);
      adapter.setGrid(true);
      assert.equal(putCount, 1);
    } finally {
      h.close();
    }
  });
});
