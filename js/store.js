// Everything lives in IndexedDB on this phone. No account, no server.
import { norm } from './text.js';

let dbp;
function open() {
  return dbp ||= new Promise((ok, no) => {
    const r = indexedDB.open('home-library', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('books', { keyPath: 'id' });
      r.result.createObjectStore('kv');
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((ok, no) => {
    const t = db.transaction(store, mode), out = fn(t.objectStore(store));
    t.oncomplete = () => ok(out?.result);
    t.onerror = t.onabort = () => no(t.error);
  });
}

export const loadBooks = () => tx('books', 'readonly', s => s.getAll());
export const putBooks = list => tx('books', 'readwrite', s => { list.forEach(b => s.put(b)); });
export const removeBook = id => tx('books', 'readwrite', s => { s.delete(id); });
export const removeBooks = ids => tx('books', 'readwrite', s => { ids.forEach(id => s.delete(id)); });
export const clearBooks = () => tx('books', 'readwrite', s => { s.clear(); });
export const getKV = key => tx('kv', 'readonly', s => s.get(key));
export const setKV = (key, value) => tx('kv', 'readwrite', s => { s.put(value, key); });

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function makeBook(x = {}) {
  return {
    id: newId(), title: '', subtitle: '', authors: [], isbn: '', publisher: '', year: null, pages: null, language: '',
    genres: [], kind: '', topics: [], places: [], tags: [], firstYear: null, series: '', description: '', cover: '', tint: '', spine: '', status: 'unread', rating: 0, shelf: '', loanTo: '', loanDate: '',
    page: null, finishedAt: '', notes: '', source: '', addedAt: new Date().toISOString(), ...x,
  };
}

/** The copy you already have, if any: same ISBN, or same title by the same author. */
export function findDuplicate(books, x) {
  const main = b => norm(String(b.title || '').split(/\s*[:(]\s*/)[0]);
  // "Sapiens" and "Sapiens: A Brief History" are one book; two different subtitles are not.
  const same = (a, b) => norm(a.title) && (norm(a.title) === norm(b.title) || (surname(a) && surname(b) && (norm(a.title) === main(b) || main(a) === norm(b.title))));
  const surname = b => norm(b.authors?.[0]).split(' ').pop();
  return books.find(b => b.id !== x.id && ((x.isbn && b.isbn === x.isbn) ||
    (same(b, x) && (!surname(b) || !surname(x) || surname(b) === surname(x)))));
}
