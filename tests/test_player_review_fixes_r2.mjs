/**
 * Regression tests for Round 2 Pro Review player and macOS boot findings:
 * - L1: `handleLibrarySaveResult(false)` keeps `.prgm89-keep-library-btn` disabled with retry guidance
 * - L4: `syncSkinValue()` reverts `skinSelect` to the active skin after a failed skin selection
 * - L5: failed archive load preserves the active running program's source view
 * - m1: `sendKey()` does not schedule an unnecessary rAF loop when still in a wait state
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createErrorResult } from "../src/backend.js";
import { TI89_KEYS, createBasicBackend } from "../src/index.js";
import { renderGameOptions } from "../src/player/dom.js";
import { mapKeyboardEvent } from "../src/player/keymap.js";
import { PREFS_STORAGE_KEY } from "../src/player/prefs.js";
import { fetchSkinBytes, formatSkinLabel } from "../src/player/skin_view.js";
import {
  DEMO_HELLO_BYTES,
  buildTestSkinBytes,
  createDomHarness,
  createMockBackend,
  flushMicrotasks,
} from "./player_harness.mjs";

describe("Round 2 player & macOS boot review regressions", () => {
  it("L1: app_boot.js keeps .prgm89-keep-library-btn disabled on failure and prompts retry", () => {
    const appBoot = readFileSync(
      new URL("../mac_app/app_boot.js", import.meta.url),
      "utf8",
    );
    assert.doesNotMatch(appBoot, /keepBtn\.disabled\s*=\s*false/);
    assert.match(appBoot, /Reload or drop the file again to retry/);
  });

  it("L4: syncSkinValue reverts skinSelect to active skin after failed selection", async () => {
    const skinBytes = buildTestSkinBytes("GoodSkin");
    const h = createDomHarness({
      fetchImpl: async (url) =>
        url === "/good.skn"
          ? {
              ok: true,
              status: 200,
              arrayBuffer: async () =>
                skinBytes.buffer.slice(
                  skinBytes.byteOffset,
                  skinBytes.byteOffset + skinBytes.byteLength,
                ),
            }
          : { ok: false, status: 404 },
    });
    try {
      const origGetContext = h.window.HTMLCanvasElement.prototype.getContext;
      h.window.HTMLCanvasElement.prototype.getContext = function getContext(t) {
        const ctx = origGetContext.call(this, t);
        if (ctx) ctx.drawImage = () => {};
        return ctx;
      };
      /** @type {any} */ (h.window).createImageBitmap = async () => ({
        width: 200,
        height: 400,
        close() {},
      });
      const player = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      player.skins = [
        { name: "GoodSkin", url: "/good.skn" },
        { name: "BadSkin", url: "/bad.skn" },
      ];
      h.document.body.appendChild(player);
      const skinSelect = player.shadowRoot.querySelector(".prgm89-skin-select");
      assert.equal(await player.loadSkinFromUrl("/good.skn"), true);
      assert.equal(skinSelect.value, "0");

      // Selecting a failing skin reverts to "0" (GoodSkin), not ""
      skinSelect.value = "1";
      skinSelect.dispatchEvent(new h.window.Event("change"));
      await flushMicrotasks();
      assert.equal(skinSelect.value, "0");
    } finally {
      h.close();
    }
  });

  it("L5 & m1: failed load preserves source view; sendKey while still waiting skips rAF", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const realBackend = createBasicBackend();
      const origLoad = realBackend.load.bind(realBackend);
      realBackend.load = () => {
        const entry = {
          folder: "main",
          name: "tb",
          typeId: 0x12,
          attributes: 0,
          kind: /** @type {const} */ ("prgm"),
          source:
            'tb()\n:Prgm\n:ToolBar\n:Title "File"\n:Item "Go",l\n:EndTBar\n:Lbl l\n:EndPrgm',
          unknownTags: [],
        };
        return origLoad(
          {
            ok: true,
            magic: "**TI89**",
            defaultFolder: "main",
            comment: "",
            entries: [entry],
          },
          entry,
        );
      };
      player.registerBackend(realBackend);
      player.setSpeed("turbo");
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);
      const srcBtn = player.shadowRoot.querySelector(".prgm89-source-btn");
      srcBtn.click();
      const sourcePre = player.shadowRoot.querySelector(
        ".prgm89-source-drawer pre",
      );
      const activeSource = sourcePre.textContent;
      assert.match(activeSource, /ToolBar/);

      // L5: failed backend load and corrupt archive keep active source intact
      const failBackend = createMockBackend({
        name: "fail-load",
        canRun: () => true,
        load: () => createErrorResult("BAD_LOAD", "broken"),
      });
      player.registerBackend(failBackend.backend);
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), false);
      assert.equal(sourcePre.textContent, activeSource);
      assert.equal(
        await player.loadArchiveBytes(new Uint8Array([1, 2])),
        false,
      );
      assert.equal(sourcePre.textContent, activeSource);

      // m1: F1 opens toolbar dropdown while still waiting_toolbar -> no unnecessary rAF
      h.flushRaf();
      assert.equal(h.getPendingRafCount(), 0);
      player.sendKey(TI89_KEYS.F1);
      assert.equal(h.getPendingRafCount(), 0);
    } finally {
      h.close();
    }
  });
});

describe("Round 3 player review regressions", () => {
  it("L1: failed persisted catalog skin restore leaves skinSelect empty", async () => {
    const h = createDomHarness({
      fetchImpl: async () => ({ ok: false, status: 404 }),
    });
    try {
      h.window.localStorage.setItem(
        PREFS_STORAGE_KEY,
        JSON.stringify({ skinName: "BrokenSkin" }),
      );
      const player = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      player.skins = [{ name: "BrokenSkin", url: "/missing.skn" }];
      h.document.body.appendChild(player);
      await flushMicrotasks();
      const skinSelect = player.shadowRoot.querySelector(".prgm89-skin-select");
      assert.equal(skinSelect.value, "");
    } finally {
      h.close();
    }
  });

  it("L2: sendKey applies step(0) halted/error status without extra rAF and surfaces errors while paused", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      /** @type {import("../src/backend.js").StepStatus} */
      let nextStatus = { state: "waiting_key" };
      const mock = createMockBackend({
        name: "r3-l2",
        canRun: () => true,
      });
      mock.backend.step = () => nextStatus;
      player.registerBackend(mock.backend);
      player.setSpeed("turbo");
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);
      h.flushRaf();
      assert.equal(h.getPendingRafCount(), 0);

      // Halted from wait state: no extra rAF scheduled
      nextStatus = { state: "halted" };
      player.sendKey(TI89_KEYS.ENTER);
      assert.equal(h.getPendingRafCount(), 0);

      // Re-enter wait state, pause, then trigger error from wait state
      nextStatus = { state: "waiting_key" };
      player.reset();
      h.flushRaf();
      player.setPaused(true);
      nextStatus = {
        state: "error",
        error: { code: "RUNTIME_ERROR", message: "boom on resume" },
      };
      player.sendKey(TI89_KEYS.ENTER);
      assert.equal(h.getPendingRafCount(), 0);
      const banner = player.shadowRoot.querySelector(".prgm89-status");
      assert.equal(banner.hidden, false);
      assert.match(banner.textContent, /boom on resume/);
    } finally {
      h.close();
    }
  });

  it("L4: mapKeyboardEvent ignores Object.prototype property names", () => {
    for (const key of ["toString", "constructor", "__proto__", "valueOf"]) {
      assert.equal(mapKeyboardEvent({ key }), null);
    }
  });

  it("L5: failing loadFile preserves the active game controls hint", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      player.registerBackend(createBasicBackend());
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);
      const hint = player.shadowRoot.querySelector(".prgm89-controls-hint");
      hint.textContent = "Arrows: move";
      hint.hidden = false;

      const badFile = /** @type {File} */ (
        /** @type {unknown} */ ({
          name: "bad.89g",
          size: 4,
          arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
        })
      );
      assert.equal(await player.loadFile(badFile), false);
      assert.equal(hint.textContent, "Arrows: move");
      assert.equal(hint.hidden, false);
    } finally {
      h.close();
    }
  });

  it("m2: renderGameOptions falls back to label match when local skin is promoted to URL", () => {
    const h = createDomHarness();
    try {
      const select = h.document.createElement("select");
      const blank = h.document.createElement("option");
      blank.value = "";
      blank.textContent = "None";
      select.appendChild(blank);

      renderGameOptions(select, [{ name: "MySkin" }]);
      select.value = "0";
      assert.equal(
        select.options[select.selectedIndex].dataset.gameId,
        "MySkin",
      );

      renderGameOptions(select, [
        { name: "OtherSkin", url: "user-skins/OtherSkin.skn" },
        { name: "MySkin", url: "user-skins/MySkin.skn" },
      ]);
      assert.equal(select.value, "1");
    } finally {
      h.close();
    }
  });
});

describe("Round 4 player & macOS boot review regressions", () => {
  it("M1: fetchSkinBytes catches mid-body stream and arrayBuffer rejections", async () => {
    const abFail = await fetchSkinBytes(
      /** @type {any} */ (
        async () => ({
          ok: true,
          status: 200,
          arrayBuffer: async () => {
            throw new Error("connection reset");
          },
        })
      ),
      "/broken.skn",
    );
    assert.equal(abFail.ok, false);
    if (!abFail.ok) assert.match(abFail.message, /connection reset/);

    const streamFail = await fetchSkinBytes(
      /** @type {any} */ (
        async () => ({
          ok: true,
          status: 200,
          body: {
            getReader: () => ({
              read: async () => {
                throw "stream aborted";
              },
              cancel: async () => {},
            }),
          },
        })
      ),
      "/stream.skn",
    );
    assert.equal(streamFail.ok, false);
    if (!streamFail.ok) assert.match(streamFail.message, /stream aborted/);
  });

  it("L3: app_boot.js clears controls hint after successful host archive load", () => {
    const appBoot = readFileSync(
      new URL("../mac_app/app_boot.js", import.meta.url),
      "utf8",
    );
    assert.match(
      appBoot,
      /const ok = await player\.loadArchiveBytes\(bytes\);\s*if \(ok\) \{\s*player\.setControlsHint\(""\);\s*\}\s*return ok;/,
    );
  });

  it("N1: shared formatSkinLabel avoids duplicate skinSelect entry for '.skn' on Keep in Library", async () => {
    assert.equal(formatSkinLabel(".skn"), "Custom Skin");
    assert.equal(formatSkinLabel(".skn", ""), "Custom Skin");
    assert.equal(formatSkinLabel(".skn", "Named"), "Named");
    assert.equal(formatSkinLabel("MySkin.skn"), "MySkin");

    const skinBytes = buildTestSkinBytes("Named");
    const h = createDomHarness();
    try {
      const origGetContext = h.window.HTMLCanvasElement.prototype.getContext;
      h.window.HTMLCanvasElement.prototype.getContext = function getContext(t) {
        const ctx = origGetContext.call(this, t);
        if (ctx) ctx.drawImage = () => {};
        return ctx;
      };
      /** @type {any} */ (h.window).createImageBitmap = async () => ({
        close() {},
      });
      /** @type {any} */ (h.window).indexedDB = {
        open() {
          /** @type {any} */
          const req = {};
          queueMicrotask(() => {
            req.result = {
              objectStoreNames: { contains: () => true },
              transaction() {
                /** @type {any} */
                const tx = {
                  oncomplete: null,
                  objectStore: () => ({
                    put() {
                      /** @type {any} */
                      const r = {};
                      queueMicrotask(() => {
                        r.onsuccess?.();
                        queueMicrotask(() => tx.oncomplete?.());
                      });
                      return r;
                    },
                    getAll() {
                      /** @type {any} */
                      const r = {};
                      queueMicrotask(() => {
                        r.result = [];
                        r.onsuccess?.();
                      });
                      return r;
                    },
                  }),
                };
                return tx;
              },
              close() {},
            };
            req.onsuccess?.();
          });
          return req;
        },
      };
      const player = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      h.document.body.appendChild(player);
      await flushMicrotasks();

      const dotSkin = {
        name: ".skn",
        size: skinBytes.byteLength,
        arrayBuffer: async () =>
          skinBytes.buffer.slice(
            skinBytes.byteOffset,
            skinBytes.byteOffset + skinBytes.byteLength,
          ),
      };
      assert.equal(await player.loadSkinFile(dotSkin), true);
      assert.equal(player.skins.length, 1);
      assert.equal(player.skins[0].name, "Named");

      assert.equal(await player.keepInLibrary(), true);
      assert.equal(player.skins.length, 1);
      assert.equal(player.skins[0].name, "Named");
    } finally {
      h.close();
    }
  });

  it("Round 5 L1: loadSkinFile aborts cleanly if superseded while reading file bytes", async () => {
    const slowSkinBytes = buildTestSkinBytes("SlowSkin");
    const fastSkinBytes = buildTestSkinBytes("FastSkin");
    const h = createDomHarness();
    try {
      const origGetContext = h.window.HTMLCanvasElement.prototype.getContext;
      h.window.HTMLCanvasElement.prototype.getContext = function getContext(t) {
        const ctx = origGetContext.call(this, t);
        if (ctx) ctx.drawImage = () => {};
        return ctx;
      };
      /** @type {any} */ (h.window).createImageBitmap = async () => ({
        width: 200,
        height: 400,
        close() {},
      });
      const player = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      h.document.body.appendChild(player);
      await flushMicrotasks();

      /** @type {(buf: ArrayBuffer) => void} */
      let resolveSlow = () => {};
      const slowFile = {
        name: "SlowSkin.skn",
        size: slowSkinBytes.byteLength,
        arrayBuffer: () =>
          new Promise((resolve) => {
            resolveSlow = resolve;
          }),
      };

      const slowPromise = player.loadSkinFile(slowFile);
      // Supersede while slowFile.arrayBuffer() is still pending
      assert.equal(await player.loadSkinBytes(fastSkinBytes), true);
      resolveSlow(
        slowSkinBytes.buffer.slice(
          slowSkinBytes.byteOffset,
          slowSkinBytes.byteOffset + slowSkinBytes.byteLength,
        ),
      );
      assert.equal(await slowPromise, false);
      assert.equal(player.skins.length, 0);
      const keepBtn = player.shadowRoot.querySelector(
        ".prgm89-keep-library-btn",
      );
      assert.equal(keepBtn.disabled, true);
    } finally {
      h.close();
    }
  });
});
