/**
 * Tests for tactile 3D `.skn` button depression, held pointer press/release
 * with minimum tap duration, and 140 ms physical keydown flash.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TI89_KEYS } from "../src/index.js";
import { createSkinRenderer } from "../src/player/skin_view.js";
import { buildTestSkinBytes, createDomHarness } from "./player_harness.mjs";

describe("3D tactile .skn button press rendering and pointer/keyboard timing", () => {
  it("renders recessed cavity, shifted button crop, and top/left inner shadow", () => {
    /** @type {Array<{ op: string, style?: string, args: unknown[] }>} */
    const ops = [];
    const mockCtx = {
      imageSmoothingEnabled: true,
      fillStyle: "",
      drawImage(...args) {
        ops.push({ op: "drawImage", args });
      },
      fillRect(...args) {
        ops.push({ op: "fillRect", style: this.fillStyle, args });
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

    // pressKeyRect before skin is active is a safe no-op
    renderer.pressKeyRect({
      keycode: TI89_KEYS.ENTER,
      left: 200,
      top: 520,
      right: 280,
      bottom: 580,
    });
    assert.equal(ops.length, 0);

    const imgToken = { tag: "skin-photo" };
    const enterRect = {
      keycode: TI89_KEYS.ENTER,
      left: 200,
      top: 520,
      right: 280,
      bottom: 580,
    };
    renderer.setFraming("full");
    assert.equal(renderer.getFraming(), "full");
    renderer.setSkin(
      /** @type {any} */ ({
        width: 320,
        height: 640,
        lcdRect: { left: 40, top: 60, right: 280, bottom: 210 },
        keys: [enterRect],
      }),
      /** @type {any} */ (imgToken),
    );

    const hit = renderer.hitTest(240, 550);
    assert.equal(hit?.kind, "key");
    if (hit?.kind === "key") {
      assert.deepEqual(hit.rect, enterRect);
    }

    ops.length = 0;
    renderer.pressKeyRect(enterRect);

    // Cavity fill + top inner shadow + left inner shadow + dim overlay = 4 fillRects
    const fills = ops.filter((o) => o.op === "fillRect");
    assert.equal(fills.length, 4);
    assert.equal(fills[0].style, "rgba(10, 14, 20, 0.72)");
    assert.deepEqual(fills[0].args, [200, 520, 80, 60]);
    assert.equal(fills[1].style, "rgba(0, 0, 0, 0.36)");
    assert.equal(fills[2].style, "rgba(0, 0, 0, 0.36)");
    assert.equal(fills[3].style, "rgba(0, 0, 0, 0.14)");

    // Cropped 9-arg drawImage shifts button down-right by 3 px (min(80,60)*0.05 = 3)
    const cropDraw = ops.find(
      (o) => o.op === "drawImage" && o.args.length === 9,
    );
    assert.ok(cropDraw);
    assert.deepEqual(cropDraw.args, [
      imgToken,
      200,
      520,
      80,
      60,
      203,
      523,
      77,
      57,
    ]);

    // Degenerate zero-width rect clears highlight cleanly
    renderer.pressKeyRect({
      keycode: TI89_KEYS.ENTER,
      left: 10,
      top: 10,
      right: 10,
      bottom: 20,
    });
    const fillsAfterClear = ops.filter((o) => o.op === "fillRect").length;
    assert.equal(fillsAfterClear, 4);
  });

  it("holds depressed visual on pointerdown, enforces ~90 ms min tap on release, and flashes 140 ms on keydown", async () => {
    const skinBytes = buildTestSkinBytes("Classic");
    const h = createDomHarness();
    try {
      /** @type {Array<{ fn: () => void, delay: number, cleared: boolean }>} */
      const timers = [];
      h.window.setTimeout = /** @type {any} */ (
        (fn, delay) => {
          timers.push({ fn, delay, cleared: false });
          return timers.length;
        }
      );
      h.window.clearTimeout = /** @type {any} */ (
        (id) => {
          const t = timers[Number(id) - 1];
          if (t) t.cleared = true;
        }
      );

      let cropDraws = 0;
      const origGetContext = h.window.HTMLCanvasElement.prototype.getContext;
      h.window.HTMLCanvasElement.prototype.getContext = function getContext(t) {
        const ctx = origGetContext.call(this, t);
        if (ctx) {
          ctx.drawImage = (...args) => {
            if (args.length === 9) cropDraws += 1;
          };
          ctx.fillRect = () => {};
        }
        return ctx;
      };
      /** @type {any} */ (h.window).createImageBitmap = async () => ({
        close() {},
      });

      const player = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      h.document.body.appendChild(player);
      player.setSkinFraming("full");
      assert.equal(await player.loadSkinBytes(skinBytes), true);
      const skinCanvas = player.shadowRoot.querySelector(".prgm89-skin-canvas");
      skinCanvas.getBoundingClientRect = () =>
        /** @type {any} */ ({
          left: 0,
          top: 0,
          right: 320,
          bottom: 640,
          width: 320,
          height: 640,
        });

      // pointerdown on non-key area does nothing; pointerup when not held is no-op
      skinCanvas.dispatchEvent(
        new h.window.MouseEvent("pointerdown", { clientX: 5, clientY: 5 }),
      );
      assert.equal(cropDraws, 0);
      skinCanvas.dispatchEvent(new h.window.MouseEvent("pointerup"));

      // Quick tap: pointerdown depresses immediately; immediate pointerup schedules min-duration release
      const origNow = Date.now;
      let fakeNow = 1000;
      Date.now = () => fakeNow;
      try {
        skinCanvas.dispatchEvent(
          new h.window.MouseEvent("pointerdown", {
            clientX: 240,
            clientY: 550,
          }),
        );
        assert.equal(cropDraws, 1);

        fakeNow = 1020; // 20 ms elapsed -> 70 ms remaining
        skinCanvas.dispatchEvent(new h.window.MouseEvent("pointerup"));
        assert.equal(timers.length, 1);
        assert.equal(timers[0].delay, 70);
        timers[0].fn();

        // Long hold (> 90 ms): pointercancel releases immediately with no extra timer
        skinCanvas.dispatchEvent(
          new h.window.MouseEvent("pointerdown", {
            clientX: 240,
            clientY: 550,
          }),
        );
        assert.equal(cropDraws, 2);
        fakeNow = 1200; // 180 ms elapsed -> immediate release
        skinCanvas.dispatchEvent(new h.window.MouseEvent("pointercancel"));
        assert.equal(timers.length, 1);

        // pointerleave while held also releases
        skinCanvas.dispatchEvent(
          new h.window.MouseEvent("pointerdown", {
            clientX: 240,
            clientY: 550,
          }),
        );
        fakeNow = 1400;
        skinCanvas.dispatchEvent(new h.window.MouseEvent("pointerleave"));
        assert.equal(timers.length, 1);
      } finally {
        Date.now = origNow;
      }

      // Physical keydown in skin mode flashes for 140 ms
      player.focus();
      player.dispatchEvent(
        new h.window.KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      );
      assert.equal(timers.at(-1)?.delay, 140);
      timers.at(-1)?.fn();

      player.remove();
    } finally {
      h.close();
    }
  });
});
