/**
 * @file The single gatekeeper for the preview screenshot cache, backed by
 * IndexedDB (screenshots are large and binary, so they don't belong in
 * `chrome.storage`). Previews are captured as the user browses and keyed by
 * URL. Captures are downscaled and re-encoded to a small WebP thumbnail before
 * storage (see {@link compressPreview}), so each preview is a few KB rather than
 * a full-resolution grab. The cache is also size-capped: when it overflows, the
 * oldest *unpinned* previews are evicted. Previews belonging to a saved group
 * are pinned so they survive. The "total cached MB" figure in the UI is the sum
 * of every stored preview's size.
 * @module lib/previews
 */

/** @type {string} IndexedDB database name. */
const DB_NAME = "tabbit-previews";
/** @type {number} IndexedDB schema version. */
const DB_VERSION = 1;
/** @type {string} Object store name. */
const STORE = "previews";
/** @type {number} Soft cap on total cache size (bytes); ~20 MB. */
const MAX_CACHE_BYTES = 20 * 1024 * 1024;

/** Max width (px) a stored preview is downscaled to before encoding. */
const PREVIEW_MAX_WIDTH = 480;
/** Encoder quality (0–1) for stored previews. */
const PREVIEW_QUALITY = 0.55;
/** Encoder format — WebP compresses far better than JPEG at this quality. */
const PREVIEW_TYPE = "image/webp";

/**
 * Downscale and re-encode a freshly captured screenshot so the cache stores a
 * small thumbnail (~a few KB) instead of a full-resolution viewport grab. Runs
 * in any context with OffscreenCanvas (the service worker). On any failure, or
 * if the result wouldn't be smaller, the original blob is returned unchanged.
 * @param {Blob} blob The captured image blob.
 * @param {{maxWidth?: number, quality?: number, type?: string}} [opts] Overrides.
 * @returns {Promise<Blob>} The compressed (or original) blob.
 */
export async function compressPreview(blob, opts = {}) {
  const maxWidth = opts.maxWidth ?? PREVIEW_MAX_WIDTH;
  const quality = opts.quality ?? PREVIEW_QUALITY;
  const type = opts.type ?? PREVIEW_TYPE;
  try {
    if (typeof OffscreenCanvas === "undefined" || typeof createImageBitmap === "undefined") {
      return blob;
    }
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, maxWidth / bitmap.width);
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();
    const out = await canvas.convertToBlob({ type, quality });
    return out.size < blob.size ? out : blob;
  } catch {
    return blob;
  }
}

/**
 * Derive a stable cache key from a tab URL. The hash fragment is dropped so
 * "#section" links share one preview.
 * @param {string} url The tab URL.
 * @returns {string} The preview key.
 */
export function previewKeyForUrl(url) {
  return (url || "").split("#")[0];
}

/**
 * Open the preview database, creating the object store on first run.
 * @returns {Promise<IDBDatabase>} The open database.
 */
function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Wrap a single IndexedDB request in a promise.
 * @param {IDBRequest} request The request to await.
 * @returns {Promise<*>} The request's result.
 */
function promisify(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Store (or replace) a preview image, then enforce the size cap.
 * @param {string} key The preview key (use {@link previewKeyForUrl}).
 * @param {Blob} blob The screenshot blob.
 * @param {{pinned?: boolean}} [opts] Set pinned to protect from eviction.
 * @returns {Promise<number>} The stored size in bytes.
 */
export async function putPreview(key, blob, opts = {}) {
  const db = await openDB();
  const tx = db.transaction(STORE, "readwrite");
  const store = tx.objectStore(STORE);
  const existing = await promisify(store.get(key));
  const record = {
    key,
    blob,
    size: blob.size,
    updatedAt: Date.now(),
    pinned: opts.pinned ?? existing?.pinned ?? false,
  };
  await promisify(store.put(record));
  db.close();
  await enforceCap();
  return blob.size;
}

/**
 * Retrieve a preview blob.
 * @param {string} key The preview key.
 * @returns {Promise<Blob|null>} The blob, or null if not found.
 */
export async function getPreview(key) {
  if (!key) return null;
  const db = await openDB();
  const tx = db.transaction(STORE, "readonly");
  const record = await promisify(tx.objectStore(STORE).get(key));
  db.close();
  return record ? record.blob : null;
}

/**
 * Mark previews as pinned so the cap won't evict them.
 * @param {string[]} keys The preview keys to pin.
 * @returns {Promise<void>}
 */
export async function pinPreviews(keys) {
  await setPinned(keys, true);
}

/**
 * Mark previews as unpinned so the cap may evict them.
 * @param {string[]} keys The preview keys to unpin.
 * @returns {Promise<void>}
 */
export async function unpinPreviews(keys) {
  await setPinned(keys, false);
}

/**
 * Set the pinned flag on a set of previews that exist in the store.
 * @param {string[]} keys The preview keys to update.
 * @param {boolean} pinned The flag value.
 * @returns {Promise<void>}
 */
async function setPinned(keys, pinned) {
  const db = await openDB();
  const tx = db.transaction(STORE, "readwrite");
  const store = tx.objectStore(STORE);
  await Promise.all(
    keys.filter(Boolean).map(async (key) => {
      const record = await promisify(store.get(key));
      if (record) {
        record.pinned = pinned;
        await promisify(store.put(record));
      }
    })
  );
  db.close();
}

/**
 * Evict the oldest unpinned previews until the cache is under the size cap.
 * @returns {Promise<void>}
 */
async function enforceCap() {
  const db = await openDB();
  const tx = db.transaction(STORE, "readwrite");
  const store = tx.objectStore(STORE);
  const all = await promisify(store.getAll());

  let total = all.reduce((sum, r) => sum + (r.size || 0), 0);
  if (total <= MAX_CACHE_BYTES) {
    db.close();
    return;
  }

  const evictable = all
    .filter((r) => !r.pinned)
    .sort((a, b) => a.updatedAt - b.updatedAt);

  for (const record of evictable) {
    if (total <= MAX_CACHE_BYTES) break;
    await promisify(store.delete(record.key));
    total -= record.size || 0;
  }
  db.close();
}

/**
 * Delete a single preview by key.
 * @param {string} key The preview key.
 * @returns {Promise<void>}
 */
export async function deletePreview(key) {
  const db = await openDB();
  const tx = db.transaction(STORE, "readwrite");
  await promisify(tx.objectStore(STORE).delete(key));
  db.close();
}

/**
 * Sum the size of every stored preview.
 * @returns {Promise<number>} The total cache size in bytes.
 */
export async function getTotalCacheBytes() {
  const db = await openDB();
  const tx = db.transaction(STORE, "readonly");
  const all = await promisify(tx.objectStore(STORE).getAll());
  db.close();
  return all.reduce((sum, r) => sum + (r.size || 0), 0);
}

/**
 * Remove every stored preview (the "clear cache" action).
 * @returns {Promise<void>}
 */
export async function clearCache() {
  const db = await openDB();
  const tx = db.transaction(STORE, "readwrite");
  await promisify(tx.objectStore(STORE).clear());
  db.close();
}

/**
 * Format a byte count as a short human-readable string.
 * @param {number} bytes The number of bytes.
 * @returns {string} e.g. "12.4 MB".
 */
export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}