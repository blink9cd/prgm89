/**
 * Strict-CSP SVG icon and sculpted D-pad builders for the built-in PRGM-89 skin.
 *
 * Uses only `document.createElementNS` and `setAttribute` (zero `innerHTML`,
 * zero inline `<style>`, zero `element.style.*`).
 */

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Create an SVG element with attributes.
 *
 * @param {Document} doc - Owner document.
 * @param {string} tag - SVG tag name.
 * @param {Record<string, string>} attrs - Attributes to apply.
 * @returns {SVGElement}
 */
function svgEl(doc, tag, attrs) {
  const node = doc.createElementNS(SVG_NS, tag);
  for (const [key, val] of Object.entries(attrs)) {
    node.setAttribute(key, val);
  }
  return node;
}

/**
 * Build the accurate Texas state silhouette emblem for the upper bezel.
 *
 * @param {Document} doc - Owner document.
 * @returns {SVGElement}
 */
export function buildTexasEmblem(doc) {
  const svg = svgEl(doc, "svg", {
    class: "prgm89-brand-emblem",
    width: "18",
    height: "18",
    viewBox: "0 0 100 100",
    fill: "#cfd6e0",
    "aria-hidden": "true",
  });
  svg.appendChild(
    svgEl(doc, "path", {
      d: "M34 4 H55 V31 L60 34 L67 34 L75 37 L86 39 L91 41 L91 51 L95 57 L95 63 L92 67 L84 71 L75 76 L68 82 L64 89 L64 96 L56 95 L50 86 L45 77 L39 73 L34 77 L28 76 L23 68 L17 61 L10 56 L4 47 L10 44 H34 Z",
    }),
  );
  return svg;
}

/**
 * Build the gold dual-pane app-switch silkscreen glyph above the `APPS` key.
 *
 * @param {Document} doc - Owner document.
 * @returns {SVGElement}
 */
export function buildAppsSwitchGlyph(doc) {
  const svg = svgEl(doc, "svg", {
    width: "24",
    height: "11",
    viewBox: "0 0 24 11",
    fill: "none",
    "aria-hidden": "true",
  });
  svg.append(
    svgEl(doc, "rect", {
      x: "0.8",
      y: "1",
      width: "10.2",
      height: "9",
      stroke: "#c79a4b",
      "stroke-width": "1.3",
    }),
    svgEl(doc, "rect", {
      x: "13",
      y: "1",
      width: "10.2",
      height: "9",
      stroke: "#c79a4b",
      "stroke-width": "1.3",
    }),
    svgEl(doc, "path", {
      d: "M2.5 5.5L6.5 3.3V7.7L2.5 5.5Z",
      fill: "#c79a4b",
    }),
    svgEl(doc, "path", {
      d: "M21.5 5.5L17.5 3.3V7.7L21.5 5.5Z",
      fill: "#c79a4b",
    }),
  );
  return svg;
}

/**
 * Build the crisp white upward arrow icon for the `Shift` key.
 *
 * @param {Document} doc - Owner document.
 * @returns {SVGElement}
 */
export function buildShiftArrow(doc) {
  const svg = svgEl(doc, "svg", {
    width: "12",
    height: "13",
    viewBox: "0 0 12 13",
    fill: "#eef2f7",
    "aria-hidden": "true",
  });
  svg.appendChild(
    svgEl(doc, "path", {
      d: "M6 1L11 6.5H7.8V12H4.2V6.5H1L6 1Z",
    }),
  );
  return svg;
}

/**
 * Build the crisp white leftward arrow icon for the Backspace (`←`) key.
 *
 * @param {Document} doc - Owner document.
 * @returns {SVGElement}
 */
export function buildBackspaceArrow(doc) {
  const svg = svgEl(doc, "svg", {
    width: "22",
    height: "10",
    viewBox: "0 0 22 10",
    fill: "#edf0f6",
    "aria-hidden": "true",
  });
  svg.appendChild(
    svgEl(doc, "path", {
      d: "M1 5L8 1V3.8H21V6.2H8V9L1 5Z",
    }),
  );
  return svg;
}

/**
 * Build the shared gradient `<defs>` SVG for the sculpted D-pad cushions.
 *
 * @param {Document} doc - Owner document.
 * @returns {SVGElement}
 */
export function buildDpadDefs(doc) {
  const svg = svgEl(doc, "svg", {
    class: "prgm89-dpad-defs",
    width: "0",
    height: "0",
    "aria-hidden": "true",
  });
  const defs = svgEl(doc, "defs", {});

  const bevel = svgEl(doc, "linearGradient", {
    id: "prgm89-dpad-bevel",
    x1: "0.15",
    y1: "0.1",
    x2: "0.85",
    y2: "0.9",
  });
  bevel.append(
    svgEl(doc, "stop", { offset: "0%", "stop-color": "#3c416b" }),
    svgEl(doc, "stop", { offset: "48%", "stop-color": "#535a8c" }),
    svgEl(doc, "stop", { offset: "84%", "stop-color": "#6b73ab" }),
    svgEl(doc, "stop", { offset: "100%", "stop-color": "#484e7d" }),
  );

  const cushion = svgEl(doc, "radialGradient", {
    id: "prgm89-dpad-cushion",
    cx: "56%",
    cy: "54%",
    r: "62%",
  });
  cushion.append(
    svgEl(doc, "stop", { offset: "0%", "stop-color": "#596094" }),
    svgEl(doc, "stop", { offset: "68%", "stop-color": "#4b5180" }),
    svgEl(doc, "stop", { offset: "100%", "stop-color": "#3e436d" }),
  );

  defs.append(bevel, cushion);
  svg.appendChild(defs);
  return svg;
}

/**
 * Build the bold gold/teal scroll/jump silkscreen glyphs centered in the D-pad.
 *
 * @param {Document} doc - Owner document.
 * @returns {SVGElement}
 */
export function buildDpadCenterGlyphs(doc) {
  const svg = svgEl(doc, "svg", {
    width: "58",
    height: "44",
    viewBox: "0 0 58 44",
    fill: "none",
    "aria-hidden": "true",
  });
  const goldBars = [
    ["9.5", "11.2"],
    ["9.5", "14.5"],
    ["9.5", "17.8"],
    ["9.5", "23.9"],
    ["9.5", "27.2"],
    ["9.5", "30.5"],
  ];
  svg.append(
    svgEl(doc, "path", { d: "M9 10L17 3L25 10H9Z", fill: "#c49445" }),
    ...goldBars.map(([x, y]) =>
      svgEl(doc, "rect", {
        x,
        y,
        width: "15",
        height: "2.3",
        rx: "0.4",
        fill: "#c49445",
      }),
    ),
    svgEl(doc, "path", { d: "M9 34L17 41L25 34H9Z", fill: "#c49445" }),
    svgEl(doc, "rect", {
      x: "33.5",
      y: "3.5",
      width: "15",
      height: "2.8",
      rx: "0.4",
      fill: "#2d8c7d",
    }),
    svgEl(doc, "path", {
      d: "M33.5 19.5L41 7.2L48.5 19.5H33.5Z",
      fill: "#2d8c7d",
    }),
    svgEl(doc, "path", {
      d: "M33.5 24.5L41 36.8L48.5 24.5H33.5Z",
      fill: "#2d8c7d",
    }),
    svgEl(doc, "rect", {
      x: "33.5",
      y: "37.7",
      width: "15",
      height: "2.8",
      rx: "0.4",
      fill: "#2d8c7d",
    }),
  );
  return svg;
}

/** @type {Readonly<Record<"up" | "down" | "left" | "right", { vb: string, well: [string, string, string, string], bev: [string, string, string, string], face: [string, string, string, string], tri: string }>>} */
const DPAD_SPECS = Object.freeze({
  up: {
    vb: "0 0 74 38",
    well: ["37", "19", "36", "18"],
    bev: ["37", "18.6", "34", "16.4"],
    face: ["36.6", "18.2", "30.5", "13.8"],
    tri: "M37 12.2 L48.5 22.4 H25.5 Z",
  },
  down: {
    vb: "0 0 74 38",
    well: ["37", "19", "36", "18"],
    bev: ["37", "18.6", "34", "16.4"],
    face: ["36.6", "18.2", "30.5", "13.8"],
    tri: "M37 24.8 L48.5 14.6 H25.5 Z",
  },
  left: {
    vb: "0 0 38 72",
    well: ["19", "36", "18", "35"],
    bev: ["18.6", "35.6", "16.4", "33"],
    face: ["18.2", "35.2", "13.8", "29.5"],
    tri: "M12.2 35.6 L22.4 24.1 V47.1 Z",
  },
  right: {
    vb: "0 0 38 72",
    well: ["19", "36", "18", "35"],
    bev: ["18.6", "35.6", "16.4", "33"],
    face: ["18.2", "35.2", "13.8", "29.5"],
    tri: "M25.2 35.6 L15 24.1 V47.1 Z",
  },
});

/**
 * Build one sculpted plump oval D-pad directional keycap SVG.
 *
 * @param {Document} doc - Owner document.
 * @param {"up" | "down" | "left" | "right"} dir - Cardinal direction.
 * @returns {SVGElement}
 */
export function buildDpadKeySvg(doc, dir) {
  const spec = DPAD_SPECS[dir];
  const svg = svgEl(doc, "svg", { viewBox: spec.vb, "aria-hidden": "true" });
  const [wx, wy, wrx, wry] = spec.well;
  const [bx, by, brx, bry] = spec.bev;
  const [fx, fy, frx, fry] = spec.face;
  svg.append(
    svgEl(doc, "ellipse", {
      cx: wx,
      cy: wy,
      rx: wrx,
      ry: wry,
      fill: "#0b0d11",
    }),
    svgEl(doc, "ellipse", {
      cx: bx,
      cy: by,
      rx: brx,
      ry: bry,
      fill: "url(#prgm89-dpad-bevel)",
    }),
    svgEl(doc, "ellipse", {
      cx: fx,
      cy: fy,
      rx: frx,
      ry: fry,
      fill: "url(#prgm89-dpad-cushion)",
    }),
    svgEl(doc, "path", { d: spec.tri, fill: "#e6ebf2" }),
  );
  return svg;
}
