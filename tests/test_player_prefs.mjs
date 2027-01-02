/**
 * Unit and JSDOM tests for `<prgm89-player>` preference persistence (`prefs.js`).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  PREFS_STORAGE_KEY,
  loadPlayerPrefs,
  resolveStorage,
  savePlayerPrefs,
} from "../src/player/prefs.js";
import {
  buildTestSkinBytes,
  createDomHarness,
  flushMicrotasks,
} from "./player_harness.mjs";

/**
 * Create a minimal in-memory `Storage`-like stub.
 *
 * @param {Record<string, string>} [initial]
 */
function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    /** @param {string} k */
    getItem(k) {
      return map.has(k) ? /** @type {string} */ (map.get(k)) : null;
    },
    /** @param {string} k @param {string} v */
    setItem(k, v) {
      map.set(k, String(v));
    },
    /** @param {string} k */
    removeItem(k) {
      map.delete(k);
    },
  };
}

describe("player preference persistence (prefs.js)", () => {
  it("loads defaults safely when storage is missing, corrupt, or throws", () => {
    assert.equal(PREFS_STORAGE_KEY, "prgm89:v1:prefs");
    const defaults = {
      speed: "authentic",
      palette: "classic",
      skinName: "",
      skinFraming: "cropped",
      grid: false,
      contrast: 0,
    };

    assert.deepEqual(loadPlayerPrefs(null), defaults);
    assert.deepEqual(loadPlayerPrefs(undefined), defaults);
    assert.deepEqual(loadPlayerPrefs(createMemoryStorage()), defaults);
    assert.deepEqual(
      loadPlayerPrefs(createMemoryStorage({ [PREFS_STORAGE_KEY]: "{bad" })),
      defaults,
    );
    assert.deepEqual(
      loadPlayerPrefs(createMemoryStorage({ [PREFS_STORAGE_KEY]: "null" })),
      defaults,
    );
    assert.deepEqual(
      loadPlayerPrefs(
        createMemoryStorage({
          [PREFS_STORAGE_KEY]: JSON.stringify({
            speed: "warp",
            palette: "neon",
            skinName: 42,
            grid: "yes",
            contrast: "loud",
          }),
        }),
      ),
      defaults,
    );

    const throwingStorage = {
      getItem() {
        throw new Error("denied");
      },
      setItem() {
        throw new Error("quota");
      },
    };
    assert.deepEqual(loadPlayerPrefs(throwingStorage), defaults);
    assert.equal(savePlayerPrefs(throwingStorage, defaults), false);
    assert.equal(savePlayerPrefs(null, defaults), false);
  });

  it("round-trips valid preferences and resolves window storage safely", () => {
    const store = createMemoryStorage();
    const prefs = {
      speed: /** @type {const} */ ("turbo"),
      palette: /** @type {const} */ ("highContrast"),
      skinName: "Ultra TI-89",
      skinFraming: /** @type {const} */ ("full"),
      grid: true,
      contrast: -2,
    };
    assert.equal(savePlayerPrefs(store, prefs), true);
    assert.deepEqual(loadPlayerPrefs(store), prefs);

    // Out-of-range contrast values in storage clamp to [-3, 3]
    store.setItem(
      PREFS_STORAGE_KEY,
      JSON.stringify({ ...prefs, contrast: 99, grid: 1 }),
    );
    assert.deepEqual(loadPlayerPrefs(store), {
      ...prefs,
      contrast: 3,
      grid: false,
    });

    assert.equal(resolveStorage(null), null);
    assert.equal(resolveStorage({}), null);
    assert.equal(
      resolveStorage({ localStorage: /** @type {any} */ (store) }),
      store,
    );
    const hostileView = {};
    Object.defineProperty(hostileView, "localStorage", {
      get() {
        throw new Error("SecurityError");
      },
    });
    assert.equal(resolveStorage(/** @type {any} */ (hostileView)), null);
  });

  it("restores saved speed, palette, and catalog skin on <prgm89-player> and persists toggles", async () => {
    const h = createDomHarness();
    try {
      const skinBytes = buildTestSkinBytes("Classic Silver");
      /** @type {any} */ (h.window).createImageBitmap = async () => ({
        width: 320,
        height: 640,
      });
      h.window.HTMLCanvasElement.prototype.getContext = function getContext(
        type,
      ) {
        if (type !== "2d") return null;
        return /** @type {any} */ ({
          imageSmoothingEnabled: true,
          createImageData: (w, c) => ({
            width: w,
            height: c,
            data: new Uint8ClampedArray(w * c * 4),
          }),
          putImageData() {},
          drawImage() {},
        });
      };

      h.window.localStorage.setItem(
        PREFS_STORAGE_KEY,
        JSON.stringify({
          speed: "turbo",
          palette: "highContrast",
          skinName: "Classic Silver",
        }),
      );

      const player = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      h.document.body.appendChild(player);

      assert.equal(player.getSpeed(), "turbo");
      assert.equal(player.getPalette(), "highContrast");

      // Setting skins with no match is a no-op, then matching skin restores
      player.skins = [{ name: "Unrelated", url: "/x.skn" }];
      assert.equal(
        player.shadowRoot.querySelector(".prgm89-skin-stage").hidden,
        true,
      );

      player.skins = [
        { name: "Other Skin", url: "/other.skn" },
        { name: "Classic Silver", bytes: skinBytes },
      ];
      await flushMicrotasks();
      assert.equal(
        player.shadowRoot.querySelector(".prgm89-skin-stage").hidden,
        false,
      );
      assert.equal(
        player.shadowRoot.querySelector(".prgm89-skin-select").value,
        "1",
      );

      // Re-setting skins while a skin is already active does not reload
      player.skins = [{ name: "Classic Silver", bytes: skinBytes }];

      // Changing speed, palette, framing dropdowns and clearing skin persists updated prefs
      const speedSel = player.shadowRoot.querySelector(".prgm89-speed-select");
      speedSel.value = "authentic";
      speedSel.dispatchEvent(new h.window.Event("change"));
      const palSel = player.shadowRoot.querySelector(".prgm89-palette-select");
      palSel.value = "classic";
      palSel.dispatchEvent(new h.window.Event("change"));
      const framingSel = player.shadowRoot.querySelector(
        ".prgm89-framing-select",
      );
      framingSel.value = "full";
      framingSel.dispatchEvent(new h.window.Event("change"));
      assert.equal(player.getSkinFraming(), "full");
      player.shadowRoot.querySelector(".prgm89-crop-btn").click();
      assert.equal(player.getSkinFraming(), "cropped");
      player.shadowRoot.querySelector(".prgm89-crop-btn").click();
      assert.equal(player.getSkinFraming(), "full");
      player.shadowRoot.querySelector(".prgm89-crop-btn").click();
      assert.equal(player.getSkinFraming(), "cropped");
      player.clearSkin();

      assert.deepEqual(loadPlayerPrefs(h.window.localStorage), {
        speed: "authentic",
        palette: "classic",
        skinName: "",
        skinFraming: "cropped",
        grid: false,
        contrast: 0,
      });

      // Programmatic setSpeed / setPalette persist when connected (matching setGrid / setContrast)
      player.setSpeed("fast");
      player.setPalette("highContrast");
      assert.equal(loadPlayerPrefs(h.window.localStorage).speed, "fast");
      assert.equal(
        loadPlayerPrefs(h.window.localStorage).palette,
        "highContrast",
      );
      player.setSpeed("authentic");
      player.setPalette("classic");

      // Selecting a URL skin from skinSelect persists its name
      /** @type {any} */ (h.window).fetch = async () => ({
        ok: true,
        arrayBuffer: async () => skinBytes.buffer.slice(0),
      });
      player.skins = [
        { name: "Other Skin", url: "/other.skn" },
        { name: "Inert Skin" },
      ];
      const skinSelect = player.shadowRoot.querySelector(".prgm89-skin-select");
      skinSelect.value = "0";
      skinSelect.dispatchEvent(new h.window.Event("change"));
      await flushMicrotasks();
      assert.equal(
        loadPlayerPrefs(h.window.localStorage).skinName,
        "Other Skin",
      );

      // URL-based saved skin restores on a fresh element too
      const player2 = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      player2.skins = [{ name: "Other Skin", url: "/other.skn" }];
      h.document.body.appendChild(player2);
      await flushMicrotasks();
      assert.equal(
        player2.shadowRoot.querySelector(".prgm89-skin-stage").hidden,
        false,
      );

      // Inert saved skin (no bytes/url) is safely ignored
      h.window.localStorage.setItem(
        PREFS_STORAGE_KEY,
        JSON.stringify({
          speed: "authentic",
          palette: "classic",
          skinName: "Inert Skin",
        }),
      );
      const player3 = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      player3.skins = [{ name: "Inert Skin" }];
      h.document.body.appendChild(player3);
      assert.equal(
        player3.shadowRoot.querySelector(".prgm89-skin-stage").hidden,
        true,
      );
    } finally {
      h.close();
    }
  });
});
