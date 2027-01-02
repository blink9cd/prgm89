/**
 * Live Source & Variables Inspector panel for `<prgm89-player>`.
 *
 * Renders active program metadata, a live variable table (`name`, `type`,
 * `preview`) from `RuntimeBackend.getDebugState()`, and detokenized source
 * with the current 1-based execution line highlighted.
 */

/**
 * @typedef {import("../backend.js").DebugState} DebugState
 *
 * @typedef {object} InspectorPanelRefs
 * @property {HTMLElement} sourceDrawer - Root floating inspector popover.
 * @property {HTMLButtonElement} sourceCloseBtn - Close button inside inspector popover.
 * @property {HTMLElement} inspectorMeta - Program / folder / state summary bar.
 * @property {HTMLElement} inspectorVars - Live variable table host.
 * @property {HTMLElement} sourceCode - `<pre>` holding detokenized source lines.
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
 * Build the collapsible Source & Variables inspector panel.
 *
 * @param {Document} doc - Owner document.
 * @returns {InspectorPanelRefs}
 */
export function buildInspectorPanel(doc) {
  const sourceDrawer = el(doc, "div", "prgm89-source-drawer");
  sourceDrawer.id = "prgm89-source-drawer";
  sourceDrawer.setAttribute("role", "region");
  sourceDrawer.setAttribute("aria-label", "Source and Variables Inspector");
  sourceDrawer.hidden = true;

  const header = el(doc, "div", "prgm89-popover-header");
  header.appendChild(
    el(doc, "div", "prgm89-popover-title", "Source & Variables"),
  );
  const sourceCloseBtn = el(
    doc,
    "button",
    "prgm89-btn prgm89-popover-close-btn prgm89-source-close-btn",
    "×",
  );
  sourceCloseBtn.type = "button";
  sourceCloseBtn.setAttribute("aria-label", "Close source inspector");
  header.appendChild(sourceCloseBtn);

  const inspectorMeta = el(
    doc,
    "div",
    "prgm89-inspector-meta",
    "No program loaded",
  );
  const inspectorVars = el(doc, "div", "prgm89-inspector-vars");
  const sourceCode = el(doc, "pre", "prgm89-source-code");

  sourceDrawer.append(header, inspectorMeta, inspectorVars, sourceCode);
  return {
    sourceDrawer,
    sourceCloseBtn,
    inspectorMeta,
    inspectorVars,
    sourceCode,
  };
}

/**
 * @typedef {object} InspectorRenderCache
 * @property {string | null} metaText
 * @property {string | null} varsKey
 * @property {string | null} sourceText
 * @property {number} activeLineIdx
 */

/** @type {WeakMap<HTMLElement, InspectorRenderCache>} */
const panelCache = new WeakMap();

/**
 * Parse a `// folder\name` archive header line in linear time (no regex backtracking).
 *
 * @param {string} line - Single source line.
 * @returns {{ folder: string, name: string } | null}
 */
export function parseHeaderLine(line) {
  if (!line.startsWith("//")) return null;
  let start = 2;
  while (start < line.length && /\s/.test(line[start])) {
    start += 1;
  }
  if (start === 2) return null;
  const sep = line.indexOf("\\", start);
  if (sep <= start || sep + 1 >= line.length) return null;
  return {
    folder: line.slice(start, sep).toLowerCase(),
    name: line.slice(sep + 1).toLowerCase(),
  };
}

/**
 * Resolve the 0-based line index inside `lines` matching `debugState.line`
 * for the active `debugState.program` (handling `// folder\name` headers and
 * multi-entry archives), or `-1` if no line should be highlighted.
 *
 * @param {string[]} lines - Split source lines.
 * @param {DebugState | null} debugState - Live backend debug snapshot.
 * @returns {number}
 */
function resolveActiveLineIndex(lines, debugState) {
  if (!debugState || debugState.line === null || debugState.line < 1) {
    return -1;
  }
  /** @type {Array<{ idx: number, folder: string, name: string }>} */
  const headers = [];
  for (let i = 0; i < lines.length; i += 1) {
    const parsed = parseHeaderLine(lines[i]);
    if (parsed) {
      headers.push({
        idx: i,
        folder: parsed.folder,
        name: parsed.name,
      });
    }
  }
  if (headers.length === 0) {
    return debugState.line <= lines.length ? debugState.line - 1 : -1;
  }
  if (!debugState.program) {
    return -1;
  }
  const targetProg = debugState.program.toLowerCase();
  const targetFolder = debugState.folder.toLowerCase();
  const pos = headers.findIndex(
    (h) => h.folder === targetFolder && h.name === targetProg,
  );
  const matchPos =
    pos >= 0 ? pos : headers.findIndex((h) => h.name === targetProg);
  if (matchPos < 0) {
    return -1;
  }
  const targetIdx = headers[matchPos].idx + debugState.line;
  const endIdx =
    matchPos + 1 < headers.length ? headers[matchPos + 1].idx : lines.length;
  return targetIdx < endIdx ? targetIdx : -1;
}

/**
 * Render source lines into `<pre>`, highlighting `activeLineIdx` if `>= 0`.
 *
 * Preserves exact `sourceCode.textContent === sourceText`.
 *
 * @param {HTMLElement} sourceCode - Target `<pre>` element.
 * @param {string[]} lines - Split source lines.
 * @param {number} activeLineIdx - 0-based highlighted line index, or `-1`.
 */
function renderSourceLines(sourceCode, lines, activeLineIdx) {
  const doc = sourceCode.ownerDocument;
  sourceCode.textContent = "";
  if (lines.length === 0) {
    return;
  }
  for (let i = 0; i < lines.length; i += 1) {
    const isCurrent = i === activeLineIdx;
    const span = el(
      doc,
      "span",
      isCurrent
        ? "prgm89-source-line prgm89-source-line-active"
        : "prgm89-source-line",
      i < lines.length - 1 ? `${lines[i]}\n` : lines[i],
    );
    sourceCode.appendChild(span);
  }
}

/**
 * Render the live variable table from `debugState`.
 *
 * @param {HTMLElement} container - Variable table host.
 * @param {DebugState | null} debugState - Live backend debug snapshot.
 */
function renderVarsTable(container, debugState) {
  const doc = container.ownerDocument;
  container.textContent = "";
  if (!debugState || debugState.vars.length === 0) {
    container.appendChild(
      el(doc, "div", "prgm89-inspector-empty", "No variables"),
    );
    return;
  }
  const table = el(doc, "table", "prgm89-vars-table");
  const thead = el(doc, "thead");
  const headRow = el(doc, "tr");
  headRow.append(
    el(doc, "th", "", "Name"),
    el(doc, "th", "", "Type"),
    el(doc, "th", "", "Value"),
  );
  thead.appendChild(headRow);

  const tbody = el(doc, "tbody");
  for (const entry of debugState.vars) {
    const tr = el(doc, "tr");
    tr.append(
      el(doc, "td", "prgm89-var-name", entry.name),
      el(doc, "td", "prgm89-var-type", entry.type),
      el(doc, "td", "prgm89-var-val", entry.preview),
    );
    tbody.appendChild(tr);
  }
  table.append(thead, tbody);
  container.appendChild(table);
}

/**
 * Update the Source & Variables inspector panel from source text and `DebugState`.
 *
 * Diffs against the last rendered snapshot to skip redundant DOM rebuilds and
 * toggles `.prgm89-source-line-active` in place when only the active line moves.
 *
 * @param {InspectorPanelRefs} refs - Inspector DOM refs.
 * @param {string} sourceText - Detokenized source text (may be empty).
 * @param {DebugState | null} debugState - Live backend debug snapshot, if available.
 */
export function renderInspectorPanel(refs, sourceText, debugState) {
  let cache = panelCache.get(refs.sourceDrawer);
  if (!cache) {
    cache = {
      metaText: null,
      varsKey: null,
      sourceText: null,
      activeLineIdx: -1,
    };
    panelCache.set(refs.sourceDrawer, cache);
  }

  const metaText = debugState
    ? `Program: ${debugState.program ?? "none"} · Folder: ${debugState.folder} · State: ${debugState.state}${debugState.line !== null ? ` · Line: ${debugState.line}` : ""}`
    : "No program loaded";
  if (cache.metaText !== metaText) {
    refs.inspectorMeta.textContent = metaText;
    cache.metaText = metaText;
  }

  const varsKey =
    !debugState || debugState.vars.length === 0
      ? ""
      : debugState.vars
          .map((v) => `${v.name}\0${v.type}\0${v.preview}`)
          .join("\x01");
  if (cache.varsKey !== varsKey) {
    renderVarsTable(refs.inspectorVars, debugState);
    cache.varsKey = varsKey;
  }

  const lines = sourceText ? sourceText.split("\n") : [];
  const activeLineIdx = resolveActiveLineIndex(lines, debugState);
  if (cache.sourceText === sourceText) {
    if (cache.activeLineIdx !== activeLineIdx) {
      const children = refs.sourceCode.children;
      if (cache.activeLineIdx >= 0 && cache.activeLineIdx < children.length) {
        children[cache.activeLineIdx].classList.remove(
          "prgm89-source-line-active",
        );
      }
      if (activeLineIdx >= 0 && activeLineIdx < children.length) {
        children[activeLineIdx].classList.add("prgm89-source-line-active");
      }
      cache.activeLineIdx = activeLineIdx;
    }
    return;
  }

  renderSourceLines(refs.sourceCode, lines, activeLineIdx);
  cache.sourceText = sourceText;
  cache.activeLineIdx = activeLineIdx;
}
