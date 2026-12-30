/**
 * Shadow DOM construction helpers for `<prgm89-player>`.
 *
 * Builds the calculator shell, 5-control primary utility bar, grouped Tools
 * drawer, Keyboard Cheat-Sheet (`?`), LCD canvas, virtual keypad, and live
 * Source & Variables inspector using `document.createElement` and `textContent`
 * (zero `innerHTML`, zero inline `<style>`, zero `style` attrs).
 */

import { buildInspectorPanel } from "./inspector_panel.js";
import { TI89_KEYS } from "./keymap.js";
import { buildHelpPanel, buildToolsDrawer } from "./tools_drawer.js";

/** Resolved external Shadow DOM stylesheet URLs for `<prgm89-player>`. */
export const PLAYER_STYLESHEET_URLS = [
  new URL("./prgm89-player.css", import.meta.url).href,
  new URL("./prgm89-player-chassis.css", import.meta.url).href,
  new URL("./prgm89-player-panels.css", import.meta.url).href,
  new URL("./prgm89-player-responsive.css", import.meta.url).href,
];

/**
 * Typed references to key elements inside `<prgm89-player>`'s Shadow DOM.
 *
 * @typedef {object} PlayerDomRefs
 * @property {HTMLElement} shell - Root focusable container.
 * @property {HTMLSelectElement} gameSelect - Game catalog `<select>`.
 * @property {HTMLSelectElement} skinSelect - Calculator skin `<select>`.
 * @property {HTMLButtonElement} speedBtn - Authentic / Fast / Turbo toggle button.
 * @property {HTMLButtonElement} toolsBtn - Grouped Tools drawer toggle button.
 * @property {HTMLButtonElement} helpBtn - Keyboard Cheat-Sheet (`?`) toggle button.
 * @property {HTMLElement} toolsDrawer - Collapsible grouped Tools drawer.
 * @property {HTMLElement} helpPanel - Collapsible Keyboard Cheat-Sheet panel.
 * @property {HTMLInputElement} fileInput - Hidden archive file picker `<input>`.
 * @property {HTMLButtonElement} loadBtn - Visible button triggering archive picker.
 * @property {HTMLInputElement} skinFileInput - Hidden `.skn` file picker `<input>`.
 * @property {HTMLButtonElement} loadSkinBtn - Visible button triggering `.skn` picker.
 * @property {HTMLButtonElement} keepLibraryBtn - Keep local file in Library button.
 * @property {HTMLButtonElement} paletteBtn - Classic / High Contrast toggle button.
 * @property {HTMLButtonElement} gridBtn - Retina LCD micro-grid toggle button.
 * @property {HTMLButtonElement} contrastDecBtn - Contrast decrease button.
 * @property {HTMLElement} contrastVal - Contrast level readout.
 * @property {HTMLButtonElement} contrastIncBtn - Contrast increase button.
 * @property {HTMLButtonElement} pauseBtn - Pause / Resume toggle button.
 * @property {HTMLButtonElement} quickSaveBtn - Quick Save snapshot button.
 * @property {HTMLButtonElement} quickLoadBtn - Quick Load snapshot button.
 * @property {HTMLButtonElement} resetBtn - Reset execution button.
 * @property {HTMLButtonElement} resetSaveBtn - Clear saved folder state button.
 * @property {HTMLButtonElement} savePngBtn - Export 3x LCD PNG screenshot button.
 * @property {HTMLButtonElement} sourceBtn - Collapsible Source & Variables toggle.
 * @property {HTMLElement} statusBanner - Accessible `aria-live="polite"` banner.
 * @property {HTMLElement} controlsHint - Optional one-line controls hint beneath LCD.
 * @property {HTMLElement} chassis - Calculator housing and drag-and-drop zone.
 * @property {HTMLElement} builtinChassis - Built-in TI-89 hardware view container.
 * @property {HTMLElement} skinStage - Active `.skn` canvas stage container.
 * @property {HTMLCanvasElement} canvas - 160x100 TI-89 LCD `<canvas>`.
 * @property {HTMLCanvasElement} skinCanvas - Full-skin composited `<canvas>`.
 * @property {HTMLButtonElement} numpadToggle - Toggle button for numeric keypad.
 * @property {HTMLElement} numpad - Collapsible numeric keypad container.
 * @property {HTMLElement} sourceDrawer - Collapsible inspector container.
 * @property {HTMLElement} inspectorMeta - Program / folder / VM state header.
 * @property {HTMLElement} inspectorVars - Live variables table host.
 * @property {HTMLElement} sourceCode - `<pre>` holding detokenized TI-BASIC text.
 */

/**
 * Create a DOM element with optional class name and text content.
 *
 * @template {keyof HTMLElementTagNameMap} K
 * @param {Document} doc - Owner document.
 * @param {K} tag - HTML tag name.
 * @param {string} [className] - Optional CSS class string.
 * @param {string} [text] - Optional text content.
 * @returns {HTMLElementTagNameMap[K]}
 */
function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

/**
 * Create a virtual TI-89 calculator key button with ARIA label and keycode.
 *
 * @param {Document} doc - Owner document.
 * @param {string} label - Visible key cap text.
 * @param {string} ariaLabel - Accessible key label.
 * @param {number} keycode - Authentic TI-89 keycode.
 * @param {string} className - CSS class string.
 * @returns {HTMLButtonElement}
 */
function makeKeyButton(doc, label, ariaLabel, keycode, className) {
  const btn = el(doc, "button", className, label);
  btn.type = "button";
  btn.setAttribute("aria-label", ariaLabel);
  btn.setAttribute("data-keycode", String(keycode));
  return btn;
}

/**
 * Build the 5-control primary utility bar: Game, Skin, Speed, Tools, Help.
 *
 * @param {Document} doc - Owner document.
 */
function buildUtilityBar(doc) {
  const bar = el(doc, "div", "prgm89-utility-bar");

  const gameSelect = el(doc, "select", "prgm89-game-select");
  gameSelect.setAttribute("aria-label", "Select game");
  const placeholder = el(doc, "option", "", "Select a game...");
  placeholder.value = "";
  gameSelect.appendChild(placeholder);

  const skinSelect = el(doc, "select", "prgm89-skin-select");
  skinSelect.setAttribute("aria-label", "Select calculator skin");
  const builtinSkinOpt = el(doc, "option", "", "Classic (PRGM-89)");
  builtinSkinOpt.value = "";
  skinSelect.appendChild(builtinSkinOpt);

  const speedBtn = el(
    doc,
    "button",
    "prgm89-btn prgm89-speed-btn",
    "Authentic",
  );
  speedBtn.type = "button";
  speedBtn.setAttribute("aria-pressed", "false");
  speedBtn.setAttribute("aria-label", "Cycle speed mode");

  const toolsBtn = el(doc, "button", "prgm89-btn prgm89-tools-btn", "⚙\uFE0E");
  toolsBtn.type = "button";
  toolsBtn.setAttribute("aria-expanded", "false");
  toolsBtn.setAttribute("aria-controls", "prgm89-tools-drawer");
  toolsBtn.setAttribute("aria-label", "Toggle tools drawer");

  const helpBtn = el(doc, "button", "prgm89-btn prgm89-help-btn", "?");
  helpBtn.type = "button";
  helpBtn.setAttribute("aria-expanded", "false");
  helpBtn.setAttribute("aria-controls", "prgm89-help-panel");
  helpBtn.setAttribute("aria-label", "Toggle keyboard shortcuts");

  bar.append(gameSelect, skinSelect, speedBtn, toolsBtn, helpBtn);

  return { bar, gameSelect, skinSelect, speedBtn, toolsBtn, helpBtn };
}

/**
 * Build the calculator virtual keypad (F1-F5, D-pad, action keys, numpad).
 *
 * @param {Document} doc - Owner document.
 */
function buildKeypad(doc) {
  const fkeyRow = el(doc, "div", "prgm89-fkey-row");
  fkeyRow.setAttribute("role", "group");
  fkeyRow.setAttribute("aria-label", "Function keys");
  /** @type {Array<[string, number]>} */
  const fkeys = [
    ["F1", TI89_KEYS.F1],
    ["F2", TI89_KEYS.F2],
    ["F3", TI89_KEYS.F3],
    ["F4", TI89_KEYS.F4],
    ["F5", TI89_KEYS.F5],
  ];
  for (const [label, code] of fkeys) {
    fkeyRow.appendChild(makeKeyButton(doc, label, label, code, "prgm89-fkey"));
  }

  const controls = el(doc, "div", "prgm89-controls");

  const actions = el(doc, "div", "prgm89-actions");
  actions.setAttribute("role", "group");
  actions.setAttribute("aria-label", "Control keys");
  /** @type {Array<[string, string, number, string]>} */
  const controlKeys = [
    ["2nd", "2nd modifier", TI89_KEYS.SECOND, "prgm89-key prgm89-key-second"],
    ["shift", "Shift modifier", TI89_KEYS.SHIFT, "prgm89-key prgm89-key-shift"],
    ["ESC", "Escape", TI89_KEYS.ESC, "prgm89-key prgm89-key-esc"],
    [
      "♦",
      "Diamond modifier",
      TI89_KEYS.DIAMOND,
      "prgm89-key prgm89-key-diamond",
    ],
    ["alpha", "Alpha modifier", TI89_KEYS.ALPHA, "prgm89-key prgm89-key-alpha"],
    ["APPS", "Apps", TI89_KEYS.APPS, "prgm89-key prgm89-key-apps"],
  ];
  for (const [label, aria, code, cls] of controlKeys) {
    actions.appendChild(makeKeyButton(doc, label, aria, code, cls));
  }

  const dpad = el(doc, "div", "prgm89-dpad");
  dpad.setAttribute("role", "group");
  dpad.setAttribute("aria-label", "Directional pad");
  const dpadCenter = el(doc, "span", "prgm89-dpad-center");
  dpadCenter.setAttribute("aria-hidden", "true");
  dpad.append(
    makeKeyButton(doc, "▲", "Up", TI89_KEYS.UP, "prgm89-key prgm89-dpad-up"),
    makeKeyButton(
      doc,
      "◀",
      "Left",
      TI89_KEYS.LEFT,
      "prgm89-key prgm89-dpad-left",
    ),
    dpadCenter,
    makeKeyButton(
      doc,
      "▶",
      "Right",
      TI89_KEYS.RIGHT,
      "prgm89-key prgm89-dpad-right",
    ),
    makeKeyButton(
      doc,
      "▼",
      "Down",
      TI89_KEYS.DOWN,
      "prgm89-key prgm89-dpad-down",
    ),
  );
  controls.append(actions, dpad);

  const actionRow = el(doc, "div", "prgm89-action-row");
  actionRow.setAttribute("role", "group");
  actionRow.setAttribute("aria-label", "Action keys");
  const numpadToggle = el(
    doc,
    "button",
    "prgm89-key prgm89-key-fn prgm89-numpad-toggle",
    "Keypad",
  );
  numpadToggle.type = "button";
  numpadToggle.setAttribute("aria-expanded", "false");
  numpadToggle.setAttribute("aria-controls", "prgm89-numpad");
  numpadToggle.setAttribute("aria-label", "Toggle numeric keypad");
  actionRow.append(
    makeKeyButton(
      doc,
      "HOME",
      "Home",
      TI89_KEYS.HOME,
      "prgm89-key prgm89-key-fn",
    ),
    makeKeyButton(
      doc,
      "←",
      "Backspace",
      TI89_KEYS.BACKSPACE,
      "prgm89-key prgm89-key-fn",
    ),
    makeKeyButton(
      doc,
      "CLEAR",
      "Clear",
      TI89_KEYS.CLEAR,
      "prgm89-key prgm89-key-fn",
    ),
    numpadToggle,
    makeKeyButton(
      doc,
      "ENTER",
      "Enter",
      TI89_KEYS.ENTER,
      "prgm89-key prgm89-key-enter",
    ),
  );

  const numpad = el(doc, "div", "prgm89-numpad");
  numpad.id = "prgm89-numpad";
  numpad.setAttribute("role", "group");
  numpad.setAttribute("aria-label", "Numeric keypad");
  numpad.hidden = true;
  /** @type {Array<[string, string, number, string]>} */
  const numKeys = [
    ["7", "7", TI89_KEYS.DIGIT_7, "prgm89-key prgm89-key-digit"],
    ["8", "8", TI89_KEYS.DIGIT_8, "prgm89-key prgm89-key-digit"],
    ["9", "9", TI89_KEYS.DIGIT_9, "prgm89-key prgm89-key-digit"],
    ["/", "Divide", TI89_KEYS.DIVIDE, "prgm89-key prgm89-key-op"],
    ["4", "4", TI89_KEYS.DIGIT_4, "prgm89-key prgm89-key-digit"],
    ["5", "5", TI89_KEYS.DIGIT_5, "prgm89-key prgm89-key-digit"],
    ["6", "6", TI89_KEYS.DIGIT_6, "prgm89-key prgm89-key-digit"],
    ["*", "Multiply", TI89_KEYS.MULTIPLY, "prgm89-key prgm89-key-op"],
    ["1", "1", TI89_KEYS.DIGIT_1, "prgm89-key prgm89-key-digit"],
    ["2", "2", TI89_KEYS.DIGIT_2, "prgm89-key prgm89-key-digit"],
    ["3", "3", TI89_KEYS.DIGIT_3, "prgm89-key prgm89-key-digit"],
    ["-", "Subtract", TI89_KEYS.MINUS, "prgm89-key prgm89-key-op"],
    ["0", "0", TI89_KEYS.DIGIT_0, "prgm89-key prgm89-key-digit"],
    [".", "Decimal point", TI89_KEYS.DOT, "prgm89-key prgm89-key-digit"],
    ["(-)", "Negate", TI89_KEYS.NEGATE, "prgm89-key prgm89-key-digit"],
    ["+", "Add", TI89_KEYS.PLUS, "prgm89-key prgm89-key-op"],
  ];
  for (const [label, aria, code, cls] of numKeys) {
    numpad.appendChild(makeKeyButton(doc, label, aria, code, cls));
  }

  return { fkeyRow, controls, actionRow, numpadToggle, numpad };
}

/**
 * Populate a `<prgm89-player>` ShadowRoot with its external stylesheets and DOM.
 *
 * @param {ShadowRoot} shadowRoot - Component shadow root.
 * @param {readonly string[]} stylesheetUrls - Resolved URLs to CSS files.
 * @returns {PlayerDomRefs}
 */
export function buildPlayerDom(shadowRoot, stylesheetUrls) {
  const doc = shadowRoot.ownerDocument;
  const links = stylesheetUrls.map((href) => {
    const link = doc.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    return link;
  });

  const shell = el(doc, "div", "prgm89-shell");
  shell.setAttribute("role", "region");
  shell.setAttribute("aria-label", "TI-89 Calculator Player");

  const util = buildUtilityBar(doc);
  const tools = buildToolsDrawer(doc);
  const helpPanel = buildHelpPanel(doc);

  const statusBanner = el(doc, "div", "prgm89-status");
  statusBanner.setAttribute("role", "status");
  statusBanner.setAttribute("aria-live", "polite");
  statusBanner.hidden = true;

  const chassis = el(doc, "div", "prgm89-chassis");
  const builtinChassis = el(doc, "div", "prgm89-builtin-chassis");
  const bezel = el(doc, "div", "prgm89-bezel");
  const brandBar = el(doc, "div", "prgm89-brand-bar");
  brandBar.append(
    el(doc, "span", "prgm89-brand-maker", "PRGM-89"),
    el(doc, "span", "prgm89-brand-name", "TI-89 BASIC"),
  );

  const screenFrame = el(doc, "div", "prgm89-screen-frame");
  const canvas = el(doc, "canvas", "prgm89-lcd");
  canvas.width = 160;
  canvas.height = 100;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "TI-89 LCD Display");

  const controlsHint = el(doc, "div", "prgm89-controls-hint");
  controlsHint.hidden = true;

  screenFrame.append(canvas);
  bezel.append(brandBar, screenFrame);

  const keypad = buildKeypad(doc);
  builtinChassis.append(
    bezel,
    keypad.fkeyRow,
    keypad.controls,
    keypad.actionRow,
    keypad.numpad,
  );

  const skinStage = el(doc, "div", "prgm89-skin-stage");
  skinStage.hidden = true;
  const skinCanvas = el(doc, "canvas", "prgm89-skin-canvas");
  skinCanvas.setAttribute("role", "img");
  skinCanvas.setAttribute("aria-label", "TI-89 Skinned Calculator");
  skinStage.appendChild(skinCanvas);

  chassis.append(builtinChassis, skinStage, controlsHint);

  const inspector = buildInspectorPanel(doc);

  shell.append(
    util.bar,
    tools.toolsDrawer,
    helpPanel,
    statusBanner,
    chassis,
    inspector.sourceDrawer,
  );
  shadowRoot.append(...links, shell);

  return {
    shell,
    gameSelect: util.gameSelect,
    skinSelect: util.skinSelect,
    speedBtn: util.speedBtn,
    toolsBtn: util.toolsBtn,
    helpBtn: util.helpBtn,
    ...tools,
    helpPanel,
    statusBanner,
    controlsHint,
    chassis,
    builtinChassis,
    skinStage,
    canvas,
    skinCanvas,
    numpadToggle: keypad.numpadToggle,
    numpad: keypad.numpad,
    ...inspector,
  };
}

/**
 * Populate the game selector `<select>` with catalog entries.
 *
 * @param {HTMLSelectElement} select - Game selector element.
 * @param {Array<{ name: string, url?: string }>} games - Ordered catalog entries.
 */
export function renderGameOptions(select, games) {
  const prevOpt =
    select.selectedIndex > 0 ? select.options[select.selectedIndex] : undefined;
  const prevId = prevOpt?.dataset.gameId;
  const prevLabel = prevOpt?.textContent;
  const doc = select.ownerDocument;
  while (select.options.length > 1) {
    select.remove(1);
  }
  games.forEach((game, idx) => {
    const opt = doc.createElement("option");
    opt.value = String(idx);
    opt.textContent = game.name;
    opt.dataset.gameId = game.url || game.name;
    select.appendChild(opt);
  });
  if (prevId) {
    const opts = Array.from(select.options);
    const match =
      opts.find((o) => o.value !== "" && o.dataset.gameId === prevId) ??
      opts.find((o) => o.value !== "" && o.textContent === prevLabel);
    select.value = match ? match.value : "";
  }
}

/**
 * Show a diagnostic or informational message in the status banner.
 *
 * @param {HTMLElement} banner - Status banner element.
 * @param {string} message - Human-readable status message.
 * @param {"info" | "warn" | "error"} level - Visual severity level.
 */
export function setStatusBanner(banner, message, level) {
  banner.className = `prgm89-status prgm89-status-${level}`;
  banner.textContent = message;
  banner.hidden = false;
}

/**
 * Clear and hide the status banner.
 *
 * @param {HTMLElement} banner - Status banner element.
 */
export function clearStatusBanner(banner) {
  banner.textContent = "";
  banner.className = "prgm89-status";
  banner.hidden = true;
}

/**
 * Show or hide the compact one-line controls hint beneath the LCD.
 *
 * @param {HTMLElement} hintEl - Controls hint container.
 * @param {string} [text] - Optional hint text; empty hides the element.
 */
export function setControlsHintText(hintEl, text) {
  const trimmed = typeof text === "string" ? text.trim() : "";
  hintEl.textContent = trimmed;
  hintEl.hidden = trimmed.length === 0;
}
