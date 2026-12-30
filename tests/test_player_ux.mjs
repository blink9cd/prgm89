/**
 * JSDOM and unit tests for `<prgm89-player>` UX features:
 * visual key flash, controls hint, 2-step Reset Save, Pause/Resume,
 * Save LCD PNG export, and friendly diagnostics.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { TI89_KEYS } from "../src/index.js";
import { exportLcdPng } from "../src/player/export_png.js";
import {
  findCatalogGameByQuery,
  formatRuntimeError,
  unpackAndResolveArchive,
} from "../src/player/loader.js";
import {
  DEMO_HELLO_BYTES,
  buildSingleEntryArchive,
  createDomHarness,
  createMockBackend,
  flushMicrotasks,
} from "./player_harness.mjs";

describe("visual key feedback, mobile ergonomics, and controls hint", () => {
  it("flashes .prgm89-key-active on matching virtual button and cleans up on disconnect", () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      /** @type {Map<number, () => void>} */
      const timers = new Map();
      let nextTimerId = 1;
      h.window.setTimeout = /** @type {any} */ (
        (fn) => {
          const id = nextTimerId++;
          timers.set(id, fn);
          return id;
        }
      );
      h.window.clearTimeout = /** @type {any} */ (
        (id) => {
          timers.delete(id);
        }
      );

      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      player.focus();

      const enterBtn = player.shadowRoot.querySelector(
        `button[data-keycode="${TI89_KEYS.ENTER}"]`,
      );
      assert.ok(enterBtn);
      assert.equal(enterBtn.classList.contains("prgm89-key-active"), false);

      player.dispatchEvent(
        new h.window.KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      );
      assert.equal(enterBtn.classList.contains("prgm89-key-active"), true);
      assert.equal(timers.size, 1);

      // Repeating the key clears the old timer and schedules a fresh one
      player.dispatchEvent(
        new h.window.KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      );
      assert.equal(timers.size, 1);

      // Firing the timer removes .prgm89-key-active
      for (const [id, fn] of [...timers.entries()]) {
        timers.delete(id);
        fn();
      }
      assert.equal(enterBtn.classList.contains("prgm89-key-active"), false);

      // Key without a matching virtual button (e.g. 'a') does not throw
      player.dispatchEvent(
        new h.window.KeyboardEvent("keydown", {
          key: "a",
          bubbles: true,
          cancelable: true,
        }),
      );

      // Disconnecting while a flash is active cancels timer & removes class
      player.dispatchEvent(
        new h.window.KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      );
      assert.equal(enterBtn.classList.contains("prgm89-key-active"), true);
      player.remove();
      assert.equal(timers.size, 0);
      assert.equal(enterBtn.classList.contains("prgm89-key-active"), false);
    } finally {
      h.close();
    }
  });

  it("renders optional GameCatalogItem.controls hint and ships mobile ergonomics CSS", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const hint = player.shadowRoot.querySelector(".prgm89-controls-hint");
      assert.ok(hint);
      assert.equal(hint.hidden, true);

      player.games = [
        {
          name: "With Hint",
          bytes: DEMO_HELLO_BYTES,
          controls: "Arrows move · ENTER selects",
        },
        { name: "No Hint", bytes: DEMO_HELLO_BYTES },
      ];

      const select = player.shadowRoot.querySelector(".prgm89-game-select");
      select.value = "0";
      select.dispatchEvent(new h.window.Event("change"));
      await Promise.resolve();
      assert.equal(hint.hidden, false);
      assert.equal(hint.textContent, "Arrows move · ENTER selects");

      select.value = "1";
      select.dispatchEvent(new h.window.Event("change"));
      await Promise.resolve();
      assert.equal(hint.hidden, true);
      assert.equal(hint.textContent, "");

      player.setControlsHint(undefined);
      assert.equal(hint.hidden, true);

      select.value = "0";
      select.dispatchEvent(new h.window.Event("change"));
      await Promise.resolve();
      assert.equal(hint.hidden, false);
      await player.loadFile(
        /** @type {any} */ ({
          name: "local.89p",
          size: DEMO_HELLO_BYTES.byteLength,
          arrayBuffer: async () => DEMO_HELLO_BYTES.buffer.slice(0),
        }),
      );
      assert.equal(hint.hidden, true);
      assert.equal(hint.textContent, "");

      const base = new URL("../src/player/", import.meta.url);
      const css = readFileSync(new URL("prgm89-player.css", base), "utf8");
      const ch = readFileSync(
        new URL("prgm89-player-chassis.css", base),
        "utf8",
      );
      assert.match(css, /touch-action:\s*manipulation/);
      assert.match(css, /user-select:\s*none/);
      assert.match(ch, /\.prgm89-key-active/);
      assert.match(css, /max-height:\s*min\(76vh,\s*680px\)/);
      assert.ok(css.split("\n").length < 500 && ch.split("\n").length < 500);
    } finally {
      h.close();
    }
  });
});

describe("2-step Reset Save, Pause/Resume, and Save LCD PNG", () => {
  it("arms Reset Save on first click, reverts on blur/timeout, and executes on second click", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      /** @type {Map<number, () => void>} */
      const timers = new Map();
      let nextTimerId = 1;
      h.window.setTimeout = /** @type {any} */ (
        (fn) => {
          const id = nextTimerId++;
          timers.set(id, fn);
          return id;
        }
      );
      h.window.clearTimeout = /** @type {any} */ (
        (id) => {
          timers.delete(id);
        }
      );

      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const { backend, calls } = createMockBackend();
      player.registerBackend(backend);
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);

      const btn = player.shadowRoot.querySelector(".prgm89-reset-save-btn");
      assert.equal(btn.textContent, "Reset Save");

      // Blur while disarmed is a no-op
      btn.dispatchEvent(new h.window.Event("blur"));

      // First click arms without calling resetSave
      btn.click();
      assert.equal(btn.textContent, "Confirm Reset?");
      assert.equal(btn.classList.contains("prgm89-btn-armed"), true);
      assert.equal(
        calls.some((c) => c.type === "resetSave"),
        false,
      );

      // Blur disarms immediately
      btn.dispatchEvent(new h.window.Event("blur"));
      assert.equal(btn.textContent, "Reset Save");
      assert.equal(btn.classList.contains("prgm89-btn-armed"), false);

      // Arm again and let 3s timeout revert it
      btn.click();
      assert.equal(btn.textContent, "Confirm Reset?");
      for (const [id, fn] of [...timers.entries()]) {
        timers.delete(id);
        fn();
      }
      assert.equal(btn.textContent, "Reset Save");

      // Arm and confirm on second click
      btn.click();
      btn.click();
      assert.equal(btn.textContent, "Reset Save");
      assert.equal(btn.classList.contains("prgm89-btn-armed"), false);
      assert.equal(
        calls.some((c) => c.type === "resetSave"),
        true,
      );
    } finally {
      h.close();
    }
  });

  it("pauses and resumes the VM rAF loop cleanly", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const { backend, calls } = createMockBackend({
        statuses: [{ state: "running" }, { state: "running" }],
      });
      player.registerBackend(backend);
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);

      const pauseBtn = player.shadowRoot.querySelector(".prgm89-pause-btn");
      assert.equal(pauseBtn.textContent, "Pause");
      assert.equal(pauseBtn.getAttribute("aria-pressed"), "false");
      assert.equal(h.getPendingRafCount(), 1);

      pauseBtn.click();
      assert.equal(player.isPaused(), true);
      assert.equal(pauseBtn.textContent, "Resume");
      assert.equal(pauseBtn.getAttribute("aria-pressed"), "true");
      assert.equal(h.getPendingRafCount(), 0);

      // Direct stepFrame while paused is a no-op
      const stepsBefore = calls.filter((c) => c.type === "step").length;
      player.stepFrame();
      assert.equal(calls.filter((c) => c.type === "step").length, stepsBefore);

      // Resume restarts rAF loop
      pauseBtn.click();
      assert.equal(player.isPaused(), false);
      assert.equal(pauseBtn.textContent, "Pause");
      assert.equal(h.getPendingRafCount(), 1);
      h.flushRaf();
      assert.ok(calls.filter((c) => c.type === "step").length > stepsBefore);

      // Reset while paused unpauses and schedules exactly one rAF (no leak)
      pauseBtn.click();
      assert.equal(player.isPaused(), true);
      assert.equal(h.getPendingRafCount(), 0);
      player.reset();
      assert.equal(player.isPaused(), false);
      assert.equal(h.getPendingRafCount(), 1);

      // Loading an archive while paused unpauses and schedules exactly one rAF
      pauseBtn.click();
      assert.equal(player.isPaused(), true);
      assert.equal(h.getPendingRafCount(), 0);
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);
      assert.equal(player.isPaused(), false);
      assert.equal(h.getPendingRafCount(), 1);
    } finally {
      h.close();
    }
  });

  it("exports a 3x nearest-neighbor PNG download and handles missing canvas APIs", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      /** @type {Array<{ w: number, h: number, smoothing: boolean }>} */
      const draws = [];
      let clickedDownload = "";
      /** @type {string[]} */
      const revoked = [];

      const origCreate = h.document.createElement.bind(h.document);
      h.document.createElement = /** @type {any} */ (
        (tag) => {
          const el = origCreate(tag);
          if (tag === "canvas") {
            el.getContext = () =>
              /** @type {any} */ ({
                imageSmoothingEnabled: true,
                drawImage(_src, _x, _y, w, ch) {
                  draws.push({
                    w,
                    h: ch,
                    smoothing: this.imageSmoothingEnabled,
                  });
                },
              });
            el.toBlob = (cb) => cb(new Blob([new Uint8Array([1, 2, 3])]));
          } else if (tag === "a") {
            el.click = () => {
              clickedDownload = el.download;
            };
          }
          return el;
        }
      );

      /** @type {any} */ (h.window).URL = {
        createObjectURL: () => "blob:prgm89-test-png",
        revokeObjectURL: (u) => revoked.push(u),
      };

      /** @type {Array<() => void>} */
      const timers = [];
      h.window.setTimeout = /** @type {any} */ (
        (fn) => {
          timers.push(fn);
          return timers.length;
        }
      );

      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      player.shadowRoot.querySelector(".prgm89-save-png-btn").click();
      await flushMicrotasks();

      assert.deepEqual(draws, [{ w: 480, h: 300, smoothing: false }]);
      assert.equal(clickedDownload, "prgm89-lcd.png");
      for (const fn of timers) fn();
      assert.deepEqual(revoked, ["blob:prgm89-test-png"]);

      // Edge guards in exportLcdPng
      const fakeLcd = /** @type {any} */ ({ width: 160, height: 100 });
      assert.equal(
        await exportLcdPng(
          fakeLcd,
          /** @type {any} */ ({
            createElement: () => ({ getContext: () => null }),
          }),
          h.window,
        ),
        false,
      );
      assert.equal(
        await exportLcdPng(
          fakeLcd,
          /** @type {any} */ ({
            createElement: () => ({
              getContext: () => ({ drawImage() {} }),
            }),
          }),
          h.window,
        ),
        false,
      );
      assert.equal(
        await exportLcdPng(
          fakeLcd,
          /** @type {any} */ ({
            createElement: () => ({
              getContext: () => ({ drawImage() {} }),
              toBlob: (cb) => cb(null),
            }),
          }),
          h.window,
        ),
        false,
      );
      assert.equal(
        await exportLcdPng(
          fakeLcd,
          /** @type {any} */ ({
            createElement: () => ({
              getContext: () => ({ drawImage() {} }),
              toBlob: (cb) => cb(new Blob([new Uint8Array([1])])),
            }),
          }),
          /** @type {any} */ ({}),
        ),
        false,
      );
    } finally {
      h.close();
    }
  });
});

describe("friendly diagnostics and ?game= catalog matching", () => {
  it("formats ASM archive and UNSHIMMED_ASM runtime diagnostics cleanly", async () => {
    const asmBytes = buildSingleEntryArchive(
      "mario68k",
      0x21,
      new Uint8Array([0x00, 0x04, 0x4e, 0x75, 0x00, 0xf3]),
    );
    const resolved = unpackAndResolveArchive(asmBytes, []);
    assert.equal(resolved.ok, false);
    assert.equal(
      resolved.message,
      "This file contains a 68k Assembly program (mario68k), which requires a 68k ASM backend; TI-BASIC programs run natively.",
    );

    assert.equal(
      formatRuntimeError({
        code: "UNSHIMMED_ASM",
        message: "ASM program 'flib' has no registered JS shim",
      }),
      "This program calls a 68k Assembly helper (flib), which requires a 68k ASM backend; TI-BASIC programs run natively.",
    );
    assert.equal(
      formatRuntimeError({
        code: "UNSHIMMED_ASM",
        message: "unshimmed asm call",
      }),
      "This program calls a 68k Assembly helper (unknown), which requires a 68k ASM backend; TI-BASIC programs run natively.",
    );
    assert.equal(
      formatRuntimeError({ code: "DIV_ZERO", message: "Division by zero" }),
      "Runtime error (DIV_ZERO): Division by zero",
    );

    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const { backend } = createMockBackend({
        statuses: [
          {
            state: "error",
            error: {
              code: "UNSHIMMED_ASM",
              message: "ASM program 'vertel' has no registered JS shim",
            },
          },
        ],
      });
      player.registerBackend(backend);
      await player.loadArchiveBytes(DEMO_HELLO_BYTES);
      h.flushRaf();
      const status = player.shadowRoot.querySelector(".prgm89-status");
      assert.match(status.textContent ?? "", /68k Assembly helper \(vertel\)/);
    } finally {
      h.close();
    }
  });

  it("matches catalog entries case-insensitively for ?game= deep links", () => {
    const games = [
      { name: "Hello Demo (demo_hello.89p)", url: "/hello.89p" },
      { name: "Drugwars 89", url: "/drugwars.89g" },
    ];
    assert.equal(findCatalogGameByQuery(games, ""), -1);
    assert.equal(findCatalogGameByQuery(games, "   "), -1);
    assert.equal(findCatalogGameByQuery(games, null), -1);
    assert.equal(findCatalogGameByQuery(games, "drugwars"), 1);
    assert.equal(findCatalogGameByQuery(games, "HELLO DEMO"), 0);
    assert.equal(findCatalogGameByQuery(games, "nonexistent"), -1);
  });

  it("exposes grid and contrast controls on <prgm89-player>", () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const p = /** @type {any} */ (h.document.querySelector("prgm89-player"));
      assert.deepEqual([p.getGrid(), p.getContrast()], [false, 0]);
      p.setGrid(true);
      assert.deepEqual([p.getGrid(), p.adjustContrast(2)], [true, 2]);
    } finally {
      h.close();
    }
  });
});
