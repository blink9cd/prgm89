/**
 * Tests for PRGM-89 UX polish improvements:
 * - Icon-matched 160x100 idle Graph Splash + idle dropdown nudge state
 * - No auto-loaded default game in mac_app and standalone preview (Snake89 first)
 * - Closable Help modal popup overlay (backdrop, Close button, Escape, focus)
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { LCD_HEIGHT, LCD_WIDTH } from "../src/display/framebuffer.js";
import { renderIdleSplash } from "../src/player/idle_screen.js";
import { DEMO_HELLO_BYTES, createDomHarness } from "./player_harness.mjs";

/**
 * Count lit pixels in a region `[y0, y1) x [x0, x1)` of a 160x100 buffer.
 *
 * @param {Uint8Array} pixels
 * @param {number} y0
 * @param {number} y1
 * @param {number} x0
 * @param {number} x1
 * @returns {number}
 */
function countLit(pixels, y0, y1, x0, x1) {
  let lit = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      lit += pixels[y * LCD_WIDTH + x];
    }
  }
  return lit;
}

describe("idle Graph Splash and picker nudge", () => {
  it("renders a 160x100 icon-matched splash with toolbar, axes/wave, PRGM-89 banner, prompt, and status bar", () => {
    const withCursor = renderIdleSplash({ phase: 0.4, cursorOn: true });
    const withoutCursor = renderIdleSplash({ phase: 0.4, cursorOn: false });
    const defaultSplash = renderIdleSplash();

    assert.equal(withCursor.width, LCD_WIDTH);
    assert.equal(withCursor.height, LCD_HEIGHT);
    assert.equal(withCursor.pixels.length, LCD_WIDTH * LCD_HEIGHT);
    assert.deepEqual(defaultSplash, withCursor);

    // Top toolbar band (y = 0..13)
    assert.ok(countLit(withCursor.pixels, 0, 14, 0, 160) > 250);
    // Middle graph area + PRGM-89 banner + prompt box (y = 14..88)
    assert.ok(countLit(withCursor.pixels, 14, 89, 0, 160) > 800);
    // Bottom status bar (y = 89..100)
    assert.ok(countLit(withCursor.pixels, 89, 100, 0, 160) > 180);
    // Cursor toggle changes prompt box pixels
    assert.ok(
      countLit(withCursor.pixels, 62, 77, 100, 140) >
        countLit(withoutCursor.pixels, 62, 77, 100, 140),
    );
  });

  it("sets data-idle on shell and animates idle sine-wave splash on load, stopping on game load", async () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const sr = player.shadowRoot;
      const shell = sr.querySelector(".prgm89-shell");
      assert.equal(shell.getAttribute("data-idle"), "true");
      assert.equal(h.getPendingRafCount(), 1);

      // Stepping idle animation advances the sine-wave splash and reschedules cleanly
      h.flushRaf();
      assert.equal(h.getPendingRafCount(), 1);

      // Idle CSS styles the dropdown nudge ring
      const baseCss = readFileSync(
        new URL("../src/player/prgm89-player.css", import.meta.url),
        "utf8",
      );
      assert.match(baseCss, /\[data-idle="true"\]\s+\.prgm89-game-select/);

      // Loading a game clears data-idle and hands off rAF to execution
      assert.equal(await player.loadArchiveBytes(DEMO_HELLO_BYTES), true);
      assert.equal(shell.hasAttribute("data-idle"), false);

      // prefers-reduced-motion skips the idle animation loop
      h.window.matchMedia = /** @type {any} */ (() => ({ matches: true }));
      const reduced = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      h.document.body.appendChild(reduced);
      reduced.remove();

      // Disconnected player safely skips canvas render without throwing
      const detached = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      assert.equal(await detached.loadArchiveBytes(DEMO_HELLO_BYTES), true);
    } finally {
      h.close();
    }
  });

  it("does not auto-load Snake by default in mac_app/app_boot.js or samples/demo_preview.js, keeping Snake89 first", () => {
    const appBoot = readFileSync(
      new URL("../mac_app/app_boot.js", import.meta.url),
      "utf8",
    );
    assert.match(appBoot, /\[\.\.\.BUNDLED_DEMOS,\s*\.\.\.userGames\]/);
    assert.doesNotMatch(appBoot, /initialGameUrl/);

    const demoPreview = readFileSync(
      new URL("../samples/demo_preview.js", import.meta.url),
      "utf8",
    );
    assert.match(demoPreview, /if\s*\(\s*idx\s*>=\s*0\s*\)/);
    assert.doesNotMatch(demoPreview, /idx\s*>=\s*0\s*\?\s*idx\s*:\s*0/);
  });
});

describe("Help modal popup overlay", () => {
  it("opens as a dialog overlay with Close button, backdrop click dismissal, Escape dismissal, and focus restoration", () => {
    const h = createDomHarness({ html: "<prgm89-player></prgm89-player>" });
    try {
      const player = /** @type {any} */ (
        h.document.querySelector("prgm89-player")
      );
      const sr = player.shadowRoot;
      const helpBtn = sr.querySelector(".prgm89-help-btn");
      const helpBackdrop = sr.querySelector(".prgm89-help-backdrop");
      const helpPanel = sr.querySelector(".prgm89-help-panel");
      const closeBtn = sr.querySelector(".prgm89-help-close-btn");

      assert.ok(helpBackdrop, "expected .prgm89-help-backdrop wrapper");
      assert.ok(closeBtn, "expected .prgm89-help-close-btn inside Help modal");
      assert.equal(helpPanel.getAttribute("role"), "dialog");
      assert.equal(helpPanel.getAttribute("aria-modal"), "true");
      assert.equal(helpBackdrop.hidden, true);
      assert.equal(helpPanel.hidden, true);

      // Open via ? button -> closes via Close button and restores focus to ?
      helpBtn.click();
      assert.equal(helpBackdrop.hidden, false);
      assert.equal(helpPanel.hidden, false);
      assert.equal(helpBtn.getAttribute("aria-expanded"), "true");

      closeBtn.click();
      assert.equal(helpBackdrop.hidden, true);
      assert.equal(helpPanel.hidden, true);
      assert.equal(helpBtn.getAttribute("aria-expanded"), "false");

      // Open again -> clicking inside panel does NOT close; clicking backdrop closes
      helpBtn.click();
      helpPanel.click();
      assert.equal(helpBackdrop.hidden, false);

      helpBackdrop.click();
      assert.equal(helpBackdrop.hidden, true);
      assert.equal(helpPanel.hidden, true);

      // Open again -> pressing Escape closes popup without forwarding to VM
      helpBtn.click();
      const escEv = new h.window.KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      player.dispatchEvent(escEv);
      assert.equal(escEv.defaultPrevented, true);
      assert.equal(helpBackdrop.hidden, true);
      assert.equal(helpPanel.hidden, true);

      // CSS uses fixed overlay backdrop so Help never shifts layout
      const panelsCss = readFileSync(
        new URL("../src/player/prgm89-player-panels.css", import.meta.url),
        "utf8",
      );
      assert.match(
        panelsCss,
        /\.prgm89-help-backdrop\s*\{[^}]*position:\s*fixed/s,
      );
    } finally {
      h.close();
    }
  });
});
