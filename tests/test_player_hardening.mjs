/**
 * Hardening tests for `<prgm89-player>` Milestone 7 Task 4 (Part 1):
 * WebKit PNG export, ImageBitmap cleanup, async skin race guards,
 * SPA disconnect/reconnect, MAX_FILE_BYTES guard, and select revert on failure.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TI89_KEYS } from "../src/index.js";
import { exportLcdPng } from "../src/player/export_png.js";
import { MAX_FILE_BYTES } from "../src/player/loader.js";
import { PREFS_STORAGE_KEY } from "../src/player/prefs.js";
import { createSkinRenderer } from "../src/player/skin_view.js";
import {
  DEMO_HELLO_BYTES,
  buildTestSkinBytes,
  createDomHarness,
  createMockBackend,
  flushMicrotasks,
} from "./player_harness.mjs";

describe("WebKit PNG export, ImageBitmap cleanup, and async race guards", () => {
  it("appends/removes download anchor, defers revokeObjectURL, and supports onExportPng hook", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      /** @type {Array<{ fn: () => void, delay: number }>} */
      const timers = [];
      h.window.setTimeout = /** @type {any} */ (
        (fn, delay) => {
          timers.push({ fn, delay });
          return timers.length;
        }
      );

      let appendedBeforeClick = false;
      let removedAfterClick = false;
      /** @type {string[]} */
      const revoked = [];
      const origCreate = h.document.createElement.bind(h.document);
      h.document.createElement = /** @type {any} */ (
        (tag) => {
          const el = origCreate(tag);
          if (tag === "canvas") {
            el.getContext = () => /** @type {any} */ ({ drawImage() {} });
            el.toBlob = (cb) => cb(new Blob([new Uint8Array([1, 2, 3])]));
          } else if (tag === "a") {
            el.click = () => {
              appendedBeforeClick = el.parentNode === h.document.body;
            };
            const origRemove = el.remove.bind(el);
            el.remove = () => {
              removedAfterClick = true;
              origRemove();
            };
          }
          return el;
        }
      );
      /** @type {any} */ (h.window).URL = {
        createObjectURL: () => "blob:webkit-png",
        revokeObjectURL: (u) => revoked.push(u),
      };

      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      assert.equal(await player.exportPng(), true);
      assert.equal(appendedBeforeClick, true);
      assert.equal(removedAfterClick, true);
      assert.deepEqual(revoked, []);
      assert.equal(timers.length, 1);
      assert.equal(timers[0].delay, 1000);
      timers[0].fn();
      assert.deepEqual(revoked, ["blob:webkit-png"]);

      // Native WKWebView hook intercepts export when returning true
      /** @type {string[]} */
      const intercepted = [];
      player.onExportPng = async (_blob, filename) => {
        intercepted.push(filename);
        return true;
      };
      assert.equal(await player.exportPng(), true);
      assert.deepEqual(intercepted, ["prgm89-lcd.png"]);
      assert.equal(timers.length, 1);

      // Hook returning false falls back to anchor download
      player.onExportPng = () => false;
      assert.equal(await player.exportPng(), true);
      assert.equal(timers.length, 2);

      // Hook rejecting resolves false
      player.onExportPng = async () => {
        throw new Error("canceled");
      };
      assert.equal(await player.exportPng(), false);

      // Synchronous revoke fallback when view.setTimeout is unavailable
      const fakeLcd = /** @type {any} */ ({ width: 160, height: 100 });
      /** @type {string[]} */
      const syncRevoked = [];
      const noTimerView = /** @type {any} */ ({
        URL: {
          createObjectURL: () => "blob:sync-png",
          revokeObjectURL: (u) => syncRevoked.push(u),
        },
      });
      assert.equal(await exportLcdPng(fakeLcd, h.document, noTimerView), true);
      assert.deepEqual(syncRevoked, ["blob:sync-png"]);
    } finally {
      h.close();
    }
  });

  it("closes ImageBitmap on skin swap/dispose and discards stale async skin fetches", async () => {
    const mockCtx = {
      imageSmoothingEnabled: true,
      drawImage() {},
      fillRect() {},
      strokeRect() {},
    };
    const skinCanvas = /** @type {any} */ ({
      width: 0,
      height: 0,
      getContext: () => mockCtx,
    });
    const lcdCanvas = /** @type {any} */ ({ width: 160, height: 100 });
    const renderer = createSkinRenderer(skinCanvas, lcdCanvas);
    renderer.highlightKey(TI89_KEYS.ENTER);

    let closedA = 0;
    let closedB = 0;
    const fakeSkin = /** @type {any} */ ({
      width: 100,
      height: 200,
      lcdRect: { left: 10, top: 10, right: 90, bottom: 60 },
      keys: [],
    });
    renderer.setSkin(
      fakeSkin,
      /** @type {any} */ ({ close: () => (closedA += 1) }),
    );
    renderer.highlightKey(null);
    renderer.highlightKey(99999);
    renderer.setSkin(
      fakeSkin,
      /** @type {any} */ ({ close: () => (closedB += 1) }),
    );
    assert.equal(closedA, 1);
    assert.equal(closedB, 0);
    renderer.dispose();
    assert.equal(closedB, 1);

    // Async race: slow skin fetch resolves after clearSkin() -> discarded
    const skinBytes = buildTestSkinBytes("Slow Skin");
    /** @type {(v: unknown) => void} */
    let resolveSlowFetch = () => {};
    const slowFetchPromise = new Promise((r) => {
      resolveSlowFetch = r;
    });
    const h = createDomHarness({ fetchImpl: () => slowFetchPromise });
    try {
      let staleClosed = 0;
      const origGetContext = h.window.HTMLCanvasElement.prototype.getContext;
      h.window.HTMLCanvasElement.prototype.getContext = function getContext(t) {
        const ctx = origGetContext.call(this, t);
        if (ctx) {
          ctx.drawImage = () => {};
        }
        return ctx;
      };
      /** @type {any} */ (h.window).createImageBitmap = async () => ({
        close: () => {
          staleClosed += 1;
        },
      });

      const player = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      h.document.body.appendChild(player);

      const pendingUrl = player.loadSkinFromUrl("/slow.skn");
      player.clearSkin();
      resolveSlowFetch({
        ok: true,
        status: 200,
        arrayBuffer: async () =>
          skinBytes.buffer.slice(
            skinBytes.byteOffset,
            skinBytes.byteOffset + skinBytes.byteLength,
          ),
      });
      assert.equal(await pendingUrl, false);
      assert.equal(
        player.shadowRoot.querySelector(".prgm89-builtin-chassis").hidden,
        false,
      );
      assert.equal(
        player.shadowRoot.querySelector(".prgm89-skin-stage").hidden,
        true,
      );

      // Slow decode race inside loadSkinBytes -> closes discarded bitmap
      /** @type {(v: unknown) => void} */
      let resolveBitmap = () => {};
      /** @type {any} */ (h.window).createImageBitmap = () =>
        new Promise((r) => {
          resolveBitmap = r;
        });
      const pendingBytes = player.loadSkinBytes(skinBytes);
      player.clearSkin();
      resolveBitmap({
        close: () => {
          staleClosed += 1;
        },
      });
      assert.equal(await pendingBytes, false);
      assert.equal(staleClosed, 1);
    } finally {
      h.close();
    }
  });

  it("handles disconnect->reconnect cleanly, enforces MAX_FILE_BYTES, and reverts failed selects", async () => {
    const skinBytes = buildTestSkinBytes("Good Skin");
    const h = createDomHarness({
      fetchImpl: async (url) => {
        if (url === "/good.skn") {
          return {
            ok: true,
            status: 200,
            arrayBuffer: async () =>
              skinBytes.buffer.slice(
                skinBytes.byteOffset,
                skinBytes.byteOffset + skinBytes.byteLength,
              ),
          };
        }
        return { ok: false, status: 404 };
      },
    });
    try {
      const origGetContext = h.window.HTMLCanvasElement.prototype.getContext;
      h.window.HTMLCanvasElement.prototype.getContext = function getContext(t) {
        const ctx = origGetContext.call(this, t);
        if (ctx) {
          ctx.drawImage = () => {};
        }
        return ctx;
      };
      /** @type {any} */ (h.window).createImageBitmap = async () => ({
        close() {},
      });

      const player = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      const { backend, calls } = createMockBackend();
      player.registerBackend(backend);
      h.document.body.appendChild(player);

      // Oversized archive rejected directly in loadArchiveBytes
      assert.equal(
        await player.loadArchiveBytes(new Uint8Array(MAX_FILE_BYTES + 1)),
        false,
      );

      // Skin select persists only after success and reverts on failure
      player.skins = [
        { name: "Good Skin", url: "/good.skn" },
        { name: "Bad Skin", url: "/bad.skn" },
      ];
      const skinSelect = player.shadowRoot.querySelector(".prgm89-skin-select");
      skinSelect.value = "1";
      skinSelect.dispatchEvent(new h.window.Event("change"));
      await flushMicrotasks();
      assert.equal(skinSelect.value, "");
      assert.equal(h.window.localStorage.getItem(PREFS_STORAGE_KEY), null);

      skinSelect.value = "0";
      skinSelect.dispatchEvent(new h.window.Event("change"));
      await flushMicrotasks();
      assert.equal(skinSelect.value, "0");
      assert.match(
        h.window.localStorage.getItem(PREFS_STORAGE_KEY) ?? "",
        /Good Skin/,
      );

      // Game select updates controlsHint only after success and reverts on failure
      player.games = [
        { name: "Good", bytes: DEMO_HELLO_BYTES, controls: "Good controls" },
        { name: "Bad", url: "/missing.89p", controls: "Should not appear" },
      ];
      const gameSelect = player.shadowRoot.querySelector(".prgm89-game-select");
      const hint = player.shadowRoot.querySelector(".prgm89-controls-hint");
      gameSelect.value = "0";
      gameSelect.dispatchEvent(new h.window.Event("change"));
      await flushMicrotasks();
      assert.equal(hint.textContent, "Good controls");

      gameSelect.value = "1";
      gameSelect.dispatchEvent(new h.window.Event("change"));
      await flushMicrotasks();
      assert.equal(gameSelect.value, "0");
      assert.equal(hint.textContent, "Good controls");

      // Disconnect resets skin visibility and cleans up listeners; reconnect re-wires without duplicates
      player.remove();
      assert.equal(
        player.shadowRoot.querySelector(".prgm89-builtin-chassis").hidden,
        false,
      );
      assert.equal(
        player.shadowRoot.querySelector(".prgm89-skin-stage").hidden,
        true,
      );

      h.document.body.appendChild(player);
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);
      const before = calls.filter((c) => c.type === "sendKey").length;
      const enterBtn = player.shadowRoot.querySelector(
        `button[data-keycode="${TI89_KEYS.ENTER}"]`,
      );
      enterBtn.dispatchEvent(
        new h.window.MouseEvent("click", { bubbles: true, detail: 1 }),
      );
      assert.equal(
        calls.filter((c) => c.type === "sendKey").length,
        before + 1,
      );
    } finally {
      h.close();
    }
  });
});
