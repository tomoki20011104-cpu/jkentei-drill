// IndexedDB の薄いラッパー。ストア構成は docs/architecture.md を参照。
const DB_NAME = 'jkentei';
const DB_VERSION = 1;
export const STORES = ['questions', 'reviews', 'answers', 'exams', 'meta'];
let dbPromise;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const q = db.createObjectStore('questions', { keyPath: 'id' });
      q.createIndex('domain', 'domain');
      q.createIndex('tags', 'tags', { multiEntry: true });
      q.createIndex('origin', 'origin');
      const r = db.createObjectStore('reviews', { keyPath: 'questionId' });
      r.createIndex('due', 'due');
      const a = db.createObjectStore('answers', { keyPath: 'id', autoIncrement: true });
      a.createIndex('questionId', 'questionId');
      a.createIndex('date', 'date');
      db.createObjectStore('exams', { keyPath: 'id' });
      db.createObjectStore('meta', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

const wrap = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

async function run(storeNames, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(storeNames, mode);
    let result;
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
    result = fn(t);
  });
}

export const getAll = async (store) => wrap((await openDB()).transaction(store).objectStore(store).getAll());
export const get = async (store, key) => wrap((await openDB()).transaction(store).objectStore(store).get(key));
export const put = (store, value) => run(store, 'readwrite', (t) => void t.objectStore(store).put(value));
export const del = (store, key) => run(store, 'readwrite', (t) => void t.objectStore(store).delete(key));
export const add = (store, value) => run(store, 'readwrite', (t) => void t.objectStore(store).add(value));

export function putMany(store, values) {
  return run(store, 'readwrite', (t) => {
    const s = t.objectStore(store);
    for (const v of values) s.put(v);
  });
}

/** 解答1件の記録と復習予定の更新を、1つのトランザクションで行う */
export function recordAnswer(answer, review) {
  return run(['answers', 'reviews'], 'readwrite', (t) => {
    t.objectStore('answers').add(answer);
    t.objectStore('reviews').put(review);
  });
}

/** 全データの置き換え（バックアップからの復元） */
export function replaceAll(data) {
  return run(STORES, 'readwrite', (t) => {
    for (const name of STORES) {
      const s = t.objectStore(name);
      s.clear();
      for (const v of data[name] || []) s.put(v);
    }
  });
}

export async function getMeta(key, fallback = null) {
  const row = await get('meta', key);
  return row ? row.value : fallback;
}
export const setMeta = (key, value) => put('meta', { key, value });
