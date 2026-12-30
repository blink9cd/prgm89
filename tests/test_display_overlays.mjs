/**
 * Unit tests for in-LCD overlay scrolling, 7-tab toolbar hit-testing,
 * PopUp/Dialog pointer hit-testing, and F6/F7 keymap entries.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createFramebuffer, LCD_WIDTH } from "../src/display/framebuffer.js";
import {
  computeTabWidths,
  computeToolbarDropdownRect,
} from "../src/display/overlays.js";
import {
  FKEY_CODES,
  TI89_KEYS,
  mapKeyboardEvent,
} from "../src/player/keymap.js";
import {
  hitTestDialogCanvas,
  hitTestPopupCanvas,
  hitTestToolbarCanvas,
} from "../src/player/ui_bridge.js";

/**
 * Count lit (`1`) pixels in a rectangular region of a 160x100 buffer.
 *
 * @param {Uint8Array} buf - Pixel buffer.
 * @param {number} y0 - Top row inclusive.
 * @param {number} y1 - Bottom row exclusive.
 * @param {number} x0 - Left col inclusive.
 * @param {number} x1 - Right col exclusive.
 * @returns {number}
 */
function countLit(buf, y0, y1, x0, x1) {
  let count = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      if (buf[y * LCD_WIDTH + x] === 1) {
        count += 1;
      }
    }
  }
  return count;
}

describe("in-LCD Dialog scrolling and Request horizontal scrolling", () => {
  it("scrolls Dialog vertically when focusIndex >= 4 and anchors open DropDown", () => {
    const fb = createFramebuffer();
    /** @type {import("../src/display/overlays.js").DialogSpec} */
    const spec = {
      title: "SETTINGS",
      items: [
        { type: "request", prompt: "R0", variable: "r0" },
        { type: "request", prompt: "R1", variable: "r1" },
        { type: "request", prompt: "R2", variable: "r2" },
        { type: "request", prompt: "R3", variable: "r3" },
        { type: "request", prompt: "R4", variable: "r4" },
        {
          type: "dropdown",
          prompt: "Mode",
          choices: ["Alpha", "Beta", "Gamma"],
          variable: "m",
        },
      ],
    };

    // Focus on item 0 vs item 4 vs item 5 must each render distinct scrolled frames
    fb.renderDialog(spec, { focusIndex: 0, values: new Map() });
    const snap0 = new Uint8Array(fb.compose());

    fb.renderDialog(spec, { focusIndex: 4, values: new Map() });
    const snap4 = new Uint8Array(fb.compose());
    assert.notDeepEqual(snap4, snap0);

    // Focusing item 5 (last row in scrolled 4-row window) must invert the 4th visible row
    fb.renderDialog(spec, {
      focusIndex: 5,
      values: new Map([["m", 2]]),
      openDropdown: false,
    });
    const snap5Closed = new Uint8Array(fb.compose());
    assert.notDeepEqual(snap5Closed, snap4);

    // Opening dropdown at index 5 anchors the dropdown list near the bottom row (not top row)
    fb.renderDialog(spec, {
      focusIndex: 5,
      values: new Map([["m", 2]]),
      openDropdown: true,
      dropdownIndex: 1,
    });
    const snap5Open = new Uint8Array(fb.compose());
    assert.notDeepEqual(snap5Open, snap5Closed);
    // Dropdown list box (listX=64..148) should have lit pixels in lower half of screen
    assert.ok(countLit(snap5Open, 55, 88, 64, 148) > 0);

    // Empty-items dialog renders cleanly without crashing
    fb.renderDialog({ items: [] }, { focusIndex: 0, values: new Map() });
    fb.compose();
  });

  it("horizontally scrolls long Request values so trailing chars and cursor stay visible", () => {
    const fb = createFramebuffer();
    /** @type {import("../src/display/overlays.js").DialogSpec} */
    const spec = {
      title: "INPUT",
      items: [{ type: "request", prompt: "Val", variable: "v" }],
    };
    const base = "alpha beta gamma delta epsilon zeta ";

    fb.renderDialog(spec, {
      focusIndex: 0,
      values: new Map([["v", `${base}A`]]),
    });
    const snapA = new Uint8Array(fb.compose());

    fb.renderDialog(spec, {
      focusIndex: 0,
      values: new Map([["v", `${base}B`]]),
    });
    const snapB = new Uint8Array(fb.compose());

    // Naive .slice(0, 34) would make snapA and snapB identical; horizontal scrolling differs
    assert.notDeepEqual(snapA, snapB);

    // Very long prompt (>= 34 chars) also keeps trailing chars visible
    /** @type {import("../src/display/overlays.js").DialogSpec} */
    const longPromptSpec = {
      items: [
        {
          type: "request",
          prompt: "P".repeat(36),
          variable: "v",
        },
      ],
    };
    fb.renderDialog(longPromptSpec, {
      focusIndex: 0,
      values: new Map([["v", "X"]]),
    });
    const snapLongX = new Uint8Array(fb.compose());
    fb.renderDialog(longPromptSpec, {
      focusIndex: 0,
      values: new Map([["v", "Y"]]),
    });
    const snapLongY = new Uint8Array(fb.compose());
    assert.notDeepEqual(snapLongX, snapLongY);
  });
});

describe("Toolbar dropdown scrolling and 7-tab hit-testing", () => {
  it("scrolls toolbar dropdown when selectedItemIndex exceeds visible rows", () => {
    const fb = createFramebuffer();
    /** @type {import("../src/display/overlays.js").ToolbarSpec} */
    const spec = {
      menus: [
        {
          label: "List",
          items: Array.from({ length: 12 }, (_, idx) => ({
            label: `Entry ${idx + 1}`,
            target: `lbl_${idx + 1}`,
          })),
        },
      ],
      openMenuIndex: 0,
      selectedItemIndex: 10,
    };

    const rect = computeToolbarDropdownRect(spec, 0, 10);
    assert.ok(rect);
    assert.equal(rect.visibleRows, 8);
    assert.equal(rect.scrollStart, 3);

    fb.renderToolbar(spec, 0, 10);
    const snap10 = new Uint8Array(fb.compose());
    fb.renderToolbar(spec, 0, 11);
    const snap11 = new Uint8Array(fb.compose());
    assert.notDeepEqual(snap10, snap11);

    // Clicking visible row 0 hits subitems[scrollStart] = lbl_4; row 7 hits lbl_11
    assert.deepEqual(
      hitTestToolbarCanvas(spec, { x: rect.x + 5, y: rect.firstItemY + 1 }),
      { kind: "item", label: "lbl_4" },
    );
    assert.deepEqual(
      hitTestToolbarCanvas(spec, {
        x: rect.x + 5,
        y: rect.firstItemY + 7 * rect.itemHeight + 1,
      }),
      { kind: "item", label: "lbl_11" },
    );
    // Clicking bottom border padding inside box returns null
    assert.equal(
      hitTestToolbarCanvas(spec, {
        x: rect.x + 5,
        y: rect.y + rect.height - 1,
      }),
      null,
    );
  });

  it("hit-tests all 7 toolbar tabs (F1-F7) matching computeTabWidths", () => {
    /** @type {import("../src/display/overlays.js").ToolbarSpec} */
    const spec = {
      menus: [
        { label: "M1" },
        { label: "M2" },
        { label: "M3" },
        { label: "M4" },
        { label: "M5" },
        { label: "M6" },
        { label: "M7" },
        { label: "M8" },
      ],
    };
    const widths = computeTabWidths(spec.menus, 7, true);
    let x = 0;
    for (let i = 0; i < 7; i += 1) {
      const midX = x + Math.floor(widths[i] / 2);
      assert.deepEqual(hitTestToolbarCanvas(spec, { x: midX, y: 8 }), {
        kind: "tab",
        tabIndex: i,
      });
      x += widths[i];
    }
  });
});

describe("PopUp and Dialog canvas pointer hit-testing", () => {
  it("hitTestPopupCanvas selects visible rows, respects scrollStart, and cancels outside", () => {
    const spec = {
      items: ["A", "B", "C", "D", "E", "F", "G", "H"],
    };

    // Outside box -> cancel
    assert.deepEqual(hitTestPopupCanvas(spec, { x: 5, y: 50 }), {
      action: "cancel",
    });
    assert.deepEqual(hitTestPopupCanvas(spec, { x: 150, y: 50 }), {
      action: "cancel",
    });

    // Unscrolled (default selectedIndex=0): boxW=100, boxX=30, count=6, boxH=60, boxY=24, firstItemY=27
    assert.deepEqual(hitTestPopupCanvas(spec, { x: 50, y: 28 }), {
      action: "select",
      index: 1,
    });
    assert.deepEqual(hitTestPopupCanvas(spec, { x: 50, y: 27 + 5 * 9 + 1 }), {
      action: "select",
      index: 6,
    });

    // Top/bottom border padding inside popup box returns null
    assert.equal(hitTestPopupCanvas(spec, { x: 50, y: 25 }), null);
    assert.equal(hitTestPopupCanvas(spec, { x: 50, y: 82 }), null);

    // Scrolled (selectedIndex=7 -> scrollStart=2): visible row 0 is item 3 (1-based)
    assert.deepEqual(hitTestPopupCanvas(spec, { x: 50, y: 28 }, 7), {
      action: "select",
      index: 3,
    });
    assert.deepEqual(
      hitTestPopupCanvas(spec, { x: 50, y: 27 + 5 * 9 + 1 }, 7),
      { action: "select", index: 8 },
    );

    // Empty popup: inside box returns null, outside returns cancel
    assert.equal(hitTestPopupCanvas({ items: [] }, { x: 50, y: 50 }), null);
    assert.deepEqual(hitTestPopupCanvas({ items: [] }, { x: 5, y: 50 }), {
      action: "cancel",
    });
  });

  it("hitTestDialogCanvas detects <Enter=OK> left footer and <ESC=CANCEL> right footer", () => {
    /** @type {import("../src/display/overlays.js").DialogSpec} */
    const spec = {
      title: "CONFIRM",
      items: [{ type: "text", text: "Proceed?" }],
    };

    // boxH = 12 + 9 + 12 + 2 = 35, boxY = 16 + floor((77 - 35)/2) = 37, footerY = 37 + 35 - 12 = 60
    assert.deepEqual(hitTestDialogCanvas(spec, { x: 40, y: 65 }), {
      action: "ok",
    });
    assert.deepEqual(hitTestDialogCanvas(spec, { x: 110, y: 65 }), {
      action: "cancel",
    });
    // Above footer or outside dialog box returns null
    assert.equal(hitTestDialogCanvas(spec, { x: 40, y: 45 }), null);
    assert.equal(hitTestDialogCanvas(spec, { x: 2, y: 65 }), null);
    assert.equal(hitTestDialogCanvas(spec, { x: 155, y: 65 }), null);

    // Untitled dialog also maps footer accurately
    /** @type {import("../src/display/overlays.js").DialogSpec} */
    const untitled = { items: [{ type: "text", text: "Hi" }] };
    // boxH = 3 + 9 + 12 + 2 = 26, boxY = 16 + floor((77 - 26)/2) = 41, footerY = 41 + 26 - 12 = 55
    assert.deepEqual(hitTestDialogCanvas(untitled, { x: 50, y: 60 }), {
      action: "ok",
    });
  });
});

describe("keymap F6 and F7 support", () => {
  it("defines F6=273 and F7=274 in TI89_KEYS, FKEY_CODES, and mapKeyboardEvent", () => {
    assert.equal(TI89_KEYS.F6, 273);
    assert.equal(TI89_KEYS.F7, 274);
    assert.deepEqual(FKEY_CODES, [268, 269, 270, 271, 272, 273, 274]);
    assert.deepEqual(mapKeyboardEvent({ key: "F6" }), {
      keycode: 273,
      action: "f6",
    });
    assert.deepEqual(mapKeyboardEvent({ key: "F7" }), {
      keycode: 274,
      action: "f7",
    });
  });
});
