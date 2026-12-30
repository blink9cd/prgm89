/**
 * Unit tests for the TI-89 BASIC `flib` ASM helper shim and registry integration.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { createFramebuffer } from "../src/display/framebuffer.js";
import { createBasicBackend } from "../src/index.js";
import { flibShim } from "../src/vm/flib_shim.js";
import { createMemory } from "../src/vm/memory.js";
import { createShimRegistry } from "../src/vm/shims.js";

/**
 * Create a minimal `EvalContext` for direct `flibShim` unit testing.
 *
 * @param {{ rng?: () => number, keyQueue?: number[] }} [opts]
 * @returns {import("../src/vm/eval.js").EvalContext}
 */
function makeCtx(opts = {}) {
  const mem = createMemory();
  const fb = createFramebuffer();
  return {
    mem,
    fb,
    locals: null,
    keyQueue: opts.keyQueue ?? [],
    rng: opts.rng,
    okFlag: 1,
    errornum: 0,
    emptyKeyReads: 0,
    graphSettings: new Map(),
    modeSettings: new Map(),
  };
}

/** @param {string} value @returns {import("../src/vm/memory.js").VmValue} */
const str = (value) => ({ kind: "str", value });

/** @param {number} value @returns {import("../src/vm/memory.js").VmValue} */
const num = (value) => ({ kind: "num", value });

test("createShimRegistry pre-registers flib alongside zrand", () => {
  const registry = createShimRegistry();
  assert.equal(registry.has("zrand"), true);
  assert.equal(registry.has("flib"), true);
  assert.equal(registry.has("FLIB"), true);
  assert.equal(typeof registry.get("flib"), "function");
});

test("flib clrscr, zap_screen, pixel_on, pixel_off, pixel_chg, pixel_test", () => {
  const ctx = makeCtx();

  assert.equal(flibShim([str("pixel_on:5,10")], ctx).ok, true);
  assert.equal(ctx.fb.pxlTest(5, 10), true);

  assert.equal(flibShim([str("pixel_test:5,10")], ctx).ok, true);
  assert.deepEqual(ctx.mem.getVar("flib_res"), num(1));

  assert.equal(flibShim([str("pixel_chg:5,10")], ctx).ok, true);
  assert.equal(ctx.fb.pxlTest(5, 10), false);

  assert.equal(flibShim([str("pixel_test:5,10,hit")], ctx).ok, true);
  assert.deepEqual(ctx.mem.getVar("hit"), num(0));

  assert.equal(flibShim([str("pixel_on:2,3;pixel_off:2,3;")], ctx).ok, true);
  assert.equal(ctx.fb.pxlTest(2, 3), false);

  assert.equal(flibShim([str("pixel_on:1,1")], ctx).ok, true);
  assert.equal(flibShim([str("CLRSCR")], ctx).ok, true);
  assert.equal(ctx.fb.pxlTest(1, 1), false);

  assert.equal(flibShim([str("pixel_on:4,4")], ctx).ok, true);
  assert.equal(flibShim([str("zap_screen")], ctx).ok, true);
  assert.equal(ctx.fb.pxlTest(4, 4), false);
});

test("flib line, box, and invert_rect draw and invert correctly", () => {
  const ctx = makeCtx();

  // Line with default mode and explicit off mode.
  assert.equal(flibShim([str("line:0,0,0,5")], ctx).ok, true);
  for (let c = 0; c <= 5; c += 1) {
    assert.equal(ctx.fb.pxlTest(0, c), true);
  }
  assert.equal(flibShim([str("line:0,0,0,5,0")], ctx).ok, true);
  assert.equal(ctx.fb.pxlTest(0, 3), false);

  // Box with reversed coordinates and XOR mode (-1) must not double-invert corners.
  assert.equal(flibShim([str("box:14,24,10,20,-1")], ctx).ok, true);
  assert.equal(ctx.fb.pxlTest(10, 20), true);
  assert.equal(ctx.fb.pxlTest(10, 24), true);
  assert.equal(ctx.fb.pxlTest(14, 20), true);
  assert.equal(ctx.fb.pxlTest(14, 24), true);
  assert.equal(ctx.fb.pxlTest(12, 20), true);
  assert.equal(ctx.fb.pxlTest(12, 24), true);
  assert.equal(ctx.fb.pxlTest(12, 22), false);

  // Degenerate 1-row and 1-column boxes.
  assert.equal(flibShim([str("box:20,5,20,8")], ctx).ok, true);
  assert.equal(ctx.fb.pxlTest(20, 6), true);
  assert.equal(flibShim([str("box:25,30,28,30")], ctx).ok, true);
  assert.equal(ctx.fb.pxlTest(26, 30), true);
  assert.equal(flibShim([str("box:30,30,31,32")], ctx).ok, true);
  assert.equal(ctx.fb.pxlTest(31, 31), true);

  // invert_rect clamps to 0..76 x 0..159 and handles reversed and out-of-bounds rects.
  assert.equal(flibShim([str("clrscr;invert_rect:2,2,-5,-5")], ctx).ok, true);
  assert.equal(ctx.fb.pxlTest(0, 0), true);
  assert.equal(ctx.fb.pxlTest(2, 2), true);
  assert.equal(ctx.fb.pxlTest(3, 3), false);

  // Inverting again turns it back off.
  assert.equal(flibShim([str("invert_rect:0,0,2,2")], ctx).ok, true);
  assert.equal(ctx.fb.pxlTest(0, 0), false);

  // Completely out-of-bounds invert_rect is a clean no-op.
  assert.equal(flibShim([str("invert_rect:90,170,100,180")], ctx).ok, true);
  assert.equal(ctx.fb.pxlTest(76, 159), false);
});

test("flib show_pic blits sprites with default and explicit position/mode", () => {
  const ctx = makeCtx();
  ctx.mem.setVar("spr", {
    kind: "pic",
    width: 2,
    height: 2,
    pixels: new Uint8Array([1, 0, 0, 1]),
  });

  // 1-arg default (row=0, col=0, mode="replace").
  ctx.fb.pxlOn(0, 1);
  assert.equal(flibShim([str("show_pic:spr")], ctx).ok, true);
  assert.equal(ctx.fb.pxlTest(0, 0), true);
  assert.equal(ctx.fb.pxlTest(0, 1), false);
  assert.equal(ctx.fb.pxlTest(1, 1), true);

  // 3-arg (row=10, col=10, mode="replace").
  assert.equal(flibShim([str("show_pic:spr,10,10")], ctx).ok, true);
  assert.equal(ctx.fb.pxlTest(10, 10), true);
  assert.equal(ctx.fb.pxlTest(11, 11), true);

  // 4-arg with explicit XOR mode erases the sprite (also exercise non-null locals).
  ctx.locals = new Map();
  assert.equal(flibShim([str("show_pic:spr,10,10,XOR")], ctx).ok, true);
  assert.equal(ctx.fb.pxlTest(10, 10), false);
  assert.equal(ctx.fb.pxlTest(11, 11), false);

  // OR and AND modes.
  assert.equal(flibShim([str("show_pic:spr,10,10,or")], ctx).ok, true);
  assert.equal(ctx.fb.pxlTest(10, 10), true);
  assert.equal(flibShim([str("show_pic:spr,10,10,and")], ctx).ok, true);
  assert.equal(ctx.fb.pxlTest(10, 10), true);
});

test("flib get_key and random update variables and key queue cleanly", () => {
  const ctx = makeCtx({ keyQueue: [13, 264], rng: () => 0.5 });

  assert.equal(flibShim([str("get_key")], ctx).ok, true);
  assert.deepEqual(ctx.mem.getVar("flib_key"), num(13));
  assert.equal(ctx.emptyKeyReads, 0);

  assert.equal(flibShim([str("get_key:k")], ctx).ok, true);
  assert.deepEqual(ctx.mem.getVar("k"), num(264));

  // Empty queue stores 0 and increments emptyKeyReads for idle yielding.
  assert.equal(flibShim([str("get_key:k")], ctx).ok, true);
  assert.deepEqual(ctx.mem.getVar("k"), num(0));
  assert.equal(ctx.emptyKeyReads, 1);

  // random with deterministic rng (0.5 * 10 -> floor 5 + 1 = 6).
  assert.equal(flibShim([str("random:10")], ctx).ok, true);
  assert.deepEqual(ctx.mem.getVar("flib_rnd"), num(6));

  assert.equal(flibShim([str("random:6,roll")], ctx).ok, true);
  assert.deepEqual(ctx.mem.getVar("roll"), num(4));

  // random falls back to Math.random when ctx.rng is omitted; get_key handles undefined emptyKeyReads.
  const noRngCtx = makeCtx();
  delete noRngCtx.emptyKeyReads;
  assert.equal(flibShim([str("get_key")], noRngCtx).ok, true);
  assert.equal(noRngCtx.emptyKeyReads, 1);
  assert.equal(flibShim([str("random:100,r")], noRngCtx).ok, true);
  const val = noRngCtx.mem.getVar("r");
  assert.ok(val && val.kind === "num" && val.value >= 1 && val.value <= 100);
});

test("flib returns structured SHIM_ERROR on invalid inputs without throwing", () => {
  const ctx = makeCtx();
  ctx.mem.setVar("notpic", num(7));

  /** @param {import("../src/vm/memory.js").VmValue[]} args */
  const expectErr = (args) => {
    const res = flibShim(args, ctx);
    assert.equal(res.ok, false);
    assert.equal(res.error.code, "SHIM_ERROR");
  };

  expectErr([]);
  expectErr([str("clrscr"), str("extra")]);
  expectErr([num(42)]);
  expectErr([str("")]);
  expectErr([str("  ;  ")]);
  expectErr([str("unknown_cmd")]);
  expectErr([str("clrscr:1")]);
  expectErr([str("pixel_on:1")]);
  expectErr([str("pixel_on:1,abc")]);
  expectErr([str("pixel_on:,2")]);
  expectErr([str("pixel_test:1")]);
  expectErr([str("pixel_test:bad,2")]);
  expectErr([str("pixel_test:1,2,3,4")]);
  expectErr([str("pixel_test:1,2,")]);
  expectErr([str("line:1,2,3")]);
  expectErr([str("box:1,2,3")]);
  expectErr([str("invert_rect:1,2,3")]);
  expectErr([str("show_pic")]);
  expectErr([str("show_pic:")]);
  expectErr([str("show_pic:missing")]);
  expectErr([str("show_pic:notpic")]);
  expectErr([str("show_pic:notpic,1")]);
  expectErr([str("show_pic:notpic,1,2,3,4")]);
  ctx.mem.setVar("spr", {
    kind: "pic",
    width: 1,
    height: 1,
    pixels: new Uint8Array([1]),
  });
  expectErr([str("show_pic:spr,bad,0")]);
  expectErr([str("show_pic:spr,0,0,bogus")]);
  expectErr([str("get_key:a,b")]);
  expectErr([str("get_key:")]);
  expectErr([str("random")]);
  expectErr([str("random:0")]);
  expectErr([str("random:2.5")]);
  expectErr([str("random:10,")]);
  expectErr([str("random:10,a,b")]);
});

test("flib works in BasicBackend both directly and with an archive ASM entry", () => {
  /** @type {import("../src/files/index.js").DecodedEntry} */
  const mainPrgm = {
    folder: "main",
    name: "demo",
    typeId: 0x12,
    attributes: 0,
    kind: "prgm",
    source: [
      "demo()",
      ":Prgm",
      ':flib("clrscr;pixel_on:3,4;pixel_test:3,4,res;random:6,roll")',
      ":If res≠1 or roll<1 or roll>6 Then",
      ":1/0",
      ":EndIf",
      ":EndPrgm",
    ].join("\n"),
    unknownTags: [],
  };

  // Direct call without any flib ASM entry in the archive.
  const backendDirect = createBasicBackend({ rng: () => 0.25 });
  assert.equal(
    backendDirect.load(
      {
        ok: true,
        magic: "**TI89**",
        defaultFolder: "main",
        comment: "",
        entries: [mainPrgm],
      },
      mainPrgm,
    ).ok,
    true,
  );
  assert.equal(backendDirect.step(200).state, "halted");

  // With flib listed as an ASM entry in the archive.
  /** @type {import("../src/files/index.js").DecodedEntry} */
  const flibAsm = {
    folder: "main",
    name: "flib",
    typeId: 0x21,
    attributes: 0,
    kind: "asm",
    size: 4,
    data: new Uint8Array([0x4e, 0x75, 0x00, 0xf3]),
  };
  const backendAsm = createBasicBackend({ rng: () => 0.25 });
  assert.equal(backendAsm.canRun(flibAsm), true);
  assert.equal(
    backendAsm.load(
      {
        ok: true,
        magic: "**TI89**",
        defaultFolder: "main",
        comment: "",
        entries: [mainPrgm, flibAsm],
      },
      mainPrgm,
    ).ok,
    true,
  );
  assert.equal(backendAsm.step(200).state, "halted");
});
