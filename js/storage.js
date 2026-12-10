const BLACK_INK_DB_NAME = 'black-ink-local';
const BLACK_INK_DB_VERSION = 1;
const BLACK_INK_STORE = 'documents';

function fallbackRead() {
  try { return JSON.parse(localStorage.getItem('blackink.documents') || '[]'); }
  catch { return []; }
}
function fallbackWrite(items) {
  localStorage.setItem('blackink.documents', JSON.stringify(items));
}

let blackInkDbPromise;
function openBlackInkDb() {
  if (blackInkDbPromise) return blackInkDbPromise;
  blackInkDbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('IndexedDB를 지원하지 않는 브라우저입니다.'));
    const request = indexedDB.open(BLACK_INK_DB_NAME, BLACK_INK_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(BLACK_INK_STORE)) {
        const store = db.createObjectStore(BLACK_INK_STORE, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('로컬 데이터베이스를 열 수 없습니다.'));
  });
  return blackInkDbPromise;
}

async function withStore(mode, callback) {
  const db = await openBlackInkDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(BLACK_INK_STORE, mode);
    const store = tx.objectStore(BLACK_INK_STORE);
    let request;
    try { request = callback(store); } catch (error) { reject(error); return; }
    tx.oncomplete = () => resolve(request?.result);
    tx.onerror = () => reject(tx.error || request?.error || new Error('로컬 저장에 실패했습니다.'));
    tx.onabort = () => reject(tx.error || new Error('로컬 저장이 취소되었습니다.'));
  });
}

export const LocalDocuments = {
  async list() {
    try {
      const db = await openBlackInkDb();
      return await new Promise((resolve, reject) => {
        const request = db.transaction(BLACK_INK_STORE, 'readonly').objectStore(BLACK_INK_STORE).getAll();
        request.onsuccess = () => resolve((request.result || []).sort((a, b) => b.updatedAt - a.updatedAt));
        request.onerror = () => reject(request.error);
      });
    } catch {
      return fallbackRead().sort((a, b) => b.updatedAt - a.updatedAt);
    }
  },
  async get(id) {
    try {
      const db = await openBlackInkDb();
      return await new Promise((resolve, reject) => {
        const request = db.transaction(BLACK_INK_STORE, 'readonly').objectStore(BLACK_INK_STORE).get(id);
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error);
      });
    } catch { return fallbackRead().find(item => item.id === id) || null; }
  },
  async save(doc) {
    try { await withStore('readwrite', store => store.put(doc)); }
    catch {
      const items = fallbackRead();
      const index = items.findIndex(item => item.id === doc.id);
      if (index >= 0) items[index] = doc; else items.push(doc);
      fallbackWrite(items);
    }
    return doc;
  },
  async remove(id) {
    try { await withStore('readwrite', store => store.delete(id)); }
    catch { fallbackWrite(fallbackRead().filter(item => item.id !== id)); }
  },
  async replaceAll(items) {
    try {
      const db = await openBlackInkDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(BLACK_INK_STORE, 'readwrite');
        const store = tx.objectStore(BLACK_INK_STORE);
        store.clear();
        items.forEach(item => store.put(item));
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch { fallbackWrite(items); }
  }
};
