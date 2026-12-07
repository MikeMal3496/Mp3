// Tiny IndexedDB wrapper. Songs (audio + cover art) are stored on the device.
const DB_NAME = 'mistletunes';
const STORE = 'tracks';
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function run(mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const result = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(result && 'result' in result ? result.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  }));
}

export const getAll = () => run('readonly', s => s.getAll());
export const get = id => run('readonly', s => s.get(id));
export const put = track => run('readwrite', s => s.put(track));
export const remove = id => run('readwrite', s => s.delete(id));
