/**
 * Skin binary fetch, JPEG image decoding, and resource disposal helpers for
 * TiEmu `.skn` files.
 */

import { MAX_SKIN_BYTES, parseSkin } from "../files/skin.js";
import { readResponseBytesWithLimit } from "./loader.js";

/**
 * @typedef {import("../files/skin.js").ParsedSkin} ParsedSkin
 */

/**
 * Decoded JPEG image payload and optional object URL to revoke on disposal.
 *
 * @typedef {(
 *   | { ok: true, image: CanvasImageSource, objectUrl: string | null }
 *   | { ok: false, message: string }
 * )} DecodedSkinImageResult
 */

/**
 * Release decoded image and object URL resources to prevent GPU/memory leaks.
 *
 * @param {CanvasImageSource | null} image
 * @param {string | null} objectUrl
 * @param {{ revokeObjectURL?: typeof URL.revokeObjectURL }} [urlApi]
 */
export function releaseDecodedSkin(image, objectUrl, urlApi) {
  if (
    image &&
    typeof (/** @type {{ close?: unknown }} */ (image).close) === "function"
  ) {
    /** @type {{ close: () => void }} */ (image).close();
  }
  if (objectUrl !== null) {
    const revoker = urlApi?.revokeObjectURL ?? URL.revokeObjectURL;
    if (typeof revoker === "function") {
      revoker(objectUrl);
    }
  }
}

/**
 * Fetch a remote `.skn` binary with a strict {@link MAX_SKIN_BYTES} cap.
 *
 * @param {typeof fetch} fetchFn - Bound `fetch` implementation.
 * @param {string} url - `.skn` file URL.
 * @returns {Promise<{ ok: true, bytes: Uint8Array } | { ok: false, message: string }>}
 */
export async function fetchSkinBytes(fetchFn, url) {
  try {
    const response = await fetchFn(url);
    if (!response.ok) {
      return {
        ok: false,
        message: `Failed to fetch skin (HTTP ${response.status}).`,
      };
    }
    return await readResponseBytesWithLimit(
      response,
      MAX_SKIN_BYTES,
      "Skin file exceeds the 4 MB maximum size.",
    );
  } catch (err) {
    return {
      ok: false,
      message: `Failed to fetch skin: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Decode embedded skin JPEG bytes into a `CanvasImageSource`.
 *
 * Prefers `createImageBitmap` (no `blob:` URL required) and falls back to
 * `URL.createObjectURL` + `Image` when unavailable.
 *
 * @param {Uint8Array} jpegBytes - Raw JPEG bytes from `ParsedSkin.jpegBytes`.
 * @param {{
 *   createImageBitmap?: typeof createImageBitmap,
 *   URL?: { createObjectURL?: typeof URL.createObjectURL, revokeObjectURL?: typeof URL.revokeObjectURL },
 *   Image?: typeof Image,
 * }} [host] - Window-like host providing browser decoding APIs.
 * @returns {Promise<DecodedSkinImageResult>}
 */
export async function decodeSkinImage(jpegBytes, host = globalThis) {
  const copy = new Uint8Array(jpegBytes.byteLength);
  copy.set(jpegBytes);
  const blob = new Blob([copy], { type: "image/jpeg" });

  if (typeof host.createImageBitmap === "function") {
    try {
      const bitmap = await host.createImageBitmap(blob);
      return { ok: true, image: bitmap, objectUrl: null };
    } catch {
      return { ok: false, message: "Unable to decode skin JPEG image." };
    }
  }

  const urlApi = host.URL;
  const ImageCtor = host.Image;
  if (
    typeof urlApi?.createObjectURL === "function" &&
    typeof ImageCtor === "function"
  ) {
    const objectUrl = urlApi.createObjectURL(blob);
    return await new Promise((resolve) => {
      const img = new ImageCtor();
      img.onload = () => {
        resolve({ ok: true, image: img, objectUrl });
      };
      img.onerror = () => {
        if (typeof urlApi.revokeObjectURL === "function") {
          urlApi.revokeObjectURL(objectUrl);
        }
        resolve({ ok: false, message: "Unable to decode skin JPEG image." });
      };
      img.src = objectUrl;
    });
  }

  return { ok: false, message: "No image decoder available for skin JPEG." };
}

/**
 * Parse a `.skn` buffer and decode its embedded JPEG into a `CanvasImageSource`.
 *
 * @param {Uint8Array} bytes - Raw `.skn` file bytes.
 * @param {Parameters<typeof decodeSkinImage>[1]} [host] - Window-like host.
 * @returns {Promise<{ ok: true, skin: ParsedSkin, image: CanvasImageSource, objectUrl: string | null } | { ok: false, message: string }>}
 */
export async function loadAndDecodeSkin(bytes, host = globalThis) {
  const parsed = parseSkin(bytes);
  if (!parsed.ok) {
    return { ok: false, message: `Skin error: ${parsed.error.message}` };
  }
  const decoded = await decodeSkinImage(parsed.jpegBytes, host);
  if (!decoded.ok) {
    return decoded;
  }
  return {
    ok: true,
    skin: parsed,
    image: decoded.image,
    objectUrl: decoded.objectUrl,
  };
}
