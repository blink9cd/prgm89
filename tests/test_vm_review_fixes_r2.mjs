/**
 * Regression tests for Round 2 Pro Review VM and detokenizer findings:
 * - M1: `°` and `ʳ` postfix operators respect DEGREE vs RADIAN angle mode
 * - L2: `decodeFloat` sets `state.truncated = true` when truncated
 * - L3: `deserializeWaitState` validates dialog `values` against `spec.items`
 * - m2: `mod()` and `remain()` return `DOMAIN_ERROR` on non-finite/NaN outcomes
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  GRAPH_HEIGHT,
  LCD_WIDTH,
  createFramebuffer,
} from "../src/display/framebuffer.js";
import {
  detokenizeEStackExpr,
  detokenizeProgram,
  PRGM_TAG,
} from "../src/files/detokenize.js";
import { BLOCK_SUBTAG, TAG } from "../src/files/tokens.js";
import { parseExpression } from "../src/parser/index.js";
import { evalExpression } from "../src/vm/eval.js";
import { createBasicBackend } from "../src/vm/index.js";
import { createMemory } from "../src/vm/memory.js";
import {
  deserializeVmValue,
  deserializeWaitState,
  serializeVmValue,
} from "../src/vm/snapshot_codec.js";

/** @param {string} src @param {Map<string, string>} [modeSettings] */
function evalSrc(src, modeSettings) {
  const parsed = parseExpression(src);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) throw new Error("unreachable");
  return evalExpression(parsed.expr, {
    mem: createMemory(),
    fb: createFramebuffer(),
    locals: null,
    keyQueue: [],
    modeSettings,
  });
}

describe("Round 2 M1: ° and ʳ angle-mode conversion", () => {
  it("evaluates sin(90°), cos(πʳ), and tan(45°) accurately in DEGREE and RADIAN modes", () => {
    const degMode = new Map([["angle", "DEGREE"]]);
    const radMode = new Map([["angle", "RADIAN"]]);
    /** @type {const} */
    const cases = [
      ["sin(90°)", 1, degMode],
      ["cos(πʳ)", -1, degMode],
      ["tan(45°)", 1, degMode],
      ["sin(90°)", 1, radMode],
      ["cos(πʳ)", -1, radMode],
      ["tan(45°)", 1, radMode],
      ["sin(90°)", 1, undefined],
      ["cos(πʳ)", -1, undefined],
    ];
    for (const [expr, expected, mode] of cases) {
      const r = evalSrc(expr, mode);
      assert.equal(r.ok, true, expr);
      if (r.ok && r.value.kind === "num") {
        assert.ok(Math.abs(r.value.value - expected) < 1e-12, expr);
      }
    }
  });
});

describe("Round 2 L2: decodeFloat truncation tracking", () => {
  it("marks truncated=true on truncated TAG.FLOAT in detokenizeProgram and rejects in detokenizeEStackExpr", () => {
    const body = [0x40, 0x00, 0x23, 0xe5];
    const size = body.length + 1;
    const raw = Uint8Array.from([
      (size >> 8) & 0xff,
      size & 0xff,
      ...body,
      PRGM_TAG,
    ]);
    const prgm = detokenizeProgram(raw, "t");
    assert.equal(prgm.ok, true);
    if (prgm.ok) assert.equal(prgm.truncated, true);

    assert.equal(
      detokenizeEStackExpr(Uint8Array.from([0x00, 0x03, 0x40, 0x00, 0x23])).ok,
      false,
    );
  });
});

describe("Round 2 L3: dialog snapshot values validated against spec.items", () => {
  it("accepts valid request/dropdown values and rejects missing, wrong-type, or out-of-range values", () => {
    const spec = {
      items: [
        { type: "text", text: "Hello" },
        { type: "request", prompt: "Name", variable: "n" },
        {
          type: "dropdown",
          prompt: "Pick",
          choices: ["A", "B"],
          variable: "d",
        },
        { type: "dropdown", prompt: "Empty", choices: [], variable: "e" },
      ],
    };
    /** @param {Array<[string, unknown]>} values */
    const mk = (values) => ({
      kind: "dialog",
      spec,
      state: { focusIndex: 2, values },
    });

    assert.ok(
      deserializeWaitState(
        mk([
          ["n", "ok"],
          ["d", 1],
        ]),
      ),
    );

    const invalidCases = [
      mk([["d", 1]]), // missing request string
      mk([
        ["n", 42],
        ["d", 1],
      ]), // non-string request value
      mk([["n", "ok"]]), // missing dropdown value
      mk([
        ["n", "ok"],
        ["d", "1"],
      ]), // non-number dropdown value
      mk([
        ["n", "ok"],
        ["d", 1.5],
      ]), // non-integer dropdown value
      mk([
        ["n", "ok"],
        ["d", 0],
      ]), // below 1
      mk([
        ["n", "ok"],
        ["d", 3],
      ]), // above choices.length
    ];
    for (const c of invalidCases) {
      assert.equal(deserializeWaitState(c), undefined);
    }
  });
});

describe("Round 2 m2: mod() and remain() reject non-finite and overflow outcomes", () => {
  it("returns DOMAIN_ERROR instead of NaN or Infinity", () => {
    for (const expr of [
      "mod(∞, 5)",
      "mod(5, ∞)",
      "mod(1e308, 1e-308)",
      "mod(-1.7e308, 1.5e308)",
      "remain(∞, 5)",
      "remain(5, ∞)",
    ]) {
      const r = evalSrc(expr);
      assert.equal(r.ok, false, expr);
      if (!r.ok) assert.equal(r.error.code, "DOMAIN_ERROR", expr);
    }
  });
});

describe("Round 3 M1: detokenize tracks truncation in readNode and readVarArgs", () => {
  it("flags truncated binary add and unterminated list as truncated/invalid", () => {
    const truncAdd = Uint8Array.from([0x00, 0x04, 0x01, 0x01, 0x1f, 0x8b]);
    assert.equal(detokenizeEStackExpr(truncAdd).ok, false);

    const truncAddPrgm = detokenizeProgram(
      Uint8Array.from([0x00, 0x06, 0x01, 0x01, 0x1f, 0x8b, 0xe5, PRGM_TAG]),
      "a",
    );
    assert.equal(truncAddPrgm.ok, true);
    if (truncAddPrgm.ok) assert.equal(truncAddPrgm.truncated, true);

    const untermList = Uint8Array.from([0x00, 0x04, 0x01, 0x01, 0x1f, 0xd9]);
    assert.equal(detokenizeEStackExpr(untermList).ok, false);

    const untermListPrgm = detokenizeProgram(
      Uint8Array.from([0x00, 0x06, 0x01, 0x01, 0x1f, 0xd9, 0xe5, PRGM_TAG]),
      "l",
    );
    assert.equal(untermListPrgm.ok, true);
    if (untermListPrgm.ok) assert.equal(untermListPrgm.truncated, true);
  });
});

describe("Round 3 m1: dialog request value string length bounded", () => {
  it("rejects oversized dialog request string values", () => {
    const oversized = {
      kind: "dialog",
      spec: {
        items: [{ type: "request", prompt: "Name", variable: "n" }],
      },
      state: {
        focusIndex: 0,
        values: [["n", "x".repeat(65537)]],
      },
    };
    assert.equal(deserializeWaitState(oversized), undefined);
  });
});

/** @param {string} source */
function runProgram(source) {
  const vm = createBasicBackend();
  const entry = {
    folder: "main",
    name: "t",
    typeId: 0x12,
    attributes: 0,
    kind: /** @type {const} */ ("prgm"),
    source,
    unknownTags: [],
  };
  const loaded = vm.load(
    {
      ok: true,
      magic: "**TI89**",
      defaultFolder: "main",
      comment: "",
      entries: [entry],
    },
    entry,
  );
  assert.equal(loaded.ok, true);
  const status = vm.step(1000);
  return { vm, status };
}

describe("Round 4 M2: StoPic and capturePic bounds & finiteness", () => {
  it("returns DOMAIN_ERROR for out-of-range or non-finite StoPic dimensions", () => {
    const cases = [
      "StoPic p,0,0,100000,100000",
      "StoPic p,0,0,∞,10",
      "StoPic p,0,0,-1,10",
      "StoPic p,0,0,10,100000",
      "StoPic p,0,0,10,-1",
    ];
    for (const stmt of cases) {
      const { status } = runProgram(`t()\n:Prgm\n:${stmt}\n:EndPrgm`);
      assert.equal(status.state, "error", stmt);
      if (status.state === "error") {
        assert.equal(status.error.code, "DOMAIN_ERROR", stmt);
      }
    }
  });

  it("capturePic clamps oversized dimensions and defaults non-finite args safely", () => {
    const fb = createFramebuffer();
    const clamped = fb.capturePic(0, 0, 100000, 100000);
    assert.equal(clamped.height, GRAPH_HEIGHT);
    assert.equal(clamped.width, LCD_WIDTH);
    assert.equal(clamped.pixels.length, GRAPH_HEIGHT * LCD_WIDTH);

    const nonFinite = fb.capturePic(Number.NaN, Infinity, Infinity, Number.NaN);
    assert.equal(nonFinite.height, 0);
    assert.equal(nonFinite.width, 0);
    assert.equal(nonFinite.pixels.length, 0);
  });
});

describe("Round 4 L1: detokenize truncated skipJumpOffset and statement separator", () => {
  it("rejects truncated EndFor in detokenizeEStackExpr and flags truncated separator in detokenizeProgram", () => {
    assert.equal(
      detokenizeEStackExpr(Uint8Array.from([0x00, 0x02, 0x0e, 0xe4])).ok,
      false,
    );

    // Prgm block with a 1-byte truncated TAG.NEWLINE at BODY_START
    const prgmBytes = Uint8Array.from([
      0x00,
      0x05,
      TAG.NEWLINE,
      BLOCK_SUBTAG.PRGM,
      TAG.EXT_INSTR,
      TAG.END,
      PRGM_TAG,
    ]);
    const prgm = detokenizeProgram(prgmBytes, "sep");
    assert.equal(prgm.ok, true);
    if (prgm.ok) assert.equal(prgm.truncated, true);
  });
});

describe("Round 4 L4: SortA and SortD with duplicate infinities", () => {
  it("preserves strict weak ordering with duplicate ∞ and -∞", () => {
    const asc = runProgram(
      "t()\n:Prgm\n:{∞,2,∞,-∞,1,-∞}→l\n:SortA l\n:l[1]=-∞ and l[2]=-∞ and l[3]=1 and l[4]=2 and l[5]=∞ and l[6]=∞→ok\n:EndPrgm",
    );
    assert.equal(asc.status.state, "halted");
    const ascVars = asc.vm.getDebugState?.()?.vars ?? [];
    assert.equal(ascVars.find((v) => v.name === "ok")?.preview, "true");

    const desc = runProgram(
      "t()\n:Prgm\n:{∞,2,∞,-∞,1,-∞}→l\n:SortD l\n:l[1]=∞ and l[2]=∞ and l[3]=2 and l[4]=1 and l[5]=-∞ and l[6]=-∞→ok\n:EndPrgm",
    );
    assert.equal(desc.status.state, "halted");
    const descVars = desc.vm.getDebugState?.()?.vars ?? [];
    assert.equal(descVars.find((v) => v.name === "ok")?.preview, "true");
  });
});

/** @returns {Storage} */
function createMockStorage() {
  /** @type {Map<string, string>} */
  const data = new Map();
  return /** @type {Storage} */ ({
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, String(v));
    },
    removeItem: (k) => {
      data.delete(k);
    },
  });
}

describe("Round 5 VM review regressions", () => {
  it("M1: round-trips a 200x120 PIC through snapshot codec and rejects oversized PICs", () => {
    const pixels = new Uint8Array(200 * 120);
    pixels[0] = 1;
    pixels[pixels.length - 1] = 1;
    /** @type {import("../src/vm/memory.js").VmValue} */
    const pic = { kind: "pic", width: 200, height: 120, pixels };
    const encoded = serializeVmValue(pic);
    const decoded = deserializeVmValue(encoded);
    assert.ok(decoded && decoded.kind === "pic");
    assert.equal(decoded.width, 200);
    assert.equal(decoded.height, 120);
    assert.equal(decoded.pixels[0], 1);
    assert.equal(decoded.pixels[pixels.length - 1], 1);

    assert.equal(
      deserializeVmValue({ kind: "pic", width: 241, height: 1, pixels: [] }),
      null,
    );
    assert.equal(
      deserializeVmValue({ kind: "pic", width: 1, height: 129, pixels: [] }),
      null,
    );
  });

  it("M2: moveVar returns ARCHIVED_VAR on an unrestored persisted archived variable without creating dst", () => {
    const storage = createMockStorage();
    const mem1 = createMemory({ storage });
    assert.equal(mem1.setVar("a", { kind: "num", value: 7 }).ok, true);
    assert.equal(mem1.archiveVar("a").ok, true);
    assert.equal(mem1.persistFolder("main"), true);

    const mem2 = createMemory({ storage });
    const res = mem2.moveVar("a", "b");
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.code, "ARCHIVED_VAR");
    assert.equal(mem2.getVar("b"), undefined);
    assert.deepEqual(mem2.getVar("a"), { kind: "num", value: 7 });
  });

  it("L2: renameVar, newFold, and delFold auto-restore persisted folders", () => {
    const storage = createMockStorage();
    const mem1 = createMemory({ storage });
    assert.equal(mem1.setVar("oldv", { kind: "num", value: 42 }).ok, true);
    assert.equal(mem1.persistFolder("main"), true);
    assert.equal(mem1.newFold("save").ok, true);
    assert.equal(mem1.setVar("x", { kind: "num", value: 9 }).ok, true);
    assert.equal(mem1.persistFolder("save"), true);
    assert.equal(mem1.newFold("arch").ok, true);
    assert.equal(mem1.setVar("k", { kind: "num", value: 3 }).ok, true);
    assert.equal(mem1.archiveVar("k").ok, true);
    assert.equal(mem1.persistFolder("arch"), true);

    const mem2 = createMemory({ storage });
    const ren = mem2.renameVar("oldv", "newv");
    assert.equal(ren.ok, true);
    assert.deepEqual(mem2.getVar("newv"), { kind: "num", value: 42 });
    assert.equal(mem2.getVar("oldv"), undefined);

    const delNonEmpty = mem2.delFold("save");
    assert.equal(delNonEmpty.ok, false);
    if (!delNonEmpty.ok) assert.equal(delNonEmpty.error.code, "DOMAIN_ERROR");

    const delArch = mem2.delFold("arch");
    assert.equal(delArch.ok, false);
    if (!delArch.ok) assert.equal(delArch.error.code, "ARCHIVED_VAR");

    const mem3 = createMemory({ storage });
    assert.equal(mem3.newFold("save").ok, true);
    assert.deepEqual(mem3.getVar("x"), { kind: "num", value: 9 });
  });

  it("L3: fPart and trig built-ins return DOMAIN_ERROR instead of NaN on infinities", () => {
    const degMode = new Map([["angle", "DEGREE"]]);
    for (const [expr, mode] of [
      ["fPart(∞)", undefined],
      ["fPart(-∞)", undefined],
      ["sin(∞)", undefined],
      ["cos(-∞)", undefined],
      ["tan(∞)", undefined],
      ["sin(∞)", degMode],
    ]) {
      const r = evalSrc(
        /** @type {string} */ (expr),
        /** @type {Map<string, string> | undefined} */ (mode),
      );
      assert.equal(r.ok, false, String(expr));
      if (!r.ok) assert.equal(r.error.code, "DOMAIN_ERROR", String(expr));
    }
  });
});
