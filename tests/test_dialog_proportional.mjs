/**
 * Tests for proportional TI-89 small-font dialog rendering, wrapping,
 * scrolling, DropDown choice preservation, and `scrollOffset` snapshots.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createFramebuffer, LCD_WIDTH } from "../src/display/framebuffer.js";
import { computeDialogLayout } from "../src/display/overlays.js";
import {
  drawSmallProportional,
  drawSmallProportionalCentered,
  wrapSmallProportional,
} from "../src/display/proportional.js";
import { createBasicBackend, TI89_KEYS } from "../src/index.js";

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

/**
 * Boot a single-program backend and step until `waiting_dialog`.
 *
 * @param {string} source - TI-89 BASIC source.
 */
function runDialog(source) {
  const entry = {
    folder: "demo",
    name: "main",
    typeId: 0x12,
    attributes: 0,
    kind: /** @type {"prgm"} */ ("prgm"),
    source,
    unknownTags: [],
  };
  const backend = createBasicBackend();
  assert.equal(
    backend.load(
      {
        ok: true,
        magic: "**TI89**",
        defaultFolder: "demo",
        comment: "",
        entries: [entry],
      },
      entry,
    ).ok,
    true,
  );
  assert.equal(backend.step(100).state, "waiting_dialog");
  return backend;
}

describe("Proportional TI-89 Dialog rendering and scrolling", () => {
  it("renders space-padded Dialog text proportionally so trailing words fit", () => {
    const fb = createFramebuffer();
    /** @type {import("../src/display/overlays.js").DialogSpec} */
    const withNo = {
      title: "You Have A Score Of 10.",
      items: [
        { type: "text", text: "Would you like to double down?" },
        { type: "text", text: "            Yes           or           No" },
      ],
    };
    /** @type {import("../src/display/overlays.js").DialogSpec} */
    const withoutNo = {
      title: "You Have A Score Of 10.",
      items: [
        { type: "text", text: "Would you like to double down?" },
        { type: "text", text: "            Yes           or             " },
      ],
    };

    fb.renderDialog(withNo, { focusIndex: 0, values: new Map() });
    const snapWithNo = new Uint8Array(fb.compose());
    fb.renderDialog(withoutNo, { focusIndex: 0, values: new Map() });
    const snapWithoutNo = new Uint8Array(fb.compose());
    assert.notDeepEqual(snapWithNo, snapWithoutNo);
  });

  it("wraps overlong Text lines, clips bounds, and keeps DropDown [choice] visible", () => {
    const fb = createFramebuffer();
    const prefix =
      "This dialog message is deliberately long enough to exceed one full row ";
    /** @type {import("../src/display/overlays.js").DialogSpec} */
    const specA = {
      title: "INFO",
      items: [{ type: "text", text: `${prefix}ALPHA` }],
    };
    /** @type {import("../src/display/overlays.js").DialogSpec} */
    const specB = {
      title: "INFO",
      items: [{ type: "text", text: `${prefix}OMEGA` }],
    };

    fb.renderDialog(specA, { focusIndex: 0, values: new Map() });
    const snapA = new Uint8Array(fb.compose());
    fb.renderDialog(specB, { focusIndex: 0, values: new Map() });
    const snapB = new Uint8Array(fb.compose());
    assert.notDeepEqual(snapA, snapB);

    // Unbroken token without spaces hard-wraps and overlong Title clips cleanly
    /** @type {import("../src/display/overlays.js").DialogSpec} */
    const unbroken = {
      title: "W".repeat(50),
      items: [{ type: "text", text: "M".repeat(50) }],
    };
    const unbrokenLayout = computeDialogLayout(unbroken, 0);
    assert.ok(unbrokenLayout.totalRows >= 2);
    fb.renderDialog(unbroken, { focusIndex: 0, values: new Map() });
    assert.ok(
      countLit(
        fb.compose(),
        unbrokenLayout.firstRowY + 9,
        unbrokenLayout.firstRowY + 15,
        9,
        149,
      ) > 0,
    );

    // Leading spaces before a long unbroken token or whitespace-only overflow never emit blank lines
    const leadLines = wrapSmallProportional(`   ${"A".repeat(80)}`, 142);
    assert.ok(leadLines.length >= 2);
    assert.ok(leadLines[0].length > 0);
    const spaceOverflow = wrapSmallProportional(`${" ".repeat(72)}A`, 142);
    assert.deepEqual(spaceOverflow, ["A"]);
    assert.deepEqual(wrapSmallProportional(" ".repeat(72), 142), [""]);

    // Non-finite scrollOffset falls back safely to row 0 without blanking dialog
    const nanLayout = computeDialogLayout(unbroken, 0, Number.NaN);
    assert.equal(nanLayout.scrollStart, 0);

    // Bounds clipping on drawSmallProportional / drawSmallProportionalCentered
    const clipTopLeft = new Uint8Array(160 * 100);
    drawSmallProportional(clipTopLeft, "ABCD", -2, -2, 160);
    assert.ok(countLit(clipTopLeft, 0, 4, 0, 20) > 0);
    assert.equal(countLit(clipTopLeft, 4, 100, 0, 160), 0);

    const clipBotRight = new Uint8Array(160 * 100);
    drawSmallProportional(clipBotRight, "ABCD", 98, 158, 20);
    assert.ok(countLit(clipBotRight, 98, 100, 158, 160) > 0);
    assert.equal(countLit(clipBotRight, 0, 98, 0, 160), 0);

    const clipCentered = new Uint8Array(160 * 100);
    drawSmallProportionalCentered(clipCentered, "ABCD", 10, 10, 12, 40);
    assert.ok(countLit(clipCentered, 10, 16, 10, 22) > 0);
    assert.equal(countLit(clipCentered, 10, 16, 22, 160), 0);

    // Long DropDown prompt trims prompt to keep [choice] visible
    /** @type {import("../src/display/overlays.js").DialogSpec} */
    const ddLong = {
      title: "OPT",
      items: [
        {
          type: "dropdown",
          prompt: "P".repeat(40),
          choices: ["YES", "NO"],
          variable: "c",
        },
      ],
    };
    fb.renderDialog(ddLong, { focusIndex: 0, values: new Map([["c", 1]]) });
    const ddSnap1 = new Uint8Array(fb.compose());
    fb.renderDialog(ddLong, { focusIndex: 0, values: new Map([["c", 2]]) });
    const ddSnap2 = new Uint8Array(fb.compose());
    assert.notDeepEqual(ddSnap1, ddSnap2);

    // DropDown whose choice alone exceeds DIALOG_TEXT_W keeps choice start visible even with long prompt
    /** @type {import("../src/display/overlays.js").DialogSpec} */
    const ddHugeA = {
      items: [
        {
          type: "dropdown",
          prompt: "P".repeat(30),
          choices: [`A${"X".repeat(60)}`, `B${"X".repeat(60)}`],
          variable: "c",
        },
      ],
    };
    fb.renderDialog(ddHugeA, { focusIndex: 0, values: new Map([["c", 1]]) });
    const hugeSnap1 = new Uint8Array(fb.compose());
    fb.renderDialog(ddHugeA, { focusIndex: 0, values: new Map([["c", 2]]) });
    const hugeSnap2 = new Uint8Array(fb.compose());
    assert.notDeepEqual(hugeSnap1, hugeSnap2);
  });

  it("scrolls text-only and mixed dialogs via UP/DOWN and round-trips scrollOffset", () => {
    const textOnly = runDialog(
      'main()\n:Prgm\n:Dialog\n:Title "Rules"\n:Text "L1"\n:Text "L2"\n:Text "L3"\n:Text "L4"\n:Text "L5"\n:EndDlog\n:EndPrgm',
    );
    const snapTop = new Uint8Array(textOnly.getFramebuffer().pixels);
    textOnly.sendKey(TI89_KEYS.DOWN);
    const snapScrolled = new Uint8Array(textOnly.getFramebuffer().pixels);
    assert.notDeepEqual(snapScrolled, snapTop);
    textOnly.sendKey(TI89_KEYS.DOWN);
    assert.deepEqual(
      new Uint8Array(textOnly.getFramebuffer().pixels),
      snapScrolled,
    );

    const snapObj = /** @type {Record<string, any>} */ (
      textOnly.exportSnapshot()
    );
    assert.equal(snapObj.waitState.state.scrollOffset, 1);
    const restored = createBasicBackend();
    assert.deepEqual(restored.importSnapshot(JSON.stringify(snapObj)), {
      ok: true,
    });
    assert.equal(
      /** @type {Record<string, any>} */ (restored.exportSnapshot()).waitState
        .state.scrollOffset,
      1,
    );
    assert.deepEqual(
      new Uint8Array(restored.getFramebuffer().pixels),
      snapScrolled,
    );
    const badSnap = structuredClone(snapObj);
    badSnap.waitState.state.scrollOffset = -1;
    assert.equal(restored.importSnapshot(JSON.stringify(badSnap)).ok, false);

    textOnly.sendKey(TI89_KEYS.UP);
    assert.deepEqual(new Uint8Array(textOnly.getFramebuffer().pixels), snapTop);
    textOnly.sendKey(TI89_KEYS.UP);
    assert.deepEqual(new Uint8Array(textOnly.getFramebuffer().pixels), snapTop);
    textOnly.sendKey(TI89_KEYS.ENTER);
    assert.equal(textOnly.step(100).state, "halted");

    const mixed = runDialog(
      'main()\n:Prgm\n:Dialog\n:Title "Bet"\n:Text "L1"\n:Text "L2"\n:Text "L3"\n:Text "L4"\n:Request "Amt",bet\n:EndDlog\n:EndPrgm',
    );
    const snapInit = new Uint8Array(mixed.getFramebuffer().pixels);
    mixed.sendKey(TI89_KEYS.UP);
    const snapUp = new Uint8Array(mixed.getFramebuffer().pixels);
    assert.notDeepEqual(snapUp, snapInit);
    mixed.sendKey(TI89_KEYS.UP);
    assert.deepEqual(new Uint8Array(mixed.getFramebuffer().pixels), snapInit);
    mixed.sendKey(TI89_KEYS.UP);
    mixed.sendKey(53);
    assert.equal(
      /** @type {Record<string, any>} */ (mixed.exportSnapshot()).waitState
        .state.scrollOffset,
      undefined,
    );
    // Verify scrollOffset also clears on NEGATE, BACKSPACE, and CLEAR
    for (const key of [
      TI89_KEYS.NEGATE,
      TI89_KEYS.BACKSPACE,
      TI89_KEYS.CLEAR,
    ]) {
      mixed.sendKey(TI89_KEYS.UP);
      mixed.sendKey(key);
      assert.equal(
        /** @type {Record<string, any>} */ (mixed.exportSnapshot()).waitState
          .state.scrollOffset,
        undefined,
      );
    }
    mixed.sendKey(TI89_KEYS.ENTER);
    assert.equal(mixed.step(100).state, "halted");

    // Verify scrollOffset clears on DropDown LEFT/RIGHT in a mixed dialog
    const mixedDd = runDialog(
      'main()\n:Prgm\n:Dialog\n:Title "Mode"\n:Text "L1"\n:Text "L2"\n:Text "L3"\n:Text "L4"\n:DropDown "M",{"A","B"},m\n:EndDlog\n:EndPrgm',
    );
    mixedDd.sendKey(TI89_KEYS.UP);
    mixedDd.sendKey(TI89_KEYS.LEFT);
    assert.equal(
      /** @type {Record<string, any>} */ (mixedDd.exportSnapshot()).waitState
        .state.scrollOffset,
      undefined,
    );
    mixedDd.sendKey(TI89_KEYS.UP);
    mixedDd.sendKey(TI89_KEYS.RIGHT);
    assert.equal(
      /** @type {Record<string, any>} */ (mixedDd.exportSnapshot()).waitState
        .state.scrollOffset,
      undefined,
    );
    mixedDd.sendKey(TI89_KEYS.ESC);
    mixedDd.sendKey(TI89_KEYS.ENTER);
    assert.equal(mixedDd.step(100).state, "halted");

    // Trailing Text rows below the last interactive item are reachable via DOWN
    const trailing = runDialog(
      'main()\n:Prgm\n:Dialog\n:Title "Tail"\n:Request "Name",n\n:Text "T1"\n:Text "T2"\n:Text "T3"\n:Text "T4"\n:EndDlog\n:EndPrgm',
    );
    const snapTailTop = new Uint8Array(trailing.getFramebuffer().pixels);
    trailing.sendKey(TI89_KEYS.DOWN);
    const snapTailDown = new Uint8Array(trailing.getFramebuffer().pixels);
    assert.notDeepEqual(snapTailDown, snapTailTop);
    assert.equal(
      /** @type {Record<string, any>} */ (trailing.exportSnapshot()).waitState
        .state.scrollOffset,
      1,
    );
    // Another DOWN at maxScroll wraps back to Request (clears scrollOffset)
    trailing.sendKey(TI89_KEYS.DOWN);
    assert.deepEqual(
      new Uint8Array(trailing.getFramebuffer().pixels),
      snapTailTop,
    );
    trailing.sendKey(TI89_KEYS.ENTER);
    assert.equal(trailing.step(100).state, "halted");

    // Scrollable dialog re-wraps Text and formats Request/DropDown to narrower textW (137 px)
    const scrollSpec = {
      title: "WIDE",
      items: [
        { type: "text", text: "A".repeat(35) }, // 140 px -> wraps at 137 px
        { type: "text", text: "L2" },
        { type: "text", text: "L3" },
        { type: "text", text: "L4" },
        { type: "request", prompt: "P".repeat(20), variable: "r" },
        {
          type: "dropdown",
          prompt: "D".repeat(30),
          choices: ["YES", "NO"],
          variable: "d",
        },
      ],
    };
    const scrollLayout = computeDialogLayout(
      /** @type {import("../src/display/overlays.js").DialogSpec} */ (
        scrollSpec
      ),
      0,
    );
    assert.equal(scrollLayout.textW, 137);
    assert.equal(scrollLayout.rows.filter((r) => r.itemIndex === 0).length, 2);
    const fbScroll = createFramebuffer();
    fbScroll.renderDialog(
      /** @type {import("../src/display/overlays.js").DialogSpec} */ (
        scrollSpec
      ),
      {
        focusIndex: 4,
        values: new Map([
          ["r", "1234567890"],
          ["d", 1],
        ]),
      },
    );
    assert.ok(countLit(fbScroll.compose(), 16, 92, 5, 155) > 0);
    // Request with 1-3 px left after prompt falls back to full suffix so cursor/value stay visible
    /** @type {import("../src/display/overlays.js").DialogSpec} */
    const tightReq = {
      items: [{ type: "request", prompt: "A".repeat(34), variable: "r" }],
    };
    fbScroll.renderDialog(tightReq, {
      focusIndex: 0,
      values: new Map([["r", "1"]]),
    });
    const tightSnap1 = new Uint8Array(fbScroll.compose());
    fbScroll.renderDialog(tightReq, {
      focusIndex: 0,
      values: new Map([["r", "2"]]),
    });
    assert.notDeepEqual(new Uint8Array(fbScroll.compose()), tightSnap1);
  });
});
