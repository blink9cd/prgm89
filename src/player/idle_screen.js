/**
 * Icon-matched 160x100 monochrome TI-89 LCD idle splash renderer.
 *
 * Draws the classic TI-89 graph toolbar strip, Cartesian axes with a pixel
 * sine wave, a bold `PRGM-89` banner, a `PICK A GAME` prompt box with cursor,
 * and a `MAIN / READY` status strip directly into a `Uint8Array(16000)` buffer.
 */

import { FONT_MEDIUM, FONT_SMALL, getGlyph } from "../display/fonts.js";
import {
  LCD_H,
  LCD_W,
  applyPixelMode,
  drawRect,
  drawSmall,
} from "../display/primitives.js";

/** Default sine-wave phase matching the app icon composition. */
const DEFAULT_PHASE = 0.4;
const AXIS_X = 80;
const AXIS_Y = 51;
const WAVE_AMPLITUDE = 26;
const WAVE_FREQ = 0.055;
const TOOLBAR_BOXES = [2, 20, 38, 56, 74, 92, 144];

/**
 * Draw a 1 px hollow rectangle outline on the 160x100 buffer.
 *
 * @param {Uint8Array} buf
 * @param {number} x
 * @param {number} y
 * @param {number} w
 * @param {number} h
 */
function strokeRect(buf, x, y, w, h) {
  drawRect(buf, LCD_W, LCD_H, x, y, w, 1, 1);
  drawRect(buf, LCD_W, LCD_H, x, y + h - 1, w, 1, 1);
  drawRect(buf, LCD_W, LCD_H, x, y, 1, h, 1);
  drawRect(buf, LCD_W, LCD_H, x + w - 1, y, 1, h, 1);
}

/**
 * Draw 2x-scaled `FONT_MEDIUM` text with a 1 px light halo so it reads crisply
 * over the background axes and sine wave.
 *
 * @param {Uint8Array} buf
 * @param {string} text
 * @param {number} startX
 * @param {number} startY
 */
function drawBannerText(buf, text, startX, startY) {
  const scale = 2;
  let cx = startX;
  for (let i = 0; i < text.length; i += 1) {
    const rows = getGlyph(FONT_MEDIUM, text.charCodeAt(i));
    for (let gy = 0; gy < FONT_MEDIUM.height; gy += 1) {
      const mask = rows[gy];
      for (let gx = 0; gx < FONT_MEDIUM.width; gx += 1) {
        if (((mask >> (FONT_MEDIUM.width - 1 - gx)) & 1) === 1) {
          drawRect(
            buf,
            LCD_W,
            LCD_H,
            cx + gx * scale - 1,
            startY + gy * scale - 1,
            scale + 2,
            scale + 2,
            0,
          );
        }
      }
    }
    cx += FONT_MEDIUM.width * scale;
  }

  cx = startX;
  for (let i = 0; i < text.length; i += 1) {
    const rows = getGlyph(FONT_MEDIUM, text.charCodeAt(i));
    for (let gy = 0; gy < FONT_MEDIUM.height; gy += 1) {
      const mask = rows[gy];
      for (let gx = 0; gx < FONT_MEDIUM.width; gx += 1) {
        if (((mask >> (FONT_MEDIUM.width - 1 - gx)) & 1) === 1) {
          drawRect(
            buf,
            LCD_W,
            LCD_H,
            cx + gx * scale,
            startY + gy * scale,
            scale,
            scale,
            1,
          );
        }
      }
    }
    cx += FONT_MEDIUM.width * scale;
  }
}

/**
 * Draw the top TI-89 graph toolbar strip with miniature tab glyphs.
 *
 * @param {Uint8Array} buf
 */
function drawToolbarStrip(buf) {
  drawRect(buf, LCD_W, LCD_H, 0, 13, LCD_W, 1, 1);
  for (const bx of TOOLBAR_BOXES) {
    strokeRect(buf, bx, 2, 14, 9);
  }
  strokeRect(buf, 5, 4, 8, 5);
  for (let i = 0; i < 6; i += 1) {
    applyPixelMode(buf, LCD_W, LCD_H, 8 - Math.floor(i * 0.7), 23 + i, 1);
  }
  drawRect(buf, LCD_W, LCD_H, 44, 4, 1, 5, 1);
  drawRect(buf, LCD_W, LCD_H, 41, 6, 7, 1, 1);
  drawRect(buf, LCD_W, LCD_H, 60, 5, 6, 3, 1);
  drawSmall(buf, "?", 4, 149);
}

/**
 * Draw the Cartesian axes, tick marks, and pixel sine wave.
 *
 * @param {Uint8Array} buf
 * @param {number} phase
 */
function drawGraphBackdrop(buf, phase) {
  drawRect(buf, LCD_W, LCD_H, 4, AXIS_Y, 152, 1, 1);
  drawRect(buf, LCD_W, LCD_H, AXIS_X, 16, 1, 71, 1);
  for (let x = 16; x <= 144; x += 16) {
    drawRect(buf, LCD_W, LCD_H, x, AXIS_Y - 1, 1, 3, 1);
  }
  for (let y = 23; y <= 79; y += 14) {
    drawRect(buf, LCD_W, LCD_H, AXIS_X - 1, y, 3, 1, 1);
  }
  for (let x = 4; x < 156; x += 1) {
    const y =
      AXIS_Y -
      Math.round(Math.sin((x - 10) * WAVE_FREQ + phase) * WAVE_AMPLITUDE);
    applyPixelMode(buf, LCD_W, LCD_H, y, x, 1);
  }
}

/**
 * Render the 160x100 monochrome idle Graph Splash framebuffer.
 *
 * @param {{ phase?: number, cursorOn?: boolean }} [options]
 * @returns {{ width: number, height: number, pixels: Uint8Array }}
 */
export function renderIdleSplash(options = {}) {
  const phase = options.phase ?? DEFAULT_PHASE;
  const cursorOn = options.cursorOn ?? true;
  const buf = new Uint8Array(LCD_W * LCD_H);

  drawToolbarStrip(buf);
  drawGraphBackdrop(buf, phase);
  drawBannerText(buf, "PRGM-89", 38, 28);

  // Prompt pill with picker nudge arrow and optional block cursor
  drawRect(buf, LCD_W, LCD_H, 24, 62, 112, 15, 0);
  strokeRect(buf, 24, 62, 112, 15);
  drawSmall(buf, "PICK A GAME ^", 67, 36);
  if (cursorOn) {
    drawRect(buf, LCD_W, LCD_H, 108, 66, 4, 7, 1);
  }

  // Bottom TI-89 status strip
  drawRect(buf, LCD_W, LCD_H, 0, 89, LCD_W, 1, 1);
  drawSmall(buf, "MAIN", 92, 4);
  drawSmall(buf, "READY", 92, LCD_W - 4 - 5 * FONT_SMALL.width);

  return { width: LCD_W, height: LCD_H, pixels: buf };
}

/**
 * Create a lightweight `requestAnimationFrame` driver for the idle sine-wave splash.
 *
 * Advances `phase` and blinks the `PICK A GAME ^` cursor automatically on load,
 * skips animation when `prefers-reduced-motion: reduce` is active, and cancels
 * cleanly when stopped.
 *
 * @param {() => Window} getView - Resolves the active host `Window`.
 * @param {(frame: { width: number, height: number, pixels: Uint8Array }) => void} onFrame - Frame callback.
 * @returns {{ start: () => void, stop: () => void, renderStatic: () => { width: number, height: number, pixels: Uint8Array } }}
 */
export function createIdleSplashAnimator(getView, onFrame) {
  /** @type {number | null} */
  let rafId = null;
  let startMs = 0;
  let phase = DEFAULT_PHASE;
  let cursorOn = true;

  function stop() {
    if (rafId !== null) {
      getView().cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function start() {
    stop();
    const view = getView();
    if (view.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
      return;
    }
    startMs = view.performance.now();
    const tick = () => {
      rafId = null;
      const elapsedMs = Math.max(0, view.performance.now() - startMs);
      phase = DEFAULT_PHASE + (elapsedMs / 1000) * 1.45;
      cursorOn = Math.floor(elapsedMs / 550) % 2 === 0;
      onFrame(renderIdleSplash({ phase, cursorOn }));
      rafId = view.requestAnimationFrame(tick);
    };
    rafId = view.requestAnimationFrame(tick);
  }

  return {
    start,
    stop,
    renderStatic: () => renderIdleSplash({ phase, cursorOn }),
  };
}
