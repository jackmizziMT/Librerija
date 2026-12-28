// Malta's own ISBN list, kept inside the app: the National Book Council publishes it as open data, but only on its own site.
import { authorMatch, norm, plainName, titleMatch } from './text.js';

let listP;
const load = () => listP ||= fetch('data/malta.tsv').then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
  .then(t => t.split('\n').filter(Boolean).map(l => l.split('\t'))).catch(e => { listP = null; throw e; });

export function maltaBook([isbn, title, authors, publisher, year]) {
  return {
    isbn, title: title.replace(/\s*\((pbk|hbk|hb|pb|paperback|hardback)\.?\)$/i, ''), authors: authors.split(/\s*[;&]\s*/).filter(Boolean).map(plainName).slice(0, 4),
    publisher, year: Number(year) || null, language: /[ħżġċ]/i.test(title) ? 'mt' : '', source: 'National Book Council, Malta',
  };
}

export async function maltaIsbn(isbn) {
  const hit = (await load()).find(r => r[0] === isbn);
  return hit ? maltaBook(hit) : null;
}

export async function maltaSearch(q, limit = 8) {
  const words = norm(q).split(' ').filter(w => w.length > 1), out = [];
  if (!words.length) return out;
  for (const r of await load()) {
    const hay = ' ' + norm(r[1] + ' ' + r[2]);
    if (words.every(w => hay.includes(' ' + w))) { out.push(maltaBook(r)); if (out.length === limit) break; }
  }
  return out;
}

/** A spine shows no ISBN, so several printings may fit: the book is certain, the edition is not. */
export async function maltaMatch({ title, authors = [] }) {
  const first = norm(title).split(' ')[0];
  if (!first) return null;
  const hit = (await load()).filter(r => norm(r[1]).includes(first)).map(maltaBook)
    .find(b => titleMatch(b.title, title) >= 0.8 && (authors[0] ? authorMatch(authors[0], b.authors.join(' ')) : norm(b.title) === norm(title)));
  if (!hit) return null;
  const { isbn, ...book } = hit;
  return book;
}
