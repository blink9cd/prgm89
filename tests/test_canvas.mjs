/**
 * Unit tests for the 160x100 LCD canvas adapter and pointer hit-testing.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { JSDOM } from "jsdom";
import {
  GRID_SCALE,
  LCD_PALETTES,
  MAX_CONTRAST,
  MIN_CONTRAST,
  createCanvasAdapter,
  normalizeContrast,
} from "../src/display/canvas.js";
import { LCD_HEIGHT, LCD_WIDTH } from "../src/display/framebuffer.js";

/**
 * Create a JSDOM canvas element paired with a lightweight mock 2D context.
 *
 * @param {object} [options]
 * @param {boolean} [options.nullContext] - When true, `getContext("2d")` returns `null`.
 * @param {{ left: number, top: number, right: number, bottom: number, width: number, height: number }} [options.rect]
 */
function createMockCanvas(options = {}) {
  const dom = new JSDOM("<!doctype html><canvas></canvas>");
  const canvas = dom.window.document.querySelector("canvas");
  assert.ok(canvas, "expected jsdom to create a canvas element");

  /** @type {Array<{ width: number, height: number, data: Uint8ClampedArray }>} */
  const createdImageData = [];
  /** @type {Array<{ imageData: { width: number, height: number, data: Uint8ClampedArray }, dx: number, dy: number }>} */
  const putCalls = [];

  const ctx = {
    imageSmoothingEnabled: true,
    createImageData(width, height) {
      const imageData = {
        width,
        height,
        data: new Uint8ClampedArray(width * height * 4),
      };
      createdImageData.push(imageData);
      return imageData;
    },
    putImageData(imageData, dx, dy) {
      putCalls.push({ imageData, dx, dy });
    },
  };

  canvas.getContext = (type) => {
    if (options.nullContext || type !== "2d") {
      return null;
    }
    return /** @type {any} */ (ctx);
  };

  const defaultRect = options.rect ?? {
    left: 0,
    top: 0,
    right: 320,
    bottom: 200,
    width: 320,
    height: 200,
  };
  canvas.getBoundingClientRect = () => /** @type {any} */ ({ ...defaultRect });

  return { canvas, ctx, createdImageData, putCalls, dom };
}

/**
 * Read the `[r, g, b, a]` tuple at `(x, y)` from a 160x100 `ImageData` buffer.
 *
 * @param {{ data: Uint8ClampedArray }} imageData
 * @param {number} x
 * @param {number} y
 * @returns {[number, number, number, number]}
 */
function readRgba(imageData, x, y) {
  const offset = (y * LCD_WIDTH + x) * 4;
  return [
    imageData.data[offset],
    imageData.data[offset + 1],
    imageData.data[offset + 2],
    imageData.data[offset + 3],
  ];
}

describe("LCD_PALETTES", () => {
  it("defines classic and highContrast RGBA palettes", () => {
    assert.deepEqual(LCD_PALETTES.classic, {
      light: [155, 175, 140, 255],
      dark: [24, 34, 24, 255],
    });
    assert.deepEqual(LCD_PALETTES.highContrast, {
      light: [245, 248, 244, 255],
      dark: [15, 20, 15, 255],
    });
  });
});

describe("createCanvasAdapter", () => {
  it("initializes canvas dimensions, disables smoothing, and allocates one ImageData", () => {
    const { canvas, ctx, createdImageData } = createMockCanvas();
    const adapter = createCanvasAdapter(canvas);

    assert.equal(canvas.width, LCD_WIDTH);
    assert.equal(canvas.height, LCD_HEIGHT);
    assert.equal(ctx.imageSmoothingEnabled, false);
    assert.equal(createdImageData.length, 1);
    assert.equal(createdImageData[0].width, LCD_WIDTH);
    assert.equal(createdImageData[0].height, LCD_HEIGHT);
    assert.equal(adapter.getPalette(), "classic");
  });

  it("throws a clear Error when 2D canvas context is unavailable", () => {
    const { canvas } = createMockCanvas({ nullContext: true });
    assert.throws(() => createCanvasAdapter(canvas), /2D/i);
  });

  it("accepts an initial palette option and falls back to classic on unknown names", () => {
    const { canvas: c1 } = createMockCanvas();
    const hc = createCanvasAdapter(c1, { palette: "highContrast" });
    assert.equal(hc.getPalette(), "highContrast");

    const { canvas: c2 } = createMockCanvas();
    const fallback = createCanvasAdapter(c2, {
      palette: /** @type {any} */ ("sepia"),
    });
    assert.equal(fallback.getPalette(), "classic");
  });

  it("blits monochrome pixels with active palette and reuses ImageData across frames", () => {
    const { canvas, createdImageData, putCalls } = createMockCanvas();
    const adapter = createCanvasAdapter(canvas);

    const pixels = new Uint8Array(LCD_WIDTH * LCD_HEIGHT);
    pixels[0] = 1;
    pixels[1] = 0;
    pixels[5 * LCD_WIDTH + 10] = 255;

    adapter.render({ width: LCD_WIDTH, height: LCD_HEIGHT, pixels });
    assert.equal(createdImageData.length, 1);
    assert.equal(putCalls.length, 1);
    assert.equal(putCalls[0].dx, 0);
    assert.equal(putCalls[0].dy, 0);
    assert.equal(putCalls[0].imageData, createdImageData[0]);

    assert.deepEqual(
      readRgba(createdImageData[0], 0, 0),
      LCD_PALETTES.classic.dark,
    );
    assert.deepEqual(
      readRgba(createdImageData[0], 1, 0),
      LCD_PALETTES.classic.light,
    );
    assert.deepEqual(
      readRgba(createdImageData[0], 10, 5),
      LCD_PALETTES.classic.dark,
    );

    // Second render reuses the same ImageData buffer without reallocating.
    pixels[0] = 0;
    adapter.render({ width: LCD_WIDTH, height: LCD_HEIGHT, pixels });
    assert.equal(createdImageData.length, 1);
    assert.equal(putCalls.length, 2);
    assert.deepEqual(
      readRgba(createdImageData[0], 0, 0),
      LCD_PALETTES.classic.light,
    );
  });

  it("handles short and oversized pixel buffers safely without crashing", () => {
    const { canvas, createdImageData, putCalls } = createMockCanvas();
    const adapter = createCanvasAdapter(canvas);

    const shortPixels = new Uint8Array(4);
    shortPixels[2] = 1;
    adapter.render({ width: 2, height: 2, pixels: shortPixels });
    assert.equal(putCalls.length, 1);
    assert.deepEqual(
      readRgba(createdImageData[0], 2, 0),
      LCD_PALETTES.classic.dark,
    );
    assert.deepEqual(
      readRgba(createdImageData[0], 159, 99),
      LCD_PALETTES.classic.light,
    );

    const oversized = new Uint8Array(LCD_WIDTH * LCD_HEIGHT + 50);
    oversized[LCD_WIDTH * LCD_HEIGHT - 1] = 1;
    adapter.render({ width: LCD_WIDTH, height: LCD_HEIGHT, pixels: oversized });
    assert.equal(putCalls.length, 2);
    assert.deepEqual(
      readRgba(createdImageData[0], 159, 99),
      LCD_PALETTES.classic.dark,
    );
  });

  it("switches palettes and re-renders last framebuffer or fills empty LCD", () => {
    const { canvas, createdImageData, putCalls } = createMockCanvas();
    const adapter = createCanvasAdapter(canvas);

    // Switching palette before any render fills the empty LCD with light color.
    adapter.setPalette("highContrast");
    assert.equal(adapter.getPalette(), "highContrast");
    assert.equal(putCalls.length, 1);
    assert.deepEqual(
      readRgba(createdImageData[0], 0, 0),
      LCD_PALETTES.highContrast.light,
    );
    assert.deepEqual(
      readRgba(createdImageData[0], 159, 99),
      LCD_PALETTES.highContrast.light,
    );

    const pixels = new Uint8Array(LCD_WIDTH * LCD_HEIGHT);
    pixels[0] = 1;
    adapter.render({ width: LCD_WIDTH, height: LCD_HEIGHT, pixels });
    assert.equal(putCalls.length, 2);
    assert.deepEqual(
      readRgba(createdImageData[0], 0, 0),
      LCD_PALETTES.highContrast.dark,
    );
    assert.deepEqual(
      readRgba(createdImageData[0], 1, 0),
      LCD_PALETTES.highContrast.light,
    );

    // Switching back to classic re-renders immediately.
    adapter.setPalette("classic");
    assert.equal(adapter.getPalette(), "classic");
    assert.equal(putCalls.length, 3);
    assert.deepEqual(
      readRgba(createdImageData[0], 0, 0),
      LCD_PALETTES.classic.dark,
    );

    // Unknown palette falls back to classic cleanly.
    adapter.setPalette("highContrast");
    adapter.setPalette(/** @type {any} */ ("unknown"));
    assert.equal(adapter.getPalette(), "classic");
  });
});

describe("clientToLcd", () => {
  it("maps client coordinates within the scaled bounding rect to 0..159 x 0..99", () => {
    const { canvas } = createMockCanvas({
      rect: {
        left: 10,
        top: 20,
        right: 330,
        bottom: 220,
        width: 320,
        height: 200,
      },
    });
    const adapter = createCanvasAdapter(canvas);

    assert.deepEqual(adapter.clientToLcd(10, 20), { x: 0, y: 0 });
    assert.deepEqual(adapter.clientToLcd(170, 120), { x: 80, y: 50 });
    assert.deepEqual(adapter.clientToLcd(329.999, 219.999), { x: 159, y: 99 });
  });

  it("returns null for coordinates outside the canvas rect", () => {
    const { canvas } = createMockCanvas({
      rect: {
        left: 10,
        top: 20,
        right: 170,
        bottom: 120,
        width: 160,
        height: 100,
      },
    });
    const adapter = createCanvasAdapter(canvas);

    assert.equal(adapter.clientToLcd(9.9, 50), null);
    assert.equal(adapter.clientToLcd(170, 50), null);
    assert.equal(adapter.clientToLcd(50, 19.9), null);
    assert.equal(adapter.clientToLcd(50, 120), null);
    assert.equal(adapter.clientToLcd(Number.NaN, 50), null);
    assert.equal(adapter.clientToLcd(50, Number.POSITIVE_INFINITY), null);
  });

  it("returns null when canvas bounding rect has non-positive width or height", () => {
    const { canvas: zeroW } = createMockCanvas({
      rect: { left: 0, top: 0, right: 0, bottom: 100, width: 0, height: 100 },
    });
    assert.equal(createCanvasAdapter(zeroW).clientToLcd(0, 50), null);

    const { canvas: zeroH } = createMockCanvas({
      rect: { left: 0, top: 0, right: 160, bottom: 0, width: 160, height: 0 },
    });
    assert.equal(createCanvasAdapter(zeroH).clientToLcd(50, 0), null);
  });
});

/**
 * Read `[r, g, b, a]` at `(x, y)` from an arbitrary-width `ImageData`.
 *
 * @param {{ width: number, data: Uint8ClampedArray }} imageData
 * @param {number} x
 * @param {number} y
 * @returns {[number, number, number, number]}
 */
function readRgbaAt(imageData, x, y) {
  const offset = (y * imageData.width + x) * 4;
  return [
    imageData.data[offset],
    imageData.data[offset + 1],
    imageData.data[offset + 2],
    imageData.data[offset + 3],
  ];
}

describe("contrast control and 3x Retina LCD micro-grid", () => {
  it("normalizes contrast levels to integers in [-3, 3] with safe fallbacks", () => {
    assert.equal(MIN_CONTRAST, -3);
    assert.equal(MAX_CONTRAST, 3);
    assert.equal(GRID_SCALE, 3);
    assert.equal(normalizeContrast(0), 0);
    assert.equal(normalizeContrast(-0), 0);
    assert.equal(Object.is(normalizeContrast(-0), 0), true);
    assert.equal(normalizeContrast(2), 2);
    assert.equal(normalizeContrast(-2), -2);
    assert.equal(normalizeContrast(99), 3);
    assert.equal(normalizeContrast(-99), -3);
    assert.equal(normalizeContrast(1.6), 2);
    assert.equal(normalizeContrast(-1.6), -2);
    assert.equal(normalizeContrast(Number.NaN), 0);
    assert.equal(normalizeContrast(Number.POSITIVE_INFINITY), 0);
    assert.equal(normalizeContrast("3"), 0);
    assert.equal(normalizeContrast(null), 0);
  });

  it("shifts dark and light palette luminance cleanly across -3..+3 and clamps to [0, 255]", () => {
    const { canvas, createdImageData, putCalls } = createMockCanvas();
    const adapter = createCanvasAdapter(canvas, { contrast: 1 });
    assert.equal(adapter.getContrast(), 1);
    assert.equal(adapter.getGrid(), false);

    // Changing contrast before any render fills empty LCD with shifted light color
    adapter.setContrast(-3);
    assert.equal(adapter.getContrast(), -3);
    assert.equal(putCalls.length, 1);
    const lightLow = readRgba(createdImageData[0], 0, 0);
    assert.ok(lightLow[0] > LCD_PALETTES.classic.light[0]);
    assert.equal(lightLow[3], 255);

    const pixels = new Uint8Array(LCD_WIDTH * LCD_HEIGHT);
    pixels[0] = 1;
    pixels[1] = 0;
    adapter.render({ width: LCD_WIDTH, height: LCD_HEIGHT, pixels });
    const darkLow = readRgba(createdImageData[0], 0, 0);
    assert.ok(darkLow[0] > LCD_PALETTES.classic.dark[0]);

    // Contrast +3 darkens active pixels and clamps cleanly at 0
    adapter.setContrast(3);
    assert.equal(adapter.getContrast(), 3);
    const darkHigh = readRgba(createdImageData[0], 0, 0);
    const lightHigh = readRgba(createdImageData[0], 1, 0);
    assert.ok(darkHigh[0] < LCD_PALETTES.classic.dark[0]);
    assert.ok(darkHigh[0] >= 0 && darkHigh[1] >= 0 && darkHigh[2] >= 0);
    assert.ok(lightHigh[0] < LCD_PALETTES.classic.light[0]);

    // High-contrast palette clamps light channel at 255 when contrast = -3
    adapter.setPalette("highContrast");
    adapter.setContrast(-3);
    const hcLightLow = readRgba(createdImageData[0], 1, 0);
    assert.deepEqual(hcLightLow, [255, 255, 255, 255]);

    // Out-of-range contrast clamps to [-3, 3]
    adapter.setContrast(10);
    assert.equal(adapter.getContrast(), 3);
    adapter.setContrast(-10);
    assert.equal(adapter.getContrast(), -3);
  });

  it("renders crisp 3x (480x300) micro-grid directly onto backing buffer and toggles back to 160x100", () => {
    const { canvas, ctx, createdImageData, putCalls } = createMockCanvas();
    const adapter = createCanvasAdapter(canvas, { grid: true });

    assert.equal(adapter.getGrid(), true);
    assert.equal(canvas.width, 480);
    assert.equal(canvas.height, 300);
    assert.equal(ctx.imageSmoothingEnabled, false);
    assert.equal(createdImageData.length, 1);
    assert.equal(createdImageData[0].width, 480);
    assert.equal(createdImageData[0].height, 300);

    const pixels = new Uint8Array(LCD_WIDTH * LCD_HEIGHT);
    pixels[0] = 1; // LCD (0, 0) ON -> 2x2 core at (0..1, 0..1) dark, seam at col 2 / row 2
    pixels[1] = 0; // LCD (1, 0) OFF -> 2x2 core at (3..4, 0..1) light, seam at col 5 / row 2
    adapter.render({ width: LCD_WIDTH, height: LCD_HEIGHT, pixels });

    const gridBuf = createdImageData[0];
    assert.deepEqual(readRgbaAt(gridBuf, 0, 0), LCD_PALETTES.classic.dark);
    assert.deepEqual(readRgbaAt(gridBuf, 1, 1), LCD_PALETTES.classic.dark);
    assert.deepEqual(readRgbaAt(gridBuf, 3, 0), LCD_PALETTES.classic.light);
    const seamRight = readRgbaAt(gridBuf, 2, 0);
    const seamBottom = readRgbaAt(gridBuf, 0, 2);
    const seamCorner = readRgbaAt(gridBuf, 2, 2);
    assert.deepEqual(seamRight, seamBottom);
    assert.deepEqual(seamRight, seamCorner);
    assert.notDeepEqual(seamRight, LCD_PALETTES.classic.dark);
    assert.notDeepEqual(seamRight, LCD_PALETTES.classic.light);

    // clientToLcd still maps into 0..159 x 0..99 in 3x grid mode
    assert.deepEqual(adapter.clientToLcd(160, 100), { x: 80, y: 50 });

    // Switching grid off restores 160x100 backing buffer and re-renders cleanly
    adapter.setGrid(false);
    assert.equal(adapter.getGrid(), false);
    assert.equal(canvas.width, 160);
    assert.equal(canvas.height, 100);
    assert.equal(createdImageData.length, 2);
    assert.equal(createdImageData[1].width, 160);
    assert.equal(createdImageData[1].height, 100);
    assert.deepEqual(
      readRgba(createdImageData[1], 0, 0),
      LCD_PALETTES.classic.dark,
    );

    // Toggling grid back on reuses existing 480x300 ImageData without reallocating
    const putsBefore = putCalls.length;
    adapter.setGrid(true);
    assert.equal(createdImageData.length, 2);
    assert.equal(putCalls.length, putsBefore + 1);
    assert.equal(canvas.width, 480);
    assert.equal(canvas.height, 300);

    // Empty LCD fill in grid mode works before any framebuffer is rendered
    const {
      canvas: c2,
      createdImageData: img2,
      putCalls: puts2,
    } = createMockCanvas();
    const adapter2 = createCanvasAdapter(c2);
    adapter2.setGrid(true);
    assert.equal(puts2.length, 1);
    assert.equal(img2[1].width, 480);
    assert.deepEqual(readRgbaAt(img2[1], 0, 0), LCD_PALETTES.classic.light);
  });
});
