import assert from "node:assert/strict";
import test from "node:test";
import {
  createFramebuffer,
  GRAPH_HEIGHT,
  LCD_WIDTH,
  TOOLBAR_HEIGHT,
} from "../src/display/framebuffer.js";
import { createBasicBackend } from "../src/index.js";

/**
 * Build a minimal archive wrapping one or more decoded entries.
 *
 * @param {import("../src/files/index.js").DecodedEntry[]} entries
 * @param {string} [defaultFolder]
 * @returns {import("../src/files/index.js").UnpackArchiveResult}
 */
function makeArchive(entries, defaultFolder = "main") {
  return {
    ok: true,
    magic: "**TI89**",
    defaultFolder,
    comment: "",
    entries,
  };
}

/**
 * Create a program entry for VM execution tests.
 *
 * @param {string} name
 * @param {string} source
 * @param {string} [folder]
 * @returns {import("../src/files/index.js").DecodedEntry}
 */
function prgm(name, source, folder = "main") {
  return {
    folder,
    name,
    typeId: 0x12,
    attributes: 0,
    kind: "prgm",
    source,
    unknownTags: [],
  };
}

/**
 * Run a TI-89 BASIC snippet inside a fresh backend.
 *
 * @param {string} body
 * @param {import("../src/files/index.js").DecodedEntry[]} [extraEntries]
 */
function runSnippet(body, extraEntries = []) {
  const backend = createBasicBackend();
  const entry = prgm("main", `main()\n:Prgm\n${body}\n:EndPrgm`);
  const loaded = backend.load(makeArchive([entry, ...extraEntries]), entry);
  if (!loaded.ok) return { loaded, status: null, backend };
  return { loaded, status: backend.step(500), backend };
}

/**
 * Read a single pixel from the composed framebuffer's graph band (`0..76`).
 *
 * @param {{ pixels: Uint8Array }} fb
 * @param {number} row
 * @param {number} col
 * @returns {number}
 */
function graphPixel(fb, row, col) {
  return fb.pixels[(TOOLBAR_HEIGHT + row) * LCD_WIDTH + col];
}

/**
 * Send ASCII characters followed by optional Enter to the VM.
 *
 * @param {import("../src/backend.js").RuntimeBackend} backend
 * @param {string} text
 * @param {boolean} [enter]
 */
function typeText(backend, text, enter = true) {
  for (let i = 0; i < text.length; i += 1) {
    backend.sendKey(text.charCodeAt(i));
  }
  if (enter) backend.sendKey(13);
}

test("framebuffer pxlHorz and pxlVert support modes 1, 0, -1 and guard bounds/non-finite", () => {
  const fb = createFramebuffer();

  fb.pxlHorz(10);
  for (let c = 0; c < LCD_WIDTH; c += 1) {
    assert.equal(fb.pxlTest(10, c), true);
  }
  fb.pxlHorz(10, -1);
  assert.equal(fb.pxlTest(10, 0), false);
  assert.equal(fb.pxlTest(10, 159), false);
  fb.pxlHorz(10, 1);
  fb.pxlHorz(10, 0);
  assert.equal(fb.pxlTest(10, 80), false);

  // Out-of-bounds and non-finite rows are ignored
  fb.pxlHorz(-1);
  fb.pxlHorz(GRAPH_HEIGHT);
  fb.pxlHorz(Number.NaN);
  fb.pxlHorz(Number.POSITIVE_INFINITY);

  fb.pxlVert(25);
  for (let r = 0; r < GRAPH_HEIGHT; r += 1) {
    assert.equal(fb.pxlTest(r, 25), true);
  }
  fb.pxlVert(25, -1);
  assert.equal(fb.pxlTest(0, 25), false);
  assert.equal(fb.pxlTest(76, 25), false);
  fb.pxlVert(25, 1);
  fb.pxlVert(25, 0);
  assert.equal(fb.pxlTest(38, 25), false);

  // Out-of-bounds and non-finite cols are ignored
  fb.pxlVert(-1);
  fb.pxlVert(LCD_WIDTH);
  fb.pxlVert(Number.NaN);
  fb.pxlVert(Number.NEGATIVE_INFINITY);
});

test("framebuffer pxlCrcl draws midpoint circles with mode, XOR safety, and bounds", () => {
  const fb = createFramebuffer();

  // Radius 0 plots single center pixel
  fb.pxlCrcl(20, 30, 0);
  assert.equal(fb.pxlTest(20, 30), true);
  assert.equal(fb.pxlTest(20, 31), false);

  // Negative and non-finite inputs are safe no-ops
  fb.pxlCrcl(20, 30, -5);
  fb.pxlCrcl(Number.NaN, 30, 5);
  fb.pxlCrcl(20, Number.POSITIVE_INFINITY, 5);
  fb.pxlCrcl(20, 30, Number.NaN);

  // Standard circle (radius 10 at 38, 80)
  fb.clrDraw();
  fb.pxlCrcl(38, 80, 10, 1);
  assert.equal(fb.pxlTest(38, 90), true);
  assert.equal(fb.pxlTest(38, 70), true);
  assert.equal(fb.pxlTest(48, 80), true);
  assert.equal(fb.pxlTest(28, 80), true);
  assert.equal(fb.pxlTest(38, 80), false);

  // Mode -1 (XOR) toggles every point once, including cardinal & diagonal points
  fb.pxlCrcl(38, 80, 10, -1);
  assert.equal(fb.pxlTest(38, 90), false);
  assert.equal(fb.pxlTest(28, 80), false);

  // Mode 0 erases circle
  fb.pxlCrcl(38, 80, 5, 1);
  assert.equal(fb.pxlTest(38, 85), true);
  fb.pxlCrcl(38, 80, 5, 0);
  assert.equal(fb.pxlTest(38, 85), false);

  // Huge radius is clamped safely without hanging
  fb.pxlCrcl(38, 80, 1e9, 1);
});

test("VM PxlHorz, PxlVert, and PxlCrcl commands draw and validate arguments", () => {
  const r = runSnippet(
    [
      ":ClrDraw",
      ":PxlHorz 12",
      ":PxlVert 40",
      ":PxlCrcl 38, 80, 8",
      ":PxlHorz 12, -1",
      ":PxlVert 40, 0",
    ].join("\n"),
  );
  assert.equal(r.status?.state, "halted");
  const fb = r.backend.getFramebuffer();
  assert.equal(graphPixel(fb, 12, 5), 0);
  assert.equal(graphPixel(fb, 5, 40), 0);
  assert.equal(graphPixel(fb, 38, 88), 1);

  assert.equal(runSnippet(":PxlHorz").status?.state, "error");
  assert.equal(runSnippet(":PxlVert 1, 2, 3").status?.state, "error");
  assert.equal(runSnippet(":PxlCrcl 10, 20").status?.state, "error");
  assert.equal(runSnippet(':PxlHorz "bad"').status?.state, "error");
});

test("VM CyclePic cycles named PIC frames forward, backward, skips missing, and validates args", () => {
  /** @param {ReturnType<typeof runSnippet>} res */
  const drain = (res) => {
    let st = res.status;
    for (let i = 0; i < 20 && st?.state === "running"; i += 1) {
      st = res.backend.step(500);
    }
    return st;
  };
  const r = runSnippet(
    [
      ":ClrDraw",
      ":PxlOn 5, 5",
      ":StoPic frame1",
      ":ClrDraw",
      ":PxlOn 10, 10",
      ":StoPic frame3",
      ":ClrDraw",
      ':CyclePic "frame", 3',
      ":pxlTest(10, 10)→a",
      ":pxlTest(5, 5)→b",
      ':CyclePic "frame", 3, 0, 2, -1',
      ":pxlTest(5, 5)→c",
      ":pxlTest(10, 10)→d",
      ":Disp a, b, c, d",
    ].join("\n"),
  );
  assert.equal(drain(r)?.state, "halted");
  // After forward CyclePic, frame3 replaced screen; after reverse, frame1 replaced screen
  const check = runSnippet(
    [
      ":ClrDraw",
      ":PxlOn 5, 5",
      ":StoPic p1",
      ":ClrDraw",
      ":PxlOn 10, 10",
      ":StoPic p2",
      ':CyclePic "p", 2',
    ].join("\n"),
  );
  assert.equal(drain(check)?.state, "halted");
  const fb = check.backend.getFramebuffer();
  assert.equal(graphPixel(fb, 10, 10), 1);
  assert.equal(graphPixel(fb, 5, 5), 0);

  // Reverse direction ends on frame 1
  const rev = runSnippet(
    [
      ":ClrDraw",
      ":PxlOn 5, 5",
      ":StoPic p1",
      ":ClrDraw",
      ":PxlOn 10, 10",
      ":StoPic p2",
      ':CyclePic "p", 2, 0, 1, -1',
    ].join("\n"),
  );
  assert.equal(drain(rev)?.state, "halted");
  const revFb = rev.backend.getFramebuffer();
  assert.equal(graphPixel(revFb, 5, 5), 1);
  assert.equal(graphPixel(revFb, 10, 10), 0);

  // Error cases
  assert.equal(runSnippet(':CyclePic "p"').status?.state, "error");
  assert.equal(runSnippet(":CyclePic 123, 2").status?.state, "error");
  assert.equal(runSnippet(':CyclePic "p", 0').status?.state, "error");
  assert.equal(runSnippet(':CyclePic "p", "bad"').status?.state, "error");
});

test("VM Graph-window Line, Circle, PtOn, PtOff, PtChg, and PtText map xmin..ymax coordinates", () => {
  const r = runSnippet(
    [
      ":ClrDraw",
      ":PtOn -10, 10",
      ":PtOn 10, -10",
      ":PtChg 0, 0",
      ":PtOff -10, 10",
      ":Line -10, 0, 10, 0",
      ":Circle 0, 0, 5",
      ':PtText "HI", -5, 5',
    ].join("\n"),
  );
  assert.equal(r.status?.state, "halted");
  const fb = r.backend.getFramebuffer();
  // (-10, 10) was turned on then off; (10, -10) -> (row 76, col 159) is on
  assert.equal(graphPixel(fb, 0, 0), 0);
  assert.equal(graphPixel(fb, 76, 159), 1);
  // Horizontal line y=0 -> row 38
  assert.equal(graphPixel(fb, 38, 10), 1);
  // Circle radius 5 in [-10..10] -> ~40 px radius from col 80
  assert.equal(graphPixel(fb, 38, 120), 1);

  // Custom window variables xmin/xmax/ymin/ymax
  const custom = runSnippet(
    [
      ":0→xmin",
      ":100→xmax",
      ":0→ymin",
      ":100→ymax",
      ":ClrDraw",
      ":PtOn 0, 100",
      ":PtOn 100, 0",
    ].join("\n"),
  );
  assert.equal(custom.status?.state, "halted");
  const customFb = custom.backend.getFramebuffer();
  assert.equal(graphPixel(customFb, 0, 0), 1);
  assert.equal(graphPixel(customFb, 76, 159), 1);

  // Degenerate window (xmax = xmin) and non-finite coords safely no-op
  const degen = runSnippet(
    [
      ":5→xmin",
      ":5→xmax",
      ":ClrDraw",
      ":PtOn 5, 0",
      ":Line 0, 0, 5, 5",
      ":Circle 0, 0, 2",
      ':PtText "X", 0, 0',
    ].join("\n"),
  );
  assert.equal(degen.status?.state, "halted");
  const degenFb = degen.backend.getFramebuffer();
  assert.equal(graphPixel(degenFb, 38, 80), 0);

  // Arity and type errors
  assert.equal(runSnippet(":Line 0, 0, 1").status?.state, "error");
  assert.equal(runSnippet(":Circle 0, 0").status?.state, "error");
  assert.equal(runSnippet(":PtOn 0").status?.state, "error");
  assert.equal(runSnippet(':PtText "A", 0').status?.state, "error");
  assert.equal(runSnippet(":PtText 1/0, 0, 0").status?.state, "error");
  assert.equal(runSnippet(':PtText "A", "x", 0').status?.state, "error");
});

test("Input and InputStr use native in-LCD waiting_dialog with expression eval vs raw string", () => {
  // Input with prompt string evaluates expression
  const r1 = runSnippet(':Input "Val", x\n:If x=14 and ok=1\n:PxlOn 1, 1');
  assert.equal(r1.status?.state, "waiting_dialog");
  typeText(r1.backend, "2+3*4");
  assert.equal(r1.backend.step(200).state, "halted");
  assert.equal(graphPixel(r1.backend.getFramebuffer(), 1, 1), 1);

  // 1-arg Input with invalid expression falls back to raw string; empty falls back to ""
  const r2 = runSnippet(
    ':Input x\n:Input y\n:Input z\n:If x="+" and y="nope" and z=""\n:PxlOn 2, 2',
  );
  assert.equal(r2.status?.state, "waiting_dialog");
  typeText(r2.backend, "+");
  assert.equal(r2.backend.step(200).state, "waiting_dialog");
  typeText(r2.backend, "nope");
  assert.equal(r2.backend.step(200).state, "waiting_dialog");
  r2.backend.sendKey(13);
  assert.equal(r2.backend.step(200).state, "halted");
  assert.equal(graphPixel(r2.backend.getFramebuffer(), 2, 2), 1);

  // InputStr stores raw string without evaluating
  const r3 = runSnippet(
    ':InputStr "Expr", s\n:InputStr t\n:If s="2+3" and t="hi"\n:PxlOn 3, 3',
  );
  assert.equal(r3.status?.state, "waiting_dialog");
  typeText(r3.backend, "2+3");
  assert.equal(r3.backend.step(200).state, "waiting_dialog");
  typeText(r3.backend, "hi");
  assert.equal(r3.backend.step(200).state, "halted");
  assert.equal(graphPixel(r3.backend.getFramebuffer(), 3, 3), 1);

  // ESC cancels Input and sets ok = 0
  const r4 = runSnippet(":Input x\n:If ok=0\n:PxlOn 4, 4");
  assert.equal(r4.status?.state, "waiting_dialog");
  r4.backend.sendKey(264);
  assert.equal(r4.backend.step(200).state, "halted");
  assert.equal(graphPixel(r4.backend.getFramebuffer(), 4, 4), 1);

  // Arity and evaluation errors
  assert.equal(runSnippet(":Input").status?.state, "error");
  assert.equal(runSnippet(':Input "a", b, c').status?.state, "error");
  assert.equal(runSnippet(":Input 1/0, x").status?.state, "error");
  assert.equal(runSnippet(":InputStr 123").status?.state, "error");
});

test("Prompt creates a multi-field waiting_dialog and evaluates every variable", () => {
  const r = runSnippet(":Prompt a, b\n:If a=10 and b=25\n:PxlOn 6, 6");
  assert.equal(r.status?.state, "waiting_dialog");
  // Type "10" into a, DOWN (344) to b, type "20+5", ENTER (13)
  typeText(r.backend, "10", false);
  r.backend.sendKey(344);
  typeText(r.backend, "20+5", true);
  assert.equal(r.backend.step(200).state, "halted");
  assert.equal(graphPixel(r.backend.getFramebuffer(), 6, 6), 1);

  // Error paths
  assert.equal(runSnippet(":Prompt").status?.state, "error");
  assert.equal(runSnippet(":Prompt 123").status?.state, "error");
});

test("Custom...EndCustm parses and executes identically to Toolbar...EndTbar", () => {
  const r = runSnippet(
    [
      ":Custom",
      ':Title "Menu"',
      ':Item "Go", target',
      ":EndCustm",
      ":PxlOn 9, 9",
      ":Stop",
      ":Lbl target",
      ":PxlOn 7, 7",
    ].join("\n"),
  );
  assert.equal(r.status?.state, "waiting_toolbar");
  // F1 (268) opens Menu dropdown, ENTER (13) selects "Go" -> jumps to target
  r.backend.sendKey(268);
  r.backend.sendKey(13);
  assert.equal(r.backend.step(200).state, "halted");
  const fb = r.backend.getFramebuffer();
  assert.equal(graphPixel(fb, 7, 7), 1);
  assert.equal(graphPixel(fb, 9, 9), 0);

  // Unexpected EndCustm outside Custom fails to parse
  const bad = runSnippet(":EndCustm");
  assert.equal(bad.loaded.ok, false);
});
