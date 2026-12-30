/**
 * Headless 160x100 monochrome TI-89 LCD framebuffer.
 *
 * Maintains separate 160x77 Graph and IO screen buffers plus toolbar, status
 * bar, Dialog, and PopUp overlay state, compositing them into a row-major
 * `Uint8Array(16000)` (`0` = light, `1` = dark) via `compose()`.
 */

import { createErrorResult } from "../backend.js";
import { FONT_MEDIUM } from "./fonts.js";
import {
  drawTextOnBuffer,
  renderDialogOverlay,
  renderPopupOverlay,
  renderStatusBand,
  renderToolbarBand,
} from "./overlays.js";
import {
  applyPixelMode,
  drawPixelCircle,
  drawPixelHorz,
  drawPixelVert,
  parseBufferSnapshot,
} from "./primitives.js";

/** @typedef {import("../backend.js").ErrorResult} ErrorResult */

/** @typedef {import("./fonts.js").BitmapFont} BitmapFont */
/** @typedef {import("./overlays.js").ToolbarSpec} ToolbarSpec */
/** @typedef {import("./overlays.js").StatusBarState} StatusBarState */
/** @typedef {import("./overlays.js").DialogSpec} DialogSpec */
/** @typedef {import("./overlays.js").DialogState} DialogState */
/** @typedef {import("./overlays.js").PopupSpec} PopupSpec */

/**
 * Monochrome PIC sprite buffer compatible with `decodePic`.
 *
 * @typedef {object} PicData
 * @property {number} width - Sprite width in pixels.
 * @property {number} height - Sprite height in pixels.
 * @property {Uint8Array} pixels - Row-major pixel array (`0` light, `1` dark).
 */

/**
 * Pixel blit composition mode for `blitPic`.
 *
 * @typedef {"or" | "replace" | "xor" | "and"} BlitMode
 */

/**
 * Active middle-band screen buffer selector.
 *
 * @typedef {"graph" | "io"} ScreenMode
 */

/**
 * Serializable framebuffer buffer and cursor snapshot.
 *
 * @typedef {object} FramebufferSnapshot
 * @property {number[]} graphPixels - 160x77 Graph pixels (`0` or `1`).
 * @property {number[]} ioPixels - 160x77 IO pixels (`0` or `1`).
 * @property {ScreenMode} screenMode - Active middle screen (`"graph"` or `"io"`).
 * @property {number} ioCursorRow - Current IO scroll cursor row (`0..9`).
 */

/**
 * TI-89 160x100 monochrome framebuffer controller.
 *
 * @typedef {object} Framebuffer
 * @property {number} width - LCD width in pixels (160).
 * @property {number} height - LCD height in pixels (100).
 * @property {Uint8Array} pixels - Composited 160x100 pixel buffer.
 * @property {() => void} clrDraw - Clear the 160x77 Graph screen.
 * @property {() => void} clrIO - Clear the 160x77 IO screen and reset cursor.
 * @property {(mode: ScreenMode) => void} setScreenMode - Select `"graph"` or `"io"` screen.
 * @property {(row: number, col: number) => void} pxlOn - Turn on a Graph pixel.
 * @property {(row: number, col: number) => void} pxlOff - Turn off a Graph pixel.
 * @property {(row: number, col: number) => void} pxlChg - Invert a Graph pixel.
 * @property {(row: number, col: number) => boolean} pxlTest - Test whether a Graph pixel is dark.
 * @property {(r1: number, c1: number, r2: number, c2: number, mode?: number) => void} pxlLine - Draw a Bresenham line on the Graph screen.
 * @property {(row: number, mode?: number) => void} pxlHorz - Draw a horizontal line across the Graph screen.
 * @property {(col: number, mode?: number) => void} pxlVert - Draw a vertical line across the Graph screen.
 * @property {(row: number, col: number, radius: number, mode?: number) => void} pxlCrcl - Draw a midpoint circle on the Graph screen.
 * @property {(text: string, row: number, col: number, font?: BitmapFont) => void} pxlText - Draw text on the Graph screen.
 * @property {(pic: PicData, row: number, col: number, mode?: BlitMode) => void} blitPic - Blit a PIC sprite onto the Graph screen.
 * @property {(row?: number, col?: number, height?: number, width?: number) => PicData} capturePic - Capture a rectangular Graph region as a PIC.
 * @property {(text: string) => void} disp - Append one or more lines to the IO screen with scrolling.
 * @property {(row: number, col: number, text: string) => void} output - Draw text at `(row, col)` on the IO screen.
 * @property {(status: StatusBarState) => void} renderStatusBar - Update and render the bottom 7 px status bar.
 * @property {(spec: ToolbarSpec | null, activeMenuIndex?: number, selectedItemIndex?: number) => void} renderToolbar - Set custom toolbar (or `null` for default), active dropdown index, and highlighted item index.
 * @property {(spec: DialogSpec | null, state?: DialogState) => void} renderDialog - Set or clear the active Dialog overlay.
 * @property {(spec: PopupSpec | null, selectedIndex?: number) => void} renderPopup - Set or clear the active PopUp overlay.
 * @property {() => FramebufferSnapshot} exportBuffers - Export Graph/IO buffers and screen mode.
 * @property {(data: unknown) => { ok: true } | ErrorResult} importBuffers - Validate and restore Graph/IO buffers atomically.
 * @property {() => Uint8Array} compose - Composite toolbar, active screen, overlays, and status bar into `pixels`.
 */

/** TI-89 LCD width in pixels. */
export const LCD_WIDTH = 160;

/** TI-89 LCD height in pixels. */
export const LCD_HEIGHT = 100;

/** Top toolbar band height in pixels (`y = 0..15`). */
export const TOOLBAR_HEIGHT = 16;

/** Middle Graph / IO screen height in pixels (`y = 16..92`). */
export const GRAPH_HEIGHT = 77;

/** Bottom status bar height in pixels (`y = 93..99`). */
export const STATUS_HEIGHT = 7;

const IO_LINE_HEIGHT = FONT_MEDIUM.height;
const IO_MAX_ROWS = Math.floor(GRAPH_HEIGHT / IO_LINE_HEIGHT);
const MAX_PXL_LINE_STEPS = 1024;

/**
 * Create a new headless 160x100 TI-89 monochrome framebuffer.
 *
 * @returns {Framebuffer}
 */
export function createFramebuffer() {
  const pixels = new Uint8Array(LCD_WIDTH * LCD_HEIGHT);
  const graphPixels = new Uint8Array(LCD_WIDTH * GRAPH_HEIGHT);
  const ioPixels = new Uint8Array(LCD_WIDTH * GRAPH_HEIGHT);

  /** @type {ScreenMode} */
  let screenMode = "graph";
  let ioCursorRow = 0;

  /** @type {StatusBarState} */
  let statusState = { folder: "main", busy: false, paused: false };

  /** @type {ToolbarSpec | null} */
  let toolbarSpec = null;
  let toolbarActiveIndex = -1;
  /** @type {number | undefined} */
  let toolbarSelectedIndex;

  /** @type {DialogSpec | null} */
  let dialogSpec = null;
  /** @type {DialogState} */
  let dialogState = { focusIndex: 0, values: new Map() };

  /** @type {PopupSpec | null} */
  let popupSpec = null;
  let popupSelectedIndex = 0;

  /** @param {number} row @param {number} col */
  function pxlOn(row, col) {
    applyPixelMode(
      graphPixels,
      LCD_WIDTH,
      GRAPH_HEIGHT,
      Math.trunc(row),
      Math.trunc(col),
      1,
    );
  }

  /** @param {number} row @param {number} col */
  function pxlOff(row, col) {
    applyPixelMode(
      graphPixels,
      LCD_WIDTH,
      GRAPH_HEIGHT,
      Math.trunc(row),
      Math.trunc(col),
      0,
    );
  }

  /** @param {number} row @param {number} col */
  function pxlChg(row, col) {
    applyPixelMode(
      graphPixels,
      LCD_WIDTH,
      GRAPH_HEIGHT,
      Math.trunc(row),
      Math.trunc(col),
      -1,
    );
  }

  /**
   * Test whether a Graph screen pixel is dark (`1`).
   *
   * @param {number} row - Pixel row (`0..76`).
   * @param {number} col - Pixel column (`0..159`).
   * @returns {boolean}
   */
  function pxlTest(row, col) {
    const r = Math.trunc(row);
    const c = Math.trunc(col);
    if (r < 0 || r >= GRAPH_HEIGHT || c < 0 || c >= LCD_WIDTH) {
      return false;
    }
    return graphPixels[r * LCD_WIDTH + c] === 1;
  }

  /**
   * Draw a line on the Graph screen using integer Bresenham stepping.
   *
   * @param {number} r1 - Start row.
   * @param {number} c1 - Start column.
   * @param {number} r2 - End row.
   * @param {number} c2 - End column.
   * @param {number} [mode] - `1` (on, default), `0` (off), or `-1` (invert).
   */
  function pxlLine(r1, c1, r2, c2, mode = 1) {
    if (
      !Number.isFinite(r1) ||
      !Number.isFinite(c1) ||
      !Number.isFinite(r2) ||
      !Number.isFinite(c2)
    ) {
      return;
    }
    let row = Math.trunc(r1);
    let col = Math.trunc(c1);
    const endRow = Math.trunc(r2);
    const endCol = Math.trunc(c2);
    const dCol = Math.abs(endCol - col);
    const dRow = Math.abs(endRow - row);
    const stepCol = col < endCol ? 1 : -1;
    const stepRow = row < endRow ? 1 : -1;
    let err = dCol - dRow;

    for (let steps = 0; steps <= MAX_PXL_LINE_STEPS; steps += 1) {
      applyPixelMode(graphPixels, LCD_WIDTH, GRAPH_HEIGHT, row, col, mode);
      if (row === endRow && col === endCol) {
        break;
      }
      const err2 = err * 2;
      if (err2 > -dRow) {
        err -= dRow;
        col += stepCol;
      }
      if (err2 < dCol) {
        err += dCol;
        row += stepRow;
      }
    }
  }

  /**
   * Draw text onto the Graph screen (`FONT_MEDIUM` 6x8 by default, opaque).
   *
   * @param {string} text - Text string to render.
   * @param {number} row - Top pixel row.
   * @param {number} col - Left pixel column.
   * @param {BitmapFont} [font] - Font descriptor (defaults to `FONT_MEDIUM`).
   */
  function pxlText(text, row, col, font = FONT_MEDIUM) {
    drawTextOnBuffer(
      graphPixels,
      LCD_WIDTH,
      GRAPH_HEIGHT,
      String(text),
      row,
      col,
      font,
      false,
      true,
    );
  }

  /**
   * Blit a PIC sprite onto the Graph screen with safe bounds clipping.
   *
   * @param {PicData} pic - Source PIC sprite.
   * @param {number} row - Top destination row.
   * @param {number} col - Left destination column.
   * @param {BlitMode} [mode] - Composition mode (`"or"` default).
   */
  function blitPic(pic, row, col, mode = "or") {
    const baseRow = Math.trunc(row);
    const baseCol = Math.trunc(col);
    for (let sy = 0; sy < pic.height; sy += 1) {
      const dy = baseRow + sy;
      if (dy < 0 || dy >= GRAPH_HEIGHT) {
        continue;
      }
      const dstRowOffset = dy * LCD_WIDTH;
      const srcRowOffset = sy * pic.width;
      for (let sx = 0; sx < pic.width; sx += 1) {
        const dx = baseCol + sx;
        if (dx < 0 || dx >= LCD_WIDTH) {
          continue;
        }
        const src = pic.pixels[srcRowOffset + sx] & 1;
        const idx = dstRowOffset + dx;
        if (mode === "replace") {
          graphPixels[idx] = src;
        } else if (mode === "xor") {
          graphPixels[idx] ^= src;
        } else if (mode === "and") {
          graphPixels[idx] &= src;
        } else {
          graphPixels[idx] |= src;
        }
      }
    }
  }

  /**
   * Capture a rectangular region of the Graph screen as a `PicData` sprite.
   *
   * @param {number} [row] - Top row (default `0`).
   * @param {number} [col] - Left column (default `0`).
   * @param {number} [height] - Capture height (default `GRAPH_HEIGHT`).
   * @param {number} [width] - Capture width (default `LCD_WIDTH`).
   * @returns {PicData}
   */
  function capturePic(
    row = 0,
    col = 0,
    height = GRAPH_HEIGHT,
    width = LCD_WIDTH,
  ) {
    const baseRow = Number.isFinite(row) ? Math.trunc(row) : 0;
    const baseCol = Number.isFinite(col) ? Math.trunc(col) : 0;
    const h = Number.isFinite(height)
      ? Math.min(GRAPH_HEIGHT, Math.max(0, Math.trunc(height)))
      : 0;
    const w = Number.isFinite(width)
      ? Math.min(LCD_WIDTH, Math.max(0, Math.trunc(width)))
      : 0;
    const out = new Uint8Array(w * h);
    for (let sy = 0; sy < h; sy += 1) {
      const gy = baseRow + sy;
      if (gy < 0 || gy >= GRAPH_HEIGHT) {
        continue;
      }
      const srcOffset = gy * LCD_WIDTH;
      const dstOffset = sy * w;
      for (let sx = 0; sx < w; sx += 1) {
        const gx = baseCol + sx;
        if (gx < 0 || gx >= LCD_WIDTH) {
          continue;
        }
        out[dstOffset + sx] = graphPixels[srcOffset + gx];
      }
    }
    return { width: w, height: h, pixels: out };
  }

  /**
   * Append text to the IO screen, scrolling upward when all 9 rows are full.
   *
   * @param {string} text - Text to display (supports `\n` line breaks).
   */
  function disp(text) {
    const lines = String(text).split("\n");
    for (const line of lines) {
      if (ioCursorRow >= IO_MAX_ROWS) {
        const shiftPixels = IO_LINE_HEIGHT * LCD_WIDTH;
        ioPixels.copyWithin(0, shiftPixels);
        ioPixels.fill(0, ioPixels.length - shiftPixels);
        ioCursorRow = IO_MAX_ROWS - 1;
      }
      drawTextOnBuffer(
        ioPixels,
        LCD_WIDTH,
        GRAPH_HEIGHT,
        line,
        ioCursorRow * IO_LINE_HEIGHT,
        0,
        FONT_MEDIUM,
      );
      ioCursorRow += 1;
    }
  }

  /**
   * Render text at pixel coordinates `(row, col)` on the IO screen.
   *
   * @param {number} row - Top pixel row on the IO screen.
   * @param {number} col - Left pixel column on the IO screen.
   * @param {string} text - Text to render.
   */
  function output(row, col, text) {
    drawTextOnBuffer(
      ioPixels,
      LCD_WIDTH,
      GRAPH_HEIGHT,
      String(text),
      row,
      col,
      FONT_MEDIUM,
    );
  }

  /** @returns {Uint8Array} */
  function compose() {
    const activeScreen = screenMode === "io" ? ioPixels : graphPixels;
    pixels.set(activeScreen, TOOLBAR_HEIGHT * LCD_WIDTH);
    renderToolbarBand(
      pixels,
      toolbarSpec,
      toolbarActiveIndex,
      toolbarSelectedIndex,
    );
    if (dialogSpec !== null) {
      renderDialogOverlay(pixels, dialogSpec, dialogState);
    }
    if (popupSpec !== null) {
      renderPopupOverlay(pixels, popupSpec, popupSelectedIndex);
    }
    renderStatusBand(pixels, statusState);
    return pixels;
  }

  return {
    width: LCD_WIDTH,
    height: LCD_HEIGHT,
    pixels,
    clrDraw() {
      graphPixels.fill(0);
    },
    clrIO() {
      ioPixels.fill(0);
      ioCursorRow = 0;
    },
    setScreenMode(mode) {
      screenMode = mode;
    },
    pxlOn,
    pxlOff,
    pxlChg,
    pxlTest,
    pxlLine,
    pxlHorz(row, mode = 1) {
      drawPixelHorz(graphPixels, LCD_WIDTH, GRAPH_HEIGHT, row, mode);
    },
    pxlVert(col, mode = 1) {
      drawPixelVert(graphPixels, LCD_WIDTH, GRAPH_HEIGHT, col, mode);
    },
    pxlCrcl(row, col, radius, mode = 1) {
      drawPixelCircle(
        graphPixels,
        LCD_WIDTH,
        GRAPH_HEIGHT,
        row,
        col,
        radius,
        mode,
      );
    },
    pxlText,
    blitPic,
    capturePic,
    disp,
    output,
    renderStatusBar(status) {
      statusState = { ...status };
      renderStatusBand(pixels, statusState);
    },
    renderToolbar(spec, activeMenuIndex = -1, selectedItemIndex) {
      toolbarSpec = spec;
      toolbarActiveIndex = activeMenuIndex;
      toolbarSelectedIndex = selectedItemIndex;
    },
    renderDialog(spec, state) {
      dialogSpec = spec;
      if (state) {
        dialogState = state;
      }
    },
    renderPopup(spec, selectedIndex = 0) {
      popupSpec = spec;
      popupSelectedIndex = selectedIndex;
    },
    exportBuffers() {
      return {
        graphPixels: Array.from(graphPixels),
        ioPixels: Array.from(ioPixels),
        screenMode,
        ioCursorRow,
      };
    },
    importBuffers(data) {
      const parsed = parseBufferSnapshot(data, graphPixels.length, IO_MAX_ROWS);
      if (!parsed.ok) {
        return createErrorResult("INVALID_SNAPSHOT", parsed.message);
      }
      graphPixels.set(parsed.graphPixels);
      ioPixels.set(parsed.ioPixels);
      screenMode = parsed.screenMode;
      ioCursorRow = parsed.ioCursorRow;
      return { ok: true };
    },
    compose,
  };
}
