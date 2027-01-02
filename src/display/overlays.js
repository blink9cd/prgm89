/**
 * TI-89 LCD UI band and modal overlay renderers.
 *
 * Draws the 16 px top toolbar (plus optional open dropdown menu), the 7 px
 * bottom status bar, and centered `Dialog...EndDlog` / `PopUp` modal boxes
 * directly onto a 160x100 monochrome framebuffer without any DOM dependencies.
 */

import { FONT_SMALL } from "./fonts.js";
import {
  DIALOG_TEXT_W,
  MAX_TOOLBAR_TABS,
  STATUS_H,
  STATUS_Y,
  TOOLBAR_H,
  computeDialogLayout,
  computePopupLayout,
  computeTabWidths,
  computeToolbarDropdownRect,
} from "./overlay_layout.js";
import {
  drawModalBox,
  drawRect,
  drawSmall,
  drawSmallCentered,
  drawTextOnBuffer,
  LCD_H,
  LCD_W,
} from "./primitives.js";
import {
  drawSmallProportional,
  drawSmallProportionalCentered,
  measureSmallProportional,
  slicePrefixToWidth,
  sliceSuffixToWidth,
} from "./proportional.js";

export {
  computeDialogLayout,
  computePopupLayout,
  computeTabWidths,
  computeToolbarDropdownRect,
  drawModalBox,
  drawRect,
  drawTextOnBuffer,
};

/**
 * Single subitem inside a toolbar dropdown menu.
 *
 * @typedef {object} ToolbarSubitem
 * @property {string} label - Visible item label.
 * @property {string} [target] - Optional jump target label.
 */

/**
 * Top-level toolbar menu entry.
 *
 * @typedef {object} ToolbarMenu
 * @property {string} label - Tab label shown in the 16 px toolbar band.
 * @property {ToolbarSubitem[]} [items] - Optional dropdown subitems.
 */

/**
 * Custom `Toolbar...EndTbar` specification.
 *
 * @typedef {object} ToolbarSpec
 * @property {ToolbarMenu[]} menus - Ordered list of toolbar menus.
 * @property {number} [openMenuIndex] - Currently expanded dropdown tab index (`-1` when closed).
 * @property {number} [selectedItemIndex] - Highlighted dropdown item index.
 */

/**
 * Status bar state rendered into the bottom 7 px band.
 *
 * @typedef {object} StatusBarState
 * @property {string} folder - Active folder name (e.g. `"main"`).
 * @property {boolean} busy - Whether the interpreter is actively running.
 * @property {boolean} paused - Whether execution is halted at `Pause`.
 */

/**
 * Single row item inside a `Dialog...EndDlog` specification.
 *
 * @typedef {(
 *   | { type: "text", text: string }
 *   | { type: "request", prompt: string, variable: string, parseExpr?: boolean }
 *   | { type: "dropdown", prompt: string, choices: string[], variable: string }
 * )} DialogItem
 */

/**
 * `Dialog...EndDlog` layout specification.
 *
 * @typedef {object} DialogSpec
 * @property {string} [title] - Optional title bar text.
 * @property {DialogItem[]} items - Ordered dialog controls.
 */

/**
 * Live interactive state for an open dialog overlay.
 *
 * @typedef {object} DialogState
 * @property {number} focusIndex - Currently focused item index.
 * @property {Map<string, string | number>} values - Current field values keyed by variable name.
 * @property {boolean} [openDropdown] - Whether the focused dropdown list is expanded.
 * @property {number} [dropdownIndex] - Zero-based highlighted choice index in the open dropdown.
 * @property {number} [scrollOffset] - Explicit visual row scroll offset for scrollable dialogs.
 */

/**
 * `PopUp` list overlay specification.
 *
 * @typedef {object} PopupSpec
 * @property {string[]} items - Selectable list labels.
 */

/** @typedef {import("./overlay_layout.js").ToolbarDropdownRect} ToolbarDropdownRect */

/** @type {readonly ToolbarMenu[]} */
const DEFAULT_TOOLBAR_MENUS = Object.freeze([
  { label: "F1" },
  { label: "F2" },
  { label: "F3" },
  { label: "F4" },
  { label: "F5" },
  { label: "F6" },
  { label: "F7" },
]);

/**
 * Render the 16 px top toolbar band and any open dropdown menu onto `pixels`.
 *
 * @param {Uint8Array} pixels - 160x100 framebuffer pixels.
 * @param {ToolbarSpec | null} spec - Custom toolbar spec, or `null` for default F1..F7 bar.
 * @param {number} activeMenuIndex - Active menu tab index (`-1` when none open).
 * @param {number} [selectedItemIndex] - Optional highlighted dropdown item index.
 */
export function renderToolbarBand(
  pixels,
  spec,
  activeMenuIndex,
  selectedItemIndex,
) {
  drawRect(pixels, LCD_W, LCD_H, 0, 0, LCD_W, TOOLBAR_H, 0);
  drawRect(pixels, LCD_W, LCD_H, 0, TOOLBAR_H - 1, LCD_W, 1, 1);

  const isCustom = Boolean(spec && spec.menus.length > 0);
  const menus = isCustom && spec ? spec.menus : DEFAULT_TOOLBAR_MENUS;
  const visibleCount = Math.min(menus.length, MAX_TOOLBAR_TABS);
  const widths = computeTabWidths(menus, visibleCount, isCustom);

  let curX = 0;
  for (let i = 0; i < visibleCount; i += 1) {
    const tabW = widths[i];
    const x = curX;
    curX += tabW;
    const isActive = i === activeMenuIndex;
    if (isActive) {
      drawRect(pixels, LCD_W, LCD_H, x, 1, tabW, TOOLBAR_H - 2, 1);
    }
    drawRect(pixels, LCD_W, LCD_H, x + 1, 0, Math.max(1, tabW - 2), 1, 1);
    if (i > 0) {
      drawRect(pixels, LCD_W, LCD_H, x, 1, 1, TOOLBAR_H - 2, 1);
    }
    const maxChars = Math.max(1, Math.floor((tabW - 2) / FONT_SMALL.width));
    if (isCustom) {
      drawSmallCentered(pixels, `F${i + 1}`, 2, x, tabW, isActive);
      const label = menus[i].label.trim().slice(0, maxChars);
      drawSmallCentered(pixels, label, 9, x, tabW, isActive);
    } else {
      const label = menus[i].label.slice(0, maxChars);
      drawSmallCentered(pixels, label, 5, x, tabW, isActive);
    }
  }

  if (spec) {
    const rect = computeToolbarDropdownRect(
      spec,
      activeMenuIndex,
      selectedItemIndex,
    );
    if (rect) {
      const subitems = /** @type {ToolbarSubitem[]} */ (
        menus[activeMenuIndex].items
      );
      const selected = Math.max(
        0,
        Math.min(
          selectedItemIndex ?? spec.selectedItemIndex ?? 0,
          subitems.length - 1,
        ),
      );
      drawModalBox(
        pixels,
        LCD_W,
        LCD_H,
        rect.x,
        rect.y,
        rect.width,
        rect.height,
      );
      for (let j = 0; j < rect.visibleRows; j += 1) {
        const idx = rect.scrollStart + j;
        const iy = rect.firstItemY + j * rect.itemHeight;
        const isSel = idx === selected;
        if (isSel) {
          drawRect(
            pixels,
            LCD_W,
            LCD_H,
            rect.x + 1,
            iy - 1,
            rect.width - 2,
            rect.itemHeight,
            1,
          );
        }
        drawSmall(
          pixels,
          subitems[idx].label.slice(0, 14),
          iy,
          rect.x + 3,
          isSel,
        );
      }
    }
  }
}

/**
 * Render the 7 px bottom status bar (`FOLDER  RAD AUTO  FUNC  BUSY`/`PAUSE`).
 *
 * @param {Uint8Array} pixels - 160x100 framebuffer pixels.
 * @param {StatusBarState} status - Current status bar values.
 */
export function renderStatusBand(pixels, status) {
  drawRect(pixels, LCD_W, LCD_H, 0, STATUS_Y, LCD_W, STATUS_H, 0);
  drawRect(pixels, LCD_W, LCD_H, 0, STATUS_Y, LCD_W, 1, 1);

  const folderText = status.folder.toUpperCase().slice(0, 8);
  drawSmall(pixels, folderText, STATUS_Y + 1, 2);
  drawSmall(pixels, "RAD AUTO  FUNC", STATUS_Y + 1, 44);
  const indicator = status.paused ? "PAUSE" : status.busy ? "BUSY" : "";
  if (indicator.length > 0) {
    const col = LCD_W - indicator.length * FONT_SMALL.width - 2;
    drawSmall(pixels, indicator, STATUS_Y + 1, col);
  }
}

/**
 * Format a single dialog control row into its display text.
 *
 * @param {DialogItem} item - Dialog item descriptor.
 * @param {Map<string, string | number>} values - Current field values.
 * @param {boolean} focused - Whether this item currently has input focus.
 * @param {number} maxWidth - Available text width in pixels.
 * @returns {string}
 */
function formatDialogItem(item, values, focused, maxWidth) {
  if (item.type === "request") {
    const val = String(values.get(item.variable) ?? "");
    const cursor = focused ? "_" : "";
    const prefix = `${item.prompt}: `;
    const valWithCursor = `${val}${cursor}`;
    const full = `${prefix}${valWithCursor}`;
    if (measureSmallProportional(full) <= maxWidth) {
      return full;
    }
    const prefixWidth = measureSmallProportional(prefix);
    if (prefixWidth < maxWidth) {
      const suffix = sliceSuffixToWidth(valWithCursor, maxWidth - prefixWidth);
      if (suffix.length > 0 || valWithCursor.length === 0) {
        return prefix + suffix;
      }
    }
    return sliceSuffixToWidth(full, maxWidth);
  }
  const dd = /** @type {Extract<DialogItem, { type: "dropdown" }>} */ (item);
  const raw = Number(values.get(dd.variable) ?? 1);
  const choice = dd.choices[raw - 1] ?? dd.choices[0] ?? "";
  const suffix = `: [${choice}]`;
  const full = `${dd.prompt}${suffix}`;
  if (measureSmallProportional(full) <= maxWidth) {
    return full;
  }
  const suffixW = measureSmallProportional(suffix);
  if (suffixW <= maxWidth) {
    return `${slicePrefixToWidth(dd.prompt, maxWidth - suffixW)}${suffix}`;
  }
  return slicePrefixToWidth(suffix, maxWidth);
}

/**
 * Render an expanded monochrome dropdown choice list over a dialog box.
 *
 * @param {Uint8Array} pixels - 160x100 framebuffer pixels.
 * @param {string[]} choices - Selectable choice labels.
 * @param {number} selectedIndex - Zero-based highlighted choice index.
 * @param {number} anchorY - Row pixel Y near the focused dropdown item.
 */
function renderDialogDropdownList(pixels, choices, selectedIndex, anchorY) {
  const maxVisible = 5;
  const count = Math.min(choices.length, maxVisible);
  const listW = 92;
  const listH = count * 8 + 4;
  const listX = 58;
  const listY = Math.max(
    TOOLBAR_H + 2,
    Math.min(anchorY, STATUS_Y - listH - 2),
  );
  drawModalBox(pixels, LCD_W, LCD_H, listX, listY, listW, listH);

  const clamped = Math.max(0, Math.min(selectedIndex, choices.length - 1));
  const scrollStart = Math.max(0, clamped - maxVisible + 1);
  for (let i = 0; i < count; i += 1) {
    const idx = scrollStart + i;
    const iy = listY + 2 + i * 8;
    const isSel = idx === clamped;
    if (isSel) {
      drawRect(pixels, LCD_W, LCD_H, listX + 2, iy - 1, listW - 4, 8, 1);
    }
    drawSmallProportional(
      pixels,
      choices[idx],
      iy,
      listX + 4,
      listW - 8,
      isSel,
    );
  }
}

/**
 * Render a centered `Dialog...EndDlog` modal box over the middle screen band.
 *
 * @param {Uint8Array} pixels - 160x100 framebuffer pixels.
 * @param {DialogSpec} spec - Dialog layout specification.
 * @param {DialogState} state - Current focus index and variable values.
 */
export function renderDialogOverlay(pixels, spec, state) {
  const layout = computeDialogLayout(
    spec,
    state.focusIndex,
    state.scrollOffset,
  );
  const { boxX, boxY, boxW, boxH, maxItems, scrollStart, rows } = layout;
  drawModalBox(pixels, LCD_W, LCD_H, boxX, boxY, boxW, boxH);

  if (spec.title) {
    drawSmallProportionalCentered(
      pixels,
      spec.title.trim(),
      boxY + 2,
      boxX,
      boxW,
      DIALOG_TEXT_W,
    );
    drawRect(pixels, LCD_W, LCD_H, boxX + 1, boxY + 9, boxW - 2, 1, 1);
    drawRect(pixels, LCD_W, LCD_H, boxX + 1, boxY + 11, boxW - 2, 1, 1);
  }

  const scrollable = layout.totalRows > maxItems;
  const focusW = scrollable ? boxW - 9 : boxW - 4;
  const { textW } = layout;
  let rowY = layout.firstRowY;
  let focusedRowY = rowY;
  const endIdx = Math.min(rows.length, scrollStart + maxItems);
  for (let i = scrollStart; i < endIdx; i += 1) {
    const row = rows[i];
    const item = spec.items[row.itemIndex];
    const focused = item.type !== "text" && row.itemIndex === state.focusIndex;
    if (focused) {
      focusedRowY = rowY;
      drawRect(pixels, LCD_W, LCD_H, boxX + 2, rowY - 1, focusW, 8, 1);
    }
    const line =
      row.textLine !== undefined
        ? row.textLine
        : formatDialogItem(item, state.values, focused, textW);
    drawSmallProportional(pixels, line, rowY, boxX + 4, textW, focused);
    rowY += 9;
  }

  if (scrollStart > 0) {
    drawRect(pixels, LCD_W, LCD_H, boxX + boxW - 4, layout.firstRowY, 1, 1, 1);
    drawRect(
      pixels,
      LCD_W,
      LCD_H,
      boxX + boxW - 5,
      layout.firstRowY + 1,
      3,
      1,
      1,
    );
  }
  if (scrollStart + maxItems < layout.totalRows) {
    drawRect(
      pixels,
      LCD_W,
      LCD_H,
      boxX + boxW - 5,
      layout.footerY - 3,
      3,
      1,
      1,
    );
    drawRect(
      pixels,
      LCD_W,
      LCD_H,
      boxX + boxW - 4,
      layout.footerY - 2,
      1,
      1,
      1,
    );
  }

  drawSmallProportionalCentered(
    pixels,
    "<Enter=OK>  <ESC=CANCEL>",
    boxY + boxH - 8,
    boxX,
    boxW,
    DIALOG_TEXT_W,
  );

  const activeItem = spec.items[state.focusIndex];
  if (
    state.openDropdown &&
    activeItem?.type === "dropdown" &&
    activeItem.choices.length > 0
  ) {
    renderDialogDropdownList(
      pixels,
      activeItem.choices,
      state.dropdownIndex ?? 0,
      focusedRowY,
    );
  }
}

/**
 * Render a centered `PopUp` selection list over the middle screen band.
 *
 * @param {Uint8Array} pixels - 160x100 framebuffer pixels.
 * @param {PopupSpec} spec - PopUp list specification.
 * @param {number} selectedIndex - Zero-based highlighted item index.
 */
export function renderPopupOverlay(pixels, spec, selectedIndex) {
  const layout = computePopupLayout(spec, selectedIndex);
  const {
    boxX,
    boxY,
    boxW,
    boxH,
    firstItemY,
    itemHeight,
    visibleCount,
    clampedSel,
    scrollStart,
  } = layout;
  drawModalBox(pixels, LCD_W, LCD_H, boxX, boxY, boxW, boxH);

  for (let i = 0; i < visibleCount; i += 1) {
    const idx = scrollStart + i;
    const iy = firstItemY + i * itemHeight;
    const isSel = idx === clampedSel;
    if (isSel) {
      drawRect(pixels, LCD_W, LCD_H, boxX + 2, iy - 1, boxW - 4, 8, 1);
    }
    drawSmall(pixels, spec.items[idx].slice(0, 23), iy, boxX + 4, isSel);
  }
}
