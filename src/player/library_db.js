/**
 * Resilient IndexedDB persistence helper for user-dropped TI-89 archives and skins.
 *
 * Stores `.89g`/`.89p`/`.skn` binaries in the `prgm89_library` database and
 * falls back cleanly (returning `false`, `[]`, or `null` without throwing) when
 * `indexedDB` is unavailable, blocked by private browsing, or errors at runtime.
 */

/** IndexedDB database name for the local TI-89 player library. */
export const LIBRARY_DB_NAME = "prgm89_library";

const STORE_NAME = "items";
const DB_VERSION = 1;

/**
 * @typedef {"game" | "skin"} LibraryKind
 *
 * @typedef {object} LibraryItem
 * @property {string} id - Unique key (`"<kind>:<name>"`).
 * @property {LibraryKind} kind - Asset category (`"game"` or `"skin"`).
 * @property {string} name - Display filename.
 * @property {Uint8Array} bytes - Raw binary payload.
 * @property {number} addedAt - Epoch timestamp in milliseconds.
 *
 * @typedef {object} LibrarySaveInput
 * @property {LibraryKind} kind - Asset category (`"game"` or `"skin"`).
 * @property {string} name - Display filename.
 * @property {Uint8Array} bytes - Raw binary payload.
 *
 * @typedef {{ indexedDB?: IDBFactory }} IndexedDbHost
 */

/**
 * Build the deterministic storage key for a library item.
 *
 * @param {LibraryKind} kind - Asset category.
 * @param {string} name - Display filename.
 * @returns {string}
 */
export function makeLibraryItemId(kind, name) {
  return `${kind}:${name}`;
}

/**
 * Resolve `indexedDB` safely from a host window-like object.
 *
 * @param {IndexedDbHost | null | undefined} host - Host object.
 * @returns {IDBFactory | null}
 */
function resolveIndexedDb(host) {
  if (!host) {
    return null;
  }
  try {
    const idb = host.indexedDB;
    if (idb && typeof idb.open === "function") {
      return idb;
    }
  } catch {
    // Blocked storage access (e.g. sandboxed iframe or privacy policy).
  }
  return null;
}

/**
 * Return `true` when IndexedDB is accessible on `host`.
 *
 * @param {IndexedDbHost | null | undefined} [host] - Host object (defaults to `globalThis`).
 * @returns {boolean}
 */
export function isLibraryDbAvailable(host = globalThis) {
  return resolveIndexedDb(host) !== null;
}

/**
 * Validate and normalize a raw IndexedDB record into a {@link LibraryItem}.
 *
 * @param {unknown} raw - Raw stored value.
 * @returns {LibraryItem | null}
 */
function parseLibraryRecord(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const rec = /** @type {Record<string, unknown>} */ (raw);
  if (
    typeof rec.id !== "string" ||
    (rec.kind !== "game" && rec.kind !== "skin") ||
    typeof rec.name !== "string" ||
    !(rec.bytes instanceof Uint8Array)
  ) {
    return null;
  }
  return {
    id: rec.id,
    kind: rec.kind,
    name: rec.name,
    bytes: new Uint8Array(rec.bytes),
    addedAt: typeof rec.addedAt === "number" ? rec.addedAt : 0,
  };
}

/**
 * Open the `prgm89_library` database, upgrading the schema on first use.
 *
 * @param {IndexedDbHost | null | undefined} host - Host object.
 * @returns {Promise<IDBDatabase | null>}
 */
function openLibraryDb(host) {
  const idb = resolveIndexedDb(host);
  if (!idb) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    /** @type {IDBOpenDBRequest} */
    let req;
    try {
      req = idb.open(LIBRARY_DB_NAME, DB_VERSION);
    } catch {
      resolve(null);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
}

/**
 * Wrap a single `IDBRequest` into a non-throwing result promise.
 *
 * @param {IDBRequest} req - Pending IndexedDB request.
 * @returns {Promise<{ ok: true, result: unknown } | { ok: false }>}
 */
function awaitRequest(req) {
  return new Promise((resolve) => {
    req.onsuccess = () => resolve({ ok: true, result: req.result });
    req.onerror = () => resolve({ ok: false });
  });
}

/**
 * Execute an IndexedDB store callback with safe open/close and error fallback.
 *
 * @template T
 * @param {IndexedDbHost | null | undefined} host - Host object.
 * @param {IDBTransactionMode} mode - Transaction mode (`"readonly"` or `"readwrite"`).
 * @param {T} fallback - Value returned when DB is unavailable or transaction fails.
 * @param {(store: IDBObjectStore) => Promise<T>} run - Store operation callback.
 * @returns {Promise<T>}
 */
async function withStore(host, mode, fallback, run) {
  const db = await openLibraryDb(host);
  if (!db) {
    return fallback;
  }
  /** @type {T} */
  let result;
  try {
    const tx = db.transaction(STORE_NAME, mode);
    const txDone =
      mode === "readwrite"
        ? new Promise((resolve) => {
            const fail = () => resolve(false);
            tx.oncomplete = () => resolve(true);
            tx.onerror = fail;
            tx.onabort = fail;
          })
        : null;
    const store = tx.objectStore(STORE_NAME);
    const value = await run(store);
    result = txDone === null || (await txDone) ? value : fallback;
  } catch {
    result = fallback;
  }
  db.close();
  return result;
}

/**
 * Persist or overwrite a game/skin item in the browser library.
 *
 * @param {LibrarySaveInput} input - Item metadata and raw bytes.
 * @param {IndexedDbHost | null | undefined} [host] - Host object.
 * @returns {Promise<boolean>}
 */
export function saveLibraryItem(input, host = globalThis) {
  return withStore(host, "readwrite", false, async (store) => {
    const record = {
      id: makeLibraryItemId(input.kind, input.name),
      kind: input.kind,
      name: input.name,
      bytes: new Uint8Array(input.bytes),
      addedAt: Date.now(),
    };
    const res = await awaitRequest(store.put(record));
    return res.ok;
  });
}

/**
 * List saved library items, optionally filtered by `kind`.
 *
 * @param {LibraryKind} [kind] - Optional kind filter (`"game"` or `"skin"`).
 * @param {IndexedDbHost | null | undefined} [host] - Host object.
 * @returns {Promise<LibraryItem[]>}
 */
export function listLibraryItems(kind, host = globalThis) {
  return withStore(host, "readonly", [], async (store) => {
    const res = await awaitRequest(store.getAll());
    if (!res.ok || !Array.isArray(res.result)) {
      return [];
    }
    /** @type {LibraryItem[]} */
    const items = [];
    for (const raw of res.result) {
      const parsed = parseLibraryRecord(raw);
      if (parsed && (!kind || parsed.kind === kind)) {
        items.push(parsed);
      }
    }
    items.sort((a, b) => {
      const la = a.name.toLowerCase();
      const lb = b.name.toLowerCase();
      return (
        Number(la > lb) - Number(la < lb) ||
        Number(a.name > b.name) - Number(a.name < b.name)
      );
    });
    return items;
  });
}

/**
 * Fetch a single saved library item by its key.
 *
 * @param {string} id - Key produced by {@link makeLibraryItemId}.
 * @param {IndexedDbHost | null | undefined} [host] - Host object.
 * @returns {Promise<LibraryItem | null>}
 */
export function getLibraryItem(id, host = globalThis) {
  return withStore(host, "readonly", null, async (store) => {
    const res = await awaitRequest(store.get(id));
    if (!res.ok) {
      return null;
    }
    return parseLibraryRecord(res.result);
  });
}

/**
 * Delete a saved library item by its key.
 *
 * @param {string} id - Key produced by {@link makeLibraryItemId}.
 * @param {IndexedDbHost | null | undefined} [host] - Host object.
 * @returns {Promise<boolean>}
 */
export function deleteLibraryItem(id, host = globalThis) {
  return withStore(host, "readwrite", false, async (store) => {
    const res = await awaitRequest(store.delete(id));
    return res.ok;
  });
}
