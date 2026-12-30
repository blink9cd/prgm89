/**
 * Regression tests for engine review findings (M2, M3, M7, L3, L4, L5, L6, L7,
 * L8, L9, N2).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createFramebuffer } from "../src/display/framebuffer.js";
import {
  detokenizeEStackExpr,
  detokenizeProgram,
  PRGM_TAG,
} from "../src/files/detokenize.js";
import { parseExpression } from "../src/parser/index.js";
import { MAX_LIST_LEN, MAX_MAT_DIM } from "../src/vm/builtins_extra.js";
import { evalExpression } from "../src/vm/eval.js";
import { createMemory } from "../src/vm/memory.js";
import {
  deserializeValue,
  readPersistedVars,
} from "../src/vm/memory_persist.js";
import { MAX_KEY_QUEUE } from "../src/vm/snapshot.js";
import {
  decodeNum,
  deserializeWaitState,
  encodeNum,
} from "../src/vm/snapshot_codec.js";
import { resolveToolbarSelection } from "../src/vm/ui.js";
import { handleWaitKey } from "../src/vm/ui_input.js";
import { createBasicBackend } from "../src/vm/vm.js";

/** @param {string} source */
function makePrgm(source) {
  /** @type {import("../src/files/index.js").DecodedEntry} */
  const entry = { kind: "prgm", name: "main", folder: "main", source };
  /** @type {import("../src/files/index.js").UnpackArchiveResult} */
  const archive = { ok: true, defaultFolder: "main", entries: [entry] };
  return { archive, entry };
}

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

describe("M2: waiting_popup waitToStatus includes selectedIndex", () => {
  it("reports updated selectedIndex after scrolling PopUp with DOWN/UP", () => {
    const vm = createBasicBackend();
    const { archive, entry } = makePrgm(
      ':main()\n:Prgm\n:PopUp {"A","B","C"},x\n:EndPrgm',
    );
    assert.equal(vm.load(archive, entry).ok, true);
    let st = vm.step(100);
    assert.equal(st.state, "waiting_popup");
    assert.equal(st.spec.selectedIndex, 0);

    vm.sendKey(344); // DOWN
    st = vm.step(10);
    assert.equal(st.state, "waiting_popup");
    assert.equal(st.spec.selectedIndex, 1);

    vm.sendKey(344); // DOWN
    st = vm.step(10);
    assert.equal(st.state, "waiting_popup");
    assert.equal(st.spec.selectedIndex, 2);
  });
});

describe("M3: degree °, radian ʳ, transpose ᵀ, and implication ⇒ operators", () => {
  it("evaluates °, ʳ, ᵀ, and ⇒ with TI-89 precedence and error guards", () => {
    const deg = evalSrc("180°");
    assert.equal(deg.ok, true);
    if (deg.ok && deg.value.kind === "num") {
      assert.ok(Math.abs(deg.value.value - Math.PI) < 1e-12);
    }

    const rad = evalSrc("2ʳ");
    assert.equal(rad.ok, true);
    if (rad.ok && rad.value.kind === "num") {
      assert.equal(rad.value.value, 2);
    }

    const tr = evalSrc("[1,2,3;4,5,6]ᵀ");
    assert.equal(tr.ok, true);
    if (tr.ok) {
      assert.deepEqual(tr.value, {
        kind: "mat",
        rows: 3,
        cols: 2,
        data: [1, 4, 2, 5, 3, 6],
      });
    }

    const badTr = evalSrc("5ᵀ");
    assert.equal(badTr.ok, false);
    if (!badTr.ok) assert.equal(badTr.error.code, "TYPE_ERROR");

    const badDeg = evalSrc('"a"°');
    assert.equal(badDeg.ok, false);
    if (!badDeg.ok) assert.equal(badDeg.error.code, "TYPE_ERROR");

    /** @type {const} */
    const impCases = [
      ["false ⇒ false", true],
      ["false ⇒ 1/0", true],
      ["true ⇒ false", false],
      ["true ⇒ true", true],
      ["false or true ⇒ false", false],
    ];
    for (const [expr, expected] of impCases) {
      assert.deepEqual(evalSrc(expr), {
        ok: true,
        value: { kind: "bool", value: expected },
      });
    }
  });
});

describe("M7: SortA/SortD atomicity on length mismatch or archived list", () => {
  it("leaves earlier lists unmodified when a later list mismatches length", () => {
    const vm = createBasicBackend();
    const { archive, entry } = makePrgm(
      ":main()\n:Prgm\n:{3,1,2}→a\n:{10,20}→b\n:Try\n:SortA a,b\n:Else\n:ClrErr\n:EndTry\n:EndPrgm",
    );
    assert.equal(vm.load(archive, entry).ok, true);
    assert.equal(vm.step(200).state, "halted");
    const dbg = vm.getDebugState();
    const aVar = dbg.vars.find((v) => v.name === "a");
    assert.equal(aVar?.preview, "{3,1,2}");
  });

  it("leaves earlier lists unmodified when a later list is archived", () => {
    const vm = createBasicBackend();
    const { archive, entry } = makePrgm(
      ":main()\n:Prgm\n:{3,1,2}→a\n:{30,10,20}→b\n:Archive b\n:Try\n:SortD a,b\n:Else\n:ClrErr\n:EndTry\n:EndPrgm",
    );
    assert.equal(vm.load(archive, entry).ok, true);
    assert.equal(vm.step(200).state, "halted");
    const dbg = vm.getDebugState();
    const aVar = dbg.vars.find((v) => v.name === "a");
    assert.equal(aVar?.preview, "{3,1,2}");
  });
});

describe("L3: keyQueue cap at MAX_KEY_QUEUE round-trips through snapshots", () => {
  it("caps sendKey queue at MAX_KEY_QUEUE and round-trips cleanly", () => {
    const vm = createBasicBackend();
    const { archive, entry } = makePrgm(":main()\n:Prgm\n:1→x\n:EndPrgm");
    assert.equal(vm.load(archive, entry).ok, true);
    for (let i = 1; i <= MAX_KEY_QUEUE + 40; i += 1) {
      vm.sendKey(i);
    }
    const snap = vm.exportSnapshot();
    const q = /** @type {number[]} */ (snap.keyQueue);
    assert.equal(q.length, MAX_KEY_QUEUE);
    assert.equal(q[0], 41);
    assert.equal(q[q.length - 1], MAX_KEY_QUEUE + 40);

    const vm2 = createBasicBackend();
    const imp = vm2.importSnapshot(JSON.stringify(snap));
    assert.equal(imp.ok, true);
  });
});

describe("L4: crafted toolbar/dialog snapshot validation and ui_input guards", () => {
  it("rejects invalid dropdown/request values, openDropdown, and toolbar bounds", () => {
    const baseSpec = {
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
    const dlg = (/** @type {Record<string, unknown>} */ state) => ({
      kind: "dialog",
      spec: baseSpec,
      state,
    });
    const okVals = [
      ["n", "ok"],
      ["d", 1],
    ];
    // Valid dialog with text, request, non-empty dropdown, and empty dropdown
    assert.ok(deserializeWaitState(dlg({ focusIndex: 2, values: okVals })));
    const badCases = [
      dlg({ focusIndex: 2, values: okVals, openDropdown: true }),
      dlg({
        focusIndex: 2,
        values: okVals,
        openDropdown: true,
        dropdownIndex: 2,
      }),
      dlg({
        focusIndex: 0,
        values: okVals,
        openDropdown: true,
        dropdownIndex: 0,
      }),
      {
        kind: "toolbar",
        spec: {
          menus: [
            {
              label: "M",
              directTarget: "yes",
              items: [{ label: "Sub", target: "l1" }],
            },
          ],
        },
        openMenuIndex: -1,
        selectedItemIndex: 0,
      },
      {
        kind: "toolbar",
        spec: {
          menus: [{ label: "M", items: [{ label: "Sub", target: "l1" }] }],
        },
        openMenuIndex: 0,
        selectedItemIndex: 1,
      },
    ];
    for (const c of badCases) {
      assert.equal(deserializeWaitState(c), undefined);
    }
  });

  it("guards undefined dropdownIndex in ui_input and non-string label in resolveToolbarSelection", () => {
    const fb = createFramebuffer();
    /** @type {string[]} */
    const picked = [];
    const hooks = {
      fb,
      submitDialog: () => {},
      selectToolbar: (/** @type {string} */ lbl) => picked.push(lbl),
      selectPopup: () => {},
      dismissWait: () => {},
    };
    /** @type {import("../src/vm/ui.js").WaitState} */
    const wait = {
      kind: "dialog",
      spec: {
        items: [
          { type: "dropdown", prompt: "P", choices: ["A", "B"], variable: "d" },
        ],
      },
      state: { focusIndex: 0, values: new Map([["d", 1]]), openDropdown: true },
    };
    handleWaitKey(wait, 13, hooks);
    assert.equal(wait.state.values.get("d"), 1);
    assert.equal(wait.state.openDropdown, false);

    /** @type {import("../src/vm/ui.js").WaitState} */
    const tbarWait = {
      kind: "toolbar",
      spec: {
        menus: [
          { label: "A", directTarget: true, items: [{ label: "A" }] },
          { label: "B", items: [{ label: "B1" }] },
        ],
      },
      openMenuIndex: 1,
      selectedItemIndex: 0,
    };
    handleWaitKey(tbarWait, 268, hooks); // F1 directTarget without target
    handleWaitKey(tbarWait, 13, hooks); // ENTER open item without target
    assert.deepEqual(picked, ["", ""]);

    const res = resolveToolbarSelection(
      /** @type {string} */ (/** @type {unknown} */ (undefined)),
      /** @type {import("../src/vm/errors.js").CallFrame} */ ({}),
    );
    assert.deepEqual(res, { ok: true });
  });
});

describe("L5: memory_persist depth cap, matrix dim cap, and array vars rejection", () => {
  it("rejects deeply nested lists, oversized matrices, and array vars", () => {
    /** @type {unknown} */
    let nested = { kind: "num", value: 1 };
    for (let i = 0; i < 35; i += 1) {
      nested = { kind: "list", items: [nested] };
    }
    assert.equal(deserializeValue(nested), null);

    for (const [rows, cols] of [
      [MAX_MAT_DIM + 1, 1],
      [1, MAX_MAT_DIM + 1],
    ]) {
      assert.equal(
        deserializeValue({
          kind: "mat",
          rows,
          cols,
          data: new Array(MAX_MAT_DIM + 1).fill(0),
        }),
        null,
      );
    }

    const storage = {
      getItem: () => JSON.stringify({ version: 1, vars: [1, 2, 3] }),
      setItem: () => {},
      removeItem: () => {},
    };
    assert.equal(readPersistedVars(storage, "k"), null);
  });
});

describe("L6: executeStore list append enforces MAX_LIST_LEN", () => {
  it("returns DOMAIN_ERROR when appending past MAX_LIST_LEN", () => {
    const vm = createBasicBackend();
    const { archive, entry } = makePrgm(
      `:main()\n:Prgm\n:newList(${MAX_LIST_LEN})→a\n:99→a[${MAX_LIST_LEN}]\n:100→a[${MAX_LIST_LEN + 1}]\n:EndPrgm`,
    );
    assert.equal(vm.load(archive, entry).ok, true);
    const st = vm.step(200);
    assert.equal(st.state, "error");
    if (st.state === "error") {
      assert.equal(st.error.code, "DOMAIN_ERROR");
    }
  });
});

describe("L7: round() guards non-finite factor and scaled overflow", () => {
  it("returns DOMAIN_ERROR instead of NaN for extreme round() digits", () => {
    for (const expr of [
      "round(1.5, 400)",
      "round(1.5, -400)",
      "round(1e308, 10)",
    ]) {
      const r = evalSrc(expr);
      assert.equal(r.ok, false, expr);
      if (!r.ok) assert.equal(r.error.code, "DOMAIN_ERROR", expr);
    }
  });
});

describe("L8: snapshot encodes/decodes ±Infinity cleanly through JSON", () => {
  it("round-trips Infinity and -Infinity in scalars, matrices, and For loops", () => {
    assert.deepEqual(encodeNum(Infinity), { __nonFinite: "Infinity" });
    assert.deepEqual(encodeNum(-Infinity), { __nonFinite: "-Infinity" });
    assert.equal(decodeNum({ __nonFinite: "Infinity" }), Infinity);
    assert.equal(decodeNum({ __nonFinite: "-Infinity" }), -Infinity);
    assert.equal(decodeNum({ __nonFinite: "NaN" }), null);

    const vm = createBasicBackend();
    const { archive, entry } = makePrgm(
      ":main()\n:Prgm\n:∞→pos\n:-∞→neg\n:[∞,-∞]→m\n:For i,1,∞\n:Pause\n:EndFor\n:EndPrgm",
    );
    assert.equal(vm.load(archive, entry).ok, true);
    assert.equal(vm.step(100).state, "waiting_pause");

    const json = JSON.stringify(vm.exportSnapshot());
    const vm2 = createBasicBackend();
    const imp = vm2.importSnapshot(json);
    assert.equal(imp.ok, true);
    const vars = vm2.getDebugState().vars;
    assert.equal(vars.find((v) => v.name === "pos")?.preview, "Infinity");
    assert.equal(vars.find((v) => v.name === "neg")?.preview, "-Infinity");
    assert.equal(
      vars.find((v) => v.name === "m")?.preview,
      "[[Infinity,-Infinity]]",
    );
  });
});

describe("L9: detokenize tracks truncation and validates detokenizeEStackExpr envelope", () => {
  it("sets truncated=true when readNullDelimited or decodeInt hits BODY_START", () => {
    /** @param {number[]} body */
    const wrap = (body) => {
      const size = body.length + 1;
      return Uint8Array.from([
        (size >> 8) & 0xff,
        size & 0xff,
        ...body,
        PRGM_TAG,
      ]);
    };
    // Truncated string (missing leading 0x00 before 'A')
    const rStr = detokenizeProgram(wrap([0x41, 0x2d, 0xe5]), "t");
    assert.equal(rStr.ok, true);
    if (rStr.ok) assert.equal(rStr.truncated, true);

    // Truncated int (length byte says 4 bytes, only 1 byte available)
    const rInt = detokenizeProgram(wrap([0x05, 0x04, 0x1f, 0xe5]), "t");
    assert.equal(rInt.ok, true);
    if (rInt.ok) assert.equal(rInt.truncated, true);

    // Valid program has truncated === false
    const rOk = detokenizeProgram(wrap([0x05, 0x01, 0x1f, 0xe5]), "t");
    assert.equal(rOk.ok, true);
    if (rOk.ok) assert.equal(rOk.truncated, false);
  });

  it("validates minimum payload envelope and rejects truncated primitives in detokenizeEStackExpr", () => {
    assert.equal(
      detokenizeEStackExpr(
        /** @type {Uint8Array} */ (/** @type {unknown} */ ("bad")),
      ).ok,
      false,
    );
    assert.equal(detokenizeEStackExpr(Uint8Array.from([0x00, 0x00])).ok, false);
    // Size header mismatch (claims 5 bytes, only 1 body byte)
    assert.equal(
      detokenizeEStackExpr(Uint8Array.from([0x00, 0x05, 0x08])).ok,
      false,
    );
    // Valid envelope but truncated integer inside
    assert.equal(
      detokenizeEStackExpr(Uint8Array.from([0x00, 0x03, 0x05, 0x04, 0x1f])).ok,
      false,
    );
    // Valid expression: single variable x (0x08)
    assert.deepEqual(
      detokenizeEStackExpr(Uint8Array.from([0x00, 0x01, 0x08])),
      { ok: true, source: "x" },
    );
  });
});

describe("N2: Toolbar distinguishes 2-arg direct Title from 1-item dropdown", () => {
  it("opens dropdown for 1-item Title+Item with matching label, jumps directly for 2-arg Title", () => {
    const vm = createBasicBackend();
    const { archive, entry } = makePrgm(
      ':main()\n:Prgm\n:Toolbar\n:Title "File"\n:Item "File",lbl1\n:Title "Quit",lbl2\n:EndTbar\n:Lbl lbl1\n:1→r\n:Stop\n:Lbl lbl2\n:2→r\n:EndPrgm',
    );
    assert.equal(vm.load(archive, entry).ok, true);
    let st = vm.step(100);
    assert.equal(st.state, "waiting_toolbar");

    // Pressing F1 opens the dropdown instead of jumping immediately!
    vm.sendKey(268); // F1
    st = vm.step(10);
    assert.equal(st.state, "waiting_toolbar");
    assert.equal(st.spec.openMenuIndex, 0);

    // Snapshot round-trip preserves directTarget=true on F2
    const snapJson = JSON.stringify(vm.exportSnapshot());
    const vm2 = createBasicBackend();
    assert.equal(vm2.importSnapshot(snapJson).ok, true);

    // Pressing F2 on restored VM jumps directly to lbl2
    vm2.sendKey(269); // F2
    assert.equal(vm2.step(100).state, "halted");
    assert.equal(
      vm2.getDebugState().vars.find((v) => v.name === "r")?.preview,
      "2",
    );
  });
});
