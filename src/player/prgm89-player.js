/**
 * `<prgm89-player>` Shadow DOM Web Component.
 *
 * Connects archive unpacking, pluggable `RuntimeBackend` execution, 160x100
 * LCD canvas rendering, native in-LCD UI interaction, and focus-scoped
 * keyboard/pointer input inside a strict-CSP Shadow DOM shell.
 */

import { createCanvasAdapter } from "../display/canvas.js";
import { createBasicBackend } from "../vm/index.js";
import { createDisplayState } from "./display_state.js";
import {
  PLAYER_STYLESHEET_URLS,
  buildPlayerDom,
  clearStatusBanner,
  renderGameOptions,
  setControlsHintText,
  setStatusBanner,
} from "./dom.js";
import { wirePlayerEvents } from "./events.js";
import { exportLcdPng } from "./export_png.js";
import { renderInspectorPanel } from "./inspector_panel.js";
import {
  createFrameTiming,
  formatRuntimeError,
  resetFrameTiming,
  resolveFetch,
  stepWithBudget,
  unpackAndResolveArchive,
} from "./loader.js";
import { createSessionController } from "./session_actions.js";
import { createSkinController } from "./skin_view.js";

/**
 * @typedef {import("../backend.js").RuntimeBackend} RuntimeBackend
 * @typedef {import("../backend.js").StepStatus} StepStatus
 * @typedef {import("../display/canvas.js").CanvasAdapter} CanvasAdapter
 * @typedef {import("./loader.js").GameCatalogItem} GameCatalogItem
 * @typedef {import("./skin_view.js").SkinCatalogItem} SkinCatalogItem
 * @typedef {import("./skin_view.js").SkinRenderer} SkinRenderer
 */

/**
 * Create the `Prgm89PlayerElement` custom element class extending `BaseElement`.
 *
 * @param {typeof HTMLElement} BaseElement - Host `HTMLElement` constructor.
 */
export function createPlayerClass(BaseElement) {
  return class Prgm89PlayerElement extends BaseElement {
    static get observedAttributes() {
      return ["data-catalog", "palette", "speed"];
    }

    /** @type {import("./dom.js").PlayerDomRefs} */ #refs;
    /** @type {import("./skin_view.js").SkinController} */ #skinCtrl;
    /** @type {import("./display_state.js").PlayerDisplayState} */ #display;
    /** @type {ReturnType<typeof createSessionController>} */ #session;
    /** @type {CanvasAdapter | null} */ #adapter = null;
    /** @type {RuntimeBackend[]} */ #backends = [createBasicBackend()];
    /** @type {RuntimeBackend | null} */ #activeBackend = null;
    /** @type {GameCatalogItem[]} */ #games = [];
    /** @type {string} */ #sourceText = "";
    /** @type {boolean} */ #paused = false;
    /** @type {number | null} */ #rafId = null;
    /** @type {import("./loader.js").FrameTimingState} */ #timing =
      createFrameTiming();
    /** @type {StepStatus | null} */ #waitStatus = null;
    /** @type {number} */ #archiveLoadSeq = 0;
    /** @type {ReturnType<typeof wirePlayerEvents> | null} */ #events = null;
    /** @type {import("./export_png.js").ExportPngHook | null} */ onExportPng =
      null;
    /** @type {import("./session_actions.js").SaveToLibraryHook | null} */ onSaveToLibrary =
      null;

    constructor() {
      super();
      this.#refs = buildPlayerDom(
        this.attachShadow({ mode: "open" }),
        PLAYER_STYLESHEET_URLS,
      );
      this.#skinCtrl = createSkinController(this.#refs, this.#syncSkin);
      this.#display = createDisplayState(
        this.#refs,
        this.#skinCtrl,
        () => this.#getView(),
        () => this.#adapter,
      );
      this.#session = createSessionController(this.#refs, {
        getView: () => this.#getView(),
        getActiveBackend: () => this.#activeBackend,
        getNativeSaveHook: () => this.onSaveToLibrary,
        getGames: () => this.#games,
        setGames: (list) => (this.games = list),
        getSkins: () => this.skins,
        setSkins: (list) => (this.skins = list),
        getActiveSkinName: () => this.#skinCtrl.getRenderer()?.getSkin()?.name,
        beginArchiveLoad: () => ++this.#archiveLoadSeq,
        isArchiveLoadCurrent: (seq) => seq === this.#archiveLoadSeq,
        beginSkinLoad: () => this.#skinCtrl.beginSkinLoad(),
        isSkinLoadCurrent: (seq) => this.#skinCtrl.isSkinLoadCurrent(seq),
        loadArchiveBytes: (b, e) => this.#applyArchiveBytes(b, e),
        loadSkinLocalBytes: (b, n, s) =>
          this.#skinCtrl.loadLocalBytes(b, n, this.#getView(), this.#onSkin, s),
        syncGameValue: () => this.#events?.syncGameValue(),
        syncSkinValue: this.#syncSkin,
        setControlsHint: (t) => this.setControlsHint(t),
        onSnapshotRestored: () => this.#handleSnapshotRestored(),
      });
    }

    /** @returns {GameCatalogItem[]} */
    get games() {
      return this.#games;
    }

    /** @param {GameCatalogItem[]} list */
    set games(list) {
      this.#games = Array.isArray(list) ? [...list] : [];
      renderGameOptions(this.#refs.gameSelect, this.#games);
      this.#events?.syncGameValue();
    }

    /** @returns {SkinCatalogItem[]} */
    get skins() {
      return this.#skinCtrl.getSkins();
    }

    /** @param {SkinCatalogItem[]} list */
    set skins(list) {
      this.#skinCtrl.setSkins(list);
      this.#restoreSavedSkin();
    }

    /** @param {RuntimeBackend} backend */
    registerBackend(backend) {
      this.#backends.unshift(backend);
    }

    /** @returns {import("./prefs.js").SpeedMode} */
    getSpeed() {
      return this.#display.getSpeed();
    }
    /** @param {string} mode */
    setSpeed(mode) {
      this.#display.setSpeed(mode);
    }
    /** @returns {import("../display/canvas.js").PaletteName} */
    getPalette() {
      return this.#display.getPalette();
    }
    /** @param {string} name */
    setPalette(name) {
      this.#display.setPalette(name);
    }
    /** @returns {boolean} */
    getGrid() {
      return this.#display.getGrid();
    }
    /** @param {boolean} enabled */
    setGrid(enabled) {
      this.#display.setGrid(enabled);
    }
    /** @returns {number} */
    getContrast() {
      return this.#display.getContrast();
    }
    /** @param {number} level */
    setContrast(level) {
      this.#display.setContrast(level);
    }
    /** @param {number} delta @returns {number} */
    adjustContrast(delta) {
      return this.#display.adjustContrast(delta);
    }
    /** @returns {boolean} */
    isPaused() {
      return this.#paused;
    }
    /** @returns {boolean} */
    quickSave() {
      return this.#session.quickSave();
    }
    /** @returns {boolean} */
    quickLoad() {
      return this.#session.quickLoad();
    }
    /** @returns {Promise<boolean>} */
    keepInLibrary() {
      return this.#session.keepInLibrary();
    }
    /** @returns {Promise<number>} */
    restoreLibrary() {
      return this.#session.restoreLibrary();
    }

    /** @param {boolean} paused */
    setPaused(paused) {
      const wasPaused = this.#paused;
      this.#paused = Boolean(paused);
      this.#refs.pauseBtn.textContent = this.#paused ? "Resume" : "Pause";
      this.#refs.pauseBtn.setAttribute("aria-pressed", String(this.#paused));
      if (this.#paused) this.#stopLoop();
      else if (wasPaused && this.#activeBackend && !this.#rafId) {
        if (!this.#waitStatus) this.#scheduleLoop();
      }
    }

    /** @param {string} [text] */
    setControlsHint(text) {
      setControlsHintText(this.#refs.controlsHint, text);
    }

    /** @returns {Promise<boolean>} */
    exportPng() {
      return exportLcdPng(
        this.#refs.canvas,
        this.ownerDocument,
        this.#getView(),
        undefined,
        this.onExportPng,
      );
    }

    connectedCallback() {
      if (!this.hasAttribute("tabindex")) this.tabIndex = 0;
      if (!this.#events) {
        this.#display.loadFromStorage(
          this.hasAttribute("speed"),
          this.hasAttribute("palette"),
        );
      }
      if (!this.#adapter) {
        this.#adapter = createCanvasAdapter(
          this.#refs.canvas,
          this.#display.getAdapterOptions(),
        );
      }
      this.#skinCtrl.ensureRenderer(this.#getView());
      if (!this.#events) {
        this.#events = wirePlayerEvents(this, this.#refs, {
          toggleSpeed: () => this.#display.cycleSpeed(),
          togglePalette: () => this.#display.togglePalette(),
          toggleGrid: () => this.setGrid(!this.getGrid()),
          togglePause: () => this.setPaused(!this.#paused),
          adjustContrast: (delta) => this.adjustContrast(delta),
          onInspectorOpen: () => this.#refreshInspector(),
          onSkinSelected: (name) => this.#display.setSavedSkinName(name),
          selectToolbar: (l) => {
            /** @type {RuntimeBackend} */ (this.#activeBackend).selectToolbar(
              l,
            );
            this.#resumeAfterUi();
          },
          selectPopup: (i) => {
            /** @type {RuntimeBackend} */ (this.#activeBackend).selectPopup(i);
            this.#resumeAfterUi();
          },
          getAdapter: () => /** @type {CanvasAdapter} */ (this.#adapter),
          getSkinController: () => this.#skinCtrl,
          getSkinRenderer: () =>
            /** @type {SkinRenderer} */ (this.#skinCtrl.getRenderer()),
          getWaitStatus: () => this.#waitStatus,
        });
      }
      this.#restoreSavedSkin();
      const catalogUrl = this.getAttribute("data-catalog");
      void (catalogUrl ? this.loadCatalog(catalogUrl) : this.restoreLibrary());
    }

    disconnectedCallback() {
      this.#archiveLoadSeq += 1;
      this.#session.cancelCatalogLoad();
      this.#stopLoop();
      this.#events?.dispose();
      this.#events = null;
      this.#skinCtrl.dispose();
      this.#refs.builtinChassis.hidden = false;
      this.#refs.skinStage.hidden = true;
      for (const backend of this.#backends) backend.dispose();
      this.#activeBackend = null;
      this.#waitStatus = null;
    }

    /** @param {string} name @param {string | null} oldValue @param {string | null} newValue */
    attributeChangedCallback(name, oldValue, newValue) {
      if (oldValue === newValue || newValue === null) return;
      if (name === "palette") this.setPalette(newValue);
      else if (name === "speed") this.setSpeed(newValue);
      else if (name === "data-catalog" && this.#events) {
        void this.loadCatalog(newValue);
      }
    }

    /** @param {Uint8Array} bytes @param {string} [entryName] @returns {Promise<boolean>} */
    async loadArchiveBytes(bytes, entryName) {
      this.#archiveLoadSeq += 1;
      return this.#applyArchiveBytes(bytes, entryName);
    }

    /** @param {Uint8Array} bytes @param {string} [entryName] @returns {boolean} */
    #applyArchiveBytes(bytes, entryName) {
      const res = unpackAndResolveArchive(bytes, this.#backends, entryName);
      if (!res.ok) {
        if (!this.#activeBackend && res.sourceText !== undefined) {
          this.#sourceText = res.sourceText;
        }
        this.#refreshInspector();
        this.#setBanner(res.message, res.level);
        return false;
      }
      const loaded = res.backend.load(res.unpacked, res.entry);
      if (!loaded.ok) {
        this.#setBanner(`Load error: ${loaded.error.message}`, "error");
        return false;
      }
      this.#stopLoop();
      this.#waitStatus = null;
      this.#activeBackend = res.backend;
      this.#sourceText = res.backend.getSourceText?.() || res.sourceText;
      this.#session.clearPendingLibrary();
      this.#startExecution();
      this.focus({ preventScroll: true });
      return true;
    }

    /** @param {string} url @param {string} [entryName] @returns {Promise<boolean>} */
    loadFromUrl(url, entryName) {
      return this.#session.loadFromUrl(url, entryName);
    }
    /** @param {File} file @returns {Promise<boolean>} */
    loadFile(file) {
      return this.#session.loadFile(file);
    }
    /** @param {Uint8Array} bytes @returns {Promise<boolean>} */
    loadSkinBytes(bytes) {
      return this.#skinCtrl.loadBytes(bytes, this.#getView(), this.#onSkin);
    }
    /** @param {string} url @returns {Promise<boolean>} */
    loadSkinFromUrl(url) {
      const v = this.#getView();
      return this.#skinCtrl.loadFromUrl(url, resolveFetch(v), v, this.#onSkin);
    }
    /** @param {File} file @returns {Promise<boolean>} */
    loadSkinFile(file) {
      return this.#session.loadSkinFile(file);
    }
    /** Revert to the built-in TI-89 hardware chassis. */
    clearSkin() {
      this.#skinCtrl.clear();
      this.#session.clearPendingLibrary();
      this.#display.setSavedSkinName("");
      this.focus({ preventScroll: true });
    }
    /** @param {string} url @returns {Promise<boolean>} */
    loadCatalog(url) {
      return this.#session.loadCatalog(url);
    }

    /** Reset the active backend execution state and resume stepping. */
    reset() {
      if (!this.#activeBackend) return;
      this.#stopLoop();
      this.#waitStatus = null;
      this.#activeBackend.reset();
      this.#startExecution();
    }

    /** Clear persisted save state for the active backend and reset execution. */
    resetSave() {
      if (!this.#activeBackend) return;
      this.#activeBackend.resetSave();
      this.reset();
      this.#setBanner("Saved program data cleared.", "info");
    }

    /** @param {number} keycode */
    sendKey(keycode) {
      if (!this.#activeBackend) return;
      const wasWaiting = this.#waitStatus !== null;
      this.#activeBackend.sendKey(keycode);
      const status = wasWaiting ? this.#activeBackend.step(0) : null;
      this.#renderFrame();
      if (status) {
        this.#applyStepStatus(status);
      }
    }

    /** Advance the active backend by one animation frame budget and render. */
    stepFrame() {
      this.#rafId = null;
      if (!this.#activeBackend || this.#paused) return;
      const view = this.#getView();
      const status = stepWithBudget(
        this.#activeBackend,
        this.#display.getSpeed(),
        () => view.performance.now(),
        this.#timing,
      );
      if (this.#timing.didStep) {
        this.#renderFrame();
        this.#refreshInspector();
      }
      this.#applyStepStatus(status);
    }

    /** @param {StepStatus} status */
    #applyStepStatus(status) {
      if (status.state === "running") {
        this.#waitStatus = null;
        if (!this.#paused) this.#scheduleLoop();
        return;
      }
      resetFrameTiming(this.#timing);
      this.#waitStatus = status.state.startsWith("waiting_") ? status : null;
      if (status.state === "error") {
        this.#setBanner(formatRuntimeError(status.error), "error");
      }
    }
    /** @param {string} msg @param {"info" | "warn" | "error"} level */
    #setBanner(msg, level) {
      setStatusBanner(this.#refs.statusBanner, msg, level);
    }

    #handleSnapshotRestored() {
      this.#stopLoop();
      this.#events?.clearModifier();
      const src = this.#activeBackend?.getSourceText?.();
      if (src !== undefined) this.#sourceText = src;
      const status = /** @type {RuntimeBackend} */ (this.#activeBackend).step(
        0,
      );
      this.#renderFrame();
      this.#refreshInspector();
      this.#applyStepStatus(status);
    }

    #restoreSavedSkin() {
      if (!this.#events) return;
      this.#display.restoreSavedSkin(
        (b) => this.loadSkinBytes(b),
        (u) => this.loadSkinFromUrl(u),
        this.#syncSkin,
      );
    }
    #syncSkin = () => this.#events?.syncSkinValue();

    #resumeAfterUi() {
      this.#waitStatus = null;
      this.#renderFrame();
      this.#scheduleLoop();
    }

    #onSkin = () => {
      this.#session.clearPendingLibrary();
      this.#renderFrame();
      this.focus({ preventScroll: true });
    };

    #renderFrame() {
      if (this.#adapter && this.#activeBackend) {
        this.#adapter.render(this.#activeBackend.getFramebuffer());
        this.#skinCtrl.renderLcd();
      }
    }

    #scheduleLoop() {
      this.#stopLoop(false);
      const view = this.#getView();
      this.#timing.lastFrameMs ??= view.performance.now();
      this.#rafId = view.requestAnimationFrame(() => this.stepFrame());
    }

    /** @param {boolean} [resetTiming] */
    #stopLoop(resetTiming = true) {
      if (this.#rafId !== null) {
        this.#getView().cancelAnimationFrame(this.#rafId);
        this.#rafId = null;
      }
      if (resetTiming) resetFrameTiming(this.#timing);
    }

    #refreshInspector() {
      if (this.#refs.sourceDrawer.hidden) return;
      const dbg = this.#activeBackend?.getDebugState?.() ?? null;
      renderInspectorPanel(this.#refs, this.#sourceText, dbg);
    }

    #startExecution() {
      clearStatusBanner(this.#refs.statusBanner);
      this.#renderFrame();
      this.#refreshInspector();
      this.setPaused(false);
      this.#scheduleLoop();
    }

    #getView() {
      return /** @type {Window} */ (this.ownerDocument.defaultView);
    }
  };
}
