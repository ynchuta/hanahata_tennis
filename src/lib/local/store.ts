/**
 * 端末内のキー・バリュー保存領域。
 * ブラウザでは IndexedDB、テストではメモリ上の実装を使う。
 */
export interface KeyValueStore {
  get<T>(key: string): Promise<T | undefined>;
  /** 複数キーを1つのトランザクションでまとめて書き込む（途中で失敗した場合は全体が取り消される） */
  setMany(entries: Record<string, unknown>): Promise<void>;
}

export function createMemoryStore(initial: Record<string, unknown> = {}): KeyValueStore {
  const map = new Map<string, unknown>(Object.entries(structuredClone(initial)));
  return {
    async get<T>(key: string) {
      const v = map.get(key);
      return v === undefined ? undefined : (structuredClone(v) as T);
    },
    async setMany(entries) {
      for (const [k, v] of Object.entries(entries)) {
        map.set(k, structuredClone(v));
      }
    },
  };
}

const DB_NAME = 'hanahata-tennis';
const DB_VERSION = 1;
const STORE_NAME = 'kv';

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('データベースが別のタブで使用中のため開けませんでした'));
  });
}

export function createIndexedDbStore(): KeyValueStore {
  let dbPromise: Promise<IDBDatabase> | null = null;
  const getDb = () => {
    if (!dbPromise) {
      dbPromise = openDatabase().catch((err) => {
        dbPromise = null;
        throw err;
      });
    }
    return dbPromise;
  };

  return {
    async get<T>(key: string) {
      const db = await getDb();
      const tx = db.transaction(STORE_NAME, 'readonly');
      const value = await requestToPromise(tx.objectStore(STORE_NAME).get(key));
      return value === undefined ? undefined : (value as T);
    },
    async setMany(entries) {
      const db = await getDb();
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const [k, v] of Object.entries(entries)) {
        store.put(v, k);
      }
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error('保存が中断されました'));
      });
    },
  };
}
