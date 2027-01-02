/**
 * Tests for runtime `.skn` skin rendering (`skin_view.js`) and `<prgm89-player>`
 * skin selection, upload, drag-and-drop, pointer mapping, and cleanup.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TI89_KEYS } from "../src/index.js";
import {
  createSkinRenderer,
  decodeSkinImage,
  fetchSkinBytes,
} from "../src/player/skin_view.js";
import {
  DEMO_HELLO_BYTES,
  buildJpeg,
  buildTestSkinBytes,
  createDomHarness,
  createMockBackend,
  flushMicrotasks,
} from "./player_harness.mjs";

describe("skin_view renderer and image decoding helpers", () => {
  it("decodes JPEG via createImageBitmap when available, and falls back to Image + objectURL", async () => {
    const jpeg = buildJpeg(100, 200);
    const bitmapToken = { width: 100, height: 200 };
    const decodedBitmap = await decodeSkinImage(jpeg, {
      createImageBitmap: async () => /** @type {any} */ (bitmapToken),
    });
    assert.equal(decodedBitmap.ok, true);
    if (decodedBitmap.ok) {
      assert.equal(decodedBitmap.image, bitmapToken);
      assert.equal(decodedBitmap.objectUrl, null);
    }

    const failBitmap = await decodeSkinImage(jpeg, {
      createImageBitmap: async () => {
        throw new Error("decode failed");
      },
    });
    assert.equal(failBitmap.ok, false);

    // Fallback via URL.createObjectURL + Image (success & error)
    /** @type {string[]} */
    const revoked = [];
    class FakeImageOk {
      set src(val) {
        this._src = val;
        queueMicrotask(() => this.onload?.());
      }
    }
    const fallbackOk = await decodeSkinImage(jpeg, {
      URL: /** @type {any} */ ({
        createObjectURL: () => "blob:skin-1",
        revokeObjectURL: (u) => revoked.push(u),
      }),
      Image: /** @type {any} */ (FakeImageOk),
    });
    assert.equal(fallbackOk.ok, true);
    if (fallbackOk.ok) {
      assert.equal(fallbackOk.objectUrl, "blob:skin-1");
    }

    class FakeImageErr {
      set src(val) {
        this._src = val;
        queueMicrotask(() => this.onerror?.());
      }
    }
    const fallbackErr = await decodeSkinImage(jpeg, {
      URL: /** @type {any} */ ({
        createObjectURL: () => "blob:skin-bad",
        revokeObjectURL: (u) => revoked.push(u),
      }),
      Image: /** @type {any} */ (FakeImageErr),
    });
    assert.equal(fallbackErr.ok, false);
    assert.deepEqual(revoked, ["blob:skin-bad"]);

    const noDecoder = await decodeSkinImage(jpeg, {});
    assert.equal(noDecoder.ok, false);
  });

  it("fetches skin bytes and rejects HTTP, network, or oversized responses", async () => {
    const okBytes = buildTestSkinBytes();
    const okRes = await fetchSkinBytes(
      /** @type {any} */ (
        async () => ({
          ok: true,
          status: 200,
          arrayBuffer: async () => okBytes.buffer,
        })
      ),
      "/skin.skn",
    );
    assert.equal(okRes.ok, true);

    const httpErr = await fetchSkinBytes(
      /** @type {any} */ (async () => ({ ok: false, status: 404 })),
      "/missing.skn",
    );
    assert.equal(httpErr.ok, false);

    const netErr = await fetchSkinBytes(
      /** @type {any} */ (
        async () => {
          throw new Error("offline");
        }
      ),
      "/offline.skn",
    );
    assert.equal(netErr.ok, false);

    const strErr = await fetchSkinBytes(
      /** @type {any} */ (
        async () => {
          throw "raw-error";
        }
      ),
      "/raw.skn",
    );
    assert.equal(strErr.ok, false);

    const hugeErr = await fetchSkinBytes(
      /** @type {any} */ (
        async () => ({
          ok: true,
          status: 200,
          arrayBuffer: async () => new ArrayBuffer(4 * 1024 * 1024 + 1),
        })
      ),
      "/huge.skn",
    );
    assert.equal(hugeErr.ok, false);
  });

  it("throws when 2D canvas context is unavailable and handles inactive hitTest/renderLcd", () => {
    const badCanvas = /** @type {any} */ ({ getContext: () => null });
    assert.throws(() => createSkinRenderer(badCanvas, badCanvas));

    /** @type {Array<unknown[]>} */
    const drawCalls = [];
    const mockCtx = {
      imageSmoothingEnabled: true,
      drawImage: (...args) => drawCalls.push(args),
    };
    const skinCanvas = /** @type {any} */ ({
      width: 0,
      height: 0,
      getContext: () => mockCtx,
      getBoundingClientRect: () => ({
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
        width: 0,
        height: 0,
      }),
    });
    const lcdCanvas = /** @type {any} */ ({ width: 160, height: 100 });
    const renderer = createSkinRenderer(skinCanvas, lcdCanvas);
    assert.equal(renderer.getSkin(), null);
    renderer.renderLcd();
    assert.equal(drawCalls.length, 0);
    assert.equal(renderer.hitTest(10, 10), null);
    // Activate with a fake objectUrl to exercise default URL.revokeObjectURL fallback
    renderer.setSkin(
      /** @type {any} */ ({
        width: 100,
        height: 200,
        lcdRect: { left: 10, top: 10, right: 90, bottom: 60 },
        keys: [],
      }),
      /** @type {any} */ ({}),
      "blob:default-revoke",
    );
    assert.equal(renderer.hitTest(-5, 10), null);
    renderer.dispose();
  });
});

describe("<prgm89-player> runtime skin loading, switching, and pointer routing", () => {
  it("loads skins via skins property, file picker, drag-and-drop, URL, and routes LCD/key clicks", async () => {
    const skinBytes = buildTestSkinBytes("Titanium Skin");
    const h = createDomHarness({
      fetchImpl: async (url) => {
        if (url === "/skins/ti89.skn") {
          return {
            ok: true,
            status: 200,
            arrayBuffer: async () =>
              skinBytes.buffer.slice(
                skinBytes.byteOffset,
                skinBytes.byteOffset + skinBytes.byteLength,
              ),
          };
        }
        return { ok: false, status: 404 };
      },
    });
    try {
      /** @type {string[]} */
      const revokedUrls = [];
      let drawImageCalls = 0;
      const origGetContext = h.window.HTMLCanvasElement.prototype.getContext;
      h.window.HTMLCanvasElement.prototype.getContext = function getContext(t) {
        const ctx = origGetContext.call(this, t);
        if (ctx) {
          ctx.drawImage = () => {
            drawImageCalls += 1;
          };
        }
        return ctx;
      };

      let urlSeq = 0;
      h.window.URL.createObjectURL = () => `blob:test-skin-${++urlSeq}`;
      h.window.URL.revokeObjectURL = (u) => revokedUrls.push(u);
      /** @type {any} */ (h.window).Image = class MockImg {
        set src(v) {
          this._src = v;
          queueMicrotask(() => this.onload?.());
        }
      };

      const player = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      const { backend, calls } = createMockBackend({
        statuses: [
          {
            state: "waiting_toolbar",
            spec: {
              menus: [{ label: "Game", items: [{ label: "New" }] }],
              openMenuIndex: 0,
              selectedItemIndex: 0,
            },
          },
          { state: "halted" },
        ],
      });
      player.registerBackend(backend);
      h.document.body.appendChild(player);

      await player.loadArchiveBytes(DEMO_HELLO_BYTES);
      h.flushRaf();

      const builtin = player.shadowRoot.querySelector(
        ".prgm89-builtin-chassis",
      );
      const skinStage = player.shadowRoot.querySelector(".prgm89-skin-stage");
      const skinCanvas = player.shadowRoot.querySelector(".prgm89-skin-canvas");
      const skinSelect = player.shadowRoot.querySelector(".prgm89-skin-select");
      const skinFileInput = player.shadowRoot.querySelector(
        ".prgm89-skin-file-input",
      );
      const loadSkinBtn = player.shadowRoot.querySelector(
        ".prgm89-load-skin-btn",
      );

      assert.equal(builtin.hidden, false);
      assert.equal(skinStage.hidden, true);
      assert.equal(player.querySelector("[style]"), null);
      assert.equal(player.shadowRoot.querySelector("[style]"), null);

      // Populate player.skins with bytes + url entries (and non-array fallback)
      player.skins = /** @type {any} */ (null);
      assert.deepEqual(player.skins, []);
      player.skins = [
        { name: "Bytes Skin", bytes: skinBytes },
        { name: "URL Skin", url: "/skins/ti89.skn" },
        { name: "Missing URL Skin", url: "/skins/missing.skn" },
        { name: "Empty Item" },
      ];
      assert.equal(skinSelect.options.length, 5);

      // Selecting an item with neither bytes nor url is a safe no-op
      skinSelect.value = "3";
      skinSelect.dispatchEvent(new h.window.Event("change"));

      // Select bytes skin
      skinSelect.value = "0";
      skinSelect.dispatchEvent(new h.window.Event("change"));
      await flushMicrotasks();

      assert.equal(builtin.hidden, true);
      assert.equal(skinStage.hidden, false);
      assert.ok(skinCanvas.width === 320 && skinCanvas.height < 640);
      player.setSkinFraming("full");
      assert.equal(skinCanvas.height, 640);
      assert.ok(drawImageCalls >= 2);

      // Map skinCanvas bounding rect 1:1 with natural 320x640 dimensions
      skinCanvas.getBoundingClientRect = () =>
        /** @type {any} */ ({
          left: 0,
          top: 0,
          right: 320,
          bottom: 640,
          width: 320,
          height: 640,
        });

      // Click ENTER key rect (200..280, 520..580)
      skinCanvas.dispatchEvent(
        new h.window.MouseEvent("click", { clientX: 240, clientY: 550 }),
      );
      assert.ok(
        calls.some(
          (c) => c.type === "sendKey" && c.payload === TI89_KEYS.ENTER,
        ),
      );

      // Click empty non-key skin area (0, 0) -> no key
      const keyCountBefore = calls.filter((c) => c.type === "sendKey").length;
      skinCanvas.dispatchEvent(
        new h.window.MouseEvent("click", { clientX: 5, clientY: 5 }),
      );
      assert.equal(
        calls.filter((c) => c.type === "sendKey").length,
        keyCountBefore,
      );

      // Click inside LCD rect on open toolbar item 0 (y=22 => sy = 60 + 0.22 * 150 = 93)
      skinCanvas.dispatchEvent(
        new h.window.MouseEvent("click", { clientX: 60, clientY: 93 }),
      );
      assert.ok(
        calls.some((c) => c.type === "selectToolbar" && c.payload === "New"),
      );

      // Switch to URL skin (revokes previous object URL)
      skinSelect.value = "1";
      skinSelect.dispatchEvent(new h.window.Event("change"));
      await flushMicrotasks();
      assert.equal(revokedUrls.length, 1);

      // Select missing URL skin -> error banner
      skinSelect.value = "2";
      skinSelect.dispatchEvent(new h.window.Event("change"));
      await flushMicrotasks();
      const status = player.shadowRoot.querySelector(".prgm89-status");
      assert.equal(status.hidden, false);

      // Switch back to Classic (PRGM-89)
      skinSelect.value = "";
      skinSelect.dispatchEvent(new h.window.Event("change"));
      assert.equal(builtin.hidden, false);
      assert.equal(skinStage.hidden, true);

      // Load .skn via Load .skn button & file picker
      let clicked = false;
      skinFileInput.click = () => {
        clicked = true;
      };
      loadSkinBtn.click();
      assert.equal(clicked, true);

      // Empty file change no-op
      skinFileInput.dispatchEvent(new h.window.Event("change"));

      // File picker change with a nameless skin falls back to filename
      const namelessSkinBytes = buildTestSkinBytes("");
      const pickerFile = {
        name: "MyCustom.skn",
        size: namelessSkinBytes.length,
        arrayBuffer: async () =>
          namelessSkinBytes.buffer.slice(
            namelessSkinBytes.byteOffset,
            namelessSkinBytes.byteOffset + namelessSkinBytes.byteLength,
          ),
      };
      let skinInputVal = "C:\\fakepath\\MyCustom.skn";
      Object.defineProperty(skinFileInput, "value", {
        configurable: true,
        get: () => skinInputVal,
        set: (v) => {
          skinInputVal = String(v);
        },
      });
      Object.defineProperty(skinFileInput, "files", {
        configurable: true,
        get: () => [pickerFile],
      });
      skinFileInput.dispatchEvent(new h.window.Event("change"));
      await flushMicrotasks();
      assert.equal(skinInputVal, "");
      assert.equal(player.skins[player.skins.length - 1].name, "MyCustom");

      // Reconnecting element reuses existing skin renderer without re-creating
      player.remove();
      h.document.body.appendChild(player);

      // Drag-and-drop .skn onto chassis
      const chassis = player.shadowRoot.querySelector(".prgm89-chassis");
      const sknFile = {
        name: "custom.skn",
        size: skinBytes.length,
        arrayBuffer: async () =>
          skinBytes.buffer.slice(
            skinBytes.byteOffset,
            skinBytes.byteOffset + skinBytes.byteLength,
          ),
      };
      const dropEv = new h.window.Event("drop", { cancelable: true });
      Object.defineProperty(dropEv, "dataTransfer", {
        value: { files: [sknFile] },
      });
      chassis.dispatchEvent(dropEv);
      await flushMicrotasks();
      assert.equal(skinStage.hidden, false);

      // Oversized .skn file and invalid .skn bytes produce error status
      const oversized = await player.loadSkinFile({
        name: "huge.skn",
        size: 5 * 1024 * 1024,
        arrayBuffer: async () => new ArrayBuffer(0),
      });
      assert.equal(oversized, false);

      const badSkn = await player.loadSkinBytes(new Uint8Array([1, 2, 3]));
      assert.equal(badSkn, false);

      // Failed JPEG image decode shows error banner
      /** @type {any} */ (h.window).Image = class MockImgFail {
        set src(v) {
          this._src = v;
          queueMicrotask(() => this.onerror?.());
        }
      };
      const badDecode = await player.loadSkinBytes(skinBytes);
      assert.equal(badDecode, false);

      // Disconnect cleans up active skin object URL
      player.remove();
      assert.ok(revokedUrls.length >= 2);
    } finally {
      h.close();
    }
  });

  it("syncs skinSelect in loadSkinFromUrl and clearSkin, and restores focus on clearSkin", async () => {
    const skinBytes = buildTestSkinBytes("Titanium Skin");
    const copyBuf = () =>
      skinBytes.buffer.slice(
        skinBytes.byteOffset,
        skinBytes.byteOffset + skinBytes.byteLength,
      );
    const h = createDomHarness({
      fetchImpl: async (url) => {
        if (url === "/skins/ti89.skn" || url === "/skins/unlisted.skn") {
          return { ok: true, status: 200, arrayBuffer: async () => copyBuf() };
        }
        if (url === "/skins/corrupt.skn") {
          return {
            ok: true,
            status: 200,
            arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
          };
        }
        return { ok: false, status: 404 };
      },
    });
    try {
      const origGetContext = h.window.HTMLCanvasElement.prototype.getContext;
      h.window.HTMLCanvasElement.prototype.getContext = function getContext(t) {
        const ctx = origGetContext.call(this, t);
        if (ctx) ctx.drawImage = () => {};
        return ctx;
      };
      /** @type {any} */ (h.window).createImageBitmap = async () => ({});

      const player = /** @type {any} */ (
        h.document.createElement("prgm89-player")
      );
      h.document.body.appendChild(player);
      const skinSelect = player.shadowRoot.querySelector(".prgm89-skin-select");
      player.skins = [
        { name: "First", url: "/skins/first.skn" },
        { name: "Titanium", url: "/skins/ti89.skn" },
      ];

      assert.equal(await player.loadSkinFromUrl("/skins/ti89.skn"), true);
      assert.equal(skinSelect.value, "1");
      assert.equal(await player.loadSkinFromUrl("/skins/unlisted.skn"), true);
      assert.equal(skinSelect.value, "1");
      assert.equal(await player.loadSkinFromUrl("/skins/corrupt.skn"), false);
      assert.equal(skinSelect.value, "1");

      player.blur();
      assert.notEqual(h.document.activeElement, player);
      player.clearSkin();
      assert.equal(skinSelect.value, "");
      assert.equal(h.document.activeElement, player);
    } finally {
      h.close();
    }
  });
});
