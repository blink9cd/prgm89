/**
 * Native in-LCD keyboard interaction handlers for TI-89 `Dialog`, `PopUp`,
 * and `Toolbar` wait states.
 *
 * Updates modal state and re-renders directly onto the 160x100 framebuffer
 * so every keystroke is reflected immediately without external DOM overlays.
 */

import { computeDialogLayout } from "../display/overlay_layout.js";

/**
 * @typedef {import("../backend.js").DialogResult} DialogResult
 * @typedef {import("../display/framebuffer.js").Framebuffer} Framebuffer
 * @typedef {import("../display/overlays.js").DialogSpec} DialogSpec
 * @typedef {import("../display/overlays.js").DialogState} DialogState
 * @typedef {import("./ui.js").ToolbarMenu} ToolbarMenu
 * @typedef {import("./ui.js").ToolbarSpec} ToolbarSpec
 * @typedef {import("./memory.js").VirtualMemory} VirtualMemory
 * @typedef {import("./memory.js").VmValue} VmValue
 * @typedef {import("./ui.js").WaitState} WaitState
 */

/**
 * Callbacks passed by the VM to {@link handleWaitKey} for state transitions.
 *
 * @typedef {object} WaitKeyHooks
 * @property {Framebuffer} fb - Active LCD framebuffer.
 * @property {(result: DialogResult) => void} submitDialog - Submit or cancel dialog.
 * @property {(label: string) => void} selectToolbar - Jump to selected toolbar label.
 * @property {(index: number) => void} selectPopup - Commit 1-based popup index (or `0`).
 * @property {() => void} dismissWait - Clear the active wait state without jumping.
 */

const KEY_ENTER = 13;
const KEY_NEGATE = 173;
const KEY_BACKSPACE = 257;
const KEY_CLEAR = 263;
const KEY_ESC = 264;
const KEY_F1 = 268;
const KEY_F7 = 274;
const KEY_LEFT = 337;
const KEY_UP = 338;
const KEY_RIGHT = 340;
const KEY_DOWN = 344;

/**
 * Initialize interactive {@link DialogState} from `spec` and current memory.
 *
 * Pre-populates existing `Request` strings and `DropDown` 1-based indices from
 * virtual memory, defaulting to `""` and `1` respectively.
 *
 * @param {DialogSpec} spec - Evaluated dialog specification.
 * @param {VirtualMemory} mem - Active virtual memory.
 * @param {Map<string, VmValue | undefined> | undefined} locals - Active local scope.
 * @returns {DialogState}
 */
export function initDialogState(spec, mem, locals) {
  /** @type {Map<string, string | number>} */
  const values = new Map();
  let focusIndex = 0;
  let foundInteractive = false;

  for (let i = 0; i < spec.items.length; i += 1) {
    const item = spec.items[i];
    if (item.type === "text") {
      continue;
    }
    if (!foundInteractive) {
      focusIndex = i;
      foundInteractive = true;
    }
    const existing = mem.getVar(item.variable, locals);
    if (item.type === "request") {
      values.set(
        item.variable,
        existing && existing.kind === "str" ? existing.value : "",
      );
    } else {
      const raw =
        existing && existing.kind === "num" ? Math.trunc(existing.value) : 1;
      const valid = raw >= 1 && raw <= item.choices.length ? raw : 1;
      values.set(item.variable, valid);
    }
  }

  return { focusIndex, values, openDropdown: false, dropdownIndex: 0 };
}

/**
 * Move dialog focus to the next or previous interactive item (`request`/`dropdown`).
 *
 * @param {DialogSpec} spec - Dialog specification.
 * @param {DialogState} state - Mutable dialog state.
 * @param {-1 | 1} delta - Direction (`-1` up, `1` down).
 */
function moveDialogFocus(spec, state, delta) {
  /** @type {number[]} */
  const interactive = [];
  for (let i = 0; i < spec.items.length; i += 1) {
    if (spec.items[i].type !== "text") {
      interactive.push(i);
    }
  }
  if (interactive.length === 0) {
    const current = state.scrollOffset ?? 0;
    const layout = computeDialogLayout(spec, 0, current);
    const maxScroll = Math.max(0, layout.totalRows - layout.maxItems);
    if (maxScroll > 0) {
      state.scrollOffset = Math.max(
        0,
        Math.min(maxScroll, layout.scrollStart + delta),
      );
    }
    return;
  }
  const pos = interactive.indexOf(state.focusIndex);
  if (delta === -1 && pos === 0) {
    const layout = computeDialogLayout(
      spec,
      state.focusIndex,
      state.scrollOffset,
    );
    if (layout.scrollStart > 0) {
      state.scrollOffset = layout.scrollStart - 1;
      return;
    }
  }
  if (delta === 1 && pos === interactive.length - 1) {
    const layout = computeDialogLayout(
      spec,
      state.focusIndex,
      state.scrollOffset,
    );
    const maxScroll = Math.max(0, layout.totalRows - layout.maxItems);
    if (layout.scrollStart < maxScroll) {
      state.scrollOffset = layout.scrollStart + 1;
      return;
    }
  }
  delete state.scrollOffset;
  const nextPos = (pos + delta + interactive.length) % interactive.length;
  state.focusIndex = interactive[nextPos];
}

/**
 * Handle a keycode while a `Dialog` dropdown choice list is expanded.
 *
 * @param {DialogSpec} spec - Dialog specification.
 * @param {DialogState} state - Mutable dialog state.
 * @param {Extract<DialogSpec["items"][number], { type: "dropdown" }>} item - Active dropdown item.
 * @param {number} keycode - Incoming TI-89 keycode.
 * @param {Framebuffer} fb - Active LCD framebuffer.
 */
function handleOpenDialogDropdownKey(spec, state, item, keycode, fb) {
  const count = item.choices.length;
  const rawIdx = state.dropdownIndex;
  const cur =
    typeof rawIdx === "number" && Number.isInteger(rawIdx) && rawIdx >= 0
      ? rawIdx % count
      : 0;
  if (keycode === KEY_UP || keycode === KEY_DOWN) {
    const delta = keycode === KEY_UP ? -1 : 1;
    state.dropdownIndex = (cur + delta + count) % count;
  } else if (keycode === KEY_ENTER) {
    state.values.set(item.variable, cur + 1);
    state.openDropdown = false;
  } else if (keycode === KEY_ESC) {
    state.openDropdown = false;
  } else {
    return;
  }
  fb.renderDialog(spec, state);
}

/**
 * Handle a keycode while the VM is suspended in `waiting_dialog`.
 *
 * @param {Extract<WaitState, { kind: "dialog" }>} wait - Active dialog wait state.
 * @param {number} keycode - Incoming TI-89 keycode.
 * @param {WaitKeyHooks} hooks - VM transition callbacks.
 */
function handleDialogKey(wait, keycode, hooks) {
  const { spec, state } = wait;
  const focused = spec.items[state.focusIndex];

  if (
    state.openDropdown &&
    focused?.type === "dropdown" &&
    focused.choices.length > 0
  ) {
    handleOpenDialogDropdownKey(spec, state, focused, keycode, hooks.fb);
    return;
  }

  if (keycode === KEY_ENTER) {
    hooks.submitDialog({ ok: true, values: state.values });
    return;
  }
  if (keycode === KEY_ESC) {
    hooks.submitDialog({ ok: false, values: new Map() });
    return;
  }
  if (keycode === KEY_UP || keycode === KEY_DOWN) {
    moveDialogFocus(spec, state, keycode === KEY_UP ? -1 : 1);
    hooks.fb.renderDialog(spec, state);
    return;
  }

  if (focused?.type === "dropdown" && focused.choices.length > 0) {
    const count = focused.choices.length;
    const curOneBased = Number(state.values.get(focused.variable));
    if (keycode === KEY_RIGHT) {
      delete state.scrollOffset;
      state.openDropdown = true;
      state.dropdownIndex = Math.max(0, Math.min(curOneBased - 1, count - 1));
      hooks.fb.renderDialog(spec, state);
    } else if (keycode === KEY_LEFT) {
      delete state.scrollOffset;
      const nextIdx = ((curOneBased - 2 + count) % count) + 1;
      state.values.set(focused.variable, nextIdx);
      hooks.fb.renderDialog(spec, state);
    }
    return;
  }

  if (focused?.type === "request") {
    const cur = String(state.values.get(focused.variable));
    if (keycode >= 32 && keycode <= 126) {
      delete state.scrollOffset;
      state.values.set(focused.variable, cur + String.fromCharCode(keycode));
      hooks.fb.renderDialog(spec, state);
    } else if (keycode === KEY_NEGATE) {
      // TI-89 (-) keycode (also mapped from _/~ in keymap.js) inserts unary minus.
      delete state.scrollOffset;
      state.values.set(focused.variable, `${cur}-`);
      hooks.fb.renderDialog(spec, state);
    } else if (keycode === KEY_BACKSPACE) {
      delete state.scrollOffset;
      state.values.set(focused.variable, cur.slice(0, -1));
      hooks.fb.renderDialog(spec, state);
    } else if (keycode === KEY_CLEAR) {
      delete state.scrollOffset;
      state.values.set(focused.variable, "");
      hooks.fb.renderDialog(spec, state);
    }
  }
}

/**
 * Handle a keycode while the VM is suspended in `waiting_popup`.
 *
 * @param {Extract<WaitState, { kind: "popup" }>} wait - Active popup wait state.
 * @param {number} keycode - Incoming TI-89 keycode.
 * @param {WaitKeyHooks} hooks - VM transition callbacks.
 */
function handlePopupKey(wait, keycode, hooks) {
  if (keycode === KEY_ESC) {
    hooks.selectPopup(0);
    return;
  }
  const { items } = wait.spec;
  if (items.length === 0) {
    return;
  }
  if (keycode === KEY_ENTER) {
    hooks.selectPopup(wait.selectedIndex + 1);
    return;
  }
  if (keycode === KEY_UP || keycode === KEY_DOWN) {
    const delta = keycode === KEY_UP ? -1 : 1;
    wait.selectedIndex =
      (wait.selectedIndex + delta + items.length) % items.length;
    hooks.fb.renderPopup({ items }, wait.selectedIndex);
  }
}

/**
 * Activate a toolbar menu tab (`F1`-`F7`): select direct tab or toggle dropdown.
 *
 * @param {Extract<WaitState, { kind: "toolbar" }>} wait - Active toolbar wait state.
 * @param {number} tabIndex - Zero-based tab index (`0..6`).
 * @param {WaitKeyHooks} hooks - VM transition callbacks.
 */
function activateToolbarTabKey(wait, tabIndex, hooks) {
  const menu = wait.spec.menus[tabIndex];
  if (!menu) {
    return;
  }
  const items =
    /** @type {import("../display/overlays.js").ToolbarSubitem[]} */ (
      menu.items
    );
  if (items.length === 0) {
    return;
  }
  if (menu.directTarget) {
    hooks.selectToolbar(items[0].target ?? "");
    return;
  }
  wait.openMenuIndex = wait.openMenuIndex === tabIndex ? -1 : tabIndex;
  wait.selectedItemIndex = 0;
  hooks.fb.renderToolbar(wait.spec, wait.openMenuIndex, wait.selectedItemIndex);
}

/**
 * Handle a keycode while the VM is suspended in `waiting_toolbar`.
 *
 * @param {Extract<WaitState, { kind: "toolbar" }>} wait - Active toolbar wait state.
 * @param {number} keycode - Incoming TI-89 keycode.
 * @param {WaitKeyHooks} hooks - VM transition callbacks.
 */
function handleToolbarKey(wait, keycode, hooks) {
  if (keycode >= KEY_F1 && keycode <= KEY_F7) {
    activateToolbarTabKey(wait, keycode - KEY_F1, hooks);
    return;
  }

  if (wait.openMenuIndex >= 0) {
    const menus = wait.spec.menus;
    const menu = /** @type {ToolbarMenu} */ (menus[wait.openMenuIndex]);
    const items =
      /** @type {import("../display/overlays.js").ToolbarSubitem[]} */ (
        menu.items
      );

    if (keycode === KEY_ESC) {
      wait.openMenuIndex = -1;
      wait.selectedItemIndex = 0;
      hooks.fb.renderToolbar(wait.spec, -1, 0);
      return;
    }
    if (keycode === KEY_LEFT || keycode === KEY_RIGHT) {
      const delta = keycode === KEY_LEFT ? -1 : 1;
      wait.openMenuIndex =
        (wait.openMenuIndex + delta + menus.length) % menus.length;
      wait.selectedItemIndex = 0;
      hooks.fb.renderToolbar(wait.spec, wait.openMenuIndex, 0);
      return;
    }
    if ((keycode === KEY_UP || keycode === KEY_DOWN) && items.length > 0) {
      const delta = keycode === KEY_UP ? -1 : 1;
      wait.selectedItemIndex =
        (wait.selectedItemIndex + delta + items.length) % items.length;
      hooks.fb.renderToolbar(
        wait.spec,
        wait.openMenuIndex,
        wait.selectedItemIndex,
      );
      return;
    }
    if (keycode === KEY_ENTER && items.length > 0) {
      hooks.selectToolbar(items[wait.selectedItemIndex].target ?? "");
    }
    return;
  }

  if (keycode === KEY_ESC) {
    hooks.fb.renderToolbar(null);
    hooks.dismissWait();
  }
}

/**
 * Route an incoming TI-89 keycode to the active UI wait state, if any.
 *
 * Returns `true` when a wait state consumed the key (so it must not be queued
 * for `getKey()`), or `false` when no UI wait state is active.
 *
 * @param {WaitState | null} waitState - Active UI wait state.
 * @param {number} keycode - Incoming TI-89 keycode.
 * @param {WaitKeyHooks} hooks - VM transition callbacks.
 * @returns {boolean}
 */
export function handleWaitKey(waitState, keycode, hooks) {
  if (!waitState) {
    return false;
  }
  if (waitState.kind === "pause") {
    hooks.dismissWait();
    return true;
  }
  if (waitState.kind === "dialog") {
    handleDialogKey(waitState, keycode, hooks);
    return true;
  }
  if (waitState.kind === "popup") {
    handlePopupKey(waitState, keycode, hooks);
    return true;
  }
  handleToolbarKey(waitState, keycode, hooks);
  return true;
}
