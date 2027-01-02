/**
 * Pure pixel-geometry layout helpers for TI-89 LCD toolbars, dropdowns,
 * `Dialog...EndDlog` boxes, and `PopUp` menus.
 *
 * Shared between {@link module:display/overlays} (monochrome rendering) and
 * {@link module:player/ui_bridge} (pointer hit-testing) so rendered boxes and
 * click targets always match pixel-for-pixel.
 */

import { LCD_W } from "./primitives.js";
import { wrapSmallProportional } from "./proportional.js";

/**
 * @typedef {import("./overlays.js").DialogSpec} DialogSpec
 * @typedef {import("./overlays.js").PopupSpec} PopupSpec
 * @typedef {import("./overlays.js").ToolbarMenu} ToolbarMenu
 * @typedef {import("./overlays.js").ToolbarSpec} ToolbarSpec
 */

/**
 * Single rendered row inside a `Dialog` box after wrapping `Text` items.
 *
 * @typedef {object} DialogRow
 * @property {number} itemIndex - Index into `spec.items`.
 * @property {string} [textLine] - Wrapped text slice for `type === "text"` items.
 */

/**
 * Pixel geometry of an open toolbar dropdown menu on the 160x100 LCD.
 *
 * @typedef {object} ToolbarDropdownRect
 * @property {number} x - Left pixel column.
 * @property {number} y - Top pixel row.
 * @property {number} width - Box width in pixels.
 * @property {number} height - Box height in pixels.
 * @property {number} itemHeight - Per-row height in pixels.
 * @property {number} firstItemY - Top pixel row of visible row 0.
 * @property {number} scrollStart - First visible subitem index.
 * @property {number} visibleRows - Number of subitem rows visible in the box.
 */

/**
 * Pixel geometry and vertical scroll window of a centered `Dialog` box.
 *
 * @typedef {object} DialogLayout
 * @property {number} boxX - Left pixel column.
 * @property {number} boxY - Top pixel row.
 * @property {number} boxW - Box width in pixels.
 * @property {number} boxH - Box height in pixels.
 * @property {number} footerH - Bottom footer band height in pixels.
 * @property {number} footerY - Top pixel row of the `<Enter=OK> <ESC=CANCEL>` band.
 * @property {number} firstRowY - Top pixel row of the first visible item.
 * @property {number} maxItems - Maximum number of visible item rows.
 * @property {number} scrollStart - First visible visual row index.
 * @property {number} totalRows - Total visual rows after wrapping `Text` items.
 * @property {number} textW - Available text width in pixels (narrower when scrollable).
 * @property {DialogRow[]} rows - Expanded visual rows matching `totalRows`.
 */

/**
 * Pixel geometry and vertical scroll window of a centered `PopUp` box.
 *
 * @typedef {object} PopupLayout
 * @property {number} boxX - Left pixel column.
 * @property {number} boxY - Top pixel row.
 * @property {number} boxW - Box width in pixels.
 * @property {number} boxH - Box height in pixels.
 * @property {number} firstItemY - Top pixel row of visible row 0.
 * @property {number} itemHeight - Per-row height in pixels.
 * @property {number} visibleCount - Number of selectable rows visible in the box.
 * @property {number} clampedSel - Clamped zero-based selected index.
 * @property {number} scrollStart - First visible item index.
 */

export const TOOLBAR_H = 16;
export const GRAPH_H = 77;
export const STATUS_Y = 93;
export const STATUS_H = 7;
export const DROPDOWN_W = 62;
export const DROPDOWN_ROW_H = 8;
export const DROPDOWN_MAX_ROWS = Math.floor((GRAPH_H - 6) / DROPDOWN_ROW_H);
export const MAX_TOOLBAR_TABS = 7;
export const DIALOG_BOX_W = 150;
export const DIALOG_BOX_X = 5;
export const DIALOG_TEXT_W = DIALOG_BOX_W - 8;

/**
 * Expand `spec.items` into visual rows, wrapping overlong `Text` items to fit
 * within `maxTextW` px.
 *
 * @param {DialogSpec} spec - Dialog layout specification.
 * @param {number} [maxTextW] - Maximum text width in pixels.
 * @returns {DialogRow[]}
 */
export function buildDialogRows(spec, maxTextW = DIALOG_TEXT_W) {
  /** @type {DialogRow[]} */
  const rows = [];
  for (let i = 0; i < spec.items.length; i += 1) {
    const item = spec.items[i];
    if (item.type === "text") {
      const wrapped = wrapSmallProportional(item.text, maxTextW);
      for (const line of wrapped) {
        rows.push({ itemIndex: i, textLine: line });
      }
    } else {
      rows.push({ itemIndex: i });
    }
  }
  return rows;
}

/**
 * Compute proportional tab widths totaling `LCD_W` for visible toolbar menus.
 *
 * @param {readonly ToolbarMenu[]} menus - Visible menu descriptors.
 * @param {number} visibleCount - Number of tabs to lay out.
 * @param {boolean} isCustom - Whether labels come from a custom `Toolbar`.
 * @returns {number[]} Per-tab widths in pixels.
 */
export function computeTabWidths(menus, visibleCount, isCustom) {
  const weights = [];
  let totalWeight = 0;
  for (let i = 0; i < visibleCount; i += 1) {
    const w = isCustom ? Math.max(menus[i].label.trim().length, 2) + 1 : 1;
    weights.push(w);
    totalWeight += w;
  }
  const widths = [];
  let used = 0;
  for (let i = 0; i < visibleCount; i += 1) {
    const w =
      i === visibleCount - 1
        ? LCD_W - used
        : Math.max(12, Math.floor((LCD_W * weights[i]) / totalWeight));
    widths.push(w);
    used += w;
  }
  return widths;
}

/**
 * Compute pixel bounds and scroll window for an open toolbar dropdown menu.
 *
 * @param {ToolbarSpec} spec - Custom toolbar specification.
 * @param {number} activeMenuIndex - Zero-based active menu tab index.
 * @param {number} [selectedItemIndex] - Optional highlighted item index override.
 * @returns {ToolbarDropdownRect | null}
 */
export function computeToolbarDropdownRect(
  spec,
  activeMenuIndex,
  selectedItemIndex,
) {
  const visibleCount = Math.min(spec.menus.length, MAX_TOOLBAR_TABS);
  if (activeMenuIndex < 0 || activeMenuIndex >= visibleCount) {
    return null;
  }
  const subitems = spec.menus[activeMenuIndex].items;
  if (!subitems || subitems.length === 0) {
    return null;
  }
  const widths = computeTabWidths(spec.menus, visibleCount, true);
  let activeX = 0;
  for (let i = 0; i < activeMenuIndex; i += 1) {
    activeX += widths[i];
  }
  const visibleRows = Math.min(subitems.length, DROPDOWN_MAX_ROWS);
  const selected = selectedItemIndex ?? spec.selectedItemIndex ?? 0;
  const clampedSel = Math.max(0, Math.min(selected, subitems.length - 1));
  const scrollStart = Math.max(0, clampedSel - DROPDOWN_MAX_ROWS + 1);
  const dropX = Math.min(activeX, LCD_W - (DROPDOWN_W + 2));
  const dropH = visibleRows * DROPDOWN_ROW_H + 4;
  return {
    x: dropX,
    y: TOOLBAR_H,
    width: DROPDOWN_W,
    height: dropH,
    itemHeight: DROPDOWN_ROW_H,
    firstItemY: TOOLBAR_H + 2,
    scrollStart,
    visibleRows,
  };
}

/**
 * Compute centered box bounds and vertical scroll window for a `Dialog` overlay.
 *
 * @param {DialogSpec} spec - Dialog layout specification.
 * @param {number} [focusIndex] - Currently focused item index (defaults to `0`).
 * @param {number} [scrollOffset] - Explicit visual row scroll offset for scrollable dialogs.
 * @returns {DialogLayout}
 */
export function computeDialogLayout(spec, focusIndex = 0, scrollOffset) {
  const boxW = DIALOG_BOX_W;
  const titleH = spec.title ? 12 : 3;
  const footerH = 12;
  const maxItems = Math.floor((68 - titleH - footerH) / 9);
  let rows = buildDialogRows(spec, DIALOG_TEXT_W);
  const scrollable = rows.length > maxItems;
  const textW = scrollable ? DIALOG_TEXT_W - 5 : DIALOG_TEXT_W;
  if (scrollable) {
    rows = buildDialogRows(spec, textW);
  }
  const visibleItems = Math.min(Math.max(rows.length, 1), maxItems);
  const boxH = Math.min(68, titleH + visibleItems * 9 + footerH + 2);
  const boxX = DIALOG_BOX_X;
  const boxY = TOOLBAR_H + Math.floor((GRAPH_H - boxH) / 2);
  const maxScroll = Math.max(0, rows.length - maxItems);
  let scrollStart = 0;
  if (typeof scrollOffset === "number" && Number.isFinite(scrollOffset)) {
    scrollStart = Math.max(0, Math.min(Math.trunc(scrollOffset), maxScroll));
  } else if (rows.length > 0) {
    const clampedFocus = Math.max(
      0,
      Math.min(focusIndex, spec.items.length - 1),
    );
    const focusRow = rows.findIndex((r) => r.itemIndex === clampedFocus);
    scrollStart = Math.max(0, focusRow - maxItems + 1);
  }
  return {
    boxX,
    boxY,
    boxW,
    boxH,
    footerH,
    footerY: boxY + boxH - footerH,
    firstRowY: spec.title ? boxY + 14 : boxY + 3,
    maxItems,
    scrollStart,
    totalRows: rows.length,
    textW,
    rows,
  };
}

/**
 * Compute centered box bounds and vertical scroll window for a `PopUp` overlay.
 *
 * @param {PopupSpec} spec - PopUp list specification.
 * @param {number} [selectedIndex] - Zero-based highlighted item index (defaults to `0`).
 * @returns {PopupLayout}
 */
export function computePopupLayout(spec, selectedIndex = 0) {
  const maxVisible = 6;
  const count = Math.min(Math.max(spec.items.length, 1), maxVisible);
  const boxW = 100;
  const boxH = count * 9 + 6;
  const boxX = 30;
  const boxY = TOOLBAR_H + Math.floor((GRAPH_H - boxH) / 2);
  const clampedSel =
    spec.items.length > 0
      ? Math.max(0, Math.min(selectedIndex, spec.items.length - 1))
      : 0;
  const scrollStart = Math.max(0, clampedSel - maxVisible + 1);
  return {
    boxX,
    boxY,
    boxW,
    boxH,
    firstItemY: boxY + 3,
    itemHeight: 9,
    visibleCount: Math.min(spec.items.length, maxVisible),
    clampedSel,
    scrollStart,
  };
}
