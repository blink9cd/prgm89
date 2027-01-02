/**
 * Wait-state serialization and strict schema validation helpers for TI-89
 * BASIC VM snapshots (`pause`, `dialog`, `toolbar`, `popup`).
 */

import { parseVarRef } from "./folder_ops.js";
import { isNonNegInt, isPlainObj, isSafeStr } from "./snapshot_codec.js";

/**
 * @typedef {import("../display/overlays.js").DialogItem} DialogItem
 * @typedef {import("../display/overlays.js").DialogSpec} DialogSpec
 * @typedef {import("../display/overlays.js").DialogState} DialogState
 * @typedef {import("./ui.js").ToolbarSpec} ToolbarSpec
 * @typedef {import("./ui.js").WaitState} WaitState
 */

const MAX_UI_ITEMS = 64;

/** @param {WaitState | null} wait @returns {Record<string, unknown> | null} */
export function serializeWaitState(wait) {
  if (wait === null) return null;
  if (wait.kind === "pause") {
    return wait.displayText !== undefined
      ? { kind: "pause", displayText: wait.displayText }
      : { kind: "pause" };
  }
  if (wait.kind === "dialog") {
    return {
      kind: "dialog",
      spec: wait.spec,
      state: {
        focusIndex: wait.state.focusIndex,
        values: [...wait.state.values.entries()],
        ...(wait.state.openDropdown !== undefined
          ? { openDropdown: wait.state.openDropdown }
          : {}),
        ...(wait.state.dropdownIndex !== undefined
          ? { dropdownIndex: wait.state.dropdownIndex }
          : {}),
        ...(wait.state.scrollOffset !== undefined
          ? { scrollOffset: wait.state.scrollOffset }
          : {}),
      },
    };
  }
  if (wait.kind === "toolbar") {
    return {
      kind: "toolbar",
      spec: wait.spec,
      openMenuIndex: wait.openMenuIndex,
      selectedItemIndex: wait.selectedItemIndex,
    };
  }
  return {
    kind: "popup",
    spec: { items: [...wait.spec.items], targetVar: wait.spec.targetVar },
    selectedIndex: wait.selectedIndex,
  };
}

/** @param {unknown} raw @returns {DialogSpec | null} */
function parseDialogSpec(raw) {
  if (
    !isPlainObj(raw) ||
    !Array.isArray(raw.items) ||
    raw.items.length > MAX_UI_ITEMS
  ) {
    return null;
  }
  if (raw.title !== undefined && !isSafeStr(raw.title, 256)) return null;
  /** @type {DialogItem[]} */
  const items = [];
  for (const item of raw.items) {
    if (!isPlainObj(item)) return null;
    if (item.type === "text" && isSafeStr(item.text, 512)) {
      items.push({ type: "text", text: item.text });
    } else if (
      item.type === "request" &&
      isSafeStr(item.prompt, 256) &&
      isSafeStr(item.variable, 64) &&
      parseVarRef(item.variable, "main") !== null &&
      (item.parseExpr === undefined || typeof item.parseExpr === "boolean")
    ) {
      items.push({
        type: "request",
        prompt: item.prompt,
        variable: item.variable,
        ...(item.parseExpr !== undefined ? { parseExpr: item.parseExpr } : {}),
      });
    } else if (
      item.type === "dropdown" &&
      isSafeStr(item.prompt, 256) &&
      isSafeStr(item.variable, 64) &&
      parseVarRef(item.variable, "main") !== null &&
      Array.isArray(item.choices) &&
      item.choices.length <= MAX_UI_ITEMS &&
      item.choices.every((c) => isSafeStr(c, 256))
    ) {
      items.push({
        type: "dropdown",
        prompt: item.prompt,
        choices: [...item.choices],
        variable: item.variable,
      });
    } else {
      return null;
    }
  }
  return raw.title !== undefined ? { title: raw.title, items } : { items };
}

/** @param {unknown} raw @returns {WaitState | null | undefined} */
export function deserializeWaitState(raw) {
  if (raw === null) return null;
  if (!isPlainObj(raw)) return undefined;
  if (raw.kind === "pause") {
    if (raw.displayText !== undefined && !isSafeStr(raw.displayText, 1024)) {
      return undefined;
    }
    return raw.displayText !== undefined
      ? { kind: "pause", displayText: raw.displayText }
      : { kind: "pause" };
  }
  if (raw.kind === "dialog") {
    const spec = parseDialogSpec(raw.spec);
    if (!spec || !isPlainObj(raw.state)) return undefined;
    const st = raw.state;
    const hasInteractive = spec.items.some((item) => item.type !== "text");
    if (
      !isNonNegInt(st.focusIndex) ||
      (st.focusIndex > 0 && st.focusIndex >= spec.items.length) ||
      (hasInteractive && spec.items[st.focusIndex].type === "text") ||
      !Array.isArray(st.values) ||
      st.values.length > MAX_UI_ITEMS
    ) {
      return undefined;
    }
    /** @type {Map<string, string | number>} */
    const values = new Map();
    for (const pair of st.values) {
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        !isSafeStr(pair[0], 64) ||
        parseVarRef(pair[0], "main") === null ||
        (!isSafeStr(pair[1]) &&
          !(typeof pair[1] === "number" && Number.isFinite(pair[1])))
      ) {
        return undefined;
      }
      values.set(pair[0], pair[1]);
    }
    for (const item of spec.items) {
      if (item.type === "request") {
        if (typeof values.get(item.variable) !== "string") return undefined;
      } else if (item.type === "dropdown" && item.choices.length > 0) {
        const val = values.get(item.variable);
        if (
          typeof val !== "number" ||
          !Number.isInteger(val) ||
          val < 1 ||
          val > item.choices.length
        ) {
          return undefined;
        }
      }
    }
    /** @type {DialogState} */
    const state = { focusIndex: st.focusIndex, values };
    const focused = spec.items[st.focusIndex];
    const maxChoices =
      focused?.type === "dropdown" ? focused.choices.length : 0;
    if (st.openDropdown !== undefined) {
      if (typeof st.openDropdown !== "boolean") return undefined;
      if (
        st.openDropdown &&
        (maxChoices === 0 ||
          !isNonNegInt(st.dropdownIndex) ||
          st.dropdownIndex >= maxChoices)
      ) {
        return undefined;
      }
      state.openDropdown = st.openDropdown;
    }
    if (st.dropdownIndex !== undefined) {
      if (
        !isNonNegInt(st.dropdownIndex) ||
        (st.dropdownIndex > 0 && st.dropdownIndex >= maxChoices)
      ) {
        return undefined;
      }
      state.dropdownIndex = st.dropdownIndex;
    }
    if (st.scrollOffset !== undefined) {
      if (!isNonNegInt(st.scrollOffset)) return undefined;
      state.scrollOffset = st.scrollOffset;
    }
    return { kind: "dialog", spec, state };
  }
  if (raw.kind === "toolbar") {
    if (
      !isPlainObj(raw.spec) ||
      !Array.isArray(raw.spec.menus) ||
      raw.spec.menus.length > MAX_UI_ITEMS ||
      typeof raw.openMenuIndex !== "number" ||
      !Number.isInteger(raw.openMenuIndex) ||
      raw.openMenuIndex < -1 ||
      raw.openMenuIndex >= raw.spec.menus.length ||
      !isNonNegInt(raw.selectedItemIndex)
    ) {
      return undefined;
    }
    const menus = [];
    for (const m of raw.spec.menus) {
      if (
        !isPlainObj(m) ||
        !isSafeStr(m.label, 128) ||
        (m.directTarget !== undefined && typeof m.directTarget !== "boolean") ||
        !Array.isArray(m.items) ||
        m.items.length > MAX_UI_ITEMS
      ) {
        return undefined;
      }
      const subitems = [];
      for (const sub of m.items) {
        if (
          !isPlainObj(sub) ||
          !isSafeStr(sub.label, 128) ||
          !isSafeStr(sub.target, 64)
        ) {
          return undefined;
        }
        subitems.push({ label: sub.label, target: sub.target });
      }
      menus.push({
        label: m.label,
        ...(m.directTarget !== undefined
          ? { directTarget: m.directTarget }
          : {}),
        items: subitems,
      });
    }
    const maxSubitems =
      raw.openMenuIndex >= 0 ? menus[raw.openMenuIndex].items.length : 0;
    if (raw.selectedItemIndex > 0 && raw.selectedItemIndex >= maxSubitems) {
      return undefined;
    }
    return {
      kind: "toolbar",
      spec: /** @type {ToolbarSpec} */ ({ menus }),
      openMenuIndex: raw.openMenuIndex,
      selectedItemIndex: raw.selectedItemIndex,
    };
  }
  if (raw.kind === "popup") {
    if (
      !isPlainObj(raw.spec) ||
      !Array.isArray(raw.spec.items) ||
      raw.spec.items.length > MAX_UI_ITEMS ||
      !raw.spec.items.every((s) => isSafeStr(s, 256)) ||
      !isSafeStr(raw.spec.targetVar, 64) ||
      parseVarRef(raw.spec.targetVar, "main") === null ||
      !isNonNegInt(raw.selectedIndex) ||
      (raw.selectedIndex > 0 && raw.selectedIndex >= raw.spec.items.length)
    ) {
      return undefined;
    }
    return {
      kind: "popup",
      spec: { items: [...raw.spec.items], targetVar: raw.spec.targetVar },
      selectedIndex: raw.selectedIndex,
    };
  }
  return undefined;
}
