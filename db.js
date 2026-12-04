/* IndexedDB for card photos. The database name is prefixed with the tool name because the origin
   (afonsobranco.github.io) is shared with the hub and the other tools. Store: photos (keyPath id = card id). */
const DB_NAME = 'loyalty-cards';
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    if (!('indexedDB' in self)) return reject(new Error('IndexedDB is not available'));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('photos')) req.result.createObjectStore('photos', { keyPath: 'id' }); };
    req.onsuccess = () => { const db = req.result; db.onversionchange = () => { db.close(); dbp = null; }; resolve(db); };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('The database is open in another tab with an older version'));
  });
  dbp.catch(() => { dbp = null; });
  return dbp;
}
const done = tx => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error || new Error('aborted')); });
const result = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

export async function getPhoto(id) { const db = await open(); return (await result(db.transaction('photos').objectStore('photos').get(id)))?.blob || null; }
export async function putPhoto(id, blob) { const db = await open(); const tx = db.transaction('photos', 'readwrite'); tx.objectStore('photos').put({ id, blob }); return done(tx); }
export async function delPhoto(id) { const db = await open(); const tx = db.transaction('photos', 'readwrite'); tx.objectStore('photos').delete(id); return done(tx); }
export async function clearPhotos() { const db = await open(); const tx = db.transaction('photos', 'readwrite'); tx.objectStore('photos').clear(); return done(tx); }
export async function allPhotos() { const db = await open(); return result(db.transaction('photos').objectStore('photos').getAll()); }
