/**
 * JSDOM and unit tests for Milestone 8 Task 4 UI features:
 * - Clean 5-control primary utility bar + grouped Tools drawer
 * - Quick Save / Quick Load (snapshot integration), Grid & Contrast UI controls
 * - Keyboard Cheat-Sheet (`?`) & Live Source/Variables Inspector
 * - macOS `saveToLibrary` bridge and CSS file-length discipline
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createErrorResult } from "../src/backend.js";
import { createBasicBackend } from "../src/index.js";
import {
  buildInspectorPanel,
  renderInspectorPanel,
} from "../src/player/inspector_panel.js";
import {
  DEMO_HELLO_BYTES,
  createDomHarness,
  createMockBackend,
} from "./player_harness.mjs";

describe("labeled utility bar and floating Settings / Source popovers", () => {
  it("renders labeled dropdowns, top-level Load/Source, and floating Settings popover", () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const sr = player.shadowRoot;
      const bar = sr.querySelector(".prgm89-utility-bar");
      const labels = [...bar.querySelectorAll(".prgm89-field-label")].map(
        (el) => el.textContent,
      );
      assert.deepEqual(labels.slice(0, 3), ["Game", "Skin", "Speed"]);
      assert.ok(bar.querySelector(".prgm89-game-select"));
      assert.ok(bar.querySelector(".prgm89-skin-select"));
      assert.ok(bar.querySelector(".prgm89-load-btn"));
      assert.ok(bar.querySelector(".prgm89-speed-select"));
      assert.ok(bar.querySelector(".prgm89-source-btn"));
      assert.ok(bar.querySelector(".prgm89-tools-btn"));
      assert.ok(bar.querySelector(".prgm89-help-btn"));

      const toolsBtn = sr.querySelector(".prgm89-tools-btn");
      const toolsDrawer = sr.querySelector(".prgm89-tools-drawer");
      assert.equal(toolsDrawer.hidden, true);
      assert.equal(toolsBtn.getAttribute("aria-expanded"), "false");
      assert.equal(toolsBtn.getAttribute("aria-controls"), toolsDrawer.id);

      toolsBtn.click();
      assert.equal(toolsDrawer.hidden, false);
      assert.equal(toolsBtn.getAttribute("aria-expanded"), "true");
      const groupTitles = [
        ...toolsDrawer.querySelectorAll(".prgm89-tools-group-title"),
      ].map((el) => el.textContent);
      assert.deepEqual(groupTitles, ["Display", "Session", "Library"]);

      const keepBtn = sr.querySelector(".prgm89-keep-library-btn");
      assert.equal(keepBtn.disabled, true);

      // Grid & Contrast controls inside Display group (with disabled bounds)
      const gridBtn = sr.querySelector(".prgm89-grid-btn");
      const decBtn = sr.querySelector(".prgm89-contrast-dec-btn");
      const incBtn = sr.querySelector(".prgm89-contrast-inc-btn");
      const valEl = sr.querySelector(".prgm89-contrast-val");
      assert.equal(gridBtn.getAttribute("aria-pressed"), "false");
      assert.equal(valEl.textContent, "0");
      assert.equal(decBtn.disabled, false);
      assert.equal(incBtn.disabled, false);

      gridBtn.click();
      assert.equal(player.getGrid(), true);
      assert.equal(gridBtn.getAttribute("aria-pressed"), "true");
      gridBtn.click();
      assert.equal(player.getGrid(), false);
      assert.equal(gridBtn.getAttribute("aria-pressed"), "false");

      incBtn.click();
      assert.equal(player.getContrast(), 1);
      assert.equal(valEl.textContent, "+1");
      decBtn.click();
      decBtn.click();
      assert.equal(player.getContrast(), -1);
      assert.equal(valEl.textContent, "-1");

      // Strict CSP check: zero inline styles or <style> elements
      assert.equal(sr.querySelectorAll("style").length, 0);
      assert.equal(sr.querySelectorAll("[style]").length, 0);
    } finally {
      h.close();
    }
  });

  it("wires Quick Save and Quick Load to backend snapshots and localStorage fallback", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const sr = player.shadowRoot;
      const saveBtn = sr.querySelector(".prgm89-quick-save-btn");
      const loadBtn = sr.querySelector(".prgm89-quick-load-btn");
      const status = sr.querySelector(".prgm89-status");

      // Without an active backend, quick save/load safely return false
      assert.equal(player.quickSave(), false);
      assert.equal(player.quickLoad(), false);

      /** @param {any} b */
      function stubPausePrgm(b) {
        const origLoad = b.load.bind(b);
        b.load = () => {
          const entry = {
            folder: "main",
            name: "qtest",
            typeId: 0x12,
            attributes: 0,
            kind: /** @type {const} */ ("prgm"),
            source: [
              "qtest()",
              ":Prgm",
              ":42→score",
              ':Pause "HOLD"',
              ":99→score",
              ":EndPrgm",
            ].join("\n"),
            unknownTags: [],
          };
          return origLoad(
            {
              ok: true,
              magic: "**TI89**",
              defaultFolder: "main",
              comment: "",
              entries: [entry],
            },
            entry,
          );
        };
      }

      const realBackend = createBasicBackend();
      stubPausePrgm(realBackend);
      player.registerBackend(realBackend);
      player.setSpeed("turbo");
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);
      h.flushRaf(); // reaches Pause with score = 42

      // Quick Load before any Quick Save shows warning
      assert.equal(player.quickLoad(), false);
      assert.match(status.textContent ?? "", /no quick save/i);

      // Corrupt localStorage JSON is rejected by importSnapshot with an error status
      h.window.localStorage.setItem("prgm89:v1:quicksave", "{bad-json");
      assert.equal(player.quickLoad(), false);
      assert.match(status.textContent ?? "", /malformed/i);

      // Click Quick Save button
      saveBtn.click();
      assert.match(status.textContent ?? "", /quick state saved/i);

      // Advance past Pause so score becomes 99
      player.sendKey(13);
      h.flushRaf();
      assert.equal(realBackend.getDebugState().vars[0].preview, "99");

      // Click Quick Load button while paused -> restores score = 42 without scheduling rAF
      player.setPaused(true);
      loadBtn.click();
      assert.match(status.textContent ?? "", /quick state loaded/i);
      assert.equal(realBackend.getDebugState().vars[0].preview, "42");
      assert.equal(h.getPendingRafCount(), 0);
      // Restoring a waiting_pause snapshot syncs wait state immediately (no wasted rAF)
      player.setPaused(false);
      loadBtn.click();
      assert.equal(h.getPendingRafCount(), 0);
      // Pressing Enter dismisses the synced wait state and schedules rAF
      player.sendKey(13);
      assert.equal(h.getPendingRafCount(), 1);
      h.flushRaf();
      assert.equal(realBackend.getDebugState().vars[0].preview, "99");

      // Fresh player restores Quick Save from localStorage when in-memory cache is empty
      const player2 = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      const b2 = createBasicBackend();
      stubPausePrgm(b2);
      player2.registerBackend(b2);
      h.document.body.appendChild(player2);
      assert.equal(await player2.loadArchiveBytes(DEMO_HELLO_BYTES), true);
      assert.equal(player2.quickLoad(), true);
      assert.equal(b2.getDebugState().vars[0].preview, "42");

      // Storage write failure still succeeds in memory
      const proto = Object.getPrototypeOf(h.window.localStorage);
      const origSetItem = proto.setItem;
      proto.setItem = () => {
        throw new Error("quota");
      };
      try {
        assert.equal(player.quickSave(), true);
      } finally {
        proto.setItem = origSetItem;
      }

      // Backend returning error on importSnapshot displays error status
      const { backend: failBackend } = createMockBackend();
      /** @type {any} */ (failBackend).exportSnapshot = () => ({ version: 1 });
      /** @type {any} */ (failBackend).importSnapshot = () =>
        createErrorResult("BAD_SNAP", "corrupt snapshot");
      player.registerBackend(failBackend);
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);
      assert.equal(player.quickSave(), true);
      assert.equal(player.quickLoad(), false);
      assert.match(status.textContent ?? "", /corrupt snapshot/i);
    } finally {
      h.close();
    }
  });
});

describe("Keyboard Cheat-Sheet (?) and Live Source/Variables Inspector", () => {
  it("toggles Keyboard Cheat-Sheet via ? button and ? key, ignoring form inputs", () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const sr = player.shadowRoot;
      const helpBtn = sr.querySelector(".prgm89-help-btn");
      const helpPanel = sr.querySelector(".prgm89-help-panel");
      assert.equal(helpPanel.hidden, true);
      assert.equal(helpBtn.getAttribute("aria-expanded"), "false");
      assert.equal(helpBtn.getAttribute("aria-controls"), helpPanel.id);

      const text = helpPanel.textContent ?? "";
      for (const token of [
        "F1",
        "F7",
        "Enter",
        "Esc",
        "Backspace",
        "Delete",
        "A–Z / a–z",
        "+ - * / .",
        "Space",
        "2nd",
        "♦",
        "alpha",
        "♦+",
        "♦-",
      ]) {
        assert.ok(text.includes(token), `Help panel missing ${token}`);
      }

      helpBtn.click();
      assert.equal(helpPanel.hidden, false);
      assert.equal(helpBtn.getAttribute("aria-expanded"), "true");
      helpBtn.click();
      assert.equal(helpPanel.hidden, true);

      // Pressing '?' when player is focused toggles panel and prevents default
      player.focus();
      const qEv = new h.window.KeyboardEvent("keydown", {
        key: "?",
        bubbles: true,
        cancelable: true,
      });
      player.dispatchEvent(qEv);
      assert.equal(qEv.defaultPrevented, true);
      assert.equal(helpPanel.hidden, false);

      // Pressing '?' inside <select> does NOT toggle help panel
      const select = sr.querySelector(".prgm89-game-select");
      select.focus();
      const selectQ = new h.window.KeyboardEvent("keydown", {
        key: "?",
        bubbles: true,
        cancelable: true,
        composed: true,
      });
      select.dispatchEvent(selectQ);
      assert.equal(selectQ.defaultPrevented, false);
      assert.equal(helpPanel.hidden, false);

      // Pressing '?' again on focused player closes it
      player.focus();
      player.dispatchEvent(
        new h.window.KeyboardEvent("keydown", {
          key: "?",
          bubbles: true,
          cancelable: true,
        }),
      );
      assert.equal(helpPanel.hidden, true);
    } finally {
      h.close();
    }
  });

  it("renders live program metadata, highlighted active line, variable table, and empty states", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      // Direct empty / null state checks on inspector_panel.js
      const standalone = buildInspectorPanel(h.document);
      renderInspectorPanel(standalone, "", null);
      assert.equal(standalone.inspectorMeta.textContent, "No program loaded");
      assert.equal(standalone.sourceCode.textContent, "");
      assert.match(standalone.inspectorVars.textContent ?? "", /No variables/);
      renderInspectorPanel(standalone, "line1", {
        program: null,
        line: null,
        folder: "main",
        state: "halted",
        vars: [],
      });
      assert.match(standalone.inspectorMeta.textContent ?? "", /Program: none/);
      assert.equal(standalone.sourceCode.textContent, "line1");

      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const sr = player.shadowRoot;
      const sourceBtn = sr.querySelector(".prgm89-source-btn");
      const drawer = sr.querySelector(".prgm89-source-drawer");
      // Opening inspector before loading any archive renders empty state cleanly
      sourceBtn.click();
      assert.equal(
        sr.querySelector(".prgm89-inspector-meta").textContent,
        "No program loaded",
      );
      sourceBtn.click();

      const realBackend = createBasicBackend();
      const origLoad = realBackend.load.bind(realBackend);
      realBackend.load = () => {
        const entry = {
          folder: "dbg",
          name: "inspectme",
          typeId: 0x12,
          attributes: 0,
          kind: /** @type {const} */ ("prgm"),
          source: [
            "inspectme()",
            ":Prgm",
            ":7→count",
            ':"hi"→msg',
            ':Pause "WAIT"',
            ":EndPrgm",
          ].join("\n"),
          unknownTags: [],
        };
        return origLoad(
          {
            ok: true,
            magic: "**TI89**",
            defaultFolder: "dbg",
            comment: "",
            entries: [entry],
          },
          entry,
        );
      };
      player.registerBackend(realBackend);
      player.setSpeed("turbo");
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);
      h.flushRaf(); // paused at Pause line

      sourceBtn.click();
      assert.equal(drawer.hidden, false);

      const meta = sr.querySelector(".prgm89-inspector-meta");
      assert.match(meta.textContent ?? "", /inspectme/);
      assert.match(meta.textContent ?? "", /dbg/);
      assert.match(meta.textContent ?? "", /waiting_pause/);

      const activeLine = sr.querySelector(".prgm89-source-line-active");
      assert.ok(activeLine);
      assert.equal(activeLine.textContent?.trim(), ':Pause "WAIT"');

      const varsEl = sr.querySelector(".prgm89-inspector-vars");
      assert.match(varsEl.textContent ?? "", /count/);
      assert.match(varsEl.textContent ?? "", /NUM/);
      assert.match(varsEl.textContent ?? "", /7/);
      assert.match(varsEl.textContent ?? "", /msg/);
      assert.match(varsEl.textContent ?? "", /STR/);
      assert.match(varsEl.textContent ?? "", /hi/);
    } finally {
      h.close();
    }
  });

  it("verifies macOS saveToLibrary bridge and CSS file-length discipline", () => {
    /**
     * @param {string} rel
     * @returns {string}
     */
    const readText = (rel) =>
      readFileSync(new URL(rel, import.meta.url), "utf8");
    const appBoot = readText("../mac_app/app_boot.js");
    assert.match(appBoot, /saveToLibrary/);
    assert.match(appBoot, /onSaveToLibrary/);
    assert.match(appBoot, /__prgm89LibrarySaveResult/);
    assert.doesNotMatch(appBoot, /message\.includes\("Library"\)/);

    const appBase = "../mac_app/app/Sources/Prgm89App";
    const mainSwift = readText(`${appBase}/main.swift`);
    const bridgeSwift = readText(`${appBase}/PlayerBridge.swift`);
    assert.match(mainSwift, /saveToLibrary/);
    assert.match(bridgeSwift, /__prgm89LibrarySaveResult/);
    assert.match(bridgeSwift, /formatSaveToLibraryError/);
    assert.match(bridgeSwift, /request\.base64\.utf8\.count <= maxBase64Bytes/);

    const catalogSwift = readText(
      "../mac_app/app/Sources/Prgm89Core/Catalog.swift",
    );
    assert.match(catalogSwift, /saveLibraryAsset/);
    assert.match(catalogSwift, /sanitizeLibraryFilename/);

    for (const cssRel of [
      "../src/player/prgm89-player.css",
      "../src/player/prgm89-player-chassis.css",
      "../src/player/prgm89-player-panels.css",
      "../src/player/prgm89-player-responsive.css",
    ]) {
      const css = readText(cssRel);
      assert.ok(css.split("\n").length < 500, `${cssRel} must be < 500 lines`);
    }
  });

  it("mounts Classic chassis stylesheet, role classes, and zero inline styles", () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const sr = player.shadowRoot;
      const hrefs = [...sr.querySelectorAll('link[rel="stylesheet"]')].map(
        (link) => link.getAttribute("href") ?? "",
      );
      assert.ok(hrefs.some((u) => u.endsWith("prgm89-player.css")));
      assert.ok(hrefs.some((u) => u.endsWith("prgm89-player-chassis.css")));
      assert.ok(hrefs.some((u) => u.endsWith("prgm89-player-panels.css")));
      assert.ok(hrefs.some((u) => u.endsWith("prgm89-player-responsive.css")));
      assert.equal(sr.querySelectorAll("style").length, 0);
      assert.equal(sr.querySelectorAll("[style]").length, 0);

      for (const selector of [
        ".prgm89-builtin-chassis",
        ".prgm89-bezel",
        ".prgm89-brand-maker",
        ".prgm89-screen-frame",
        ".prgm89-fkey",
        ".prgm89-key-second",
        ".prgm89-key-diamond",
        ".prgm89-key-alpha",
        ".prgm89-key-apps",
        ".prgm89-key-enter",
        ".prgm89-dpad",
        ".prgm89-dpad-center",
      ]) {
        assert.ok(
          sr.querySelector(selector),
          `Classic chassis missing selector ${selector}`,
        );
      }

      const chassisCss = readFileSync(
        new URL("../src/player/prgm89-player-chassis.css", import.meta.url),
        "utf8",
      );
      for (const token of [
        ".prgm89-builtin-chassis",
        ".prgm89-bezel",
        ".prgm89-screen-frame",
        ".prgm89-key-second",
        ".prgm89-key-diamond",
        ".prgm89-key-alpha",
        ".prgm89-key-apps",
        ".prgm89-dpad-center",
      ]) {
        assert.ok(
          chassisCss.includes(token),
          `prgm89-player-chassis.css missing ${token}`,
        );
      }
    } finally {
      h.close();
    }
  });
});
