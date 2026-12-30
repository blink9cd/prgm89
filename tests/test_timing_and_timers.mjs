/**
 * Unit and JSDOM tests for Milestone 8 Task 1:
 * - Frame-rate-independent deltaTime accumulator (Authentic / Fast / Turbo)
 * - startTmr() / checkTmr(t) TI-89 built-ins with injectable clock
 * - Latching 2nd and ALPHA modifiers on virtual keypad and .skn skin
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createFramebuffer } from "../src/display/framebuffer.js";
import { parseExpression } from "../src/parser/index.js";
import {
  TI89_KEYS,
  applyLatchedModifier,
  keycodeToLatchModifier,
} from "../src/player/keymap.js";
import {
  AUTHENTIC_OPS_PER_SEC,
  FAST_OPS_PER_SEC,
  MAX_FRAME_DT_MS,
  TURBO_BUDGET,
  TURBO_MAX_MS,
  createFrameTiming,
  resetFrameTiming,
  stepWithBudget,
} from "../src/player/loader.js";
import {
  PREFS_STORAGE_KEY,
  loadPlayerPrefs,
  normalizeSpeedMode,
} from "../src/player/prefs.js";
import {
  createBasicBackend,
  createMemory,
  evalExpression,
} from "../src/vm/index.js";
import {
  DEMO_HELLO_BYTES,
  buildTestSkinBytes,
  createDomHarness,
  createMockBackend,
} from "./player_harness.mjs";

/** @param {string} source @param {{ clock?: () => number }} [options] */
function loadVmProgram(source, options = {}) {
  const vm = createBasicBackend(options);
  const entry = {
    folder: "main",
    name: "tmrtest",
    typeId: 0x12,
    attributes: 0,
    kind: /** @type {const} */ ("prgm"),
    source: `tmrtest()\n:Prgm\n${source}\n:EndPrgm`,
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
  return vm;
}

/** Build a synthetic `.skn` with rects for F1(0), 2nd(5), ALPHA(13), and 7(31). */
function buildModifierSkinBytes() {
  const out = buildTestSkinBytes("Modifier Skin");
  const dv = new DataView(out.buffer);
  const off = 91; // 24 + (4 + 13) + (4 + 6) + 40
  for (const [idx, l, t, r, b] of [
    [0, 10, 240, 60, 280],
    [5, 70, 240, 120, 280],
    [13, 130, 240, 180, 280],
    [31, 190, 240, 240, 280],
  ]) {
    [l, t, r, b].forEach((v, i) =>
      dv.setUint32(off + idx * 16 + i * 4, v, true),
    );
  }
  return out;
}

describe("deltaTime accumulator and Authentic / Fast / Turbo speed modes", () => {
  it("exports authentic/fast ops-per-sec, max dt clamp, and turbo constants", () => {
    assert.equal(AUTHENTIC_OPS_PER_SEC, 140);
    assert.equal(FAST_OPS_PER_SEC, 480);
    assert.equal(MAX_FRAME_DT_MS, 50);
    assert.equal(TURBO_BUDGET, 800);
    assert.equal(TURBO_MAX_MS, 12);
  });

  it("delivers identical 1-second op totals across 60 Hz, 120 Hz, and 144 Hz", () => {
    for (const [speed, expectedOps] of /** @type {const} */ ([
      ["authentic", AUTHENTIC_OPS_PER_SEC],
      ["fast", FAST_OPS_PER_SEC],
    ])) {
      for (const hz of [60, 120, 144]) {
        let nowMs = 0;
        let totalOps = 0;
        const { backend } = createMockBackend({
          statuses: [{ state: "running" }],
        });
        const origStep = backend.step.bind(backend);
        backend.step = (budget) => {
          totalOps += budget;
          return origStep(budget);
        };
        const timing = createFrameTiming();
        stepWithBudget(backend, speed, () => nowMs, timing);
        const dt = 1000 / hz;
        for (let f = 1; f <= hz; f += 1) {
          nowMs = f * dt;
          stepWithBudget(backend, speed, () => nowMs, timing);
        }
        assert.ok(
          Math.abs(totalOps - expectedOps) <= 1,
          `${speed} @ ${hz}Hz: expected ~${expectedOps} ops, got ${totalOps}`,
        );
      }
    }
  });

  it("clamps dt <= 50 ms on tab resume, handles negative dt, and skips sub-1-op frames", () => {
    let nowMs = 100;
    const { backend, calls } = createMockBackend({
      statuses: [{ state: "running" }],
    });
    const timing = createFrameTiming();

    assert.deepEqual(
      stepWithBudget(backend, "authentic", () => nowMs, timing),
      { state: "running" },
    );
    assert.equal(calls.length, 0);

    // 5-second background tab jump clamps to 50 ms -> 7 ops in authentic
    nowMs += 5000;
    stepWithBudget(backend, "authentic", () => nowMs, timing);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].payload, 7);

    // Non-monotonic clock (backward jump) clamps to 0 ms and skips step
    nowMs -= 20;
    stepWithBudget(backend, "authentic", () => nowMs, timing);
    assert.equal(calls.length, 1);

    // Sub-op 5 ms frame accumulates without calling step; next 5 ms fires 1 op
    nowMs += 5;
    stepWithBudget(backend, "authentic", () => nowMs, timing);
    assert.equal(calls.length, 1);
    nowMs += 5;
    stepWithBudget(backend, "authentic", () => nowMs, timing);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].payload, 1);

    // Turbo resets accumulator and respects TURBO_MAX_MS
    stepWithBudget(
      backend,
      "turbo",
      () => {
        nowMs += 6;
        return nowMs;
      },
      timing,
    );
    assert.equal(timing.opAccumulator, 0);

    resetFrameTiming(timing);
    assert.equal(timing.lastFrameMs, null);
    assert.equal(timing.opAccumulator, 0);
  });

  it("normalizes speed modes in prefs.js including legacy 'normal' -> 'authentic'", () => {
    assert.deepEqual(
      ["authentic", "fast", "turbo", "normal", "invalid", undefined].map(
        normalizeSpeedMode,
      ),
      ["authentic", "fast", "turbo", "authentic", "authentic", "authentic"],
    );

    const makeStore = (/** @type {string} */ speed) => ({
      getItem: (/** @type {string} */ k) =>
        k === PREFS_STORAGE_KEY
          ? JSON.stringify({ speed, palette: "classic", skinName: "" })
          : null,
      setItem() {},
    });
    assert.equal(loadPlayerPrefs(makeStore("normal")).speed, "authentic");
    assert.equal(loadPlayerPrefs(makeStore("fast")).speed, "fast");
  });

  it("cycles Authentic -> Fast -> Turbo -> Authentic on <prgm89-player> speed button", () => {
    const h2 = createDomHarness();
    try {
      const p2 = /** @type {any} */ (
        h2.document.createElement("prgm89-player")
      );
      h2.document.body.appendChild(p2);
      const btn = p2.shadowRoot.querySelector(".prgm89-speed-btn");
      for (const [mode, label, pressed] of [
        ["authentic", "Authentic", "false"],
        ["fast", "Fast", "true"],
        ["turbo", "Turbo", "true"],
        ["authentic", "Authentic", "false"],
      ]) {
        assert.deepEqual(
          [p2.getSpeed(), btn.textContent, btn.getAttribute("aria-pressed")],
          [mode, label, pressed],
        );
        btn.click();
      }
      assert.equal(loadPlayerPrefs(h2.window.localStorage).speed, "fast");
      p2.setAttribute("speed", "normal");
      assert.equal(p2.getSpeed(), "authentic");
      p2.setAttribute("speed", "fast");
      assert.equal(p2.getSpeed(), "fast");
    } finally {
      h2.close();
    }
  });
});

describe("startTmr() and checkTmr(t) built-ins", () => {
  it("measures deterministic elapsed seconds with an injectable clock", () => {
    let nowMs = 10500;
    const vm = loadVmProgram(
      ":startTmr()→t0\n:checkTmr(t0)→e0\n:Pause\n:checkTmr(t0)→e1\n:If t0≠10 or e0≠0 or e1≠4 Then\n:0/0\n:EndIf",
      { clock: () => nowMs },
    );
    assert.equal(vm.step(50).state, "waiting_pause");

    nowMs = 14200;
    vm.sendKey(TI89_KEYS.ENTER);
    assert.equal(vm.step(50).state, "halted");

    /** @type {import("../src/vm/eval.js").EvalContext} */
    const ctx = {
      mem: createMemory(),
      fb: createFramebuffer(),
      locals: null,
      keyQueue: [],
      clock: () => nowMs,
    };
    const evalStr = (/** @type {string} */ s) =>
      evalExpression(/** @type {any} */ (parseExpression(s)).expr, ctx);

    for (const [ms, expr, expected] of [
      [25900, "startTmr()", 25],
      [25999, "checkTmr(25)", 0],
      [29100, "checkTmr(25)", 4],
    ]) {
      nowMs = /** @type {number} */ (ms);
      assert.deepEqual(evalStr(/** @type {string} */ (expr)), {
        ok: true,
        value: { kind: "num", value: expected },
      });
    }
  });

  it("validates arity/types and falls back to Date.now() when clock is omitted", () => {
    /** @type {import("../src/vm/eval.js").EvalContext} */
    const ctx = {
      mem: createMemory(),
      fb: createFramebuffer(),
      locals: null,
      keyQueue: [],
    };
    const evalStr = (/** @type {string} */ s) =>
      evalExpression(/** @type {any} */ (parseExpression(s)).expr, ctx);

    const tStart = evalStr("startTmr()");
    assert.equal(tStart.ok && tStart.value.kind === "num", true);
    if (tStart.ok && tStart.value.kind === "num") {
      assert.ok(Number.isInteger(tStart.value.value));
      const tCheck = evalStr(`checkTmr(${tStart.value.value})`);
      assert.ok(
        tCheck.ok && tCheck.value.kind === "num" && tCheck.value.value >= 0,
      );
    }

    assert.equal(!evalStr("startTmr(1)").ok, true);
    assert.equal(!evalStr("checkTmr()").ok, true);
    const e3 = evalStr('checkTmr("abc")');
    assert.equal(!e3.ok && e3.error.code, "TYPE_ERROR");

    const vm = loadVmProgram(":startTmr()→t\n:checkTmr(t)→e");
    assert.equal(vm.step(50).state, "halted");
  });
});

describe("latching 2nd and ALPHA modifiers", () => {
  it("resolves 2nd and ALPHA key combos via pure keymap helpers", () => {
    assert.equal(TI89_KEYS.QUIT, 4360);
    assert.deepEqual(
      [TI89_KEYS.SECOND, TI89_KEYS.ALPHA, TI89_KEYS.F1].map(
        keycodeToLatchModifier,
      ),
      ["2nd", "alpha", null],
    );
    /** @type {Array<[number, import("../src/player/keymap.js").LatchModifier, number]>} */
    const cases = [
      [TI89_KEYS.F1, "2nd", TI89_KEYS.F6],
      [TI89_KEYS.F2, "2nd", TI89_KEYS.F7],
      [TI89_KEYS.ESC, "2nd", TI89_KEYS.QUIT],
      [TI89_KEYS.ENTER, "2nd", TI89_KEYS.ENTER],
      [TI89_KEYS.DIGIT_7, "alpha", 103],
      [TI89_KEYS.DIGIT_8, "alpha", 104],
      [61, "alpha", 97],
      [TI89_KEYS.NEGATE, "alpha", TI89_KEYS.SPACE],
      [TI89_KEYS.ENTER, "alpha", TI89_KEYS.ENTER],
      [TI89_KEYS.F1, null, TI89_KEYS.F1],
    ];
    for (const [key, mod, expected] of cases) {
      assert.equal(applyLatchedModifier(key, mod), expected);
    }
  });

  it("latches 2nd and ALPHA on virtual keypad, modifies next key, toggles, and clears", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const { backend, calls } = createMockBackend({
        statuses: [{ state: "running" }],
      });
      player.registerBackend(backend);
      await player.loadArchiveBytes(DEMO_HELLO_BYTES);

      const q = (/** @type {string} */ sel) =>
        player.shadowRoot.querySelector(sel);
      const shell = q(".prgm89-shell");
      const secondBtn = q(`button[data-keycode="${TI89_KEYS.SECOND}"]`);
      const alphaBtn = q(`button[data-keycode="${TI89_KEYS.ALPHA}"]`);
      const f1Btn = q(`button[data-keycode="${TI89_KEYS.F1}"]`);
      const f2Btn = q(`button[data-keycode="${TI89_KEYS.F2}"]`);
      const escBtn = q(`button[data-keycode="${TI89_KEYS.ESC}"]`);
      const key7Btn = q(`button[data-keycode="${TI89_KEYS.DIGIT_7}"]`);
      const sentKeys = () =>
        calls.filter((c) => c.type === "sendKey").map((c) => c.payload);

      secondBtn.click();
      assert.equal(shell.getAttribute("data-modifier"), "2nd");
      assert.equal(secondBtn.classList.contains("prgm89-key-latched"), true);
      assert.equal(secondBtn.getAttribute("aria-pressed"), "true");
      assert.deepEqual(sentKeys(), []);

      f1Btn.click();
      assert.deepEqual(sentKeys(), [TI89_KEYS.F6]);
      assert.equal(shell.getAttribute("data-modifier"), null);
      assert.equal(secondBtn.classList.contains("prgm89-key-latched"), false);
      assert.equal(secondBtn.getAttribute("aria-pressed"), "false");

      secondBtn.click();
      f2Btn.click();
      secondBtn.click();
      escBtn.click();
      assert.deepEqual(sentKeys(), [
        TI89_KEYS.F6,
        TI89_KEYS.F7,
        TI89_KEYS.QUIT,
      ]);

      // Toggle off by pressing 2nd again
      secondBtn.click();
      secondBtn.click();
      assert.equal(shell.getAttribute("data-modifier"), null);

      // Switch 2nd -> ALPHA -> 7 => 'g' (103)
      secondBtn.click();
      alphaBtn.click();
      assert.equal(shell.getAttribute("data-modifier"), "alpha");
      assert.equal(secondBtn.classList.contains("prgm89-key-latched"), false);
      assert.equal(alphaBtn.classList.contains("prgm89-key-latched"), true);
      key7Btn.click();
      assert.equal(sentKeys().at(-1), 103);
      assert.equal(shell.getAttribute("data-modifier"), null);

      // Physical keyboard consumes active latch
      secondBtn.click();
      player.focus();
      player.dispatchEvent(
        new h.window.KeyboardEvent("keydown", {
          key: "F1",
          bubbles: true,
          cancelable: true,
        }),
      );
      assert.equal(sentKeys().at(-1), TI89_KEYS.F6);
      assert.equal(shell.getAttribute("data-modifier"), null);

      // Reset and game selection clear any active latch
      secondBtn.click();
      q(".prgm89-reset-btn").click();
      assert.equal(shell.getAttribute("data-modifier"), null);
      player.games = [{ name: "Demo", bytes: DEMO_HELLO_BYTES }];
      alphaBtn.click();
      const select = q(".prgm89-game-select");
      select.value = "0";
      select.dispatchEvent(new h.window.Event("change"));
      await Promise.resolve();
      assert.equal(shell.getAttribute("data-modifier"), null);

      // Disconnect clears latch
      alphaBtn.click();
      player.remove();
      assert.equal(shell.getAttribute("data-modifier"), null);
      assert.equal(alphaBtn.classList.contains("prgm89-key-latched"), false);
    } finally {
      h.close();
    }
  });

  it("latches 2nd and ALPHA when clicked on a loaded .skn skin canvas", async () => {
    const h = createDomHarness();
    try {
      /** @type {any} */ (h.window).createImageBitmap = async () => ({
        width: 320,
        height: 640,
      });
      h.window.HTMLCanvasElement.prototype.getContext = (type) =>
        type === "2d"
          ? /** @type {any} */ ({
              imageSmoothingEnabled: true,
              createImageData: (w, c) => ({
                width: w,
                height: c,
                data: new Uint8ClampedArray(w * c * 4),
              }),
              putImageData() {},
              drawImage() {},
              fillRect() {},
              strokeRect() {},
            })
          : null;

      const player = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      h.document.body.appendChild(player);
      const { backend, calls } = createMockBackend({
        statuses: [{ state: "running" }],
      });
      player.registerBackend(backend);
      await player.loadArchiveBytes(DEMO_HELLO_BYTES);
      assert.equal(await player.loadSkinBytes(buildModifierSkinBytes()), true);

      const skinCanvas = player.shadowRoot.querySelector(".prgm89-skin-canvas");
      skinCanvas.getBoundingClientRect = () => ({
        left: 0,
        top: 0,
        right: 320,
        bottom: 640,
        width: 320,
        height: 640,
      });
      const shell = player.shadowRoot.querySelector(".prgm89-shell");
      const clickAt = (/** @type {number} */ x, /** @type {number} */ y) =>
        skinCanvas.dispatchEvent(
          new h.window.MouseEvent("click", {
            clientX: x,
            clientY: y,
            bubbles: true,
          }),
        );

      clickAt(95, 260);
      assert.equal(shell.getAttribute("data-modifier"), "2nd");
      clickAt(35, 260);
      assert.equal(shell.getAttribute("data-modifier"), null);
      clickAt(155, 260);
      assert.equal(shell.getAttribute("data-modifier"), "alpha");
      clickAt(215, 260);
      assert.equal(shell.getAttribute("data-modifier"), null);
      assert.deepEqual(
        calls.filter((c) => c.type === "sendKey").map((c) => c.payload),
        [TI89_KEYS.F6, 103],
      );
      const css = readFileSync(
        new URL("../src/player/prgm89-player.css", import.meta.url),
        "utf8",
      );
      for (const mod of ["2nd", "alpha"]) {
        assert.ok(
          css.includes(
            `.prgm89-shell[data-modifier="${mod}"] .prgm89-skin-stage`,
          ),
        );
      }
    } finally {
      h.close();
    }
  });
});
