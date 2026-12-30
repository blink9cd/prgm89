/**
 * Shadow DOM event-target helpers and in-LCD overlay hit-testing for `<prgm89-player>`.
 *
 * All TI-89 `Dialog`, `PopUp`, and `Toolbar` menus render directly inside the
 * 160x100 monochrome LCD framebuffer; this module provides keyboard target
 * classification and pointer hit-testing against Toolbar, PopUp, and Dialog
 * LCD overlays.
 */

import {
  computeDialogLayout,
  computePopupLayout,
  computeTabWidths,
  computeToolbarDropdownRect,
} from "../display/overlays.js";
import { FKEY_CODES, TI89_KEYS } from "./keymap.js";

/**
 * @typedef {import("../display/overlays.js").DialogSpec} DialogSpec
 * @typedef {import("../display/overlays.js").PopupSpec} PopupSpec
 * @typedef {import("../display/overlays.js").ToolbarSpec} ToolbarSpec
 */

/**
 * Result of hit-testing a click on the 160x100 LCD while `waiting_toolbar` is active.
 *
 * @typedef {(
 *   | { kind: "tab", tabIndex: number }
 *   | { kind: "item", label: string }
 *   | { kind: "close" }
 * )} ToolbarCanvasHit
 */

/**
 * Result of hit-testing a click on the 160x100 LCD while `waiting_popup` is active.
 *
 * @typedef {(
 *   | { action: "select", index: number }
 *   | { action: "cancel" }
 * )} PopupCanvasHit
 */

/**
 * Result of hit-testing a click on the 160x100 LCD while `waiting_dialog` is active.
 *
 * @typedef {{ action: "ok" } | { action: "cancel" }} DialogCanvasHit
 */

/** Top toolbar band height in LCD pixels. */
const TOOLBAR_HEIGHT_PX = 16;

/**
 * Resolve the innermost event target element, piercing Shadow DOM retargeting.
 *
 * @param {Event} event - DOM event.
 * @returns {Element | null}
 */
export function getEventTarget(event) {
  const path =
    typeof event.composedPath === "function" ? event.composedPath() : [];
  return /** @type {Element | null} */ (path[0] ?? event.target);
}

/**
 * Return `true` when an event originated inside a text/select form control.
 *
 * Prevents `<prgm89-player>` keyboard shortcuts from intercepting typing or
 * arrow navigation inside `<select>` or `<input>` controls.
 *
 * @param {Event} event - DOM event.
 * @returns {boolean}
 */
export function isTextInputTarget(event) {
  const target = getEventTarget(event);
  if (!target) {
    return false;
  }
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/**
 * Return `true` when `Enter` or `Space` is pressed on a focused `<button>`.
 *
 * Preserves native keyboard button activation inside the Shadow DOM.
 *
 * @param {KeyboardEvent} event - DOM keyboard event.
 * @returns {boolean}
 */
export function isButtonActivationKey(event) {
  const target = getEventTarget(event);
  return (
    target?.tagName === "BUTTON" && (event.key === "Enter" || event.key === " ")
  );
}

/**
 * Hit-test an LCD pixel coordinate `(x, y)` against an active `Toolbar` overlay.
 *
 * - `y < 16`: maps `x` to the proportional `F1`-`F7` tab index.
 * - `y >= 16` with an open dropdown: returns `{ kind: "item", label }` when
 *   clicking a visible subitem row, or `{ kind: "close" }` when clicking outside it.
 *
 * @param {ToolbarSpec} spec - Active toolbar specification (including `openMenuIndex`).
 * @param {{ x: number, y: number }} point - LCD pixel coordinates (`0..159`, `0..99`).
 * @returns {ToolbarCanvasHit | null}
 */
export function hitTestToolbarCanvas(spec, point) {
  if (spec.menus.length === 0) {
    return null;
  }
  if (point.y < TOOLBAR_HEIGHT_PX) {
    const visibleCount = Math.min(spec.menus.length, FKEY_CODES.length);
    const widths = computeTabWidths(spec.menus, visibleCount, true);
    let xEdge = 0;
    for (let i = 0; i < visibleCount - 1; i += 1) {
      xEdge += widths[i];
      if (point.x < xEdge) {
        return { kind: "tab", tabIndex: i };
      }
    }
    return { kind: "tab", tabIndex: visibleCount - 1 };
  }

  const openIdx = spec.openMenuIndex ?? -1;
  const rect = computeToolbarDropdownRect(spec, openIdx);
  if (!rect) {
    return null;
  }
  const inBox =
    point.x >= rect.x &&
    point.x < rect.x + rect.width &&
    point.y >= rect.y &&
    point.y < rect.y + rect.height;
  if (!inBox) {
    return { kind: "close" };
  }
  const subitems =
    /** @type {import("../display/overlays.js").ToolbarSubitem[]} */ (
      spec.menus[openIdx].items
    );
  const rowOffset = Math.floor((point.y - rect.firstItemY) / rect.itemHeight);
  if (rowOffset >= 0 && rowOffset < rect.visibleRows) {
    const item = subitems[rect.scrollStart + rowOffset];
    return { kind: "item", label: item.target ?? item.label };
  }
  return null;
}

/**
 * Hit-test an LCD pixel coordinate `(x, y)` against an active `PopUp` overlay.
 *
 * @param {PopupSpec} spec - Active popup specification.
 * @param {{ x: number, y: number }} point - LCD pixel coordinates (`0..159`, `0..99`).
 * @param {number} [selectedIndex] - Currently highlighted zero-based index (defaults to `0`).
 * @returns {PopupCanvasHit | null}
 */
export function hitTestPopupCanvas(spec, point, selectedIndex = 0) {
  const layout = computePopupLayout(spec, selectedIndex);
  const inBox =
    point.x >= layout.boxX &&
    point.x < layout.boxX + layout.boxW &&
    point.y >= layout.boxY &&
    point.y < layout.boxY + layout.boxH;
  if (!inBox) {
    return { action: "cancel" };
  }
  const rowOffset = Math.floor(
    (point.y - layout.firstItemY) / layout.itemHeight,
  );
  if (rowOffset >= 0 && rowOffset < layout.visibleCount) {
    return { action: "select", index: layout.scrollStart + rowOffset + 1 };
  }
  return null;
}

/**
 * Hit-test an LCD pixel coordinate `(x, y)` against a `Dialog` overlay's
 * `<Enter=OK>` (bottom-left) and `<ESC=CANCEL>` (bottom-right) footer regions.
 *
 * @param {DialogSpec} spec - Active dialog specification.
 * @param {{ x: number, y: number }} point - LCD pixel coordinates (`0..159`, `0..99`).
 * @returns {DialogCanvasHit | null}
 */
export function hitTestDialogCanvas(spec, point) {
  const layout = computeDialogLayout(spec);
  const inFooter =
    point.x >= layout.boxX &&
    point.x < layout.boxX + layout.boxW &&
    point.y >= layout.footerY &&
    point.y < layout.boxY + layout.boxH;
  if (!inFooter) {
    return null;
  }
  return point.x < layout.boxX + layout.boxW / 2
    ? { action: "ok" }
    : { action: "cancel" };
}

/**
 * Dispatch an LCD click point against an active Toolbar, PopUp, or Dialog overlay.
 *
 * @param {{ x: number, y: number }} point - Clicked LCD pixel coordinates.
 * @param {import("../backend.js").StepStatus | null} status - Current wait status.
 * @param {{ sendKey: (keycode: number) => void, selectToolbar: (label: string) => void, selectPopup: (index: number) => void }} actions
 */
export function dispatchLcdPoint(point, status, actions) {
  if (!status) {
    return;
  }
  if (status.state === "waiting_toolbar") {
    const spec = /** @type {ToolbarSpec} */ (
      /** @type {unknown} */ (status.spec)
    );
    const hit = hitTestToolbarCanvas(spec, point);
    if (!hit) {
      return;
    }
    if (hit.kind === "tab") {
      actions.sendKey(FKEY_CODES[hit.tabIndex]);
    } else if (hit.kind === "item") {
      actions.selectToolbar(hit.label);
    } else {
      actions.sendKey(TI89_KEYS.ESC);
    }
    return;
  }
  if (status.state === "waiting_popup") {
    const spec = /** @type {PopupSpec & { selectedIndex?: number }} */ (
      /** @type {unknown} */ (status.spec)
    );
    const hit = hitTestPopupCanvas(
      spec,
      point,
      typeof spec.selectedIndex === "number" ? spec.selectedIndex : 0,
    );
    if (!hit) {
      return;
    }
    if (hit.action === "select") {
      actions.selectPopup(hit.index);
    } else {
      actions.sendKey(TI89_KEYS.ESC);
    }
    return;
  }
  if (status.state === "waiting_dialog") {
    const spec = /** @type {DialogSpec} */ (
      /** @type {unknown} */ (status.spec)
    );
    const hit = hitTestDialogCanvas(spec, point);
    if (!hit) {
      return;
    }
    actions.sendKey(hit.action === "ok" ? TI89_KEYS.ENTER : TI89_KEYS.ESC);
  }
}
