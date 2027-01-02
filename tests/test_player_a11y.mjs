/**
 * Hardening tests for `<prgm89-player>` Milestone 7 Task 4 (Part 2):
 * Accessibility, focus, drag-and-drop, in-LCD PopUp/Dialog pointer routing,
 * `.skn` key press highlight + dynamic cursor, CSS polish, and samples/config.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { computeDialogLayout } from "../src/display/overlay_layout.js";
import { TI89_KEYS } from "../src/index.js";
import {
  DEMO_HELLO_BYTES,
  buildTestSkinBytes,
  createDomHarness,
  createMockBackend,
} from "./player_harness.mjs";

describe("Accessibility, focus, dragleave, and PopUp/Dialog canvas routing", () => {
  it("enforces single tab stop, hidden file inputs, ARIA attributes, and controlsHint outside builtinChassis", () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const sr = player.shadowRoot;

      assert.equal(player.tabIndex, 0);
      assert.equal(
        sr.querySelector(".prgm89-shell").getAttribute("tabindex"),
        null,
      );

      const fileInput = sr.querySelector(".prgm89-file-input");
      const skinFileInput = sr.querySelector(".prgm89-skin-file-input");
      assert.equal(fileInput.tabIndex, -1);
      assert.equal(fileInput.getAttribute("aria-hidden"), "true");
      assert.equal(skinFileInput.tabIndex, -1);
      assert.equal(skinFileInput.getAttribute("aria-hidden"), "true");

      assert.equal(sr.querySelector(".prgm89-lcd").getAttribute("role"), "img");
      assert.equal(
        sr.querySelector(".prgm89-skin-canvas").getAttribute("role"),
        "img",
      );

      const sourceBtn = sr.querySelector(".prgm89-source-btn");
      const sourceDrawer = sr.querySelector(".prgm89-source-drawer");
      assert.ok(sourceDrawer.id);
      assert.equal(sourceBtn.getAttribute("aria-controls"), sourceDrawer.id);

      const numpadToggle = sr.querySelector(".prgm89-numpad-toggle");
      const numpad = sr.querySelector(".prgm89-numpad");
      assert.ok(numpad.id);
      assert.equal(numpadToggle.getAttribute("aria-controls"), numpad.id);

      // controlsHint lives inside chassis, outside builtinChassis
      const chassis = sr.querySelector(".prgm89-chassis");
      const builtin = sr.querySelector(".prgm89-builtin-chassis");
      const hint = sr.querySelector(".prgm89-controls-hint");
      assert.equal(hint.parentNode, chassis);
      assert.equal(builtin.contains(hint), false);

      // Reset Save arming announces via aria-live status region and clears on disarm
      const resetSaveBtn = sr.querySelector(".prgm89-reset-save-btn");
      const status = sr.querySelector(".prgm89-status");
      resetSaveBtn.click();
      assert.equal(status.hidden, false);
      assert.equal(status.textContent, "Press Reset Save again to confirm.");
      resetSaveBtn.dispatchEvent(new h.window.Event("blur"));
      assert.equal(status.hidden, true);
    } finally {
      h.close();
    }
  });

  it("preserves keypad focus on keyboard activation and ignores child dragleave flicker", () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const sr = player.shadowRoot;
      const enterBtn = sr.querySelector(
        `button[data-keycode="${TI89_KEYS.ENTER}"]`,
      );
      enterBtn.focus();
      assert.equal(sr.activeElement, enterBtn);

      // Keyboard activation (detail === 0) does NOT yank focus away from button
      enterBtn.dispatchEvent(
        new h.window.MouseEvent("click", { bubbles: true, detail: 0 }),
      );
      assert.equal(sr.activeElement, enterBtn);

      // dragleave to child inside chassis keeps prgm89-drop-active
      const chassis = sr.querySelector(".prgm89-chassis");
      const builtin = sr.querySelector(".prgm89-builtin-chassis");
      chassis.dispatchEvent(
        new h.window.Event("dragover", { bubbles: true, cancelable: true }),
      );
      assert.equal(chassis.classList.contains("prgm89-drop-active"), true);

      const childLeave = new h.window.MouseEvent("dragleave", {
        bubbles: true,
        relatedTarget: builtin,
      });
      chassis.dispatchEvent(childLeave);
      assert.equal(chassis.classList.contains("prgm89-drop-active"), true);

      const outerLeave = new h.window.MouseEvent("dragleave", {
        bubbles: true,
        relatedTarget: h.document.body,
      });
      chassis.dispatchEvent(outerLeave);
      assert.equal(chassis.classList.contains("prgm89-drop-active"), false);
    } finally {
      h.close();
    }
  });

  it("routes LCD clicks on PopUp and Dialog overlays on built-in canvas", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const dialogSpec = {
        title: "Info",
        items: [{ type: "text", text: "Hi" }],
      };
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const { backend, calls } = createMockBackend({
        statuses: [
          {
            state: "waiting_popup",
            spec: { items: ["Alpha", "Beta"], targetVar: "x" },
          },
          {
            state: "waiting_dialog",
            spec: dialogSpec,
          },
          { state: "halted" },
        ],
      });
      player.registerBackend(backend);
      await player.loadArchiveBytes(DEMO_HELLO_BYTES);
      h.flushRaf(); // enters waiting_popup

      const canvas = player.shadowRoot.querySelector(".prgm89-lcd");
      // Click outside popup box (0,0) -> cancel (ESC)
      canvas.dispatchEvent(
        new h.window.MouseEvent("click", { clientX: 2, clientY: 2 }),
      );
      assert.ok(
        calls.some((c) => c.type === "sendKey" && c.payload === TI89_KEYS.ESC),
      );

      // Click inside popup row 0 (center of 320x200 canvas -> LCD 80, 48)
      canvas.dispatchEvent(
        new h.window.MouseEvent("click", { clientX: 160, clientY: 96 }),
      );
      assert.ok(calls.some((c) => c.type === "selectPopup" && c.payload === 1));

      h.flushRaf(); // enters waiting_dialog
      const layout = computeDialogLayout(/** @type {any} */ (dialogSpec));
      const footerClientY = (layout.footerY + 2) * 2;
      const okClientX = (layout.boxX + 4) * 2;
      const cancelClientX = (layout.boxX + layout.boxW - 4) * 2;

      // Click outside footer -> ignored
      const keysBefore = calls.filter((c) => c.type === "sendKey").length;
      canvas.dispatchEvent(
        new h.window.MouseEvent("click", { clientX: 2, clientY: 2 }),
      );
      assert.equal(
        calls.filter((c) => c.type === "sendKey").length,
        keysBefore,
      );

      // Click bottom-left of dialog footer -> OK (ENTER)
      canvas.dispatchEvent(
        new h.window.MouseEvent("click", {
          clientX: okClientX,
          clientY: footerClientY,
        }),
      );
      assert.ok(
        calls.some(
          (c) => c.type === "sendKey" && c.payload === TI89_KEYS.ENTER,
        ),
      );

      // Click bottom-right of dialog footer -> Cancel (ESC)
      const escBefore = calls.filter(
        (c) => c.type === "sendKey" && c.payload === TI89_KEYS.ESC,
      ).length;
      canvas.dispatchEvent(
        new h.window.MouseEvent("click", {
          clientX: cancelClientX,
          clientY: footerClientY,
        }),
      );
      assert.equal(
        calls.filter((c) => c.type === "sendKey" && c.payload === TI89_KEYS.ESC)
          .length,
        escBefore + 1,
      );
    } finally {
      h.close();
    }
  });
});

describe("Skin highlight feedback, hit cursor, CSS polish, and samples/config", () => {
  it("highlights active .skn key for 120ms and toggles .prgm89-skin-hit on pointermove", async () => {
    const skinBytes = buildTestSkinBytes("Feedback Skin");
    const h = createDomHarness();
    try {
      /** @type {Array<{ fn: () => void, delay: number }>} */
      const timers = [];
      h.window.setTimeout = /** @type {any} */ (
        (fn, delay) => {
          timers.push({ fn, delay });
          return timers.length;
        }
      );
      h.window.clearTimeout = /** @type {any} */ (() => {});

      let fillRects = 0;
      let strokeRects = 0;
      const origGetContext = h.window.HTMLCanvasElement.prototype.getContext;
      h.window.HTMLCanvasElement.prototype.getContext = function getContext(t) {
        const ctx = origGetContext.call(this, t);
        if (ctx) {
          ctx.drawImage = () => {};
          ctx.fillRect = () => {
            fillRects += 1;
          };
          ctx.strokeRect = () => {
            strokeRects += 1;
          };
        }
        return ctx;
      };
      /** @type {any} */ (h.window).createImageBitmap = async () => ({
        close() {},
      });

      const player = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      h.document.body.appendChild(player);
      player.setSkinFraming("full");
      assert.equal(await player.loadSkinBytes(skinBytes), true);
      const skinCanvas = player.shadowRoot.querySelector(".prgm89-skin-canvas");
      skinCanvas.getBoundingClientRect = () =>
        /** @type {any} */ ({
          left: 0,
          top: 0,
          right: 320,
          bottom: 640,
          width: 320,
          height: 640,
        });

      // pointermove over ENTER key (240, 550) adds .prgm89-skin-hit; outside removes it
      skinCanvas.dispatchEvent(
        new h.window.MouseEvent("pointermove", { clientX: 240, clientY: 550 }),
      );
      assert.equal(skinCanvas.classList.contains("prgm89-skin-hit"), true);
      skinCanvas.dispatchEvent(
        new h.window.MouseEvent("pointermove", { clientX: 5, clientY: 5 }),
      );
      assert.equal(skinCanvas.classList.contains("prgm89-skin-hit"), false);
      skinCanvas.dispatchEvent(
        new h.window.MouseEvent("pointermove", { clientX: 240, clientY: 550 }),
      );
      skinCanvas.dispatchEvent(new h.window.MouseEvent("pointerleave"));
      assert.equal(skinCanvas.classList.contains("prgm89-skin-hit"), false);

      // Pressing ENTER key draws 3D depressed key (4 fillRects) and releases on pointerup
      skinCanvas.dispatchEvent(
        new h.window.MouseEvent("pointerdown", { clientX: 240, clientY: 550 }),
      );
      assert.equal(fillRects, 4);
      assert.equal(strokeRects, 0);
      skinCanvas.dispatchEvent(new h.window.MouseEvent("pointerup"));
      timers.at(-1)?.fn();

      // Physical keydown in skin mode also depresses mapped skin key for 140ms (and resets active timer)
      player.focus();
      player.dispatchEvent(
        new h.window.KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      );
      assert.equal(timers.at(-1)?.delay, 140);
      player.dispatchEvent(
        new h.window.KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      );
      assert.equal(fillRects, 8);
      assert.equal(strokeRects, 0);

      // Disconnect while skin key flash is active cancels timer cleanly
      player.remove();
    } finally {
      h.close();
    }
  });

  it("ships hardened CSS, samples/index.html, samples/README.md, and tsconfig.json", () => {
    const css = readFileSync(
      new URL("../src/player/prgm89-player.css", import.meta.url),
      "utf8",
    );
    const chassisCss = readFileSync(
      new URL("../src/player/prgm89-player-chassis.css", import.meta.url),
      "utf8",
    );
    const responsiveCss = readFileSync(
      new URL("../src/player/prgm89-player-responsive.css", import.meta.url),
      "utf8",
    );
    assert.ok(css.split("\n").length < 500);
    assert.ok(chassisCss.split("\n").length < 500);
    assert.ok(responsiveCss.split("\n").length < 500);
    assert.match(css, /color-scheme:\s*dark/);
    assert.match(css, /:host\(:focus-visible\)/);
    assert.match(chassisCss, /min-height:\s*22px/);
    assert.match(css, /\.prgm89-skin-canvas\.prgm89-skin-hit/);
    assert.match(responsiveCss, /prefers-reduced-motion:\s*reduce/);
    assert.match(responsiveCss, /\.prgm89-utility-bar/);

    const html = readFileSync(
      new URL("../samples/index.html", import.meta.url),
      "utf8",
    );
    assert.equal(html.includes('aria-label="TI-89 calculator player"'), false);

    const readme = readFileSync(
      new URL("../samples/README.md", import.meta.url),
      "utf8",
    );
    assert.match(readme, /\.skn/);

    const previewJs = readFileSync(
      new URL("../samples/demo_preview.js", import.meta.url),
      "utf8",
    );
    assert.match(previewJs, /\.prgm89-game-select/);

    const tsconfig = JSON.parse(
      readFileSync(new URL("../tsconfig.json", import.meta.url), "utf8"),
    );
    assert.ok(tsconfig.include.includes("samples/**/*.js"));
    assert.ok(tsconfig.include.includes("tools/**/*.mjs"));
  });
});
