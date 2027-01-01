// A "pack" is a file Claude makes from bookcase photos: the bookcases, and every book with its place and spine picture.
// Loading one never removes a book and never changes a rating, note, status or anything else already filled in.
import { findDuplicate, makeBook } from './store.js';
import { toIsbn13 } from './isbn.js';

const FILLS = ['authors', 'isbn', 'publisher', 'year', 'language', 'genres', 'kind'];
const empty = v => (Array.isArray(v) ? !v.length : !v);

export function readPack(text) {
  let pack;
  try { pack = JSON.parse(text); } catch { return null; }
  if (pack?.app !== 'home-library-pack' || !Array.isArray(pack.cases) || !Array.isArray(pack.books)) return null;
  const cases = new Set(pack.cases.map(c => c.id));
  pack.books = pack.books.filter(b => b?.ref && (b.title || b.spine) && cases.has(b.place?.case) && b.place.shelf > 0 && b.place.at > 0)
    .map(b => ({ ...b, isbn: toIsbn13(b.isbn) || '', spine: /^data:image\//.test(b.spine || '') ? b.spine : '' }));
  return pack;
}

/**
 * Works out what a pack would do to the library, without saving anything.
 * `ref` names one physical book in the photos, so loading a corrected pack moves that book instead of adding it again.
 */
export function planPack(books, pack) {
  const added = [], updated = [], taken = new Set();
  for (const p of pack.books) {
    const free = books.filter(b => !taken.has(b.id));
    const mine = free.find(b => b.ref === p.ref) || (p.title && findDuplicate(free.filter(b => !b.ref), p));
    const seen = { ref: p.ref, place: p.place, ...(p.spine && { spine: p.spine, spineShape: p.spineShape }) };
    if (!mine) {
      const { place, ref, confidence, ...rest } = p;
      added.push(makeBook({ ...rest, ...seen, title: p.title || 'Not identified yet', unknown: !p.title, source: 'Bookcase photo' }));
      continue;
    }
    taken.add(mine.id);
    const next = { ...mine, ...seen };
    for (const k of FILLS) if (empty(next[k]) && !empty(p[k])) next[k] = p[k];
    if (next.unknown && p.title) Object.assign(next, { title: p.title, unknown: false });
    if (next.owned === false) next.owned = true; // it is standing on the shelf
    if (next.status === 'wishlist') next.status = 'unread';
    updated.push(next);
  }
  return { cases: pack.cases, added, updated };
}
