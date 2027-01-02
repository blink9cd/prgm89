/**
 * JSDOM and unit tests for Retina LCD micro-grid, contrast control,
 * `.skn` skin LCD compositing, and `♦+`/`♦-` contrast shortcuts.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TI89_KEYS } from "../src/index.js";
import { PREFS_STORAGE_KEY, loadPlayerPrefs } from "../src/player/prefs.js";
import { createSkinRenderer } from "../src/player/skin_view.js";
import {
  DEMO_HELLO_BYTES,
  buildTestSkinBytes,
  createDomHarness,
  createMockBackend,
} from "./player_harness.mjs";

describe("Retina LCD micro-grid, contrast API, and ♦+/♦- shortcuts", () => {
  it("restores persisted grid and contrast on boot and persists updates", () => {
    const h = createDomHarness();
    try {
      h.window.localStorage.setItem(
        PREFS_STORAGE_KEY,
        JSON.stringify({
          speed: "fast",
          palette: "classic",
          skinName: "",
          grid: true,
          contrast: 2,
        }),
      );

      const player = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      h.document.body.appendChild(player);

      const lcdCanvas = player.shadowRoot.querySelector(".prgm89-lcd");
      assert.equal(player.getGrid(), true);
      assert.equal(player.getContrast(), 2);
      assert.equal(lcdCanvas.width, 480);
      assert.equal(lcdCanvas.height, 300);

      player.setGrid(false);
      assert.equal(player.getGrid(), false);
      assert.equal(lcdCanvas.width, 160);
      assert.equal(lcdCanvas.height, 100);

      assert.equal(player.adjustContrast(5), 3);
      assert.equal(player.getContrast(), 3);
      assert.equal(
        player.shadowRoot.querySelector(".prgm89-contrast-inc-btn").disabled,
        true,
      );
      assert.equal(
        player.shadowRoot.querySelector(".prgm89-contrast-dec-btn").disabled,
        false,
      );
      assert.equal(player.adjustContrast(-10), -3);
      assert.equal(player.getContrast(), -3);
      assert.equal(
        player.shadowRoot.querySelector(".prgm89-contrast-dec-btn").disabled,
        true,
      );
      assert.equal(
        player.shadowRoot.querySelector(".prgm89-contrast-inc-btn").disabled,
        false,
      );
      assert.equal(player.adjustContrast(/** @type {any} */ ("bad")), -3);

      player.setContrast(1);
      assert.equal(player.getContrast(), 1);
      assert.equal(
        player.shadowRoot.querySelector(".prgm89-contrast-dec-btn").disabled,
        false,
      );
      assert.equal(
        player.shadowRoot.querySelector(".prgm89-contrast-inc-btn").disabled,
        false,
      );

      assert.deepEqual(loadPlayerPrefs(h.window.localStorage), {
        speed: "fast",
        palette: "classic",
        skinName: "",
        skinFraming: "cropped",
        grid: false,
        contrast: 1,
      });

      // Calling setters before connecting (no adapter yet) still updates state safely
      const detached = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      detached.setGrid(true);
      detached.setContrast(-2);
      detached.setSkinFraming("full");
      assert.equal(detached.getGrid(), true);
      assert.equal(detached.getContrast(), -2);
      assert.equal(detached.getSkinFraming(), "full");
      h.document.body.appendChild(detached);
      assert.equal(detached.getSkinFraming(), "full");
      detached.remove();
    } finally {
      h.close();
    }
  });

  it("handles ♦+ and ♦- keypad/keyboard shortcuts to adjust contrast without sending to VM", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      const { backend, calls } = createMockBackend();
      player.registerBackend(backend);
      h.document.body.appendChild(player);
      await player.loadArchiveBytes(DEMO_HELLO_BYTES);

      const diamondBtn = player.shadowRoot.querySelector(
        `button[data-keycode="${TI89_KEYS.DIAMOND}"]`,
      );
      const plusBtn = player.shadowRoot.querySelector(
        `button[data-keycode="${TI89_KEYS.PLUS}"]`,
      );
      const minusBtn = player.shadowRoot.querySelector(
        `button[data-keycode="${TI89_KEYS.MINUS}"]`,
      );
      assert.ok(diamondBtn);
      assert.ok(plusBtn);
      assert.ok(minusBtn);

      // Latch ♦ then press + -> contrast +1, not sent to VM
      diamondBtn.click();
      assert.equal(diamondBtn.classList.contains("prgm89-key-latched"), true);
      assert.equal(diamondBtn.getAttribute("aria-pressed"), "true");
      plusBtn.click();
      assert.equal(player.getContrast(), 1);
      assert.equal(diamondBtn.classList.contains("prgm89-key-latched"), false);
      assert.equal(
        calls.some((c) => c.type === "sendKey" && c.payload === TI89_KEYS.PLUS),
        false,
      );

      // Latch ♦ then press physical keyboard '-' -> contrast 0
      diamondBtn.click();
      player.focus();
      player.dispatchEvent(
        new h.window.KeyboardEvent("keydown", {
          key: "-",
          bubbles: true,
          cancelable: true,
        }),
      );
      assert.equal(player.getContrast(), 0);
      assert.equal(
        calls.some(
          (c) => c.type === "sendKey" && c.payload === TI89_KEYS.MINUS,
        ),
        false,
      );

      // Latch ♦ then press another key (Enter) -> clears latch and sends key normally
      diamondBtn.click();
      player.dispatchEvent(
        new h.window.KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      );
      assert.equal(diamondBtn.classList.contains("prgm89-key-latched"), false);
      assert.equal(
        calls.some(
          (c) => c.type === "sendKey" && c.payload === TI89_KEYS.ENTER,
        ),
        true,
      );
    } finally {
      h.close();
    }
  });

  it("composites gridded 480x300 LCD cleanly into .skn lcdRect and re-renders on changes", async () => {
    /** @type {Array<{ smoothing: boolean, args: unknown[] }>} */
    const drawCalls = [];
    const mockCtx = {
      imageSmoothingEnabled: false,
      drawImage(...args) {
        drawCalls.push({ smoothing: this.imageSmoothingEnabled, args });
      },
    };
    const skinCanvas = /** @type {any} */ ({
      width: 0,
      height: 0,
      getContext: () => mockCtx,
      getBoundingClientRect: () => ({
        left: 0,
        top: 0,
        right: 320,
        bottom: 640,
        width: 320,
        height: 640,
      }),
    });
    const lcdCanvas = /** @type {any} */ ({ width: 160, height: 100 });
    const renderer = createSkinRenderer(skinCanvas, lcdCanvas);
    renderer.setSkin(
      /** @type {any} */ ({
        width: 320,
        height: 640,
        lcdRect: { left: 40, top: 60, right: 280, bottom: 210 },
        keys: [],
      }),
      /** @type {any} */ ({ tag: "skin" }),
    );

    // 160x100 -> 240x150 upscaling uses nearest-neighbor (smoothing = false)
    drawCalls.length = 0;
    renderer.renderLcd();
    assert.equal(drawCalls.length, 1);
    assert.equal(drawCalls[0].smoothing, false);

    // 480x300 gridded LCD -> 240x150 downscaling enables smoothing to preserve micro-grid
    lcdCanvas.width = 480;
    lcdCanvas.height = 300;
    drawCalls.length = 0;
    renderer.renderLcd();
    assert.equal(drawCalls.length, 1);
    assert.equal(drawCalls[0].smoothing, true);

    // Verify <prgm89-player> re-composites skin LCD on setGrid / setContrast
    const skinBytes = buildTestSkinBytes("Grid Skin");
    const h = createDomHarness();
    try {
      let skinDrawCount = 0;
      const origGetContext = h.window.HTMLCanvasElement.prototype.getContext;
      h.window.HTMLCanvasElement.prototype.getContext = function getContext(t) {
        const ctx = origGetContext.call(this, t);
        if (ctx) {
          ctx.drawImage = () => {
            skinDrawCount += 1;
          };
        }
        return ctx;
      };
      /** @type {any} */ (h.window).createImageBitmap = async () => ({});

      const player = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      h.document.body.appendChild(player);
      assert.equal(await player.loadSkinBytes(skinBytes), true);
      const before = skinDrawCount;
      player.setGrid(true);
      assert.ok(skinDrawCount > before);
      const afterGrid = skinDrawCount;
      player.setContrast(2);
      assert.ok(skinDrawCount > afterGrid);
    } finally {
      h.close();
    }
  });
});
