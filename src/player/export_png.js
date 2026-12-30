/**
 * Crisp nearest-neighbor PNG screenshot export for the 160x100 TI-89 LCD.
 *
 * Strict CSP compliant: uses an offscreen `<canvas>`, `toBlob`, optional host
 * interception hook (`onExportPng`), or a briefly attached download anchor
 * with deferred `URL.revokeObjectURL` cleanup and zero inline styles.
 */

/** Nearest-neighbor integer upscaling factor for exported LCD screenshots. */
export const PNG_EXPORT_SCALE = 3;

/** Delay in milliseconds before revoking an exported PNG object URL (WebKit-safe). */
export const PNG_REVOKE_DELAY_MS = 1000;

/**
 * Minimal URL object-URL API subset used for PNG download export.
 *
 * @typedef {object} ObjectUrlApi
 * @property {typeof URL.createObjectURL} [createObjectURL]
 * @property {typeof URL.revokeObjectURL} [revokeObjectURL]
 */

/**
 * Optional native host hook for intercepting exported PNG blobs (e.g. WKWebView).
 *
 * @typedef {(blob: Blob, filename: string) => boolean | Promise<boolean>} ExportPngHook
 */

/**
 * Minimal host view subset used for PNG download export.
 *
 * @typedef {{ URL?: ObjectUrlApi, setTimeout?: typeof setTimeout }} ExportPngView
 */

/**
 * Trigger a browser anchor download for `blob` and defer object-URL revocation.
 *
 * @param {Blob} blob - Encoded PNG blob.
 * @param {Document} doc - Owner document used to create and attach the anchor.
 * @param {ExportPngView} view - Host window providing `URL` and optional `setTimeout`.
 * @param {string} filename - Suggested download filename.
 * @returns {boolean}
 */
function triggerAnchorDownload(blob, doc, view, filename) {
  const urlApi = view?.URL;
  if (
    typeof urlApi?.createObjectURL !== "function" ||
    typeof urlApi?.revokeObjectURL !== "function"
  ) {
    return false;
  }
  const objectUrl = urlApi.createObjectURL(blob);
  const revokeUrl = urlApi.revokeObjectURL.bind(urlApi);
  const anchor = doc.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  if (doc.body && typeof doc.body.appendChild === "function") {
    doc.body.appendChild(anchor);
  }
  anchor.click();
  if (typeof anchor.remove === "function") {
    anchor.remove();
  }
  if (typeof view.setTimeout === "function") {
    view.setTimeout(() => revokeUrl(objectUrl), PNG_REVOKE_DELAY_MS);
  } else {
    revokeUrl(objectUrl);
  }
  return true;
}

/**
 * Export the current LCD `<canvas>` as a crisp 3x nearest-neighbor PNG download.
 *
 * @param {HTMLCanvasElement} lcdCanvas - Source 160x100 LCD canvas.
 * @param {Document} doc - Owner document used to create offscreen canvas and anchor.
 * @param {Window | ExportPngView} view - Host window providing `URL` and `setTimeout`.
 * @param {string} [filename="prgm89-lcd.png"] - Suggested download filename.
 * @param {ExportPngHook | null} [onExportPng=null] - Optional host interception hook.
 * @returns {Promise<boolean>} `true` if the export succeeded, `false` otherwise.
 */
export function exportLcdPng(
  lcdCanvas,
  doc,
  view,
  filename = "prgm89-lcd.png",
  onExportPng = null,
) {
  const out = doc.createElement("canvas");
  out.width = lcdCanvas.width * PNG_EXPORT_SCALE;
  out.height = lcdCanvas.height * PNG_EXPORT_SCALE;

  const ctx = out.getContext("2d");
  if (!ctx || typeof out.toBlob !== "function") {
    return Promise.resolve(false);
  }
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(lcdCanvas, 0, 0, out.width, out.height);

  const exportView = /** @type {ExportPngView} */ (view);
  return new Promise((resolve) => {
    out.toBlob((blob) => {
      if (!blob) {
        resolve(false);
        return;
      }
      if (typeof onExportPng === "function") {
        Promise.resolve()
          .then(() => onExportPng(blob, filename))
          .then(
            (handled) => {
              resolve(
                handled
                  ? true
                  : triggerAnchorDownload(blob, doc, exportView, filename),
              );
            },
            () => resolve(false),
          );
        return;
      }
      resolve(triggerAnchorDownload(blob, doc, exportView, filename));
    }, "image/png");
  });
}
