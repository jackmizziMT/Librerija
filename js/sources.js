// Free book databases, asked straight from the phone. Each source may fail on its own; results are merged.
import { maltaIsbn } from './malta.js';
import { authorMatch, langCode, norm, plainName, titleMatch, yearOf } from './text.js';

const get = async (url, type = 'json', ms = 12000) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r[type]();
};

// Open Library asks anonymous apps for about one request a second.
let line = Promise.resolve();
function olGet(url) {
  // It is a busy public service: one quiet second try saves most failures.
  const run = line.then(() => get(url).catch(() => new Promise(r => setTimeout(r, 1500)).then(() => get(url))));
  line = run.catch(() => {}).then(() => new Promise(r => setTimeout(r, 1000)));
  return run;
}

const OL = 'https://openlibrary.org';
const coverById = id => (id > 0 ? `https://covers.openlibrary.org/b/id/${id}-M.jpg` : '');
// Library subjects are messy and multilingual, so shelves are sorted by a short, fixed list of genres.
const GENRES = [
  ['Children', /juvenile|children'?s|picture book|kinder|enfant|infantil/i], ['Comics', /comic|graphic novel|manga|bande dessin/i],
  ['Mystery and crime', /myster|detective|crime|krimi|polici|giallo|misterio/i], ['Thriller', /thriller|suspense|spy stor|espionage/i],
  ['Science fiction', /science[- ]fiction|dystop|fantascienza/i], ['Fantasy', /fantasy|magic(al)? fiction|wizards/i], ['Horror', /horror|ghost stor/i],
  ['Historical fiction', /historical fiction|fiction, historical|roman historique|romanzo storico|historischer roman/i], ['Romance', /romance|love stor/i],
  ['Poetry', /poetry|poesia|poésie|lyrik|poems/i], ['Plays', /\bdrama\b|plays|theat(er|re)/i], ['Short stories', /short stor|racconti|nouvelles|erzählung/i],
  ['Biography', /biograph|memoir|autobiograph/i], ['Cooking', /cook|cuisine|recipes/i], ['Travel', /travel|guidebook|voyages/i],
  ['Art and design', /\bart\b|architecture|photograph|painting|design/i], ['Music', /\bmusic/i], ['Religion', /religio|christian|theolog|bible|islam|buddh/i],
  ['Philosophy', /philosoph|ethics/i], ['Psychology', /psycholog|self-help|mental/i], ['Business', /business|econom|management|finance/i],
  ['Politics and society', /politic|sociolog|social science/i], ['Science and nature', /\bscience\b(?![- ]fiction)|physics|biology|mathemat|nature|astronom|evolution/i],
  ['Technology', /comput|programming|engineering|technolog/i],
];
export function genresFrom(subjects) {
  const list = (subjects || []).map(s => String(s.name || s).replace(/non-?\s?fiction/gi, 'factual'));
  // One stray tag among hundreds is noise: count the tags that agree.
  const hits = GENRES.map(([g, re], i) => [g, list.filter(s => re.test(s)).length, i]).filter(x => x[1] && x[1] >= list.length * 0.04)
    .sort((a, b) => b[1] - a[1] || a[2] - b[2]).slice(0, 3).map(x => x[0]);
  const says = re => list.filter(s => re.test(s)).length;
  // A lone "Fiction" tag on a history book is a volunteer's slip, so subjects that only suit non-fiction can outvote it.
  const fiction = says(/\bfiction\b|\bnovel|roman\b|romanzo|novela/i) > says(/^(world |ancient |modern )?history\b|^civilization|factual|histoire du|geschichte|storia /i);
  if (fiction && !hits.some(g => GENRES.findIndex(x => x[0] === g) < 9)) return ['Fiction', ...hits.filter(g => ['Short stories', 'Poetry', 'Plays'].includes(g))];
  if (!hits.length && list.some(s => /^history\b|histoire|geschichte|storia/i.test(s))) return ['History'];
  return hits;
}

export const GENRE_NAMES = ['Fiction', 'History', ...GENRES.map(g => g[0])];
/** Fiction or non-fiction, told from the genres; empty when they do not settle it. */
export function kindOf(genres = []) {
  const at = g => GENRES.findIndex(x => x[0] === g), first = genres.find(g => g !== 'Children');
  if (!first || !GENRE_NAMES.includes(first)) return '';
  return first === 'Fiction' || (at(first) > 0 && at(first) < 12) ? 'Fiction' : 'Non-fiction';
}
const ABOUT = ['genres', 'kind', 'topics', 'places', 'firstYear', 'stars', 'votes', 'work'];
const about = d => Object.fromEntries(ABOUT.map(k => [k, d?.[k]]).filter(([, v]) => (Array.isArray(v) ? v.length : v)));

// --- by ISBN ---

async function openLibrary(isbn) {
  const v = (await olGet(`${OL}/api/books?bibkeys=ISBN:${isbn}&jscmd=data&format=json`))?.[`ISBN:${isbn}`];
  if (!v) return null;
  // The work record often names the author when this one edition does not.
  const work = (await searchBooks('isbn:' + isbn, { limit: 1 }).catch(() => []))[0];
  return {
    genres: genresFrom(v.subjects), ...about(work),
    title: v.title, subtitle: v.subtitle, authors: v.authors?.length ? v.authors.map(a => a.name) : work?.authors, publisher: v.publishers?.[0]?.name,
    year: yearOf(v.publish_date), pages: v.number_of_pages, cover: v.cover?.medium || work?.cover,
    language: work?.language, source: 'Open Library',
  };
}

async function googleBooks(isbn) {
  const v = (await get(`https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn}&maxResults=1`))?.items?.[0]?.volumeInfo;
  if (!v) return null;
  return {
    title: v.title, subtitle: v.subtitle, authors: v.authors, publisher: v.publisher, year: yearOf(v.publishedDate), pages: v.pageCount,
    language: langCode(v.language), genres: genresFrom(v.categories), description: v.description,
    cover: v.imageLinks?.thumbnail?.replace(/^http:/, 'https:'), source: 'Google Books',
  };
}

/** National libraries answer in Dublin Core XML, which both DNB and BnF use. */
export function readDublinCore(xml, source) {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const all = n => [...doc.getElementsByTagNameNS('http://purl.org/dc/elements/1.1/', n)].map(e => e.textContent.trim()).filter(Boolean);
  const raw = all('title')[0];
  if (!raw) return null;
  // "[Kafka] ; Die Verwandlung / Franz Kafka": drop the bracketed heading and the statement of authors.
  const [title, ...sub] = raw.replace(/^\[[^\]]*\]\s*;\s*/, '').split(' / ')[0].split(' : ');
  // Creators carry a role; translators and writers of afterwords are not the author.
  const creators = all('creator'), writers = creators.filter(c => /\[Verfasser\]|Auteur du texte/.test(c));
  const pages = [...all('format'), ...all('extent')].join(' ').match(/(\d{2,4})\s*(?:S\b|p\b|Seiten|pages)/);
  return {
    title: title.replace(/\s*\[[^\]]*\]/g, '').replace(/[\u0098\u009c¬]/g, '').trim(), subtitle: sub.join(': '),
    authors: (writers.length ? writers : creators.slice(0, 1)).map(plainName).slice(0, 4),
    publisher: (all('publisher')[0] || '').replace(/^[^:]+ : /, '').replace(/\s*\(.*?\)$/, ''),
    year: yearOf(all('date')[0]), pages: pages ? Number(pages[1]) : null,
    language: all('language').map(langCode).find(Boolean) || '', source,
  };
}

const sru = (name, url) => async isbn => readDublinCore(await get(url(isbn), 'text'), name);
const dnb = sru('German National Library', i =>
  `https://services.dnb.de/sru/dnb?version=1.1&operation=searchRetrieve&query=NUM%3D${i}&recordSchema=oai_dc&maximumRecords=1`);
const bnf = sru('National Library of France', i =>
  `https://catalogue.bnf.fr/api/SRU?version=1.2&operation=searchRetrieve&query=bib.isbn%20adj%20%22${i}%22&recordSchema=dublincore&maximumRecords=1`);
async function libris(isbn) {
  const v = (await get(`https://libris.kb.se/xsearch?query=isbn:${isbn}&format=json&n=1`))?.xsearch?.list?.[0];
  if (!v) return null;
  return {
    title: String([].concat(v.title)[0]).split(' / ')[0].split(' : ')[0], authors: [].concat(v.creator || []).map(plainName),
    publisher: ([].concat(v.publisher || [])[0] || '').replace(/^[^:]+ : /, ''), year: yearOf([].concat(v.date || [])[0]),
    language: langCode([].concat(v.language || [])[0]), source: 'Libris, Sweden',
  };
}

const EUROPE = [[/^9783/, [dnb]], [/^(9782|97910)/, [bnf]], [/^97891/, [libris]], [/^978(99909|99932|99957|9918)/, [maltaIsbn]]];

/** Looks an ISBN up everywhere useful and keeps the best value for each field. */
export async function lookupIsbn(isbn) {
  const national = EUROPE.find(([re]) => re.test(isbn))?.[1] || [];
  // The national library of the book's own country is trusted first.
  const asked = await Promise.allSettled([...national, openLibrary, googleBooks].map(f => f(isbn)));
  const hits = asked.filter(r => r.status === 'fulfilled' && r.value?.title).map(r => r.value);
  // Google often refuses anonymous requests, so only the others decide whether a miss is certain.
  if (!hits.length) return { found: false, offline: asked.slice(0, -1).some(r => r.status === 'rejected') };
  const pick = k => hits.map(h => h[k]).find(v => (Array.isArray(v) ? v.length : v));
  const book = { isbn, source: hits.map(h => h.source).join(', ') };
  for (const k of ['title', 'subtitle', 'authors', 'publisher', 'year', 'pages', 'language', 'description', 'cover', ...ABOUT]) {
    const v = pick(k);
    if (v) book[k] = v;
  }
  book.kind ||= kindOf(book.genres);
  return { found: true, book };
}

/** One request for a book whose title is already known, which keeps long imports quick. */
export async function editionByIsbn(isbn) {
  const d = (await searchBooks('isbn:' + isbn, { limit: 1 }))[0];
  return d && { ...about(d), authors: d.authors, pages: d.pages, cover: d.cover, language: d.language, source: d.source };
}

export async function describe(work) {
  const d = (await olGet(`${OL}${work}.json`))?.description;
  // Drop the source notes and link lists that Open Library volunteers add underneath.
  return String(d?.value || d || '').split(/\n\s*-{3,}|\(\[?source|\[source|\n\s*(?:contains|also contained)/i)[0].replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim();
}

// --- by title ---

const FIELDS = 'key,title,author_name,first_publish_year,cover_i,language,subject,place,number_of_pages_median,ratings_average,ratings_count,editions,editions.title,editions.language,editions.cover_i';

function fromDoc(d) {
  const ed = d.editions?.docs?.[0], genres = genresFrom(d.subject);
  return {
    title: ed?.title || d.title, authors: (d.author_name || []).slice(0, 3), year: d.first_publish_year || null,
    pages: d.number_of_pages_median || null, cover: coverById(ed?.cover_i) || coverById(d.cover_i),
    language: langCode(ed?.language?.[0]), genres, kind: kindOf(genres), topics: topics(d.subject).filter(t => !/imaginary|adaptations|anecdotes|social conditions/i.test(t) && /^[\x20-\x7e]+$/.test(t) && !GENRES.some(([, re]) => re.test(t)) && !(d.place || []).includes(t)).slice(0, 4), places: (d.place || []).filter(p => p.length < 30).slice(0, 2),
    firstYear: d.first_publish_year || null, subjects: d.subject || [], work: d.key, workTitle: d.title,
    stars: d.ratings_average || 0, votes: d.ratings_count || 0, source: 'Open Library',
  };
}

export async function searchBooks(q, { lang = '', limit = 12, sort = '' } = {}) {
  const p = new URLSearchParams({ q, limit, fields: FIELDS });
  if (lang) p.set('lang', lang);
  if (sort) p.set('sort', sort);
  return ((await olGet(`${OL}/search.json?${p}`))?.docs || []).map(fromDoc);
}

/** Finds a title seen on a spine. Returns null rather than a doubtful match. */
export async function matchTitle({ title, authors = [], language = '' }) {
  // Subtitles differ between databases, so the search uses the main title only.
  const p = new URLSearchParams({ title: title.split(/\s*[:(]\s*/)[0] || title, limit: 5, fields: FIELDS });
  if (authors[0]) p.set('author', authors[0]);
  if (language) p.set('lang', language);
  const docs = ((await olGet(`${OL}/search.json?${p}`))?.docs || []).map(fromDoc);
  const score = d => Math.max(titleMatch(d.title, title), titleMatch(d.workTitle, title));
  // Some books have stray duplicate records with nothing in them: between equal titles, take the one readers use.
  const worth = d => score(d) + Math.min(d.votes, 100) / 500 + (d.genres.length ? 0.2 : 0);
  const best = list => list.filter(d => score(d) >= 0.6 && (!authors[0] || authorMatch(authors[0], d.authors.join(' ')))).sort((a, b) => worth(b) - worth(a))[0] || null;
  const hit = best(docs);
  if (hit?.genres.length || !authors[0]) return hit;
  // Translations are filed under the original title; a general search finds those by the edition's title.
  return best([...docs, ...await searchBooks(`${title.split(/\s*[:(]\s*/)[0]} ${authors[0]}`, { limit: 5, lang: language }).catch(() => [])]);
}

const GENERIC = /^(general|fiction|history|literature|novels?|classics?|drama|romance|fantasy|adventure|biography|juvenile|children|reading|books?|translations?|large type|open syllabus|long now|new york times|in library|accessible|protected|continental european|english|american|british|italian|french|german|spanish|russian|readers|open library|staff picks|movie|film|ficci|historia|romans?\b|roman\b|nouvelles|criticism|psychology$|science$|philosophy$|comic books|england|great britain|united states|italy|france|germany|spain|europe|london|paris|biographies)|^[a-z ]*(language|literature)\b|[:=_]|--|\d|fiction, general|literary|bestseller|award|collection:/i;
/** The tags that say what a book is actually about. */
const topics = list => [...new Map((list || []).map(s => s.replace(/,\s*fiction\W*$/i, '').replace(/^"|"$/g, '')).filter(s => s.length < 45 && !GENERIC.test(s)).map(s => [norm(s), s])).values()].filter(s => norm(s));

/** Similar books without AI: how many specific Open Library topics two books share, nudged by readers' ratings. */
export async function similarBooks(seeds, { lang = '', skip = () => false } = {}) {
  const code = { en: 'eng', it: 'ita', fr: 'fre', de: 'ger', es: 'spa', pt: 'por', nl: 'dut', mt: 'mlt' }[lang];
  const pool = new Map();
  for (const seed of seeds.slice(0, 4)) {
    const known = await matchTitle(seed);
    if (!known) continue;
    const mine = new Map(topics(known.subjects).map(s => [norm(s), s])), young = /Children/.test(known.genres);
    if (!mine.size) continue;
    // Any of the book's topics may match; Open Library ranks books sharing more of them first.
    const q = `subject:(${[...mine.values()].slice(0, 14).map(s => `"${s.replace(/["\\]/g, '')}"`).join(' OR ')})${code ? ` language:${code}` : ''} ratings_count:[15 TO *]`;
    for (const b of await searchBooks(q, { lang, limit: 60 })) {
      if (skip(b) || norm(b.workTitle) === norm(known.workTitle) || titleMatch(b.title, seed.title) > 0.7) continue;
      const theirs = topics(b.subjects), shared = theirs.filter(s => mine.has(norm(s)));
      if (!shared.length || (!young && /Children/.test(b.genres))) continue;
      const alike = shared.length / Math.sqrt(mine.size * theirs.length), sameGenre = b.genres.some(g => known.genres.includes(g));
      if (alike < 0.07) continue;
      const stars = (b.stars * b.votes + 3.5 * 20) / (b.votes + 20);
      const k = norm(b.workTitle) + '|' + norm(b.authors[0]), hit = pool.get(k) || { ...b, because: seed.title, score: 0, shared };
      hit.score += alike + (sameGenre ? 0.12 : 0) + (stars - 3.5) * 0.15;
      pool.set(k, hit);
    }
  }
  const perAuthor = {};
  return [...pool.values()].sort((a, b) => b.score - a.score).filter(b => {
    const a = norm(b.authors[0]);
    return (perAuthor[a] = (perAuthor[a] || 0) + 1) <= 2;
  }).slice(0, 12).map(({ subjects, ...b }) => ({ ...b, why: `Shares ${b.shared.slice(0, 3).join(', ').toLowerCase()} with ${b.because}.` }));
}

export function bookLinks(b) {
  const q = encodeURIComponent(b.isbn || [b.title, b.authors?.[0]].filter(Boolean).join(' '));
  return [
    ['Goodreads', `https://www.goodreads.com/search?q=${q}`],
    ['StoryGraph', `https://app.thestorygraph.com/browse?search_term=${q}`],
    ['Open Library', `https://openlibrary.org/search?q=${q}`],
    ['WorldCat', `https://search.worldcat.org/search?q=${q}`],
    // Commas separate fields in this library system, so they must not appear in the words searched for.
    ['HyDi, Malta', `https://hydi.um.edu.mt/primo-explore/search?query=any,contains,${encodeURIComponent((b.isbn || [b.title, b.authors?.[0]].filter(Boolean).join(' ')).replace(/,/g, ' '))}&vid=356MALT_VU1&lang=en_US`],
  ];
}
