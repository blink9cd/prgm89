/**
 * JSDOM interaction tests for `<prgm89-player>` in-LCD UI states, canvas clicks,
 * focus retention, catalog/URL loading, attributes, and edge cases.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { TI89_KEYS } from "../src/index.js";
import {
  DEMO_HELLO_BYTES,
  createDomHarness,
  createMockBackend,
  flushMicrotasks,
} from "./player_harness.mjs";

describe("<prgm89-player> in-LCD UI interaction and focus retention", () => {
  it("routes keys directly to backend, re-renders LCD, handles toolbar canvas clicks, and retains focus", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const { backend, calls } = createMockBackend({
        name: "ui-mock",
        canRun: () => true,
        statuses: [
          {
            state: "waiting_dialog",
            spec: {
              title: "Setup",
              items: [{ type: "request", prompt: "Name", variable: "uname" }],
            },
          },
          {
            state: "waiting_toolbar",
            spec: {
              menus: [
                {
                  label: "File",
                  items: [{ label: "New", target: "lnew" }, { label: "Quit" }],
                },
                { label: "Run", items: [{ label: "Run", target: "lrun" }] },
              ],
            },
          },
          {
            state: "waiting_toolbar",
            spec: {
              menus: [
                {
                  label: "File",
                  items: [{ label: "New", target: "lnew" }, { label: "Quit" }],
                },
                { label: "Run", items: [{ label: "Run", target: "lrun" }] },
              ],
              openMenuIndex: 0,
              selectedItemIndex: 0,
            },
          },
          {
            state: "waiting_toolbar",
            spec: {
              menus: [
                {
                  label: "File",
                  items: [{ label: "New", target: "lnew" }, { label: "Quit" }],
                },
                { label: "Run", items: [{ label: "Run", target: "lrun" }] },
              ],
              openMenuIndex: 0,
              selectedItemIndex: 0,
            },
          },
          {
            state: "waiting_toolbar",
            spec: {
              menus: [
                {
                  label: "File",
                  items: [{ label: "New", target: "lnew" }, { label: "Quit" }],
                },
              ],
              openMenuIndex: 0,
              selectedItemIndex: 0,
            },
          },
          {
            state: "waiting_toolbar",
            spec: { menus: [], openMenuIndex: -1, selectedItemIndex: 0 },
          },
          { state: "waiting_pause", displayText: "Hold" },
          { state: "halted" },
        ],
      });
      player.registerBackend(backend);

      // Loading archive focuses <prgm89-player> automatically
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);
      assert.equal(h.document.activeElement, player);
      assert.equal(
        player.shadowRoot.querySelector(".prgm89-overlay-layer"),
        null,
      );

      // 1. waiting_dialog: sendKey forwards directly and immediately re-renders canvas
      h.flushRaf();
      const rendersBefore = h.getPutImageDataCount();
      player.sendKey(65); // 'A'
      assert.ok(h.getPutImageDataCount() > rendersBefore);
      assert.deepEqual(calls.filter((c) => c.type === "sendKey").at(-1), {
        type: "sendKey",
        payload: 65,
      });
      player.sendKey(TI89_KEYS.ENTER);

      // 2a. waiting_toolbar (closed): canvas click in top 16px band sends F1
      const advanceMock = () => {
        player.stepFrame();
        h.flushRaf();
      };
      advanceMock();
      const canvas = player.shadowRoot.querySelector("canvas");
      const keysBeforeClick = calls.filter((c) => c.type === "sendKey").length;
      const clickAt = (/** @type {number} */ x, /** @type {number} */ y) =>
        canvas.dispatchEvent(
          new h.window.MouseEvent("click", { clientX: x, clientY: y }),
        );
      clickAt(-10, -10);
      clickAt(20, 100);
      assert.equal(
        calls.filter((c) => c.type === "sendKey").length,
        keysBeforeClick,
      );
      clickAt(20, 10);
      assert.deepEqual(calls.filter((c) => c.type === "sendKey").at(-1), {
        type: "sendKey",
        payload: TI89_KEYS.F1,
      });
      clickAt(280, 10);
      assert.deepEqual(calls.filter((c) => c.type === "sendKey").at(-1), {
        type: "sendKey",
        payload: TI89_KEYS.F2,
      });

      // 2b. waiting_toolbar (openMenuIndex=0): click dropdown top border padding (no-op), then item 0 ("New" -> "lnew")
      advanceMock();
      canvas.dispatchEvent(
        new h.window.MouseEvent("click", { clientX: 20, clientY: 32 }),
      );
      // Dropdown is at x=0..62, y=16..36 -> item 0 at y=18..25 -> clientX=20, clientY=40 (LCD 10, 20)
      canvas.dispatchEvent(
        new h.window.MouseEvent("click", { clientX: 20, clientY: 40 }),
      );
      assert.deepEqual(calls.filter((c) => c.type === "selectToolbar").at(-1), {
        type: "selectToolbar",
        payload: "lnew",
      });

      // 2c. waiting_toolbar (openMenuIndex=0): click inside dropdown item 1 without target ("Quit")
      h.flushRaf();
      // Item 1 at y=26..33 -> clientX=20, clientY=56 (LCD 10, 28)
      canvas.dispatchEvent(
        new h.window.MouseEvent("click", { clientX: 20, clientY: 56 }),
      );
      assert.deepEqual(calls.filter((c) => c.type === "selectToolbar").at(-1), {
        type: "selectToolbar",
        payload: "Quit",
      });

      // 2d. waiting_toolbar (openMenuIndex=0): click outside dropdown sends ESC
      h.flushRaf();
      canvas.dispatchEvent(
        new h.window.MouseEvent("click", { clientX: 240, clientY: 120 }),
      );
      assert.deepEqual(calls.filter((c) => c.type === "sendKey").at(-1), {
        type: "sendKey",
        payload: TI89_KEYS.ESC,
      });

      // 2e. waiting_toolbar with zero menus ignores canvas click, then ESC dismisses
      advanceMock();
      canvas.dispatchEvent(
        new h.window.MouseEvent("click", { clientX: 20, clientY: 10 }),
      );
      player.sendKey(TI89_KEYS.ESC);

      // 3. Focus retention: blur -> unfocused keydown ignored -> canvas click refocuses -> keydown works
      advanceMock();
      player.blur();
      assert.notEqual(h.document.activeElement, player);
      const unfocusedEv = new h.window.KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      });
      player.dispatchEvent(unfocusedEv);
      assert.equal(unfocusedEv.defaultPrevented, false);

      // Clicking canvas refocuses <prgm89-player>
      canvas.dispatchEvent(
        new h.window.MouseEvent("click", {
          bubbles: true,
          clientX: 40,
          clientY: 80,
        }),
      );
      assert.equal(h.document.activeElement, player);

      // Clicking chassis (e.g. bezel) and virtual keypad buttons also refocuses <prgm89-player>
      const ptr = { bubbles: true, detail: 1 };
      player.blur();
      const sr = player.shadowRoot;
      sr.querySelector(".prgm89-chassis").dispatchEvent(
        new h.window.MouseEvent("click", ptr),
      );
      assert.equal(h.document.activeElement, player);
      sr.querySelector('button[data-keycode="268"]').dispatchEvent(
        new h.window.MouseEvent("click", ptr),
      );
      assert.equal(h.document.activeElement, player);
      assert.deepEqual(calls.filter((c) => c.type === "sendKey").at(-1), {
        type: "sendKey",
        payload: TI89_KEYS.F1,
      });

      // Focused <select> does not have keys swallowed by player
      const select = player.shadowRoot.querySelector(".prgm89-game-select");
      select.focus();
      const selectEv = new h.window.KeyboardEvent("keydown", {
        key: "ArrowDown",
        bubbles: true,
        cancelable: true,
        composed: true,
      });
      select.dispatchEvent(selectEv);
      assert.equal(selectEv.defaultPrevented, false);

      // Focused <button> inside Shadow DOM keeps native Enter/Space activation
      const resetBtn = player.shadowRoot.querySelector(".prgm89-reset-btn");
      resetBtn.focus();
      const keyCallsBeforeBtn = calls.filter(
        (c) => c.type === "sendKey",
      ).length;
      for (const key of ["Enter", " "]) {
        const btnEv = new h.window.KeyboardEvent("keydown", {
          key,
          bubbles: true,
          cancelable: true,
          composed: true,
        });
        resetBtn.dispatchEvent(btnEv);
        assert.equal(btnEv.defaultPrevented, false);
      }
      assert.equal(
        calls.filter((c) => c.type === "sendKey").length,
        keyCallsBeforeBtn,
      );

      // Refocus player via canvas click; unmapped Tab passes through, Enter reaches backend
      canvas.dispatchEvent(
        new h.window.MouseEvent("click", {
          bubbles: true,
          clientX: 40,
          clientY: 80,
        }),
      );
      const tabEv = new h.window.KeyboardEvent("keydown", {
        key: "Tab",
        bubbles: true,
        cancelable: true,
        composed: true,
      });
      player.dispatchEvent(tabEv);
      assert.equal(tabEv.defaultPrevented, false);

      const enterEv = new h.window.KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
        composed: true,
      });
      player.dispatchEvent(enterEv);
      assert.equal(enterEv.defaultPrevented, true);
      assert.equal(
        calls.some((c) => c.type === "sendKey" && c.payload === 13),
        true,
      );

      // Step to halted
      h.flushRaf();
      assert.equal(h.getPendingRafCount(), 0);
    } finally {
      h.close();
    }
  });
});

describe("<prgm89-player> catalog, Turbo, Reset, attributes, and error paths", () => {
  /** @param {unknown} data */
  const jsonResp = (data) => ({
    ok: true,
    arrayBuffer: async () =>
      new TextEncoder().encode(JSON.stringify(data)).buffer,
  });

  it("loads catalog, handles URL/network errors, inline bytes, and file input events", async () => {
    const h = createDomHarness({
      fetchImpl: async (url) => {
        if (url === "/catalog.json") {
          return jsonResp([
            { name: "Hello", url: "/demo_hello.89p" },
            { name: "BadHTTP", url: "/missing.89p" },
            { name: "NetErr", url: "/throw.89p" },
          ]);
        }
        if (url === "/bad-catalog.json") {
          return { ok: false, status: 404 };
        }
        if (url === "/non-array.json") {
          return jsonResp({ not: "array" });
        }
        if (url === "/throw-catalog.json") {
          throw new Error("offline");
        }
        if (url === "/missing.89p") {
          return { ok: false, status: 500 };
        }
        if (url === "/throw.89p") {
          throw "boom";
        }
        return {
          ok: true,
          arrayBuffer: async () => DEMO_HELLO_BYTES.buffer.slice(0),
        };
      },
    });
    try {
      const player = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      player.setAttribute("palette", "highContrast");
      player.setAttribute("speed", "turbo");
      player.setAttribute("data-catalog", "/catalog.json");
      h.document.body.appendChild(player);
      await flushMicrotasks();

      assert.equal(player.getPalette(), "highContrast");
      assert.equal(player.getSpeed(), "turbo");
      assert.equal(player.games.length, 3);

      // Select URL game
      const select = player.shadowRoot.querySelector(".prgm89-game-select");
      select.value = "0";
      select.dispatchEvent(new h.window.Event("change"));
      await flushMicrotasks();
      assert.ok(h.getPutImageDataCount() >= 1);

      // Empty select option & missing index are no-ops
      select.value = "";
      select.dispatchEvent(new h.window.Event("change"));

      // Error fetch paths
      assert.equal(await player.loadFromUrl("/missing.89p"), false);
      assert.equal(await player.loadFromUrl("/throw.89p"), false);
      assert.equal(await player.loadCatalog("/bad-catalog.json"), false);
      assert.equal(await player.loadCatalog("/throw-catalog.json"), false);
      assert.equal(await player.loadCatalog("/non-array.json"), true);
      assert.deepEqual(player.games, []);

      // Setting games with inline bytes, inert item, & non-array fallback
      player.games = /** @type {any} */ (null);
      assert.deepEqual(player.games, []);
      player.games = [
        { name: "Inline", bytes: DEMO_HELLO_BYTES },
        { name: "NoSource" },
      ];
      select.value = "0";
      select.dispatchEvent(new h.window.Event("change"));
      select.value = "1";
      select.dispatchEvent(new h.window.Event("change"));
      await flushMicrotasks();

      // Live attribute change after connected (new URL triggers loadCatalog)
      player.setAttribute("data-catalog", "/non-array.json");
      player.setAttribute("palette", "highContrast"); // unchanged no-op
      player.removeAttribute("speed"); // null newValue no-op
      await flushMicrotasks();

      // Load button clicks hidden file input; file input change with no file & with file
      const fileInput = player.shadowRoot.querySelector(".prgm89-file-input");
      let clicked = false;
      fileInput.click = () => {
        clicked = true;
      };
      player.shadowRoot.querySelector(".prgm89-load-btn").click();
      assert.equal(clicked, true);
      fileInput.dispatchEvent(new h.window.Event("change"));

      let fileInputValue = "C:\\fakepath\\demo.89p";
      Object.defineProperty(fileInput, "value", {
        configurable: true,
        get: () => fileInputValue,
        set: (v) => {
          fileInputValue = String(v);
        },
      });
      Object.defineProperty(fileInput, "files", {
        configurable: true,
        value: [
          {
            size: DEMO_HELLO_BYTES.byteLength,
            arrayBuffer: async () => DEMO_HELLO_BYTES.buffer.slice(0),
          },
        ],
      });
      fileInput.dispatchEvent(new h.window.Event("change"));
      assert.equal(fileInputValue, "");
      await flushMicrotasks();
    } finally {
      h.close();
    }
  });

  it("fetches data-catalog only once when upgrading a pre-existing element", async () => {
    let fetchCount = 0;
    const h = createDomHarness({
      html: '<prgm89-player data-catalog="/catalog.json"></prgm89-player>',
      fetchImpl: async () => {
        fetchCount += 1;
        return jsonResp([{ name: "Demo", url: "/d.89p" }]);
      },
    });
    try {
      await flushMicrotasks();
      assert.equal(fetchCount, 1);
    } finally {
      h.close();
    }
  });

  it("renders Classic TI-89 2x3 controls, 4-petal D-pad, action row, and 16-key numpad", () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const root = player.shadowRoot;
      const actionLabels = [
        ...root.querySelectorAll(".prgm89-actions button"),
      ].map((b) => b.textContent);
      assert.deepEqual(actionLabels, [
        "2nd",
        "shift",
        "ESC",
        "♦",
        "alpha",
        "APPS",
      ]);
      assert.ok(root.querySelector(".prgm89-dpad .prgm89-dpad-center"));
      assert.equal(root.querySelectorAll(".prgm89-dpad button").length, 4);

      const rowSel = ".prgm89-action-row";
      const rowLabels = [...root.querySelectorAll(`${rowSel} button`)].map(
        (b) => b.textContent,
      );
      assert.deepEqual(rowLabels, ["HOME", "←", "CLEAR", "Keypad", "ENTER"]);
      const toggle = root.querySelector(`${rowSel} .prgm89-numpad-toggle`);
      assert.equal(toggle.getAttribute("aria-expanded"), "false");

      const numLabels = [...root.querySelectorAll(".prgm89-numpad button")].map(
        (b) => b.textContent,
      );
      assert.equal(numLabels.length, 16);
      for (const expected of ["0", "9", ".", "(-)", "+", "-", "*", "/"]) {
        assert.ok(
          numLabels.includes(expected),
          `missing numpad key ${expected}`,
        );
      }

      assert.equal(TI89_KEYS.HOME, 277);
      assert.equal(TI89_KEYS.DIAMOND, 8192);
      assert.equal(TI89_KEYS.SHIFT, 16384);
      assert.equal(TI89_KEYS.ALPHA, 32768);

      const chassisCss = readFileSync(
        new URL("../src/player/prgm89-player-chassis.css", import.meta.url),
        "utf8",
      );
      assert.match(
        chassisCss,
        /\.prgm89-bezel::after\s*\{[^}]*pointer-events:\s*none/s,
      );
      assert.ok(chassisCss.split("\n").length < 500);
    } finally {
      h.close();
    }
  });
});
