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
import { createIdleSplashAnimator } from "./idle_screen.js";
import { renderInspectorPanel } from "./inspector_panel.js";
import { isErrorRecoveryKey } from "./keymap.js";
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
    /** @type {boolean} */ #inErrorState = false;
    /** @type {number | null} */ #rafId = null;
    /** @type {ReturnType<typeof createIdleSplashAnimator>} */ #idleAnim;
    #timing = createFrameTiming();
    /** @type {StepStatus | null} */ #waitStatus = null;
    #archiveLoadSeq = 0;
    /** @type {ReturnType<typeof wirePlayerEvents> | null} */ #events = null;
    /** @type {import("./export_png.js").ExportPngHook | null} */ onExportPng =
      null;
    /** @type {import("./session_actions.js").SaveToLibraryHook | null} */ onSaveToLibrary =
      null;

    constructor() {
      super();
      const shadow = this.attachShadow({ mode: "open" });
      this.#refs = buildPlayerDom(shadow, PLAYER_STYLESHEET_URLS);
      this.#skinCtrl = createSkinController(this.#refs, this.#syncSkin);
      const getView = () => this.#getView();
      this.#idleAnim = createIdleSplashAnimator(getView, (frame) => {
        this.#adapter?.render(frame);
        this.#skinCtrl.renderLcd();
      });
      this.#display = createDisplayState(
        this.#refs,
        this.#skinCtrl,
        getView,
        () => this.#adapter,
      );
      this.#session = createSessionController(this.#refs, {
        getView,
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
          this.#skinCtrl.loadLocalBytes(b, n, getView(), this.#onSkin, s),
        syncGameValue: () => this.#events?.syncGameValue(),
        syncSkinValue: this.#syncSkin,
        setControlsHint: (t) => this.setControlsHint(t),
        onSnapshotRestored: () => this.#handleSnapshotRestored(),
      });
    }

    /** @returns {GameCatalogItem[]} */ get games() {
      return this.#games;
    }
    /** @param {GameCatalogItem[]} list */ set games(list) {
      this.#games = Array.isArray(list) ? [...list] : [];
      renderGameOptions(this.#refs.gameSelect, this.#games);
      this.#events?.syncGameValue();
    }
    /** @returns {SkinCatalogItem[]} */ get skins() {
      return this.#skinCtrl.getSkins();
    }
    /** @param {SkinCatalogItem[]} list */ set skins(list) {
      this.#skinCtrl.setSkins(list);
      this.#restoreSavedSkin();
    }
    /** @param {RuntimeBackend} backend */ registerBackend(backend) {
      this.#backends.unshift(backend);
    }

    /** @returns {import("./prefs.js").SpeedMode} */ getSpeed() {
      return this.#display.getSpeed();
    }
    /** @param {string} mode */ setSpeed(mode) {
      this.#display.setSpeed(mode);
    }
    /** @returns {import("../display/canvas.js").PaletteName} */ getPalette() {
      return this.#display.getPalette();
    }
    /** @param {string} name */ setPalette(name) {
      this.#display.setPalette(name);
    }
    /** @returns {"cropped" | "full"} */ getSkinFraming() {
      return this.#display.getSkinFraming();
    }
    /** @param {string} mode */ setSkinFraming(mode) {
      this.#display.setSkinFraming(mode);
    }
    /** @returns {boolean} */ getGrid() {
      return this.#display.getGrid();
    }
    /** @param {boolean} enabled */ setGrid(enabled) {
      this.#display.setGrid(enabled);
    }
    /** @returns {number} */ getContrast() {
      return this.#display.getContrast();
    }
    /** @param {number} level */ setContrast(level) {
      this.#display.setContrast(level);
    }
    /** @param {number} delta @returns {number} */ adjustContrast(delta) {
      return this.#display.adjustContrast(delta);
    }
    /** @returns {boolean} */ isPaused() {
      return this.#paused;
    }
    /** @returns {boolean} */ quickSave() {
      return this.#session.quickSave();
    }
    /** @returns {boolean} */ quickLoad() {
      return this.#session.quickLoad();
    }
    /** @returns {Promise<boolean>} */ keepInLibrary() {
      return this.#session.keepInLibrary();
    }
    /** @returns {Promise<number>} */ restoreLibrary() {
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
        if (!this.#waitStatus && !this.#inErrorState) this.#scheduleLoop();
      }
    }

    /** @param {string} [text] */
    setControlsHint(text) {
      setControlsHintText(this.#refs.controlsHint, text);
    }
    /** @returns {Promise<boolean>} */
    exportPng() {
      const c = this.#refs.canvas;
      return exportLcdPng(
        c,
        this.ownerDocument,
        this.#getView(),
        undefined,
        this.onExportPng,
      );
    }

    connectedCallback() {
      if (!this.hasAttribute("tabindex")) this.tabIndex = 0;
      const view = this.#getView();
      if (!this.#events) {
        this.#display.loadFromStorage(
          this.hasAttribute("speed"),
          this.hasAttribute("palette"),
        );
      }
      this.#adapter ??= createCanvasAdapter(
        this.#refs.canvas,
        this.#display.getAdapterOptions(),
      );
      this.#skinCtrl.ensureRenderer(view);
      if (!this.#events) {
        const be = () => /** @type {RuntimeBackend} */ (this.#activeBackend);
        this.#events = wirePlayerEvents(this, this.#refs, {
          setSpeed: (mode) => this.#display.setSpeed(mode),
          setPalette: (name) => this.#display.setPalette(name),
          setSkinFraming: (mode) => this.#display.setSkinFraming(mode),
          toggleSkinFraming: () => this.#display.toggleSkinFraming(),
          toggleGrid: () => this.setGrid(!this.getGrid()),
          togglePause: () => this.setPaused(!this.#paused),
          adjustContrast: (delta) => this.adjustContrast(delta),
          onInspectorOpen: () => this.#refreshInspector(),
          onSkinSelected: (name) => this.#display.setSavedSkinName(name),
          selectToolbar: (label) => {
            be().selectToolbar(label);
            this.#resumeAfterUi();
          },
          selectPopup: (index) => {
            be().selectPopup(index);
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
      this.#refs.shell.setAttribute("data-idle", "true");
      this.#renderFrame();
      if (!this.#activeBackend) this.#idleAnim.start();
      const cat = this.getAttribute("data-catalog");
      void (cat ? this.loadCatalog(cat) : this.restoreLibrary());
    }

    disconnectedCallback() {
      this.#archiveLoadSeq += 1;
      this.#session.cancelCatalogLoad();
      this.#idleAnim.stop();
      this.#stopLoop();
      this.#events?.dispose();
      this.#events = null;
      this.#skinCtrl.dispose();
      this.#refs.builtinChassis.hidden = false;
      this.#refs.skinStage.hidden = true;
      for (const backend of this.#backends) backend.dispose();
      this.#activeBackend = null;
      this.#waitStatus = null;
      this.#inErrorState = false;
      clearStatusBanner(this.#refs.statusBanner);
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
        this.#inErrorState = false;
        if (!this.#activeBackend && res.sourceText !== undefined) {
          this.#sourceText = res.sourceText;
        }
        this.#refreshInspector();
        setStatusBanner(this.#refs.statusBanner, res.message, res.level);
        return false;
      }
      const loaded = res.backend.load(res.unpacked, res.entry);
      if (!loaded.ok) {
        this.#inErrorState = false;
        const msg = `Load error: ${loaded.error.message}`;
        setStatusBanner(this.#refs.statusBanner, msg, "error");
        return false;
      }
      this.#stopLoop();
      this.#waitStatus = null;
      this.#activeBackend = res.backend;
      this.#refs.shell.removeAttribute("data-idle");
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
      this.#events?.clearModifier();
      this.#waitStatus = null;
      this.#activeBackend.reset();
      this.#startExecution();
    }
    /** Clear persisted save state for the active backend and reset execution. */
    resetSave() {
      if (!this.#activeBackend) return;
      this.#activeBackend.resetSave();
      this.reset();
      const msg = "Saved program data cleared.";
      setStatusBanner(this.#refs.statusBanner, msg, "info");
    }
    /** @param {number} keycode */
    sendKey(keycode) {
      if (!this.#activeBackend) return;
      if (this.#inErrorState) {
        if (isErrorRecoveryKey(keycode)) this.#recoverFromError();
        return;
      }
      const wasWaiting = this.#waitStatus !== null;
      this.#activeBackend.sendKey(keycode);
      const status = wasWaiting ? this.#activeBackend.step(0) : null;
      this.#renderFrame();
      if (status) this.#applyStepStatus(status);
    }
    /** Advance the active backend by one animation frame budget and render. */
    stepFrame() {
      this.#rafId = null;
      if (!this.#activeBackend || this.#paused) return;
      const now = () => this.#getView().performance.now();
      const status = stepWithBudget(
        this.#activeBackend,
        this.#display.getSpeed(),
        now,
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
        this.#inErrorState = false;
        if (!this.#paused) this.#scheduleLoop();
        return;
      }
      resetFrameTiming(this.#timing);
      this.#waitStatus = status.state.startsWith("waiting_") ? status : null;
      this.#inErrorState = status.state === "error";
      if (status.state === "error") {
        const msg = formatRuntimeError(status.error);
        const onClick = () => this.#recoverFromError();
        setStatusBanner(this.#refs.statusBanner, msg, "error", {
          label: "Restart",
          onClick,
        });
      }
    }
    #recoverFromError() {
      this.reset();
      this.focus({ preventScroll: true });
    }

    #handleSnapshotRestored() {
      this.#stopLoop();
      this.#events?.clearModifier();
      const src = this.#activeBackend?.getSourceText?.();
      if (src !== undefined) this.#sourceText = src;
      const be = /** @type {RuntimeBackend} */ (this.#activeBackend);
      const status = be.step(0);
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
      if (!this.#adapter) return;
      const pixels = this.#activeBackend
        ? this.#activeBackend.getFramebuffer()
        : this.#idleAnim.renderStatic();
      this.#adapter.render(pixels);
      this.#skinCtrl.renderLcd();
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
      this.#idleAnim.stop();
      this.#inErrorState = false;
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
