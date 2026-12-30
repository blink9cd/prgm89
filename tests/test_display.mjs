import assert from "node:assert/strict";
import test from "node:test";
import {
  FONT_LARGE,
  FONT_MEDIUM,
  FONT_SMALL,
  getGlyph,
} from "../src/display/fonts.js";
import {
  createFramebuffer,
  GRAPH_HEIGHT,
  LCD_HEIGHT,
  LCD_WIDTH,
  STATUS_HEIGHT,
  TOOLBAR_HEIGHT,
} from "../src/display/framebuffer.js";

/**
 * Count lit (`1`) pixels in a rectangular region of a buffer.
 *
 * @param {Uint8Array} buf - Pixel buffer.
 * @param {number} stride - Buffer width.
 * @param {number} y0 - Top row inclusive.
 * @param {number} y1 - Bottom row exclusive.
 * @param {number} x0 - Left col inclusive.
 * @param {number} x1 - Right col exclusive.
 * @returns {number}
 */
function countLit(buf, stride, y0, y1, x0 = 0, x1 = stride) {
  let count = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      if (buf[y * stride + x] === 1) {
        count += 1;
      }
    }
  }
  return count;
}

test("display constants match TI-89 160x100 LCD geometry", () => {
  assert.equal(LCD_WIDTH, 160);
  assert.equal(LCD_HEIGHT, 100);
  assert.equal(TOOLBAR_HEIGHT, 16);
  assert.equal(GRAPH_HEIGHT, 77);
  assert.equal(STATUS_HEIGHT, 7);
  assert.equal(TOOLBAR_HEIGHT + GRAPH_HEIGHT + STATUS_HEIGHT, LCD_HEIGHT);
});

test("fonts expose 4x6, 6x8, and 8x10 glyphs for ASCII and TI-89 symbols", () => {
  const fonts = [
    { font: FONT_SMALL, width: 4, height: 6 },
    { font: FONT_MEDIUM, width: 6, height: 8 },
    { font: FONT_LARGE, width: 8, height: 10 },
  ];
  const symbols = [0x2192, 0x2260, 0x2264, 0x2265, 0x2212];

  for (const { font, width, height } of fonts) {
    assert.equal(font.width, width);
    assert.equal(font.height, height);

    const space = getGlyph(font, 0x20);
    assert.equal(space.length, height);
    assert.equal(
      space.every((row) => row === 0),
      true,
    );

    // Every printable non-space ASCII char has at least one lit pixel
    for (let code = 0x21; code <= 0x7e; code += 1) {
      const glyph = getGlyph(font, code);
      assert.equal(glyph.length, height);
      assert.equal(
        glyph.some((row) => row !== 0),
        true,
        `${font.id} ASCII 0x${code.toString(16)} should not be blank`,
      );
    }

    // TI-89 symbols have non-empty distinct bitmaps
    for (const sym of symbols) {
      const glyph = getGlyph(font, sym);
      assert.equal(glyph.length, height);
      assert.equal(
        glyph.some((row) => row !== 0),
        true,
        `${font.id} symbol 0x${sym.toString(16)} should not be blank`,
      );
    }

    // Caching returns same Uint8Array instance; unknown char falls back to '?'
    assert.equal(getGlyph(font, 0x41), getGlyph(font, 0x41));
    assert.deepEqual(getGlyph(font, 0x2603), getGlyph(font, 0x3f));
  }
});

test("createFramebuffer draws pixels, lines, text, and clips safely in graph band", () => {
  const fb = createFramebuffer();
  assert.equal(fb.width, LCD_WIDTH);
  assert.equal(fb.height, LCD_HEIGHT);
  assert.equal(fb.compose().length, LCD_WIDTH * LCD_HEIGHT);

  fb.pxlOn(10, 20);
  assert.equal(fb.pxlTest(10, 20), true);
  fb.pxlChg(10, 20);
  assert.equal(fb.pxlTest(10, 20), false);
  fb.pxlChg(10, 20);
  assert.equal(fb.pxlTest(10, 20), true);
  fb.pxlOff(10, 20);
  assert.equal(fb.pxlTest(10, 20), false);

  // Out-of-bounds operations clip safely without throwing
  fb.pxlOn(-1, 5);
  fb.pxlOn(GRAPH_HEIGHT, 5);
  fb.pxlOn(5, -1);
  fb.pxlOn(5, LCD_WIDTH);
  fb.pxlOff(-5, -5);
  fb.pxlChg(100, 200);
  assert.equal(fb.pxlTest(-1, 0), false);
  assert.equal(fb.pxlTest(GRAPH_HEIGHT, 0), false);
  assert.equal(fb.pxlTest(0, -1), false);
  assert.equal(fb.pxlTest(0, LCD_WIDTH), false);

  // Horizontal, vertical, steep, and negative-slope lines across all modes
  fb.pxlLine(0, 0, 0, 5);
  assert.equal(fb.pxlTest(0, 3), true);
  fb.pxlLine(0, 5, 0, 0, 0);
  assert.equal(fb.pxlTest(0, 3), false);
  fb.pxlLine(10, 10, 2, 12, 1);
  assert.equal(fb.pxlTest(10, 10), true);
  assert.equal(fb.pxlTest(2, 12), true);
  fb.pxlLine(10, 10, 2, 12, -1);
  assert.equal(fb.pxlTest(10, 10), false);
  fb.pxlLine(2, 12, 10, 10, 1);
  assert.equal(fb.pxlTest(6, 11), true);

  // PxlText with default small font and explicit medium/large fonts + clipping
  fb.clrDraw();
  fb.pxlText("HI→", 2, 4);
  assert.ok(
    countLit(
      fb.compose(),
      LCD_WIDTH,
      TOOLBAR_HEIGHT + 2,
      TOOLBAR_HEIGHT + 8,
      4,
      20,
    ) > 0,
  );
  fb.pxlText("AB", -2, 156, FONT_MEDIUM);
  fb.pxlText("Z", 72, 155, FONT_LARGE);

  fb.clrDraw();
  assert.equal(
    countLit(
      fb.compose(),
      LCD_WIDTH,
      TOOLBAR_HEIGHT,
      TOOLBAR_HEIGHT + GRAPH_HEIGHT,
    ),
    0,
  );
});

test("blitPic supports or, replace, xor, and modes and capturePic round-trips", () => {
  const fb = createFramebuffer();
  const sprite = {
    width: 3,
    height: 2,
    pixels: new Uint8Array([1, 0, 1, 0, 1, 0]),
  };

  // OR mode
  fb.pxlOn(10, 11);
  fb.blitPic(sprite, 10, 10, "or");
  assert.equal(fb.pxlTest(10, 10), true);
  assert.equal(fb.pxlTest(10, 11), true);
  assert.equal(fb.pxlTest(10, 12), true);
  assert.equal(fb.pxlTest(11, 11), true);

  // REPLACE mode overwrites existing pixel with 0
  fb.blitPic(sprite, 10, 10, "replace");
  assert.equal(fb.pxlTest(10, 11), false);
  assert.equal(fb.pxlTest(10, 10), true);

  // XOR mode toggles matching dark pixels off
  fb.blitPic(sprite, 10, 10, "xor");
  assert.equal(fb.pxlTest(10, 10), false);
  assert.equal(fb.pxlTest(11, 11), false);

  // AND mode keeps only pixels lit in both
  fb.pxlOn(10, 10);
  fb.pxlOn(10, 11);
  fb.blitPic(sprite, 10, 10, "and");
  assert.equal(fb.pxlTest(10, 10), true);
  assert.equal(fb.pxlTest(10, 11), false);

  // Default mode ("or") + clipping at negative and right/bottom edges
  fb.blitPic(sprite, -1, -1);
  assert.equal(fb.pxlTest(0, 0), true);
  fb.blitPic(sprite, GRAPH_HEIGHT - 1, LCD_WIDTH - 1, "replace");
  assert.equal(fb.pxlTest(GRAPH_HEIGHT - 1, LCD_WIDTH - 1), true);

  // capturePic round-trip and out-of-bounds clamping
  fb.clrDraw();
  fb.blitPic(sprite, 5, 7, "replace");
  const captured = fb.capturePic(5, 7, 2, 3);
  assert.equal(captured.width, 3);
  assert.equal(captured.height, 2);
  assert.deepEqual(captured.pixels, sprite.pixels);

  const full = fb.capturePic();
  assert.equal(full.width, LCD_WIDTH);
  assert.equal(full.height, GRAPH_HEIGHT);

  const clipped = fb.capturePic(-1, -1, 2, 2);
  assert.deepEqual(clipped.pixels, new Uint8Array([0, 0, 0, 0]));

  const empty = fb.capturePic(0, 0, -5, -5);
  assert.equal(empty.width, 0);
  assert.equal(empty.height, 0);
  assert.equal(empty.pixels.length, 0);
});

test("IO screen supports disp scrolling, output positioning, and clrIO", () => {
  const fb = createFramebuffer();
  fb.setScreenMode("io");

  // Disp 11 lines to trigger scrolling (IO holds 9 rows of 8px)
  for (let i = 1; i <= 11; i += 1) {
    fb.disp(`LINE ${i}`);
  }
  const composed = fb.compose();
  assert.ok(
    countLit(
      composed,
      LCD_WIDTH,
      TOOLBAR_HEIGHT,
      TOOLBAR_HEIGHT + GRAPH_HEIGHT,
    ) > 0,
  );

  // Multi-line disp and explicit output(row, col, text)
  fb.clrIO();
  assert.equal(
    countLit(
      fb.compose(),
      LCD_WIDTH,
      TOOLBAR_HEIGHT,
      TOOLBAR_HEIGHT + GRAPH_HEIGHT,
    ),
    0,
  );
  fb.disp("A\nB");
  fb.output(24, 40, "OUT");
  const afterOut = fb.compose();
  assert.ok(
    countLit(
      afterOut,
      LCD_WIDTH,
      TOOLBAR_HEIGHT + 24,
      TOOLBAR_HEIGHT + 32,
      40,
      64,
    ) > 0,
  );

  // Switching back to graph mode hides IO content
  fb.setScreenMode("graph");
  assert.equal(
    countLit(
      fb.compose(),
      LCD_WIDTH,
      TOOLBAR_HEIGHT,
      TOOLBAR_HEIGHT + GRAPH_HEIGHT,
    ),
    0,
  );
});

test("compose renders toolbar, dropdown, dialog, popup, and status bar bands", () => {
  const fb = createFramebuffer();

  // Default toolbar and status bar
  fb.renderStatusBar({ folder: "main", busy: false, paused: false });
  const base = fb.compose();
  assert.ok(countLit(base, LCD_WIDTH, 0, TOOLBAR_HEIGHT) > 0);
  assert.ok(
    countLit(base, LCD_WIDTH, LCD_HEIGHT - STATUS_HEIGHT, LCD_HEIGHT) > 0,
  );

  // Busy and paused indicators change status bar pixels
  fb.renderStatusBar({ folder: "games", busy: true, paused: false });
  const busySnap = new Uint8Array(fb.compose());
  fb.renderStatusBar({ folder: "games", busy: false, paused: true });
  const pausedSnap = new Uint8Array(fb.compose());
  assert.notDeepEqual(busySnap, pausedSnap);

  // Custom toolbar with active dropdown menu, explicit selection, and overflow clipping
  fb.renderToolbar(
    {
      menus: [
        {
          label: "File",
          items: Array.from({ length: 12 }, (_, idx) => ({
            label: `Item ${idx + 1}`,
            target: `lbl_${idx + 1}`,
          })),
        },
        { label: "Run" },
      ],
      selectedItemIndex: 1,
    },
    0,
  );
  const withMenu = fb.compose();
  assert.ok(
    countLit(withMenu, LCD_WIDTH, TOOLBAR_HEIGHT, TOOLBAR_HEIGHT + 24, 0, 60) >
      0,
  );

  // Custom toolbar with default selectedItemIndex (omitted)
  fb.renderToolbar(
    {
      menus: [
        { label: "File", items: [{ label: "New" }, { label: "Save" }] },
        { label: "Run" },
      ],
    },
    0,
  );
  fb.compose();

  // Active menu without subitems still highlights tab without drawing dropdown
  fb.renderToolbar(
    {
      menus: [{ label: "File" }, { label: "Run" }],
    },
    1,
  );
  fb.compose();

  // Reset toolbar to default
  fb.renderToolbar(null);
  assert.equal(
    countLit(
      fb.compose(),
      LCD_WIDTH,
      TOOLBAR_HEIGHT,
      TOOLBAR_HEIGHT + GRAPH_HEIGHT,
    ),
    0,
  );

  // Dialog overlay with title, text, request, and dropdown items
  fb.renderDialog(
    {
      title: "OPTIONS",
      items: [
        { type: "text", text: "Choose settings" },
        { type: "request", prompt: "Name", variable: "n" },
        {
          type: "dropdown",
          prompt: "Mode",
          choices: ["Easy", "Hard"],
          variable: "m",
        },
      ],
    },
    {
      focusIndex: 1,
      values: new Map([
        ["n", "HERO"],
        ["m", 2],
      ]),
    },
  );
  const withDialog = fb.compose();
  assert.ok(
    countLit(
      withDialog,
      LCD_WIDTH,
      TOOLBAR_HEIGHT + 4,
      TOOLBAR_HEIGHT + GRAPH_HEIGHT - 4,
    ) > 0,
  );

  // Dialog without title, missing values, out-of-range dropdown index, and vertical overflow
  fb.renderDialog(
    {
      items: [
        { type: "request", prompt: "X", variable: "x" },
        { type: "dropdown", prompt: "Y", choices: ["One"], variable: "y" },
        { type: "dropdown", prompt: "Z", choices: ["First"], variable: "z" },
        { type: "text", text: "Row 4" },
        { type: "text", text: "Row 5" },
        { type: "text", text: "Row 6" },
        { type: "text", text: "Row 7 overflow" },
      ],
    },
    { focusIndex: 0, values: new Map([["z", 99]]) },
  );
  fb.compose();
  fb.renderDialog(null);

  // PopUp overlay including scrolling when many items exist
  fb.renderPopup(
    {
      items: [
        "Item 1",
        "Item 2",
        "Item 3",
        "Item 4",
        "Item 5",
        "Item 6",
        "Item 7",
      ],
    },
    6,
  );
  const withPopup = fb.compose();
  assert.ok(
    countLit(
      withPopup,
      LCD_WIDTH,
      TOOLBAR_HEIGHT + 4,
      TOOLBAR_HEIGHT + GRAPH_HEIGHT - 4,
    ) > 0,
  );
  fb.renderPopup({ items: [] }, 0);
  fb.compose();
  fb.renderPopup(null);
  assert.equal(
    countLit(
      fb.compose(),
      LCD_WIDTH,
      TOOLBAR_HEIGHT,
      TOOLBAR_HEIGHT + GRAPH_HEIGHT,
    ),
    0,
  );
});

test("FONT_SMALL 'D' glyph has bottom stroke on row 4 and blank row 5", () => {
  const glyphD = getGlyph(FONT_SMALL, 0x44);
  assert.equal(glyphD[4], 0xc);
  assert.equal(glyphD[5], 0x0);
});

test("pxlLine safely ignores non-finite coords and bounds huge finite coords", () => {
  const fb = createFramebuffer();
  fb.pxlLine(Number.NaN, 0, 10, 10);
  fb.pxlLine(0, Number.POSITIVE_INFINITY, 10, 10);
  fb.pxlLine(0, 0, Number.NEGATIVE_INFINITY, 10);
  fb.pxlLine(0, 0, 10, Number.NaN);
  assert.equal(
    countLit(
      fb.compose(),
      LCD_WIDTH,
      TOOLBAR_HEIGHT,
      TOOLBAR_HEIGHT + GRAPH_HEIGHT,
    ),
    0,
  );

  // Huge finite coordinates terminate immediately without freezing
  fb.pxlLine(0, 0, 1e12, 1e12);
  assert.equal(fb.pxlTest(0, 0), true);
  assert.equal(fb.pxlTest(10, 10), true);
});
