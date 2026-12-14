// Local-first storage: IndexedDB for records, OPFS for media files.
// Nothing ever leaves the device through this module.

const DB_NAME = 'openboost';
const DB_VERSION = 1;
export const STORES = ['settings', 'connections', 'content', 'publications', 'insights', 'audit'] as const;
export type StoreName = (typeof STORES)[number];

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const store of STORES) {
        if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('indexedDB open failed'));
  });
  return dbPromise;
}

function tx<T>(store: StoreName, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = run(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('indexedDB request failed'));
      })
  );
}

export function idbPut<T extends Record<string, unknown> & { id?: string }>(store: StoreName, value: T): Promise<string> {
  if (!value.id) value.id = crypto.randomUUID();
  return tx(store, 'readwrite', (s) => s.put(value)).then(() => value.id as string);
}

export function idbGet<T>(store: StoreName, id: string): Promise<T | undefined> {
  return tx<T | undefined>(store, 'readonly', (s) => s.get(id) as IDBRequest<T | undefined>);
}

export function idbGetAll<T>(store: StoreName): Promise<T[]> {
  return tx<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
}

export function idbDelete(store: StoreName, id: string): Promise<undefined> {
  return tx(store, 'readwrite', (s) => s.delete(id));
}

export function idbClear(store: StoreName): Promise<undefined> {
  return tx(store, 'readwrite', (s) => s.clear());
}

export async function idbDeleteDatabase(): Promise<void> {
  if (dbPromise) {
    const db = await dbPromise;
    db.close();
    dbPromise = null;
  }
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

// ---------------------------------------------------------------- OPFS
// Origin Private File System — high-capacity, private-to-origin storage.
// Used as the staging area for large video files; slices are read on demand
// so a 240 MB upload never sits in memory.

type WritableStreamLike = { write(chunk: unknown): Promise<void>; close(): Promise<void> };
type DirHandle = {
  getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<DirHandle>;
  getFileHandle(name: string, opts?: { create?: boolean }): Promise<FileHandleLike>;
  removeEntry(name: string, opts?: { recursive?: boolean }): Promise<void>;
  keys(): AsyncIterableIterator<string>;
};
type FileHandleLike = { getFile(): Promise<File>; createWritable(): Promise<WritableStreamLike> };

function rootDir(): Promise<DirHandle> {
  const nav = navigator as unknown as { storage?: { getDirectory?: () => Promise<DirHandle> } };
  if (!nav.storage?.getDirectory) return Promise.reject(new Error('OPFS is not supported in this browser'));
  return nav.storage.getDirectory();
}

async function mediaDir(create = true): Promise<DirHandle> {
  const root = await rootDir();
  return root.getDirectoryHandle('media', { create });
}

/** Stream a File into OPFS storage without loading it into memory. */
export async function opfsStage(file: File, id: string): Promise<void> {
  const dir = await mediaDir();
  const handle = await dir.getFileHandle(id, { create: true });
  const writable = await handle.createWritable();
  // File.stream() reads lazily from disk; piping keeps memory flat.
  const stream = file.stream();
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      await writable.write(value);
    }
    await writable.close();
  } catch (err) {
    await writable.close().catch(() => undefined);
    await opfsRemove(id).catch(() => undefined);
    throw err;
  }
}

export async function opfsGetFile(id: string): Promise<File | null> {
  try {
    const dir = await mediaDir();
    const handle = await dir.getFileHandle(id);
    return await handle.getFile();
  } catch {
    return null;
  }
}

/** Read one slice of a staged file — the core of the chunked uploader. */
export async function opfsSlice(id: string, offset: number, length: number): Promise<ArrayBuffer | null> {
  const file = await opfsGetFile(id);
  if (!file) return null;
  const blob = file.slice(offset, Math.min(offset + length, file.size));
  return blob.arrayBuffer();
}

export async function opfsRemove(id: string): Promise<void> {
  try {
    const dir = await mediaDir();
    await dir.removeEntry(id);
  } catch {
    /* already gone */
  }
}

export async function opfsWipe(): Promise<void> {
  try {
    const root = await rootDir();
    await root.removeEntry('media', { recursive: true });
  } catch {
    /* nothing to remove */
  }
}

export async function opfsUsedBytes(): Promise<number> {
  let total = 0;
  try {
    const dir = await mediaDir(false);
    for await (const name of dir.keys()) {
      const f = await opfsGetFile(name);
      if (f) total += f.size;
    }
  } catch {
    /* no media dir yet */
  }
  return total;
}

// ---------------------------------------------------------------- wipe / backup

/** Full local wipe: media, records, caches, preferences. */
export async function wipeAllLocal(): Promise<void> {
  if ('caches' in window) {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
  }
  try { localStorage.clear(); } catch { /* ignore */ }
  try { sessionStorage.clear(); } catch { /* ignore */ }
  await opfsWipe();
  await idbDeleteDatabase();
}

export async function storageEstimate(): Promise<StorageEstimate | null> {
  if (!navigator.storage?.estimate) return null;
  try { return await navigator.storage.estimate(); } catch { return null; }
}

export interface Backup {
  app: 'openboost';
  version: 1;
  exportedAt: string;
  stores: Partial<Record<StoreName, unknown[]>>;
}

export async function exportBackup(): Promise<string> {
  const backup: Backup = { app: 'openboost', version: 1, exportedAt: new Date().toISOString(), stores: {} };
  for (const store of STORES) {
    backup.stores[store] = await idbGetAll<unknown>(store);
  }
  return JSON.stringify(backup, null, 2);
}
