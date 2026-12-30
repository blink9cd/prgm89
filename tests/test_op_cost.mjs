/**
 * Unit tests for authentic 12 MHz TI-89 VM op-cost weights, weighted
 * `BasicBackend.step(budget)` pacing, and Authentic/Turbo frame budgets.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LCD_WIDTH, TOOLBAR_HEIGHT } from "../src/display/framebuffer.js";
import {
  AUTHENTIC_OPS_PER_SEC,
  FAST_OPS_PER_SEC,
  TURBO_BUDGET,
} from "../src/player/loader.js";
import { createBasicBackend } from "../src/vm/index.js";
import {
  BLIT_OP_COST,
  DRAW_OP_COST,
  SIMPLE_OP_COST,
  getOpCost,
} from "../src/vm/op_cost.js";

/**
 * Create a minimal unpacked archive for a single TI-89 BASIC program.
 *
 * @param {string} source - TI-89 BASIC source code.
 */
function makeProgramArchive(source) {
  /** @type {import("../src/files/index.js").DecodedEntry} */
  const entry = {
    kind: "prgm",
    folder: "main",
    name: "timing",
    source,
    rawData: new Uint8Array(),
  };
  return {
    archive: {
      ok: /** @type {const} */ (true),
      defaultFolder: "main",
      entries: [entry],
    },
    entry,
  };
}

describe("authentic TI-89 op-cost weights and timing budgets", () => {
  it("classifies simple, drawing, and full-screen blit VM ops", () => {
    assert.equal(SIMPLE_OP_COST, 1);
    assert.equal(DRAW_OP_COST, 5);
    assert.equal(BLIT_OP_COST, 14);

    assert.equal(getOpCost({ op: "jump", target: 0, line: 1 }), SIMPLE_OP_COST);
    assert.equal(
      getOpCost({ op: "local", names: ["a"], line: 1 }),
      SIMPLE_OP_COST,
    );
    assert.equal(
      getOpCost({ op: "command", name: "SetMode", args: [], line: 1 }),
      SIMPLE_OP_COST,
    );

    for (const name of [
      "PxlOn",
      "PxlOff",
      "PxlChg",
      "PxlLine",
      "PxlHorz",
      "PxlVert",
      "PxlCrcl",
      "PxlText",
      "PtOn",
      "PtOff",
      "PtChg",
      "PtText",
      "Line",
      "Circle",
      "Disp",
      "Output",
    ]) {
      assert.equal(
        getOpCost({ op: "command", name, args: [], line: 1 }),
        DRAW_OP_COST,
        `expected DRAW_OP_COST for ${name}`,
      );
    }

    for (const name of [
      "RclPic",
      "RplcPic",
      "XorPic",
      "AndPic",
      "StoPic",
      "ClrDraw",
      "ClrGraph",
      "ClrIO",
      "CyclePic",
    ]) {
      assert.equal(
        getOpCost({ op: "command", name, args: [], line: 1 }),
        BLIT_OP_COST,
        `expected BLIT_OP_COST for ${name}`,
      );
    }
  });

  it("paces step(budget) by weighted cost while always advancing at least 1 op", () => {
    const src = [
      ":timing()",
      ":Prgm",
      ":ClrDraw",
      ":PxlOn 10,10",
      ":PxlOn 10,12",
      ":PxlOn 10,14",
      ":EndPrgm",
    ].join("\n");
    const { archive, entry } = makeProgramArchive(src);
    const vm = createBasicBackend();
    assert.equal(vm.load(archive, entry).ok, true);

    const row = (TOOLBAR_HEIGHT + 10) * LCD_WIDTH;

    // Budget 1 still executes the cost-14 ClrDraw op without stalling
    assert.equal(vm.step(1).state, "running");
    assert.equal(vm.getFramebuffer().pixels[row + 10], 0);

    // Budget 10 executes two cost-5 PxlOn ops (10,10 and 10,12) and stops before 10,14
    assert.equal(vm.step(10).state, "running");
    const fb1 = vm.getFramebuffer();
    assert.equal(fb1.pixels[row + 10], 1);
    assert.equal(fb1.pixels[row + 12], 1);
    assert.equal(fb1.pixels[row + 14], 0);

    // Next budget 10 executes the third PxlOn and halts at EndPrgm
    assert.equal(vm.step(10).state, "halted");
    assert.equal(vm.getFramebuffer().pixels[row + 14], 1);
  });

  it("exports Authentic 140 ops/s, Fast 480 ops/s, and Turbo budget 800", () => {
    assert.equal(AUTHENTIC_OPS_PER_SEC, 140);
    assert.equal(FAST_OPS_PER_SEC, 480);
    assert.equal(TURBO_BUDGET, 800);
  });
});
