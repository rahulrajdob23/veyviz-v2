'use client';

const DB_NAME = 'veyviz-pwa';
const DB_VERSION = 1;
const KV_STORE = 'kv';
const QUEUE_STORE = 'queue';
export const PWA_STORAGE_EVENT = 'veyviz:pwa-storage-changed';

type KvRecord<T> = {
  key: string;
  value: T;
  updatedAt: number;
};

export type QueueRecord<T> = {
  id: string;
  kind: string;
  scope: string;
  payload: T;
  createdAt: number;
  attempts: number;
  lastError?: string;
};

function emitStorageChanged() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(PWA_STORAGE_EVENT));
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(KV_STORE)) {
        db.createObjectStore(KV_STORE, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(QUEUE_STORE)) {
        db.createObjectStore(QUEUE_STORE, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<unknown> | void,
): Promise<T | undefined> {
  const db = await openDb();
  if (!db) return undefined;

  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const request = operation(store);

    tx.oncomplete = () => {
      resolve(request?.result as T | undefined);
      db.close();
    };
    tx.onerror = () => {
      reject(tx.error);
      db.close();
    };
    tx.onabort = () => {
      reject(tx.error);
      db.close();
    };
  });
}

export async function getKv<T>(key: string): Promise<T | null> {
  const record = await withStore<KvRecord<T> | undefined>(
    KV_STORE,
    'readonly',
    (store) => store.get(key) as unknown as IDBRequest<unknown>,
  );
  return record?.value ?? null;
}

export async function setKv<T>(key: string, value: T) {
  await withStore(
    KV_STORE,
    'readwrite',
    (store) =>
      store.put({
        key,
        value,
        updatedAt: Date.now(),
      } satisfies KvRecord<T>) as unknown as IDBRequest<unknown>,
  );
  emitStorageChanged();
}

export async function deleteKv(key: string) {
  await withStore(
    KV_STORE,
    'readwrite',
    (store) => store.delete(key) as unknown as IDBRequest<unknown>,
  );
  emitStorageChanged();
}

export async function listQueueRecords<T>(
  kind?: string,
  scope?: string,
): Promise<Array<QueueRecord<T>>> {
  const records =
    (await withStore<Array<QueueRecord<T>> | undefined>(
      QUEUE_STORE,
      'readonly',
      (store) => store.getAll() as unknown as IDBRequest<unknown>,
    )) ?? [];

  return records
    .filter((record) => (!kind || record.kind === kind) && (!scope || record.scope === scope))
    .sort((left, right) => left.createdAt - right.createdAt);
}

export async function putQueueRecord<T>(record: QueueRecord<T>) {
  await withStore(
    QUEUE_STORE,
    'readwrite',
    (store) => store.put(record) as unknown as IDBRequest<unknown>,
  );
  emitStorageChanged();
}

export async function removeQueueRecord(id: string) {
  await withStore(
    QUEUE_STORE,
    'readwrite',
    (store) => store.delete(id) as unknown as IDBRequest<unknown>,
  );
  emitStorageChanged();
}

export async function clearPwaStorage() {
  if (typeof indexedDB === 'undefined') return;

  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => resolve();
  });

  emitStorageChanged();
}
