// ブラウザーの中の置き場所（IndexedDB）。サーバーには送らない
let opened: Promise<IDBDatabase> | null = null;
function open() {
  opened ??= new Promise((ok, ng) => {
    const req = indexedDB.open('mekuru', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => ok(req.result);
    req.onerror = () => {
      opened = null;
      ng(req.error);
    };
  });
  return opened;
}
async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) {
  const db = await open();
  return new Promise<T>((ok, ng) => {
    const tx = db.transaction('kv', mode);
    const req = fn(tx.objectStore('kv'));
    tx.oncomplete = () => ok(req.result);
    tx.onerror = () => ng(tx.error);
  });
}

export const store = {
  get: <T>(key: string) => run<T | undefined>('readonly', (s) => s.get(key)),
  set: (key: string, value: unknown) => run('readwrite', (s) => s.put(value, key)),
  clear: () => run('readwrite', (s) => s.clear()),
};
