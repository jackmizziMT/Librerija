// Reads Goodreads, StoryGraph, LibraryThing and our own CSV; writes a Goodreads-shaped CSV.
import { toIsbn13 } from './isbn.js';
import { langCode, plainName, yearOf } from './text.js';

export function parseCSV(text) {
  text = text.replace(/^\uFEFF/, '');
  const first = text.split('\n', 1)[0];
  const sep = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}

const STATUS = { read: 'read', 'currently-reading': 'reading', reading: 'reading', 'to-read': 'unread', unread: 'unread', wishlist: 'wishlist' };

export function booksFromCSV(text) {
  const [head, ...rows] = parseCSV(text);
  if (!head) return [];
  const keys = head.map(h => h.trim().toLowerCase());
  return rows.map(r => {
    const get = (...names) => { for (const n of names) { const i = keys.indexOf(n); if (i >= 0 && r[i]?.trim()) return r[i].trim(); } return ''; };
    const authors = [get('author', 'authors', 'primary author'), ...get('additional authors').split(',')].flatMap(a =>
      a.includes(';') ? a.split(';') : [a]).map(plainName).filter(Boolean);
    const date = get('date read', 'last date read', 'finished').replace(/\//g, '-');
    return {
      title: get('title'), authors, isbn: toIsbn13(get('isbn13', 'isbn/uid', 'isbn', 'isbns')) || '',
      publisher: get('publisher'), year: yearOf(get('year published', 'year', 'date', 'original publication year')),
      pages: parseInt(get('number of pages', 'pages', 'page count'), 10) || null,
      language: langCode(get('language', 'languages')),
      genres: get('genres', 'tags').split(/[,;]/).map(s => s.trim()).filter(Boolean).slice(0, 5),
      status: STATUS[get('exclusive shelf', 'read status', 'status').toLowerCase()] || 'unread',
      rating: Math.round(Number(get('my rating', 'star rating', 'rating')) || 0),
      shelf: get('shelf', 'location'), notes: get('private notes', 'notes', 'my review'),
      loanTo: get('loaned to'), loanDate: get('loan date'), finishedAt: /^\d{4}-\d\d-\d\d$/.test(date) ? date : '', source: 'Import',
    };
  }).filter(b => b.title);
}

export function booksToCSV(books) {
  const q = v => {
    let s = String(v ?? '');
    if (/^[=+@]/.test(s)) s = "'" + s;
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const back = { reading: 'currently-reading', unread: 'to-read' };
  const cols = [['Title', b => b.title], ['Author', b => b.authors?.[0]], ['Additional Authors', b => b.authors?.slice(1).join(', ')],
    ['ISBN13', b => b.isbn], ['My Rating', b => b.rating || ''], ['Publisher', b => b.publisher], ['Number of Pages', b => b.pages],
    ['Year Published', b => b.year], ['Date Read', b => b.finishedAt], ['Exclusive Shelf', b => back[b.status] || b.status],
    ['Language', b => b.language], ['Genres', b => b.genres?.join('; ')], ['Shelf', b => b.shelf], ['Loaned To', b => b.loanTo],
    ['Loan Date', b => b.loanDate], ['Private Notes', b => b.notes]];
  return '\uFEFF' + [cols.map(c => c[0]), ...books.map(b => cols.map(c => c[1](b)))].map(r => r.map(q).join(',')).join('\r\n');
}

/** Reads what Claude (or a person) pasted: JSON, or lines such as "Title - Author". */
export function booksFromText(text) {
  const from = text.search(/[[{]/);
  if (from >= 0) {
    try {
      const v = JSON.parse(text.slice(from, Math.max(text.lastIndexOf(']'), text.lastIndexOf('}')) + 1));
      const list = Array.isArray(v) ? v : v.books;
      if (Array.isArray(list)) {
        return list.filter(x => x?.title).map(x => ({
          title: String(x.title), authors: [].concat(x.authors || x.author || []).filter(Boolean).map(String),
          language: langCode(x.language), isbn: toIsbn13(x.isbn) || '', sure: x.confidence !== 'low', source: 'Pasted list',
        }));
      }
    } catch { /* not JSON: read it as lines */ }
  }
  return text.split('\n').map(l => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim()).filter(Boolean).map(l => {
    const isbn = toIsbn13(l);
    if (isbn) return { title: '', authors: [], isbn };
    const [title, author] = l.split(/\s+[-–—|]\s+|\t|\s+by\s+/);
    return { title: title.trim(), authors: author ? [author.trim()] : [], source: 'Pasted list' };
  });
}
