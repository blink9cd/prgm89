/**
 * Grouped Tools drawer and Keyboard Cheat-Sheet (`?`) builders for `<prgm89-player>`.
 *
 * Uses only `document.createElement` and `textContent` (strict CSP: zero
 * `innerHTML`, zero inline `<style>`, zero `element.style.*`).
 */

/**
 * Typed references to elements inside the grouped Tools drawer.
 *
 * @typedef {object} ToolsDrawerRefs
 * @property {HTMLElement} toolsDrawer - Root collapsible Tools drawer.
 * @property {HTMLInputElement} fileInput - Hidden archive file picker.
 * @property {HTMLButtonElement} loadBtn - Load `.89g`/`.89p` button.
 * @property {HTMLInputElement} skinFileInput - Hidden `.skn` file picker.
 * @property {HTMLButtonElement} loadSkinBtn - Load `.skn` button.
 * @property {HTMLButtonElement} keepLibraryBtn - Keep local file in Library button.
 * @property {HTMLButtonElement} pauseBtn - Pause / Resume toggle button.
 * @property {HTMLButtonElement} quickSaveBtn - Quick Save snapshot button.
 * @property {HTMLButtonElement} quickLoadBtn - Quick Load snapshot button.
 * @property {HTMLButtonElement} resetBtn - Reset execution button.
 * @property {HTMLButtonElement} resetSaveBtn - 2-step Reset Save button.
 * @property {HTMLButtonElement} paletteBtn - Classic / High Contrast toggle.
 * @property {HTMLButtonElement} gridBtn - Retina LCD Grid toggle.
 * @property {HTMLButtonElement} contrastDecBtn - Decrease contrast (`-`) button.
 * @property {HTMLElement} contrastVal - Current contrast readout (`-3..+3`).
 * @property {HTMLButtonElement} contrastIncBtn - Increase contrast (`+`) button.
 * @property {HTMLButtonElement} savePngBtn - Save 3x LCD PNG button.
 * @property {HTMLButtonElement} sourceBtn - Source & Variables inspector toggle.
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
  ["2nd / ALPHA", "Latching on-screen keypad modifiers"],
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
 * Create a labeled group container inside the Tools drawer.
 *
 * @param {Document} doc - Owner document.
 * @param {string} title - Group heading text.
 * @param {HTMLElement[]} items - Controls belonging to the group.
 * @returns {HTMLElement}
 */
function makeGroup(doc, title, items) {
  const group = el(doc, "div", "prgm89-tools-group");
  const heading = el(doc, "div", "prgm89-tools-group-title", title);
  const row = el(doc, "div", "prgm89-tools-group-items");
  row.append(...items);
  group.append(heading, row);
  return group;
}

/**
 * Build the grouped Tools drawer (`Files`, `Session`, `Display`, `Inspect`).
 *
 * @param {Document} doc - Owner document.
 * @returns {ToolsDrawerRefs}
 */
export function buildToolsDrawer(doc) {
  const toolsDrawer = el(doc, "div", "prgm89-tools-drawer");
  toolsDrawer.id = "prgm89-tools-drawer";
  toolsDrawer.setAttribute("role", "region");
  toolsDrawer.setAttribute("aria-label", "Tools");
  toolsDrawer.hidden = true;

  const fileInput = el(doc, "input", "prgm89-file-input");
  fileInput.type = "file";
  fileInput.accept = ".89g,.89p,.skn";
  fileInput.tabIndex = -1;
  fileInput.setAttribute("aria-hidden", "true");
  fileInput.setAttribute("aria-label", "Load TI-89 file");

  const loadBtn = el(
    doc,
    "button",
    "prgm89-btn prgm89-load-btn",
    "Load .89g/.89p",
  );
  loadBtn.type = "button";
  loadBtn.setAttribute("aria-label", "Load TI-89 archive file");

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
    "Load .skn",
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

  const paletteBtn = el(
    doc,
    "button",
    "prgm89-btn prgm89-palette-btn",
    "Classic",
  );
  paletteBtn.type = "button";
  paletteBtn.setAttribute("aria-pressed", "false");
  paletteBtn.setAttribute("aria-label", "Toggle High Contrast LCD palette");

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
    "Contrast +",
  );
  contrastIncBtn.type = "button";
  contrastIncBtn.setAttribute("aria-label", "Increase LCD contrast");

  const savePngBtn = el(
    doc,
    "button",
    "prgm89-btn prgm89-save-png-btn",
    "Save PNG",
  );
  savePngBtn.type = "button";
  savePngBtn.setAttribute("aria-label", "Save LCD screenshot as PNG");

  const sourceBtn = el(
    doc,
    "button",
    "prgm89-btn prgm89-source-btn",
    "Source & Variables",
  );
  sourceBtn.type = "button";
  sourceBtn.setAttribute("aria-expanded", "false");
  sourceBtn.setAttribute("aria-controls", "prgm89-source-drawer");

  toolsDrawer.append(
    makeGroup(doc, "Files", [
      fileInput,
      loadBtn,
      skinFileInput,
      loadSkinBtn,
      keepLibraryBtn,
    ]),
    makeGroup(doc, "Session", [
      pauseBtn,
      quickSaveBtn,
      quickLoadBtn,
      resetBtn,
      resetSaveBtn,
    ]),
    makeGroup(doc, "Display", [
      paletteBtn,
      gridBtn,
      contrastDecBtn,
      contrastVal,
      contrastIncBtn,
      savePngBtn,
    ]),
    makeGroup(doc, "Inspect", [sourceBtn]),
  );

  return {
    toolsDrawer,
    fileInput,
    loadBtn,
    skinFileInput,
    loadSkinBtn,
    keepLibraryBtn,
    pauseBtn,
    quickSaveBtn,
    quickLoadBtn,
    resetBtn,
    resetSaveBtn,
    paletteBtn,
    gridBtn,
    contrastDecBtn,
    contrastVal,
    contrastIncBtn,
    savePngBtn,
    sourceBtn,
  };
}

/**
 * Build the compact Keyboard Cheat-Sheet (`?`) panel.
 *
 * @param {Document} doc - Owner document.
 * @returns {HTMLElement}
 */
export function buildHelpPanel(doc) {
  const panel = el(doc, "div", "prgm89-help-panel");
  panel.id = "prgm89-help-panel";
  panel.setAttribute("role", "region");
  panel.setAttribute("aria-label", "Keyboard shortcuts");
  panel.hidden = true;

  const title = el(doc, "div", "prgm89-help-title", "Keyboard Shortcuts");
  const list = el(doc, "dl", "prgm89-help-grid");
  for (const [keyLabel, desc] of KEYBOARD_SHORTCUTS) {
    const dt = el(doc, "dt", "prgm89-help-key");
    dt.appendChild(el(doc, "kbd", "prgm89-kbd", keyLabel));
    const dd = el(doc, "dd", "prgm89-help-desc", desc);
    list.append(dt, dd);
  }
  panel.append(title, list);
  return panel;
}
