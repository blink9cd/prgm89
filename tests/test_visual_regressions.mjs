/**
 * Regression tests for TI-89 visual fidelity, token mapping, and save persistence.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { FONT_MEDIUM, FONT_SMALL, getGlyph } from "../src/display/fonts.js";
import {
  LCD_WIDTH,
  TOOLBAR_HEIGHT,
  createFramebuffer,
} from "../src/display/framebuffer.js";
import { EXT_INSTR_TOKENS } from "../src/files/tokens.js";
import { createBasicBackend } from "../src/vm/vm.js";

/**
 * Count lit pixels in a `[y0, y1) x [x0, x1)` rectangle of `pixels`.
 *
 * @param {Uint8Array} pixels
 * @param {number} y0
 * @param {number} y1
 * @param {number} x0
 * @param {number} x1
 * @returns {number}
 */
function countLit(pixels, y0, y1, x0, x1) {
  let count = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      count += pixels[y * LCD_WIDTH + x];
    }
  }
  return count;
}

test("EXT_INSTR_TOKENS maps 0x5E to RclPic and 0x5F to RplcPic", () => {
  assert.equal(EXT_INSTR_TOKENS[0x5e].text, "RclPic");
  assert.equal(EXT_INSTR_TOKENS[0x5f].text, "RplcPic");
});

test("FONT_SMALL glyphs '0', '6', and 'N' match 5-row TI-89 small font shapes", () => {
  assert.deepEqual(
    [...getGlyph(FONT_SMALL, 0x30)],
    [0x6, 0xa, 0xa, 0xa, 0x6, 0x0],
  );
  assert.deepEqual(
    [...getGlyph(FONT_SMALL, 0x36)],
    [0x6, 0x8, 0xe, 0xa, 0x6, 0x0],
  );
  assert.deepEqual(
    [...getGlyph(FONT_SMALL, 0x4e)],
    [0xe, 0xa, 0xa, 0xa, 0xa, 0x0],
  );
});

test("pxlText defaults to 6x8 FONT_MEDIUM and draws opaquely to erase old pixels", () => {
  const fb = createFramebuffer();
  // Fill rows 10..17, cols 20..31 with dark pixels
  for (let r = 10; r < 18; r += 1) {
    for (let c = 20; c < 32; c += 1) {
      fb.pxlOn(r, c);
    }
  }
  // Drawing two spaces with default 6x8 font must clear the entire 12x8 region
  fb.pxlText("  ", 10, 20);
  for (let r = 10; r < 18; r += 1) {
    for (let c = 20; c < 32; c += 1) {
      assert.equal(fb.pxlTest(r, c), false, `expected (${r},${c}) cleared`);
    }
  }
  // Drawing 'H' at (10, 20) uses 6x8 medium metrics with column 0 blank (TI-89 F_6x8)
  fb.pxlText("H", 10, 20);
  assert.equal(fb.pxlTest(16, 20), false);
  assert.equal(fb.pxlTest(16, 21), true);
});

test("FONT_MEDIUM blank left column prevents smearing when scrolling text right by 1px", () => {
  const fb = createFramebuffer();
  for (let m = 15; m <= 25; m += 1) {
    fb.pxlText("Virtual Poker ", 8, m);
  }
  // Columns 15..25 to the left of the final 'V' glyph at col 26 must all be clear
  for (let r = 8; r < 16; r += 1) {
    for (let c = 15; c <= 25; c += 1) {
      assert.equal(fb.pxlTest(r, c), false, `expected no smear at (${r},${c})`);
    }
  }
});

test("FONT_SMALL and FONT_MEDIUM expose TI-89 UI and Latin-1 symbol glyphs", () => {
  const codes = [0x10, 0x19, 0x1a, 0x7f, 0xa9, 0xab, 0xb0, 0xbb];
  for (const font of [FONT_SMALL, FONT_MEDIUM]) {
    const fallback = getGlyph(font, 0x3f);
    for (const code of codes) {
      const glyph = getGlyph(font, code);
      assert.notDeepEqual(
        [...glyph],
        [...fallback],
        `expected non-fallback glyph for 0x${code.toString(16)} in ${font.id}`,
      );
    }
  }
});

test("renderToolbar draws 2-line F-key headers and proportional widths for custom menus", () => {
  const fb = createFramebuffer();
  fb.renderToolbar({
    menus: [
      { label: "   Hit  " },
      { label: "  Stay  " },
      { label: " Surrender " },
      { label: " Fresh Deck " },
      { label: "  Save " },
    ],
  });
  const pixels = fb.compose();
  // Both top F-key row (y=2..6) and bottom label row (y=9..13) must have lit pixels
  assert.ok(countLit(pixels, 2, 7, 0, LCD_WIDTH) > 20);
  assert.ok(countLit(pixels, 9, 14, 0, LCD_WIDTH) > 40);
  // Top border row y=0 should have lit segments for tab outlines
  assert.ok(countLit(pixels, 0, 1, 0, LCD_WIDTH) > 100);
});

test("renderDialog auto-sizes short text dialogs and does not invert text-only rows", () => {
  const fb = createFramebuffer();
  // Fill entire graph screen dark (simulating XorPic bbig inverted bust screen)
  for (let r = 0; r < 77; r += 1) {
    for (let c = 0; c < LCD_WIDTH; c += 1) {
      fb.pxlOn(r, c);
    }
  }
  fb.renderDialog(
    {
      title: "--------BUST--------",
      items: [{ type: "text", text: "A Gift To The House!" }],
    },
    { focusIndex: 0, values: new Map() },
  );
  const pixels = fb.compose();
  // Top 14 rows of graph screen must remain dark (dialog is auto-sized, not 68px tall)
  assert.equal(
    countLit(pixels, TOOLBAR_HEIGHT, TOOLBAR_HEIGHT + 14, 20, 140),
    14 * 120,
  );
  // Text item row must NOT be inverted in solid black (> 80% of dialog interior is white)
  const midY = TOOLBAR_HEIGHT + 38;
  const darkInRow = countLit(pixels, midY - 4, midY + 4, 16, 144);
  assert.ok(darkInRow < (8 * 128) / 2, `unexpected inverted row: ${darkInRow}`);
});

test("VM persists user save variables when entering a Dialog wait state", () => {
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
  const prog = {
    kind: /** @type {const} */ ("prgm"),
    folder: "testgame",
    name: "saveprog",
    source: [
      ":saveprog()",
      ":Prgm",
      ":setFold(testgame)",
      ":{5000,0,0}→se",
      ":Dialog",
      ':Title "Saving..."',
      ':Text "Files Saved Correctly"',
      ":EndDlog",
      ":EndPrgm",
    ].join("\n"),
  };
  const archive = { ok: /** @type {const} */ (true), entries: [prog] };
  const backend = createBasicBackend({ storage });
  assert.equal(backend.load(archive, prog).ok, true);
  const st = backend.step(100);
  assert.equal(st.state, "waiting_dialog");
  // Storage must already contain persisted save data before program halts
  assert.ok(store.size > 0, "expected persisted save entry at Dialog boundary");
  backend.dispose();
});

test("renderDialog renders open monochrome DropDown list and renderToolbar honors selectedItemIndex arg", () => {
  const fb = createFramebuffer();
  const dialogSpec = {
    title: "MODE",
    items: [
      {
        type: /** @type {const} */ ("dropdown"),
        prompt: "Level",
        choices: ["Easy", "Med", "Hard", "Pro", "Ace", "Max"],
        variable: "lvl",
      },
    ],
  };
  fb.renderDialog(dialogSpec, {
    focusIndex: 0,
    values: new Map([["lvl", 1]]),
    openDropdown: false,
    dropdownIndex: 0,
  });
  const closedPixels = new Uint8Array(fb.compose());

  fb.renderDialog(dialogSpec, {
    focusIndex: 0,
    values: new Map([["lvl", 1]]),
    openDropdown: true,
  });
  const openIdx0 = new Uint8Array(fb.compose());
  assert.notDeepEqual(openIdx0, closedPixels);

  fb.renderDialog(dialogSpec, {
    focusIndex: 0,
    values: new Map([["lvl", 1]]),
    openDropdown: true,
    dropdownIndex: 5,
  });
  const openIdx5 = new Uint8Array(fb.compose());
  assert.notDeepEqual(openIdx5, openIdx0);

  // Empty dropdown choices safely render "[]"
  fb.renderDialog(
    {
      items: [
        {
          type: /** @type {const} */ ("dropdown"),
          prompt: "Empty",
          choices: [],
          variable: "e",
        },
      ],
    },
    { focusIndex: 0, values: new Map(), openDropdown: true },
  );
  fb.compose();
  fb.renderDialog(null);

  const tbSpec = {
    menus: [
      {
        label: "File",
        items: [
          { label: "New", target: "lnew" },
          { label: "Save", target: "lsave" },
        ],
      },
      {
        label: "Run",
        items: [{ label: "Go", target: "lgo" }],
      },
    ],
  };
  fb.renderToolbar(tbSpec, 0, 0);
  const tb0 = new Uint8Array(fb.compose());
  fb.renderToolbar(tbSpec, 0, 1);
  const tb1 = new Uint8Array(fb.compose());
  assert.notDeepEqual(tb1, tb0);
  // Active dropdown on tab index > 0 exercises tab-width offset accumulation
  fb.renderToolbar(tbSpec, 1, 0);
  const tbTab1 = new Uint8Array(fb.compose());
  assert.notDeepEqual(tbTab1, tb0);
});
