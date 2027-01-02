/**
 * Virtual TI-89 calculator keypad DOM builder for `<prgm89-player>`.
 *
 * Constructs the F1-F5 visor row, 3x2 modifier deck, sculpted 4-pad D-pad,
 * Row 3 (`HOME`, `MODE`, `CATALOG`, `←`, `CLEAR`), footer (`Keypad`, `ENTER`),
 * and collapsible 4x4 numeric keypad using strict-CSP DOM APIs.
 */

import { TI89_KEYS } from "./keymap.js";
import {
  buildAppsSwitchGlyph,
  buildBackspaceArrow,
  buildDpadCenterGlyphs,
  buildDpadDefs,
  buildDpadKeySvg,
  buildShiftArrow,
} from "./keypad_svg.js";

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
 * @param {string | SVGElement} content - Visible key cap text or SVG icon.
 * @param {string} ariaLabel - Accessible key label.
 * @param {number} keycode - Authentic TI-89 keycode.
 * @param {string} className - CSS class string.
 * @returns {HTMLButtonElement}
 */
function makeKeyButton(doc, content, ariaLabel, keycode, className) {
  const btn =
    typeof content === "string"
      ? el(doc, "button", className, content)
      : el(doc, "button", className);
  if (typeof content !== "string") {
    btn.appendChild(content);
  }
  btn.type = "button";
  btn.setAttribute("aria-label", ariaLabel);
  btn.setAttribute("data-keycode", String(keycode));
  return btn;
}

/**
 * Wrap a calculator key with its silkscreen legend row above it.
 *
 * @param {Document} doc - Owner document.
 * @param {HTMLElement} button - Key button element.
 * @param {Array<HTMLElement | SVGElement>} silkNodes - Legend nodes above the key.
 * @param {string} [silkClass] - Extra CSS class for the silkscreen row.
 * @returns {HTMLElement}
 */
function wrapKeyCell(doc, button, silkNodes, silkClass = "") {
  const cell = el(doc, "div", "prgm89-key-cell");
  const silk = el(
    doc,
    "div",
    silkClass ? `prgm89-silk ${silkClass}` : "prgm89-silk",
  );
  silk.setAttribute("aria-hidden", "true");
  silk.append(...silkNodes);
  cell.append(silk, button);
  return cell;
}

/**
 * Build the authentic TI-89 virtual keypad sections for `<prgm89-player>`.
 *
 * @param {Document} doc - Owner document.
 */
export function buildKeypad(doc) {
  const fkeyRow = el(doc, "div", "prgm89-fkey-row");
  fkeyRow.setAttribute("role", "group");
  fkeyRow.setAttribute("aria-label", "Function keys");
  /** @type {Array<[string, number, Array<[string, string]>, string]>} */
  const fkeys = [
    [
      "F1",
      TI89_KEYS.F1,
      [
        ["prgm89-silk-gold", "F6"],
        ["prgm89-silk-teal", "Y="],
      ],
      "",
    ],
    [
      "F2",
      TI89_KEYS.F2,
      [
        ["prgm89-silk-gold", "F7"],
        ["prgm89-silk-teal", "WINDOW"],
      ],
      "",
    ],
    [
      "F3",
      TI89_KEYS.F3,
      [
        ["prgm89-silk-gold", "F8"],
        ["prgm89-silk-teal", "GRAPH"],
      ],
      "",
    ],
    [
      "F4",
      TI89_KEYS.F4,
      [["prgm89-silk-teal", "TblSet"]],
      "prgm89-silk-center",
    ],
    ["F5", TI89_KEYS.F5, [["prgm89-silk-teal", "TABLE"]], "prgm89-silk-center"],
  ];
  for (const [label, code, legends, silkCls] of fkeys) {
    const btn = makeKeyButton(doc, label, label, code, "prgm89-fkey");
    const spans = legends.map(([cls, text]) => el(doc, "span", cls, text));
    fkeyRow.appendChild(wrapKeyCell(doc, btn, spans, silkCls));
  }

  const controls = el(doc, "div", "prgm89-controls");
  const actions = el(doc, "div", "prgm89-actions");
  actions.setAttribute("role", "group");
  actions.setAttribute("aria-label", "Control keys");

  actions.append(
    wrapKeyCell(
      doc,
      makeKeyButton(
        doc,
        "2nd",
        "2nd modifier",
        TI89_KEYS.SECOND,
        "prgm89-key prgm89-key-second",
      ),
      [el(doc, "span", "prgm89-silk-teal prgm89-silk-right", "CUT")],
    ),
    wrapKeyCell(
      doc,
      makeKeyButton(
        doc,
        buildShiftArrow(doc),
        "Shift modifier",
        TI89_KEYS.SHIFT,
        "prgm89-key prgm89-key-shift",
      ),
      [el(doc, "span", "prgm89-silk-teal prgm89-silk-right", "COPY")],
    ),
    wrapKeyCell(
      doc,
      makeKeyButton(
        doc,
        "ESC",
        "Escape",
        TI89_KEYS.ESC,
        "prgm89-key prgm89-key-esc",
      ),
      [
        el(doc, "span", "prgm89-silk-gold", "QUIT"),
        el(doc, "span", "prgm89-silk-teal", "PASTE"),
      ],
    ),
    wrapKeyCell(
      doc,
      makeKeyButton(
        doc,
        "♦",
        "Diamond modifier",
        TI89_KEYS.DIAMOND,
        "prgm89-key prgm89-key-diamond",
      ),
      [],
    ),
    wrapKeyCell(
      doc,
      makeKeyButton(
        doc,
        "alpha",
        "Alpha modifier",
        TI89_KEYS.ALPHA,
        "prgm89-key prgm89-key-alpha",
      ),
      [el(doc, "span", "prgm89-silk-gold prgm89-silk-alock", "a-lock")],
    ),
    wrapKeyCell(
      doc,
      makeKeyButton(
        doc,
        "APPS",
        "Apps",
        TI89_KEYS.APPS,
        "prgm89-key prgm89-key-apps",
      ),
      [buildAppsSwitchGlyph(doc)],
    ),
  );

  const dpad = el(doc, "div", "prgm89-dpad");
  dpad.setAttribute("role", "group");
  dpad.setAttribute("aria-label", "Directional pad");
  const dpadCenter = el(doc, "span", "prgm89-dpad-center");
  dpadCenter.setAttribute("aria-hidden", "true");
  dpadCenter.appendChild(buildDpadCenterGlyphs(doc));
  dpad.append(
    buildDpadDefs(doc),
    dpadCenter,
    makeKeyButton(
      doc,
      buildDpadKeySvg(doc, "up"),
      "Up",
      TI89_KEYS.UP,
      "prgm89-key prgm89-dpad-up",
    ),
    makeKeyButton(
      doc,
      buildDpadKeySvg(doc, "left"),
      "Left",
      TI89_KEYS.LEFT,
      "prgm89-key prgm89-dpad-left",
    ),
    makeKeyButton(
      doc,
      buildDpadKeySvg(doc, "right"),
      "Right",
      TI89_KEYS.RIGHT,
      "prgm89-key prgm89-dpad-right",
    ),
    makeKeyButton(
      doc,
      buildDpadKeySvg(doc, "down"),
      "Down",
      TI89_KEYS.DOWN,
      "prgm89-key prgm89-dpad-down",
    ),
  );
  controls.append(actions, dpad);

  const actionRow = el(doc, "div", "prgm89-action-row");
  actionRow.setAttribute("role", "group");
  actionRow.setAttribute("aria-label", "Action keys");
  actionRow.append(
    wrapKeyCell(
      doc,
      makeKeyButton(
        doc,
        "HOME",
        "Home",
        TI89_KEYS.HOME,
        "prgm89-key prgm89-key-fn",
      ),
      [el(doc, "span", "prgm89-silk-gold", "CUSTOM")],
    ),
    wrapKeyCell(
      doc,
      makeKeyButton(
        doc,
        "MODE",
        "Mode",
        TI89_KEYS.MODE,
        "prgm89-key prgm89-key-fn",
      ),
      [
        el(doc, "span", "prgm89-silk-gold", "▸"),
        el(doc, "span", "prgm89-silk-teal", "_"),
      ],
    ),
    wrapKeyCell(
      doc,
      makeKeyButton(
        doc,
        "CATALOG",
        "Catalog",
        TI89_KEYS.CATALOG,
        "prgm89-key prgm89-key-fn prgm89-key-catalog",
      ),
      [
        el(doc, "span", "prgm89-silk-gold prgm89-silk-italic", "i"),
        el(doc, "span", "prgm89-silk-teal prgm89-silk-inf", "∞"),
      ],
    ),
    wrapKeyCell(
      doc,
      makeKeyButton(
        doc,
        buildBackspaceArrow(doc),
        "Backspace",
        TI89_KEYS.BACKSPACE,
        "prgm89-key prgm89-key-fn",
      ),
      [
        el(doc, "span", "prgm89-silk-gold", "INS"),
        el(doc, "span", "prgm89-silk-teal", "DEL"),
      ],
    ),
    wrapKeyCell(
      doc,
      makeKeyButton(
        doc,
        "CLEAR",
        "Clear",
        TI89_KEYS.CLEAR,
        "prgm89-key prgm89-key-fn",
      ),
      [],
    ),
  );

  const footerRow = el(doc, "div", "prgm89-footer-row");
  footerRow.setAttribute("role", "group");
  footerRow.setAttribute("aria-label", "Keypad and Enter");
  const numpadToggle = el(
    doc,
    "button",
    "prgm89-key prgm89-key-fn prgm89-numpad-toggle",
    "Keypad ▾",
  );
  numpadToggle.type = "button";
  numpadToggle.setAttribute("aria-expanded", "false");
  numpadToggle.setAttribute("aria-controls", "prgm89-numpad");
  numpadToggle.setAttribute("aria-label", "Toggle numeric keypad");
  footerRow.append(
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

  return { fkeyRow, controls, actionRow, footerRow, numpadToggle, numpad };
}
