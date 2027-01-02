/**
 * Grouped Settings popover and Keyboard Cheat-Sheet (`?`) builders for `<prgm89-player>`.
 *
 * Uses only `document.createElement` and `textContent` (strict CSP: zero
 * `innerHTML`, zero inline `<style>`, zero `element.style.*`).
 */

/**
 * Typed references to elements inside the Settings popover.
 *
 * @typedef {object} ToolsDrawerRefs
 * @property {HTMLElement} toolsDrawer - Root floating Settings popover.
 * @property {HTMLButtonElement} toolsCloseBtn - Close button inside Settings popover.
 * @property {HTMLInputElement} skinFileInput - Hidden `.skn` file picker.
 * @property {HTMLButtonElement} loadSkinBtn - Load `.skn` button.
 * @property {HTMLButtonElement} keepLibraryBtn - Keep local file in Library button.
 * @property {HTMLButtonElement} pauseBtn - Pause / Resume toggle button.
 * @property {HTMLButtonElement} quickSaveBtn - Quick Save snapshot button.
 * @property {HTMLButtonElement} quickLoadBtn - Quick Load snapshot button.
 * @property {HTMLButtonElement} resetBtn - Reset execution button.
 * @property {HTMLButtonElement} resetSaveBtn - 2-step Reset Save button.
 * @property {HTMLSelectElement} paletteSelect - Classic LCD / High Contrast `<select>`.
 * @property {HTMLSelectElement} skinFramingSelect - Cropped / Full Body `<select>`.
 * @property {HTMLButtonElement} gridBtn - Retina LCD Grid toggle.
 * @property {HTMLButtonElement} contrastDecBtn - Decrease contrast (`-`) button.
 * @property {HTMLElement} contrastVal - Current contrast readout (`-3..+3`).
 * @property {HTMLButtonElement} contrastIncBtn - Increase contrast (`+`) button.
 * @property {HTMLButtonElement} savePngBtn - Save 3x LCD PNG button.
 */

/** @type {ReadonlyArray<[string, string]>} */
const KEYBOARD_SHORTCUTS = [
  ["F1–F7", "Toolbar & function keys"],
  ["Enter", "ENTER / Confirm"],
  ["Esc", "ESC / Cancel"],
  ["Backspace", "Backspace (←)"],
  ["Delete", "CLEAR"],
  ["0–9", "Digits"],
  ["A–Z / a–z", "Letters"],
  ["+ - * / .", "Operators & decimal point"],
  ["Space", "Space character"],
  ["Arrows", "Directional pad"],
  ["2nd / ♦ / alpha", "Latching on-screen keypad modifiers"],
  ["♦+ / ♦-", "Adjust LCD contrast (on-screen keypad)"],
  ["?", "Toggle shortcut guide"],
];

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
 * Create a labeled `<select>` field with options.
 *
 * @param {Document} doc - Owner document.
 * @param {string} labelText - Visible label text.
 * @param {string} selectClass - CSS class for `<select>`.
 * @param {string} ariaLabel - Accessible label for `<select>`.
 * @param {ReadonlyArray<[string, string]>} options - `[value, label]` tuples.
 * @returns {{ field: HTMLLabelElement, select: HTMLSelectElement }}
 */
function makeSelectField(doc, labelText, selectClass, ariaLabel, options) {
  const field = el(doc, "label", "prgm89-field");
  field.appendChild(el(doc, "span", "prgm89-field-label", labelText));
  const select = el(doc, "select", `prgm89-select ${selectClass}`);
  select.setAttribute("aria-label", ariaLabel);
  for (const [value, text] of options) {
    const opt = el(doc, "option", "", text);
    opt.value = value;
    select.appendChild(opt);
  }
  field.appendChild(select);
  return { field, select };
}

/**
 * Create a labeled group container inside the Settings popover.
 *
 * @param {Document} doc - Owner document.
 * @param {string} title - Group heading text.
 * @param {HTMLElement[]} items - Controls belonging to the group.
 * @param {string} [itemsClass] - Optional class for the items container.
 * @returns {HTMLElement}
 */
function makeGroup(doc, title, items, itemsClass = "prgm89-tools-group-items") {
  const group = el(doc, "div", "prgm89-tools-group");
  const heading = el(doc, "div", "prgm89-tools-group-title", title);
  const row = el(doc, "div", itemsClass);
  row.append(...items);
  group.append(heading, row);
  return group;
}

/**
 * Build the floating Settings popover (`Display`, `Session`, `Library`).
 *
 * @param {Document} doc - Owner document.
 * @returns {ToolsDrawerRefs}
 */
export function buildToolsDrawer(doc) {
  const toolsDrawer = el(doc, "div", "prgm89-tools-drawer");
  toolsDrawer.id = "prgm89-tools-drawer";
  toolsDrawer.setAttribute("role", "region");
  toolsDrawer.setAttribute("aria-label", "Settings");
  toolsDrawer.hidden = true;

  const header = el(doc, "div", "prgm89-popover-header");
  header.appendChild(el(doc, "div", "prgm89-popover-title", "Settings"));
  const toolsCloseBtn = el(
    doc,
    "button",
    "prgm89-btn prgm89-popover-close-btn prgm89-tools-close-btn",
    "×",
  );
  toolsCloseBtn.type = "button";
  toolsCloseBtn.setAttribute("aria-label", "Close settings");
  header.appendChild(toolsCloseBtn);

  const paletteField = makeSelectField(
    doc,
    "Palette",
    "prgm89-palette-select",
    "LCD color palette",
    [
      ["classic", "Classic LCD"],
      ["highContrast", "High Contrast"],
    ],
  );
  const framingField = makeSelectField(
    doc,
    "Skin Framing (.skn)",
    "prgm89-framing-select",
    "External skin framing",
    [
      ["cropped", "Cropped (Large LCD)"],
      ["full", "Full Body"],
    ],
  );

  const displaySelects = el(doc, "div", "prgm89-tools-select-grid");
  displaySelects.append(paletteField.field, framingField.field);

  const gridBtn = el(doc, "button", "prgm89-btn prgm89-grid-btn", "LCD Grid");
  gridBtn.type = "button";
  gridBtn.setAttribute("aria-pressed", "false");
  gridBtn.setAttribute("aria-label", "Toggle Retina LCD pixel grid");

  const contrastDecBtn = el(
    doc,
    "button",
    "prgm89-btn prgm89-contrast-dec-btn",
    "Contrast -",
  );
  contrastDecBtn.type = "button";
  contrastDecBtn.setAttribute("aria-label", "Decrease LCD contrast");

  const contrastVal = el(doc, "span", "prgm89-contrast-val", "0");
  contrastVal.setAttribute("aria-label", "LCD contrast level");
  contrastVal.setAttribute("aria-live", "polite");

  const contrastIncBtn = el(
    doc,
    "button",
    "prgm89-btn prgm89-contrast-inc-btn",
    "+",
  );
  contrastIncBtn.type = "button";
  contrastIncBtn.setAttribute("aria-label", "Increase LCD contrast");

  const contrastRange = el(doc, "span", "prgm89-contrast-range", "(-3 to +3)");

  const savePngBtn = el(
    doc,
    "button",
    "prgm89-btn prgm89-save-png-btn",
    "Save PNG",
  );
  savePngBtn.type = "button";
  savePngBtn.setAttribute("aria-label", "Save LCD screenshot as PNG");

  const displayControls = el(doc, "div", "prgm89-tools-group-items");
  displayControls.append(
    gridBtn,
    contrastDecBtn,
    contrastVal,
    contrastIncBtn,
    contrastRange,
    savePngBtn,
  );

  const pauseBtn = el(doc, "button", "prgm89-btn prgm89-pause-btn", "Pause");
  pauseBtn.type = "button";
  pauseBtn.setAttribute("aria-pressed", "false");
  pauseBtn.setAttribute("aria-label", "Pause or resume execution");

  const quickSaveBtn = el(
    doc,
    "button",
    "prgm89-btn prgm89-quick-save-btn",
    "Quick Save",
  );
  quickSaveBtn.type = "button";

  const quickLoadBtn = el(
    doc,
    "button",
    "prgm89-btn prgm89-quick-load-btn",
    "Quick Load",
  );
  quickLoadBtn.type = "button";

  const resetBtn = el(doc, "button", "prgm89-btn prgm89-reset-btn", "Reset");
  resetBtn.type = "button";

  const resetSaveBtn = el(
    doc,
    "button",
    "prgm89-btn prgm89-reset-save-btn",
    "Reset Save",
  );
  resetSaveBtn.type = "button";

  const skinFileInput = el(
    doc,
    "input",
    "prgm89-file-input prgm89-skin-file-input",
  );
  skinFileInput.type = "file";
  skinFileInput.accept = ".skn";
  skinFileInput.tabIndex = -1;
  skinFileInput.setAttribute("aria-hidden", "true");
  skinFileInput.setAttribute("aria-label", "Load TI-89 skin file");

  const loadSkinBtn = el(
    doc,
    "button",
    "prgm89-btn prgm89-load-skin-btn",
    "Load .skn…",
  );
  loadSkinBtn.type = "button";
  loadSkinBtn.setAttribute("aria-label", "Load TiEmu .skn skin file");

  const keepLibraryBtn = el(
    doc,
    "button",
    "prgm89-btn prgm89-keep-library-btn",
    "Keep in Library",
  );
  keepLibraryBtn.type = "button";
  keepLibraryBtn.disabled = true;
  keepLibraryBtn.setAttribute("aria-label", "Keep loaded file in Library");

  toolsDrawer.append(
    header,
    makeGroup(
      doc,
      "Display",
      [displaySelects, displayControls],
      "prgm89-tools-group-stack",
    ),
    makeGroup(doc, "Session", [
      pauseBtn,
      quickSaveBtn,
      quickLoadBtn,
      resetBtn,
      resetSaveBtn,
    ]),
    makeGroup(doc, "Library", [skinFileInput, loadSkinBtn, keepLibraryBtn]),
  );

  return {
    toolsDrawer,
    toolsCloseBtn,
    skinFileInput,
    loadSkinBtn,
    keepLibraryBtn,
    pauseBtn,
    quickSaveBtn,
    quickLoadBtn,
    resetBtn,
    resetSaveBtn,
    paletteSelect: paletteField.select,
    skinFramingSelect: framingField.select,
    gridBtn,
    contrastDecBtn,
    contrastVal,
    contrastIncBtn,
    savePngBtn,
  };
}

/**
 * Build the closable Keyboard Cheat-Sheet (`?`) modal popup and backdrop.
 *
 * @param {Document} doc - Owner document.
 * @returns {{ helpBackdrop: HTMLElement, helpPanel: HTMLElement, helpCloseBtn: HTMLButtonElement }}
 */
export function buildHelpPanel(doc) {
  const helpBackdrop = el(doc, "div", "prgm89-help-backdrop");
  helpBackdrop.hidden = true;

  const helpPanel = el(doc, "div", "prgm89-help-panel");
  helpPanel.id = "prgm89-help-panel";
  helpPanel.setAttribute("role", "dialog");
  helpPanel.setAttribute("aria-modal", "true");
  helpPanel.setAttribute("aria-labelledby", "prgm89-help-title");
  helpPanel.hidden = true;

  const header = el(doc, "div", "prgm89-help-header");
  const title = el(doc, "div", "prgm89-help-title", "Keyboard Shortcuts");
  title.id = "prgm89-help-title";

  const helpCloseBtn = el(
    doc,
    "button",
    "prgm89-btn prgm89-help-close-btn",
    "×",
  );
  helpCloseBtn.type = "button";
  helpCloseBtn.setAttribute("aria-label", "Close keyboard shortcuts");
  header.append(title, helpCloseBtn);

  const list = el(doc, "dl", "prgm89-help-grid");
  for (const [keyLabel, desc] of KEYBOARD_SHORTCUTS) {
    const dt = el(doc, "dt", "prgm89-help-key");
    dt.appendChild(el(doc, "kbd", "prgm89-kbd", keyLabel));
    const dd = el(doc, "dd", "prgm89-help-desc", desc);
    list.append(dt, dd);
  }
  helpPanel.append(header, list);
  helpBackdrop.appendChild(helpPanel);
  return { helpBackdrop, helpPanel, helpCloseBtn };
}
