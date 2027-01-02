/**
 * Shadow DOM construction helpers for `<prgm89-player>`.
 *
 * Builds the calculator shell, labeled utility bar with pop-out Settings and
 * Source overlays, Keyboard Cheat-Sheet (`?`), LCD canvas, and authentic TI-89
 * virtual keypad using `document.createElement` / `createElementNS` and
 * `textContent` (zero `innerHTML`, zero inline `<style>`, zero `style` attrs).
 */

import { buildInspectorPanel } from "./inspector_panel.js";
import { buildKeypad } from "./keypad_dom.js";
import { buildTexasEmblem } from "./keypad_svg.js";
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
 * @property {HTMLElement} utilityBar - Top utility bar anchoring pop-out panels.
 * @property {HTMLSelectElement} gameSelect - Game catalog `<select>`.
 * @property {HTMLSelectElement} skinSelect - Calculator skin `<select>`.
 * @property {HTMLSelectElement} speedSelect - Execution speed `<select>`.
 * @property {HTMLInputElement} fileInput - Hidden archive file picker `<input>`.
 * @property {HTMLButtonElement} loadBtn - Top-level Load button.
 * @property {HTMLButtonElement} sourceBtn - Top-level Source & Variables toggle.
 * @property {HTMLButtonElement} cropBtn - Quick Cropped / Full Body skin toggle.
 * @property {HTMLButtonElement} toolsBtn - Settings popover toggle button.
 * @property {HTMLButtonElement} helpBtn - Keyboard Cheat-Sheet (`?`) toggle button.
 * @property {HTMLElement} toolsDrawer - Floating Settings popover.
 * @property {HTMLButtonElement} toolsCloseBtn - Close button inside Settings popover.
 * @property {HTMLElement} helpBackdrop - Fixed modal backdrop for Keyboard Cheat-Sheet.
 * @property {HTMLElement} helpPanel - Closable Keyboard Cheat-Sheet modal dialog.
 * @property {HTMLButtonElement} helpCloseBtn - Close button inside Keyboard Cheat-Sheet.
 * @property {HTMLInputElement} skinFileInput - Hidden `.skn` file picker `<input>`.
 * @property {HTMLButtonElement} loadSkinBtn - Visible button triggering `.skn` picker.
 * @property {HTMLButtonElement} keepLibraryBtn - Keep local file in Library button.
 * @property {HTMLSelectElement} paletteSelect - Classic LCD / High Contrast `<select>`.
 * @property {HTMLSelectElement} skinFramingSelect - Cropped / Full Body `<select>`.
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
 * @property {HTMLElement} statusBanner - Status banner holding the persistent `aria-live="polite"` text span and optional action button.
 * @property {HTMLElement} controlsHint - Optional one-line controls hint beneath LCD.
 * @property {HTMLElement} chassis - Calculator housing and drag-and-drop zone.
 * @property {HTMLElement} builtinChassis - Built-in TI-89 hardware view container.
 * @property {HTMLElement} skinStage - Active `.skn` canvas stage container.
 * @property {HTMLCanvasElement} canvas - 160x100 TI-89 LCD `<canvas>`.
 * @property {HTMLCanvasElement} skinCanvas - Skinned composited `<canvas>`.
 * @property {HTMLButtonElement} numpadToggle - Toggle button for numeric keypad.
 * @property {HTMLElement} numpad - Collapsible numeric keypad container.
 * @property {HTMLElement} sourceDrawer - Floating Source & Variables popover.
 * @property {HTMLButtonElement} sourceCloseBtn - Close button inside Source popover.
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
 * Build the labeled 2-row utility bar: Game, Skin, Load, Speed, Source, Crop, Settings, Help.
 *
 * @param {Document} doc - Owner document.
 */
function buildUtilityBar(doc) {
  const bar = el(doc, "div", "prgm89-utility-bar");

  const selectRow = el(doc, "div", "prgm89-bar-row");
  const gameField = el(doc, "label", "prgm89-field");
  gameField.appendChild(el(doc, "span", "prgm89-field-label", "Game"));
  const gameSelect = el(doc, "select", "prgm89-select prgm89-game-select");
  gameSelect.setAttribute("aria-label", "Select game");
  const placeholder = el(doc, "option", "", "Select a game...");
  placeholder.value = "";
  gameSelect.appendChild(placeholder);
  gameField.appendChild(gameSelect);

  const skinField = el(doc, "label", "prgm89-field");
  skinField.appendChild(el(doc, "span", "prgm89-field-label", "Skin"));
  const skinSelect = el(doc, "select", "prgm89-select prgm89-skin-select");
  skinSelect.setAttribute("aria-label", "Select calculator skin");
  const builtinSkinOpt = el(doc, "option", "", "Classic (PRGM-89)");
  builtinSkinOpt.value = "";
  skinSelect.appendChild(builtinSkinOpt);
  skinField.appendChild(skinSelect);

  const fileInput = el(doc, "input", "prgm89-file-input");
  fileInput.type = "file";
  fileInput.accept = ".89g,.89p,.skn";
  fileInput.tabIndex = -1;
  fileInput.setAttribute("aria-hidden", "true");
  fileInput.setAttribute("aria-label", "Load TI-89 file");

  const loadBtn = el(doc, "button", "prgm89-btn prgm89-load-btn", "Load…");
  loadBtn.type = "button";
  loadBtn.setAttribute("aria-label", "Load TI-89 archive or skin file");

  selectRow.append(gameField, fileInput, loadBtn, skinField);

  const actionRow = el(doc, "div", "prgm89-bar-row");

  const speedField = el(doc, "label", "prgm89-field prgm89-speed-field");
  speedField.appendChild(el(doc, "span", "prgm89-field-label", "Speed"));
  const speedSelect = el(doc, "select", "prgm89-select prgm89-speed-select");
  speedSelect.setAttribute("aria-label", "Execution speed");
  for (const [val, label] of [
    ["authentic", "Authentic"],
    ["fast", "Fast"],
    ["turbo", "Turbo"],
  ]) {
    const opt = el(doc, "option", "", label);
    opt.value = val;
    speedSelect.appendChild(opt);
  }
  speedField.appendChild(speedSelect);

  const sourceBtn = el(doc, "button", "prgm89-btn prgm89-source-btn", "Source");
  sourceBtn.type = "button";
  sourceBtn.setAttribute("aria-expanded", "false");
  sourceBtn.setAttribute("aria-controls", "prgm89-source-drawer");
  sourceBtn.setAttribute("aria-label", "Toggle source and variables inspector");

  const cropBtn = el(doc, "button", "prgm89-btn prgm89-crop-btn", "Cropped");
  cropBtn.type = "button";
  cropBtn.hidden = true;
  cropBtn.setAttribute("aria-label", "Toggle external skin framing");

  const spacer = el(doc, "span", "prgm89-bar-spacer");
  spacer.setAttribute("aria-hidden", "true");

  const toolsBtn = el(doc, "button", "prgm89-btn prgm89-tools-btn", "⚙\uFE0E");
  toolsBtn.type = "button";
  toolsBtn.setAttribute("aria-expanded", "false");
  toolsBtn.setAttribute("aria-controls", "prgm89-tools-drawer");
  toolsBtn.setAttribute("aria-label", "Toggle settings");

  const helpBtn = el(doc, "button", "prgm89-btn prgm89-help-btn", "?");
  helpBtn.type = "button";
  helpBtn.setAttribute("aria-expanded", "false");
  helpBtn.setAttribute("aria-controls", "prgm89-help-panel");
  helpBtn.setAttribute("aria-label", "Toggle keyboard shortcuts");

  actionRow.append(speedField, sourceBtn, cropBtn, spacer, toolsBtn, helpBtn);
  bar.append(selectRow, actionRow);

  return {
    bar,
    gameSelect,
    skinSelect,
    fileInput,
    loadBtn,
    speedSelect,
    sourceBtn,
    cropBtn,
    toolsBtn,
    helpBtn,
  };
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
  const inspector = buildInspectorPanel(doc);
  const help = buildHelpPanel(doc);

  // Anchor Settings and Source popovers inside the utility bar (zero layout shift).
  util.bar.append(tools.toolsDrawer, inspector.sourceDrawer);

  const statusBanner = el(doc, "div", "prgm89-status");
  const statusText = el(doc, "span", "prgm89-status-text");
  statusText.setAttribute("role", "status");
  statusText.setAttribute("aria-live", "polite");
  statusBanner.appendChild(statusText);
  statusBanner.hidden = true;

  const chassis = el(doc, "div", "prgm89-chassis");
  const builtinChassis = el(doc, "div", "prgm89-builtin-chassis");
  const bezel = el(doc, "div", "prgm89-bezel");
  const brandBar = el(doc, "div", "prgm89-brand-bar");
  const brandLeft = el(doc, "div", "prgm89-brand-left");
  brandLeft.append(
    buildTexasEmblem(doc),
    el(doc, "span", "prgm89-brand-maker", "PRGM-89"),
  );
  brandBar.append(brandLeft, el(doc, "span", "prgm89-brand-name", "TI-89"));

  const screenFrame = el(doc, "div", "prgm89-screen-frame");
  const canvas = el(doc, "canvas", "prgm89-lcd");
  canvas.width = 160;
  canvas.height = 100;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "TI-89 LCD Display");

  const controlsHint = el(doc, "div", "prgm89-controls-hint");
  controlsHint.hidden = true;

  const keypad = buildKeypad(doc);
  screenFrame.append(canvas);
  bezel.append(brandBar, screenFrame, keypad.fkeyRow);

  builtinChassis.append(
    bezel,
    keypad.controls,
    keypad.actionRow,
    keypad.footerRow,
    keypad.numpad,
  );

  const skinStage = el(doc, "div", "prgm89-skin-stage");
  skinStage.hidden = true;
  const skinCanvas = el(doc, "canvas", "prgm89-skin-canvas");
  skinCanvas.setAttribute("role", "img");
  skinCanvas.setAttribute("aria-label", "TI-89 Skinned Calculator");
  skinStage.appendChild(skinCanvas);

  chassis.append(builtinChassis, skinStage, controlsHint);

  shell.append(util.bar, statusBanner, chassis, help.helpBackdrop);
  shadowRoot.append(...links, shell);

  return {
    shell,
    utilityBar: util.bar,
    gameSelect: util.gameSelect,
    skinSelect: util.skinSelect,
    speedSelect: util.speedSelect,
    fileInput: util.fileInput,
    loadBtn: util.loadBtn,
    sourceBtn: util.sourceBtn,
    cropBtn: util.cropBtn,
    toolsBtn: util.toolsBtn,
    helpBtn: util.helpBtn,
    ...tools,
    helpBackdrop: help.helpBackdrop,
    helpPanel: help.helpPanel,
    helpCloseBtn: help.helpCloseBtn,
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
 * @param {{ label: string, onClick: () => void }} [action] - Optional inline recovery button.
 */
export function setStatusBanner(banner, message, level, action) {
  const doc = banner.ownerDocument;
  banner.className = `prgm89-status prgm89-status-${level}`;
  const textSpan = /** @type {HTMLElement} */ (
    banner.querySelector(".prgm89-status-text")
  );
  textSpan.textContent = message;
  banner.querySelector(".prgm89-status-action-btn")?.remove();
  if (action) {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "prgm89-btn prgm89-status-action-btn";
    btn.textContent = action.label;
    btn.addEventListener("click", action.onClick);
    banner.appendChild(btn);
  }
  banner.hidden = false;
}

/**
 * Clear and hide the status banner.
 *
 * @param {HTMLElement} banner - Status banner element.
 */
export function clearStatusBanner(banner) {
  const textSpan = /** @type {HTMLElement} */ (
    banner.querySelector(".prgm89-status-text")
  );
  textSpan.textContent = "";
  banner.querySelector(".prgm89-status-action-btn")?.remove();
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
