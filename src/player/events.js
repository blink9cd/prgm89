/**
 * DOM, pointer, drag-and-drop, and focus-scoped keyboard event wiring
 * for `<prgm89-player>`.
 */

import { clearStatusBanner, setStatusBanner } from "./dom.js";
import {
  TI89_KEYS,
  applyLatchedModifier,
  keycodeToLatchModifier,
  mapKeyboardEvent,
} from "./keymap.js";
import {
  dispatchLcdPoint,
  isButtonActivationKey,
  isTextInputTarget,
} from "./ui_bridge.js";

/**
 * @typedef {import("../backend.js").StepStatus} StepStatus
 * @typedef {import("../display/canvas.js").CanvasAdapter} CanvasAdapter
 * @typedef {import("./dom.js").PlayerDomRefs} PlayerDomRefs
 * @typedef {import("./loader.js").GameCatalogItem} GameCatalogItem
 * @typedef {import("./skin_view.js").SkinCatalogItem} SkinCatalogItem
 * @typedef {import("./skin_view.js").SkinController} SkinController
 * @typedef {import("./skin_view.js").SkinRenderer} SkinRenderer
 */

/**
 * Public `<prgm89-player>` host methods invoked by {@link wirePlayerEvents}.
 *
 * @typedef {HTMLElement & {
 *   games: GameCatalogItem[],
 *   skins: SkinCatalogItem[],
 *   loadArchiveBytes: (bytes: Uint8Array, entry?: string) => Promise<boolean>,
 *   loadFromUrl: (url: string, entry?: string) => Promise<boolean>,
 *   loadFile: (file: File) => Promise<boolean>,
 *   loadSkinBytes: (bytes: Uint8Array) => Promise<boolean>,
 *   loadSkinFromUrl: (url: string) => Promise<boolean>,
 *   loadSkinFile: (file: File) => Promise<boolean>,
 *   clearSkin: () => void,
 *   reset: () => void,
 *   resetSave: () => void,
 *   quickSave: () => boolean,
 *   quickLoad: () => boolean,
 *   keepInLibrary: () => Promise<boolean>,
 *   exportPng: () => Promise<boolean>,
 *   setControlsHint: (text: string) => void,
 *   sendKey: (keycode: number) => void,
 * }} PlayerHostElement
 */

/**
 * Private callback hooks supplied by `Prgm89PlayerElement` to {@link wirePlayerEvents}.
 *
 * @typedef {object} PlayerEventHandlers
 * @property {(mode: string) => void} setSpeed
 * @property {(name: string) => void} setPalette
 * @property {(mode: string) => void} setSkinFraming
 * @property {() => void} toggleSkinFraming
 * @property {() => void} toggleGrid
 * @property {() => void} togglePause
 * @property {(delta: number) => number} adjustContrast
 * @property {() => void} onInspectorOpen
 * @property {(name: string) => void} onSkinSelected
 * @property {(label: string) => void} selectToolbar
 * @property {(index: number) => void} selectPopup
 * @property {() => CanvasAdapter} getAdapter
 * @property {() => SkinController} getSkinController
 * @property {() => SkinRenderer} getSkinRenderer
 * @property {() => StepStatus | null} getWaitStatus
 */

/** Visual flash duration in milliseconds for physical keyboard and skin presses. */
const KEY_FLASH_MS = 120;
/** Auto-revert delay in milliseconds for the 2-step Reset Save confirmation. */
const RESET_CONFIRM_MS = 3000;
/** Accessible polite status announcement when Reset Save arms. */
const RESET_ARMED_MSG = "Press Reset Save again to confirm.";

/**
 * Attach all interactive DOM event listeners to `<prgm89-player>`.
 *
 * @param {PlayerHostElement} host - `<prgm89-player>` custom element host.
 * @param {PlayerDomRefs} refs - Shadow DOM element references.
 * @param {PlayerEventHandlers} handlers - Element action callbacks.
 * @returns {{ dispose: () => void, clearModifier: () => void, syncGameValue: () => void, syncSkinValue: () => void }} Cleanup and state-sync handle.
 */
export function wirePlayerEvents(host, refs, handlers) {
  /** @type {Array<() => void>} */
  const unbind = [];
  /** @type {Map<number, { btn: Element, id: number }>} */
  const flashTimers = new Map();
  /** @type {number | null} */
  let resetConfirmTimer = null;
  let resetArmed = false;
  /** @type {import("./keymap.js").LatchModifier} */
  let latchedModifier = null;
  let lastGameValue = refs.gameSelect.value;
  let lastSkinValue = refs.skinSelect.value;

  const secondBtn = refs.shell.querySelector(
    `button[data-keycode="${TI89_KEYS.SECOND}"]`,
  );
  const alphaBtn = refs.shell.querySelector(
    `button[data-keycode="${TI89_KEYS.ALPHA}"]`,
  );
  const diamondBtn = refs.shell.querySelector(
    `button[data-keycode="${TI89_KEYS.DIAMOND}"]`,
  );

  /** @param {import("./keymap.js").LatchModifier} next */
  function setLatchedModifier(next) {
    latchedModifier = next;
    if (next) {
      refs.shell.setAttribute("data-modifier", next);
    } else {
      refs.shell.removeAttribute("data-modifier");
    }
    secondBtn?.classList.toggle("prgm89-key-latched", next === "2nd");
    secondBtn?.setAttribute("aria-pressed", String(next === "2nd"));
    alphaBtn?.classList.toggle("prgm89-key-latched", next === "alpha");
    alphaBtn?.setAttribute("aria-pressed", String(next === "alpha"));
    diamondBtn?.classList.toggle("prgm89-key-latched", next === "diamond");
    diamondBtn?.setAttribute("aria-pressed", String(next === "diamond"));
  }

  /** @param {number} keycode */
  function dispatchKeyInput(keycode) {
    const mod = keycodeToLatchModifier(keycode);
    if (mod !== null) {
      setLatchedModifier(latchedModifier === mod ? null : mod);
      return;
    }
    if (
      latchedModifier === "diamond" &&
      (keycode === TI89_KEYS.PLUS || keycode === TI89_KEYS.MINUS)
    ) {
      setLatchedModifier(null);
      handlers.adjustContrast(keycode === TI89_KEYS.PLUS ? 1 : -1);
      return;
    }
    const effective = applyLatchedModifier(keycode, latchedModifier);
    if (latchedModifier !== null) {
      setLatchedModifier(null);
    }
    host.sendKey(effective);
  }

  const getView = () => /** @type {Window} */ (host.ownerDocument.defaultView);

  /**
   * @param {EventTarget} target
   * @param {string} type
   * @param {(event: any) => void} fn
   */
  function on(target, type, fn) {
    target.addEventListener(type, fn);
    unbind.push(() => target.removeEventListener(type, fn));
  }

  function disarmResetSave() {
    if (resetConfirmTimer !== null) {
      getView().clearTimeout(resetConfirmTimer);
      resetConfirmTimer = null;
    }
    resetArmed = false;
    refs.resetSaveBtn.textContent = "Reset Save";
    refs.resetSaveBtn.classList.remove("prgm89-btn-armed");
    const statusEl = refs.statusBanner.querySelector(".prgm89-status-text");
    if (statusEl?.textContent === RESET_ARMED_MSG)
      clearStatusBanner(refs.statusBanner);
  }

  /** @param {number} keycode */
  function flashVirtualKey(keycode) {
    const btn = refs.shell.querySelector(`button[data-keycode="${keycode}"]`);
    if (!btn) {
      return;
    }
    const existing = flashTimers.get(keycode);
    if (existing) {
      getView().clearTimeout(existing.id);
    }
    btn.classList.add("prgm89-key-active");
    const id = getView().setTimeout(() => {
      btn.classList.remove("prgm89-key-active");
      flashTimers.delete(keycode);
    }, KEY_FLASH_MS);
    flashTimers.set(keycode, { btn, id });
  }

  on(refs.gameSelect, "change", async () => {
    const raw = refs.gameSelect.value;
    if (raw === "") {
      return;
    }
    const item = host.games[Number(raw)];
    if (!item?.bytes && !item?.url) {
      return;
    }
    const ok = item.bytes
      ? await host.loadArchiveBytes(item.bytes, item.entry)
      : await host.loadFromUrl(/** @type {string} */ (item.url), item.entry);
    if (ok) {
      lastGameValue = raw;
      setLatchedModifier(null);
      host.setControlsHint(item.controls ?? "");
    } else if (refs.gameSelect.value === raw) {
      refs.gameSelect.value = lastGameValue;
    }
  });

  on(refs.skinSelect, "change", async () => {
    const raw = refs.skinSelect.value;
    if (raw === "") {
      lastSkinValue = "";
      host.clearSkin();
      return;
    }
    const item = host.skins[Number(raw)];
    if (!item?.bytes && !item?.url) {
      return;
    }
    const ok = item.bytes
      ? await host.loadSkinBytes(item.bytes)
      : await host.loadSkinFromUrl(/** @type {string} */ (item.url));
    if (ok) {
      lastSkinValue = raw;
      handlers.onSkinSelected(item.name);
    } else if (refs.skinSelect.value === raw) {
      refs.skinSelect.value = lastSkinValue;
    }
  });

  on(refs.loadBtn, "click", () => refs.fileInput.click());
  on(refs.fileInput, "change", () => {
    const file = refs.fileInput.files?.[0];
    refs.fileInput.value = "";
    if (file) void host.loadFile(file);
  });

  on(refs.loadSkinBtn, "click", () => refs.skinFileInput.click());
  on(refs.skinFileInput, "change", () => {
    const file = refs.skinFileInput.files?.[0];
    refs.skinFileInput.value = "";
    if (file) void host.loadSkinFile(file);
  });

  on(refs.speedSelect, "change", () =>
    handlers.setSpeed(refs.speedSelect.value),
  );
  on(refs.paletteSelect, "change", () =>
    handlers.setPalette(refs.paletteSelect.value),
  );
  on(refs.skinFramingSelect, "change", () =>
    handlers.setSkinFraming(refs.skinFramingSelect.value),
  );
  on(refs.cropBtn, "click", () => handlers.toggleSkinFraming());

  const setPopover = (
    /** @type {HTMLElement} */ panel,
    /** @type {HTMLButtonElement} */ btn,
    /** @type {boolean} */ open,
  ) => {
    panel.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
  };
  /** @param {boolean} open */
  const setToolsOpen = (open) => {
    if (open && !refs.sourceDrawer.hidden) setSourceOpen(false);
    setPopover(refs.toolsDrawer, refs.toolsBtn, open);
  };
  /** @param {boolean} open */
  const setSourceOpen = (open) => {
    if (open && !refs.toolsDrawer.hidden) setToolsOpen(false);
    setPopover(refs.sourceDrawer, refs.sourceBtn, open);
    if (open) handlers.onInspectorOpen();
  };
  const isHidden = (/** @type {HTMLElement} */ el) => Boolean(el.hidden);
  on(refs.toolsBtn, "click", () => setToolsOpen(isHidden(refs.toolsDrawer)));
  on(refs.toolsCloseBtn, "click", () => setToolsOpen(false));
  on(refs.sourceBtn, "click", () => setSourceOpen(isHidden(refs.sourceDrawer)));
  on(refs.sourceCloseBtn, "click", () => setSourceOpen(false));
  on(refs.shell, "click", (/** @type {MouseEvent} */ e) => {
    if (e.target && refs.utilityBar.contains(/** @type {Node} */ (e.target)))
      return;
    if (!refs.toolsDrawer.hidden) setToolsOpen(false);
    if (!refs.sourceDrawer.hidden) setSourceOpen(false);
  });

  /** @param {boolean} open */
  function setHelpOpen(open) {
    refs.helpBackdrop.hidden = !open;
    refs.helpPanel.hidden = !open;
    refs.helpBtn.setAttribute("aria-expanded", String(open));
    (open ? refs.helpCloseBtn : refs.helpBtn).focus({ preventScroll: true });
  }
  const toggleHelpPanel = () => setHelpOpen(Boolean(refs.helpPanel.hidden));
  on(refs.helpBtn, "click", toggleHelpPanel);
  on(refs.helpCloseBtn, "click", () => setHelpOpen(false));
  on(refs.helpBackdrop, "click", (/** @type {MouseEvent} */ event) => {
    if (event.target === refs.helpBackdrop) setHelpOpen(false);
  });
  on(refs.keepLibraryBtn, "click", () => void host.keepInLibrary());
  on(refs.quickSaveBtn, "click", () => host.quickSave());
  on(refs.quickLoadBtn, "click", () => host.quickLoad());
  on(refs.gridBtn, "click", () => handlers.toggleGrid());
  on(refs.contrastDecBtn, "click", () => handlers.adjustContrast(-1));
  on(refs.contrastIncBtn, "click", () => handlers.adjustContrast(1));
  on(refs.pauseBtn, "click", () => handlers.togglePause());
  on(refs.resetBtn, "click", () => {
    setLatchedModifier(null);
    host.reset();
  });
  on(refs.savePngBtn, "click", () => void host.exportPng());

  on(refs.resetSaveBtn, "click", () => {
    if (!resetArmed) {
      resetArmed = true;
      refs.resetSaveBtn.textContent = "Confirm Reset?";
      refs.resetSaveBtn.classList.add("prgm89-btn-armed");
      setStatusBanner(refs.statusBanner, RESET_ARMED_MSG, "info");
      resetConfirmTimer = getView().setTimeout(
        disarmResetSave,
        RESET_CONFIRM_MS,
      );
      return;
    }
    disarmResetSave();
    setLatchedModifier(null);
    host.resetSave();
  });

  on(refs.resetSaveBtn, "blur", () => {
    if (resetArmed) disarmResetSave();
  });

  on(refs.numpadToggle, "click", () => {
    const nextOpen = refs.numpad.hidden;
    refs.numpad.hidden = !nextOpen;
    refs.numpadToggle.setAttribute("aria-expanded", String(nextOpen));
  });

  on(refs.chassis, "click", (/** @type {MouseEvent} */ event) => {
    const target = /** @type {Element | null} */ (event.target);
    if (event.detail !== 0) {
      host.focus({ preventScroll: true });
    }
    const btn = target?.closest("button[data-keycode]");
    if (btn) {
      dispatchKeyInput(Number(btn.getAttribute("data-keycode")));
    }
  });

  on(refs.chassis, "dragover", (/** @type {Event} */ event) => {
    event.preventDefault();
    refs.chassis.classList.add("prgm89-drop-active");
  });

  on(refs.chassis, "dragleave", (/** @type {DragEvent} */ event) => {
    const related = event.relatedTarget;
    if (
      related &&
      "nodeType" in related &&
      refs.chassis.contains(/** @type {Node} */ (related))
    ) {
      return;
    }
    refs.chassis.classList.remove("prgm89-drop-active");
  });

  on(refs.chassis, "drop", (/** @type {DragEvent} */ event) => {
    event.preventDefault();
    refs.chassis.classList.remove("prgm89-drop-active");
    const file = event.dataTransfer?.files?.[0];
    if (file) void host.loadFile(file);
  });

  const lcdActions = {
    sendKey: (/** @type {number} */ k) => host.sendKey(k),
    selectToolbar: handlers.selectToolbar,
    selectPopup: handlers.selectPopup,
  };

  on(refs.canvas, "click", (/** @type {MouseEvent} */ event) => {
    host.focus({ preventScroll: true });
    const point = handlers
      .getAdapter()
      .clientToLcd(event.clientX, event.clientY);
    if (point) {
      dispatchLcdPoint(point, handlers.getWaitStatus(), lcdActions);
    }
  });

  on(refs.skinCanvas, "pointermove", (/** @type {PointerEvent} */ event) => {
    const hit = handlers
      .getSkinRenderer()
      .hitTest(event.clientX, event.clientY);
    refs.skinCanvas.classList.toggle("prgm89-skin-hit", hit !== null);
  });
  on(refs.skinCanvas, "pointerdown", (/** @type {PointerEvent} */ event) => {
    const hit = handlers
      .getSkinRenderer()
      .hitTest(event.clientX, event.clientY);
    if (hit?.kind === "key")
      handlers.getSkinController().pressKeyRect(hit.rect);
  });
  on(refs.skinCanvas, "pointerup", () =>
    handlers.getSkinController().releaseKey(),
  );
  on(refs.skinCanvas, "pointercancel", () =>
    handlers.getSkinController().releaseKey(),
  );
  on(refs.skinCanvas, "pointerleave", () => {
    refs.skinCanvas.classList.remove("prgm89-skin-hit");
    handlers.getSkinController().releaseKey();
  });
  on(refs.skinCanvas, "click", (/** @type {MouseEvent} */ event) => {
    host.focus({ preventScroll: true });
    const hit = handlers
      .getSkinRenderer()
      .hitTest(event.clientX, event.clientY);
    if (!hit) return;
    if (hit.kind === "lcd") {
      dispatchLcdPoint(hit.point, handlers.getWaitStatus(), lcdActions);
    } else {
      dispatchKeyInput(hit.keycode);
    }
  });

  on(host, "keydown", (/** @type {KeyboardEvent} */ event) => {
    const focused =
      host.ownerDocument.activeElement === host ||
      Boolean(host.shadowRoot?.activeElement);
    if (!focused || isTextInputTarget(event) || isButtonActivationKey(event)) {
      return;
    }
    if (event.key === "Escape") {
      if (!refs.helpPanel.hidden) {
        event.preventDefault();
        setHelpOpen(false);
        return;
      }
      if (!refs.toolsDrawer.hidden) {
        event.preventDefault();
        setToolsOpen(false);
        return;
      }
      if (!refs.sourceDrawer.hidden) {
        event.preventDefault();
        setSourceOpen(false);
        return;
      }
    }
    if (
      event.key === "?" &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      event.preventDefault();
      toggleHelpPanel();
      return;
    }
    const mapped = mapKeyboardEvent(event);
    if (!mapped) {
      return;
    }
    event.preventDefault();
    flashVirtualKey(mapped.keycode);
    if (!refs.skinStage.hidden) {
      handlers.getSkinController().flashKeycode(mapped.keycode);
    }
    dispatchKeyInput(mapped.keycode);
  });

  return {
    clearModifier: () => setLatchedModifier(null),
    syncGameValue: () => {
      lastGameValue = refs.gameSelect.value;
    },
    syncSkinValue: () => {
      lastSkinValue = refs.skinSelect.value;
    },
    dispose: () => {
      for (const off of unbind) {
        off();
      }
      disarmResetSave();
      setLatchedModifier(null);
      const view = getView();
      for (const { btn, id } of flashTimers.values()) {
        view.clearTimeout(id);
        btn.classList.remove("prgm89-key-active");
      }
      flashTimers.clear();
    },
  };
}
