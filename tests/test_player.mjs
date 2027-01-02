/**
 * JSDOM unit and interaction tests for `<prgm89-player>` core, keymap, CSP,
 * archive loading, pluggable backends, file picker, and drag-and-drop.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createErrorResult } from "../src/backend.js";
import {
  LCD_PALETTES,
  TI89_KEYS,
  Prgm89PlayerElement,
  createBasicBackend,
  definePlayer,
} from "../src/index.js";
import { MAX_FILE_BYTES, resolveBaseElement } from "../src/player/index.js";
import { mapKeyboardEvent } from "../src/player/keymap.js";
import { isTextInputTarget } from "../src/player/ui_bridge.js";
import {
  DEMO_HELLO_BYTES,
  buildSingleEntryArchive,
  createDomHarness,
  createMockBackend,
  flushMicrotasks,
} from "./player_harness.mjs";

describe("keymap", () => {
  it("exports authentic TI-89 keycodes and maps physical keyboard events", () => {
    assert.equal(TI89_KEYS.ENTER, 13);
    assert.equal(TI89_KEYS.ESC, 264);
    assert.equal(TI89_KEYS.APPS, 265);
    assert.equal(TI89_KEYS.LEFT, 337);
    assert.equal(TI89_KEYS.UP, 338);
    assert.equal(TI89_KEYS.RIGHT, 340);
    assert.equal(TI89_KEYS.DOWN, 344);
    assert.equal(TI89_KEYS.F1, 268);
    assert.equal(TI89_KEYS.F5, 272);
    assert.equal(TI89_KEYS.BACKSPACE, 257);
    assert.equal(TI89_KEYS.CLEAR, 263);
    assert.equal(TI89_KEYS.SECOND, 4096);
    assert.equal(TI89_KEYS.NEGATE, 173);

    assert.deepEqual(mapKeyboardEvent({ key: "ArrowLeft" }), {
      keycode: 337,
      action: "left",
    });
    assert.deepEqual(mapKeyboardEvent({ key: "Enter" }), {
      keycode: 13,
      action: "enter",
    });
    assert.deepEqual(mapKeyboardEvent({ key: "Escape" }), {
      keycode: 264,
      action: "esc",
    });
    assert.deepEqual(mapKeyboardEvent({ key: "F3" }), {
      keycode: 270,
      action: "f3",
    });
    assert.deepEqual(mapKeyboardEvent({ key: "5" }), {
      keycode: 53,
      action: "digit",
    });
    assert.deepEqual(mapKeyboardEvent({ key: "a" }), {
      keycode: 97,
      action: "char",
    });
    assert.deepEqual(mapKeyboardEvent({ key: "Z" }), {
      keycode: 90,
      action: "char",
    });
    assert.deepEqual(mapKeyboardEvent({ key: "_" }), {
      keycode: 173,
      action: "negate",
    });
    assert.deepEqual(mapKeyboardEvent({ key: "." }), {
      keycode: 46,
      action: "dot",
    });
    assert.equal(mapKeyboardEvent({ key: "r", ctrlKey: true }), null);
    assert.equal(mapKeyboardEvent({ key: "c", metaKey: true }), null);
    assert.equal(mapKeyboardEvent({ key: "x", altKey: true }), null);
    assert.equal(mapKeyboardEvent({ key: "Tab" }), null);
    assert.equal(mapKeyboardEvent({ key: "!" }), null);
  });
});

describe("<prgm89-player> Shadow DOM, CSP, and loading", () => {
  it("renders Shadow DOM with external stylesheet, zero inline styles, and accessible keys", () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      assert.ok(player.shadowRoot);

      const link = player.shadowRoot.querySelector('link[rel="stylesheet"]');
      assert.ok(link);
      assert.match(link.getAttribute("href") ?? "", /prgm89-player\.css$/);
      assert.equal(player.shadowRoot.querySelectorAll("style").length, 0);
      assert.equal(player.shadowRoot.querySelectorAll("[style]").length, 0);

      // Verify no external HTML overlay layer exists and [hidden] overrides .prgm89-numpad
      assert.equal(
        player.shadowRoot.querySelector(".prgm89-overlay-layer"),
        null,
      );
      const css =
        readFileSync(
          new URL("../src/player/prgm89-player.css", import.meta.url),
          "utf8",
        ) +
        "\n" +
        readFileSync(
          new URL("../src/player/prgm89-player-chassis.css", import.meta.url),
          "utf8",
        );
      assert.equal(css.includes(".prgm89-overlay-layer"), false);
      assert.ok(
        css.lastIndexOf(".prgm89-numpad[hidden]") >
          css.indexOf(".prgm89-numpad {"),
      );

      const canvas = player.shadowRoot.querySelector("canvas");
      assert.equal(canvas.width, 160);
      assert.equal(canvas.height, 100);

      const fkeys = player.shadowRoot.querySelectorAll(
        ".prgm89-fkey-row button",
      );
      assert.equal(fkeys.length, 5);
      for (const btn of fkeys) {
        assert.ok(btn.getAttribute("aria-label"));
        assert.ok(btn.getAttribute("data-keycode"));
      }

      const numpadToggle = player.shadowRoot.querySelector(
        ".prgm89-numpad-toggle",
      );
      const numpad = player.shadowRoot.querySelector(".prgm89-numpad");
      assert.equal(numpad.hidden, true);
      numpadToggle.click();
      assert.equal(numpad.hidden, false);
      assert.equal(numpadToggle.getAttribute("aria-expanded"), "true");

      // Speed & palette dropdowns
      assert.equal(player.getSpeed(), "authentic");
      const speedSel = player.shadowRoot.querySelector(".prgm89-speed-select");
      speedSel.value = "fast";
      speedSel.dispatchEvent(new h.window.Event("change"));
      assert.equal(player.getSpeed(), "fast");
      speedSel.value = "turbo";
      speedSel.dispatchEvent(new h.window.Event("change"));
      assert.equal(player.getSpeed(), "turbo");
      speedSel.value = "authentic";
      speedSel.dispatchEvent(new h.window.Event("change"));
      assert.equal(player.getSpeed(), "authentic");

      assert.equal(player.getPalette(), "classic");
      const palSel = player.shadowRoot.querySelector(".prgm89-palette-select");
      palSel.value = "highContrast";
      palSel.dispatchEvent(new h.window.Event("change"));
      assert.equal(player.getPalette(), "highContrast");
      palSel.value = "classic";
      palSel.dispatchEvent(new h.window.Event("change"));
      assert.equal(player.getPalette(), "classic");
      assert.ok(LCD_PALETTES.highContrast);

      // Re-connecting an already wired element reuses adapter & listeners
      player.remove();
      h.document.body.appendChild(player);

      assert.equal(
        definePlayer("prgm89-player", h.window),
        h.window.customElements.get("prgm89-player"),
      );
      assert.equal(resolveBaseElement(h.window), h.window.HTMLElement);
      assert.equal(typeof Prgm89PlayerElement, "function");
    } finally {
      h.close();
    }
  });

  it("loads demo_hello.89p, displays source drawer, and handles file/drag-drop", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);
      assert.ok(h.getPutImageDataCount() >= 1);

      const srcToggle = player.shadowRoot.querySelector(".prgm89-source-btn");
      const srcDrawer = player.shadowRoot.querySelector(
        ".prgm89-source-drawer",
      );
      const srcCode = player.shadowRoot.querySelector(".prgm89-source-code");
      srcToggle.click();
      assert.equal(srcDrawer.hidden, false);
      assert.match(srcCode.textContent ?? "", /Prgm/);

      for (let i = 0; i < 5 && h.getPendingRafCount() > 0; i += 1) {
        h.flushRaf();
      }
      assert.equal(h.getPendingRafCount(), 0);

      // File picker & oversized file guard
      const fakeFile = {
        size: DEMO_HELLO_BYTES.byteLength,
        arrayBuffer: async () => DEMO_HELLO_BYTES.buffer.slice(0),
      };
      assert.equal(await player.loadFile(/** @type {any} */ (fakeFile)), true);
      assert.equal(
        await player.loadFile(
          /** @type {any} */ ({ size: MAX_FILE_BYTES + 1 }),
        ),
        false,
      );

      // Drag and drop events (with file and with empty file list)
      const chassis = player.shadowRoot.querySelector(".prgm89-chassis");
      const dragOver = new h.window.Event("dragover", { cancelable: true });
      chassis.dispatchEvent(dragOver);
      assert.equal(dragOver.defaultPrevented, true);
      assert.equal(chassis.classList.contains("prgm89-drop-active"), true);
      chassis.dispatchEvent(new h.window.Event("dragleave"));
      assert.equal(chassis.classList.contains("prgm89-drop-active"), false);

      const emptyDrop = /** @type {any} */ (
        new h.window.Event("drop", { cancelable: true })
      );
      emptyDrop.dataTransfer = { files: [] };
      chassis.dispatchEvent(emptyDrop);

      const dropEv = /** @type {any} */ (
        new h.window.Event("drop", { cancelable: true })
      );
      dropEv.dataTransfer = { files: [fakeFile] };
      chassis.dispatchEvent(dropEv);
      assert.equal(dropEv.defaultPrevented, true);
      await flushMicrotasks();
    } finally {
      h.close();
    }
  });

  it("enforces MAX_FILE_BYTES, rejects corrupt/non-runnable archives, and supports custom ASM backend", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const status = player.shadowRoot.querySelector(".prgm89-status");

      assert.equal(
        await player.loadArchiveBytes(new Uint8Array(MAX_FILE_BYTES + 1)),
        false,
      );
      assert.match(status.textContent ?? "", /512 KB/i);

      assert.equal(
        await player.loadArchiveBytes(new Uint8Array([1, 2, 3])),
        false,
      );
      assert.equal(status.hidden, false);

      // String-only archive has no runnable TI-BASIC program
      const strBytes = buildSingleEntryArchive(
        "note",
        0x0c,
        new Uint8Array([0x00, 0x03, 0x00, 0x41, 0x2d]),
      );
      assert.equal(await player.loadArchiveBytes(strBytes), false);
      assert.match(status.textContent ?? "", /No runnable/i);

      // Unshimmed ASM archive displays clear non-fatal notice
      const asmBytes = buildSingleEntryArchive(
        "asmtest",
        0x21,
        new Uint8Array([0x00, 0x04, 0x4e, 0x75, 0x00, 0xf3]),
      );
      assert.equal(await player.loadArchiveBytes(asmBytes), false);
      assert.match(status.textContent ?? "", /68k|ASM|assembly/i);

      // Registering a custom ASM backend makes it runnable
      const { backend, calls } = createMockBackend({
        name: "custom-asm",
        canRun: (entry) => entry.kind === "asm",
      });
      player.registerBackend(backend);
      assert.equal(await player.loadArchiveBytes(asmBytes, "asmtest"), true);
      assert.equal(
        calls.some((c) => c.type === "load"),
        true,
      );

      player.remove();
      assert.equal(
        calls.some((c) => c.type === "dispose"),
        true,
      );
    } finally {
      h.close();
    }
  });

  it("handles Turbo stepping, Reset, Reset Save, runtime/load errors, and edge guards", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      player.reset();
      player.resetSave();
      player.sendKey(TI89_KEYS.ENTER);
      player.stepFrame();
      player.shadowRoot
        .querySelector("canvas")
        .dispatchEvent(new h.window.MouseEvent("click"));
      player.shadowRoot.querySelector(".prgm89-chassis").click();

      const failingBackend = createMockBackend({
        name: "fail-load",
        load: () => createErrorResult("BAD_LOAD", "broken program"),
      });
      player.registerBackend(failingBackend.backend);
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), false);

      const { backend, calls } = createMockBackend({
        name: "turbo-mock",
        statuses: [
          { state: "running" },
          { state: "running" },
          {
            state: "error",
            error: { code: "DIV_ZERO", message: "Division by zero" },
          },
          { state: "halted" },
        ],
        onStep: () => h.advanceClock(7),
      });
      player.registerBackend(backend);
      player.setSpeed("turbo");
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);

      h.flushRaf(0);
      assert.equal(h.getPendingRafCount(), 1);
      h.flushRaf(0);
      assert.equal(h.getPendingRafCount(), 0);
      const status = player.shadowRoot.querySelector(".prgm89-status");
      assert.match(status.textContent ?? "", /DIV_ZERO/);

      player.shadowRoot.querySelector(".prgm89-reset-btn").click();
      assert.equal(
        calls.some((c) => c.type === "reset"),
        true,
      );
      const resetSaveBtn = player.shadowRoot.querySelector(
        ".prgm89-reset-save-btn",
      );
      resetSaveBtn.click();
      resetSaveBtn.click();
      assert.equal(
        calls.some((c) => c.type === "resetSave"),
        true,
      );
      assert.match(status.textContent ?? "", /cleared/i);

      const origFetch = globalThis.fetch;
      globalThis.fetch = /** @type {any} */ (
        async () => ({
          ok: true,
          arrayBuffer: async () => new TextEncoder().encode("[]").buffer,
        })
      );
      try {
        assert.equal(await player.loadCatalog("/fallback.json"), true);
      } finally {
        globalThis.fetch = origFetch;
      }

      assert.equal(
        isTextInputTarget(/** @type {any} */ ({ target: null })),
        false,
      );

      const fakeRegistry = new Map();
      const fakeHost = {
        HTMLElement: Object.getPrototypeOf(Prgm89PlayerElement),
        customElements: /** @type {any} */ ({
          get: (k) => fakeRegistry.get(k),
          define: (k, v) => fakeRegistry.set(k, v),
        }),
      };
      assert.equal(
        definePlayer("prgm89-reused", fakeHost),
        Prgm89PlayerElement,
      );
    } finally {
      h.close();
    }
  });

  it("keeps focus after closing an in-LCD Dialog so physical keyboard digits reach getKey()", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      /** @type {Map<string, string>} */
      const store = new Map();
      const storage = {
        getItem: (/** @type {string} */ k) => store.get(k) ?? null,
        setItem: (/** @type {string} */ k, /** @type {string} */ v) => {
          store.set(k, v);
        },
        removeItem: (/** @type {string} */ k) => {
          store.delete(k);
        },
      };
      const realBackend = createBasicBackend({ storage });
      const origLoad = realBackend.load.bind(realBackend);
      realBackend.load = () => {
        const entry = {
          folder: "demo",
          name: "bet",
          typeId: 0x12,
          attributes: 0,
          kind: /** @type {const} */ ("prgm"),
          source: [
            "bet()",
            ":Prgm",
            ":Dialog",
            ':Title "Welcome"',
            ':Text "Press Enter"',
            ":EndDlog",
            ":0→k",
            ":While k=0",
            ":getKey()→k",
            ":EndWhile",
            ":k→got",
            ":EndPrgm",
          ].join("\n"),
          unknownTags: [],
        };
        return origLoad(
          {
            ok: true,
            magic: "**TI89**",
            defaultFolder: "demo",
            comment: "",
            entries: [entry],
          },
          entry,
        );
      };
      player.registerBackend(realBackend);
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);
      assert.equal(h.document.activeElement, player);

      h.flushRaf();
      assert.equal(
        player.shadowRoot.querySelector(".prgm89-overlay-layer"),
        null,
      );

      // Press physical Enter to dismiss in-LCD Dialog; focus stays on player
      player.dispatchEvent(
        new h.window.KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      );
      assert.equal(h.document.activeElement, player);

      // Step into getKey() loop, then press physical '7' (keycode 55) without clicking
      h.flushRaf();
      player.dispatchEvent(
        new h.window.KeyboardEvent("keydown", {
          key: "7",
          bubbles: true,
          cancelable: true,
        }),
      );
      for (let i = 0; i < 5 && h.getPendingRafCount() > 0; i += 1) {
        h.flushRaf();
      }
      const saved = JSON.parse(
        /** @type {string} */ (store.get("prgm89_save_demo")),
      );
      assert.equal(saved.vars.got.value.value, 55);
    } finally {
      h.close();
    }
  });
});
