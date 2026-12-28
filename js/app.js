import { cleanIsbn, isbnRegion, toIsbn13 } from './isbn.js';
import { esc, norm, authorsText, sortName, notEnglish, titleMatch, isbnLanguage, langCode, langName, LANGS, today, niceDate } from './text.js';
import * as store from './store.js';
import { booksFromCSV, booksToCSV, booksFromText } from './csv.js';
import { lookupIsbn, searchBooks, matchTitle, editionByIsbn, describe, kindOf, GENRE_NAMES, similarBooks, bookLinks } from './sources.js';
import { maltaMatch, maltaSearch } from './malta.js';
import { coverFromPhoto, isbnFromPhoto, shelfTiles, startScanner } from './camera.js';
import { colourOf, inkFor, startCrop, turnPhoto, cutSpine, hasPhoto, keepPhoto, photoThumb, cutCorners, canRead } from './spine.js';
import { APP_VERSION, RELEASES } from './version.js';
import * as claude from './claude.js';

const $ = (s, el = document) => el.querySelector(s);
const main = $('#main'), sheet = $('#sheet');

// ---------- state ----------
let books = [];      // the library
let drafts = [];     // found but not yet added; survives the app being closed
let recs = [];       // latest suggestions
let dismissed = [];  // "Title|Author" the owner said no to
let ui = { tab: 'library', view: 'shelf', status: 'all', sort: 'author', group: 'shelf', q: '', recLang: '', recSeed: '', recWish: '' };
let cfg = { key: '', model: claude.MODELS[0][0], goal: 12, spines: 'large', lastShelf: '', lastBackup: '' };
let add = { mode: '', busy: '', error: '', info: '', stop: null, abort: null, target: null };
let openId = null, editing = false, recBusy = false, recError = '', recAbort = null;

const STATUS = { unread: 'Unread', reading: 'Reading', read: 'Read', wishlist: 'Wishlist' };
// `owned: false` is a book read but not on the shelves, usually from Goodreads. Anything else not on the wishlist is owned.
const isOwned = b => b.status !== 'wishlist' && b.owned !== false;
const owned = () => books.filter(isOwned);
const isImport = b => (b.source || '').startsWith('Import');
const saveUI = () => store.setKV('ui', { ...ui, q: '' });
const saveCfg = () => store.setKV('cfg', cfg);
const saveDrafts = () => store.setKV('drafts', drafts);
const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

async function save(book, patch = {}) {
  Object.assign(book, patch, { updatedAt: new Date().toISOString() });
  if (!books.includes(book)) books.push(book);
  try { await store.putBooks([book]); } catch { toast('This phone could not save the change. Check free storage.'); }
}

// ---------- drawing books ----------
const CLOTH = [['#e0401f', '#fff'], ['#ffd23f', '#3a1f00'], ['#2f9fd0', '#04202e'], ['#f4b6c2', '#4a1020'], ['#f3efe4', '#2b1433'], ['#1f6f8b', '#fff'],
  ['#b5264c', '#fff'], ['#f08a24', '#2e1400'], ['#7a5cc7', '#fff'], ['#c9dced', '#13283b'], ['#14323f', '#ffd9a0'], ['#8f3b2e', '#ffe9d2'], ['#d9c24a', '#2f2800'], ['#5b86c9', '#fff']];
const hash = s => { let h = 7; for (const c of s) h = (h * 31 + c.codePointAt(0)) >>> 0; return h; };
// Same author, same cloth, so sets stand together as they do on a real shelf.
// Once a cover is known, the spine takes its colour.
const cloth = b => /^#[0-9a-f]{6}$/.test(b.tint || '') ? [b.tint, inkFor(b.tint)] : CLOTH[hash(norm(b.authors?.[0] || b.title)) % CLOTH.length];

const SIZES = { small: ['Small', 1], large: ['Large', 1.6], huge: ['Extra large', 2.1] };
const sizeOf = () => (SIZES[cfg.spines] || SIZES.large)[1];

function spine(b) {
  const h = hash(b.title || b.id), [c, i] = cloth(b);
  const z = sizeOf(), w = z * Math.max(24, Math.min(50, 19 + (b.pages || 200 + h % 160) / 26)), t = Math.round(z * (124 + h % 46));
  const real = safeCover(b.spine), wide = real ? Math.max(26, Math.min(70 * z, t * (b.spineShape || 0.2))) : w;
  return `<div class="slot"><button class="spine f${h % 3} ${b.loanTo ? 'lent' : ''} ${b.status === 'reading' ? 'now' : ''} ${real ? 'real' : ''}" style="--w:${wide.toFixed(0)}px;--t:${t}px;--c:${c};--i:${i}" data-act="open" data-id="${esc(b.id)}" aria-label="${esc(b.title)}${b.authors?.[0] ? ' by ' + esc(b.authors[0]) : ''}${b.loanTo ? ', on loan' : ''}">${real ? `<img src="${esc(real)}" alt="">` : `<span>${esc(b.title)}</span>`}</button></div>`;
}
const safeCover = u => (/^(https:\/\/|data:image\/)/.test(u || '') ? u : '');
function cover(b) {
  const [c, i] = cloth(b), src = safeCover(b.cover);
  return `<div class="cover" style="--c:${c};--i:${i}"><span>${esc(b.title)}</span><small>${esc(b.authors?.[0] || '')}</small>${src ? `<img src="${esc(src)}" alt="" loading="lazy">` : ''}</div>`;
}
// A missing cover shows the drawn one underneath.
document.addEventListener('error', e => { if (e.target.matches?.('.cover img')) e.target.remove(); }, true);
document.addEventListener('load', e => { if (e.target.matches?.('.cover img') && e.target.naturalWidth < 5) e.target.remove(); }, true);

const meta = b => [authorsText(b), b.year].filter(Boolean).join(', ');
const row = b => `<button class="item" data-act="open" data-id="${esc(b.id)}"><div class="mini">${cover(b)}</div><div><b>${esc(b.title)}</b><small>${esc(meta(b))}</small>${b.loanTo ? `<br><small>With ${esc(b.loanTo)}</small>` : ''}</div>${b.rating ? `<small>${b.rating}/5</small>` : ''}</button>`;

// ---------- library ----------
const SORTS = {
  author: ['Author', (a, b) => sortName(a).localeCompare(sortName(b)) || norm(a.title).localeCompare(norm(b.title))],
  title: ['Title', (a, b) => norm(a.title).localeCompare(norm(b.title))],
  added: ['Newest first', (a, b) => (b.addedAt || '').localeCompare(a.addedAt || '')],
  rating: ['Rating', (a, b) => (b.rating || 0) - (a.rating || 0)],
  year: ['Year', (a, b) => (b.year || 0) - (a.year || 0)],
};
const GROUPS = {
  shelf: ['By shelf', b => b.shelf || 'No shelf set'], genre: ['By genre', b => b.genres?.[0] || 'No genre'], kind: ['Fiction or not', b => b.kind || 'Not sorted yet'],
  language: ['By language', b => langName(b.language) || 'Language not set'], none: ['One long shelf', () => ''],
};
const FILTERS = [['all', 'All'], ['unread', 'Unread'], ['reading', 'Reading'], ['read', 'Read'], ['loan', 'On loan'], ['wishlist', 'Wishlist'], ['away', 'Not owned']];

const tagsOf = b => [...new Set([b.kind, ...(b.genres || []), langName(b.language), ...(b.places || []), ...(b.topics || []), ...(b.tags || [])].filter(Boolean))];

function shown() {
  // "#Fiction" is an exact category, set by tapping one on a book; plain words search everything.
  const tag = ui.q[0] === '#' && norm(ui.q);
  const words = norm(ui.q).split(' ').filter(Boolean), digits = cleanIsbn(ui.q);
  return books.filter(b => ui.status === 'all' ? isOwned(b) : ui.status === 'away' ? b.status !== 'wishlist' && b.owned === false : ui.status === 'loan' ? b.loanTo : b.status === ui.status)
    .filter(b => {
      if (tag) return tagsOf(b).some(t => norm(t) === tag);
      if (!words.length) return true;
      if (digits.length > 8 && b.isbn.includes(digits)) return true;
      const hay = norm([b.title, b.subtitle, authorsText(b), b.publisher, b.genres?.join(' '), b.kind, b.topics?.join(' '), b.places?.join(' '), b.tags?.join(' '), b.shelf, b.series, b.notes, langName(b.language), b.loanTo].join(' '));
      return words.every(w => hay.includes(w));
    }).sort(SORTS[ui.sort][1]);
}

function drawCase() {
  const el = $('#case');
  if (!el) return;
  if (!books.length) {
    const g = [150, 132, 160, 141, 128, 156, 146, 135, 162, 139];
    el.innerHTML = `<div class="row ghosts" aria-hidden="true">${g.map((t, i) => `<div class="slot"><div class="spine" style="--w:${24 + (i * 7) % 15}px;--t:${t}px"></div></div>`).join('')}</div>
      <div class="start"><h2 style="padding:0;font-size:24px">Your shelves are empty</h2><p>Photograph a shelf to add its books in one go, or scan them one by one.</p>
      <button class="btn go" data-act="mode" data-v="photo">Photograph a shelf</button><button class="btn" data-act="mode" data-v="scan">Scan a barcode</button></div>`;
    return;
  }
  const list = shown();
  if (!list.length) { el.innerHTML = `<p class="none">${ui.q ? `Nothing matches "${esc(ui.q)}".` : 'No books here yet.'}</p>`; return; }
  const groups = new Map();
  for (const b of list) { const k = GROUPS[ui.group][1](b); groups.set(k, [...(groups.get(k) || []), b]); }
  const draw = { shelf: l => `<div class="row" style="--z:${sizeOf()}">${l.map(spine).join('')}</div>`, list: l => `<div class="list">${l.map(row).join('')}</div>`,
    covers: l => `<div class="covers">${l.map(b => `<button data-act="open" data-id="${esc(b.id)}">${cover(b)}<b>${esc(b.title)}</b></button>`).join('')}</div>` }[ui.view];
  el.innerHTML = [...groups].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
    .map(([k, l]) => (k ? `<h2>${esc(k)} <small>${l.length}</small></h2>` : '') + draw(l)).join('');
}

const VIEW_ICONS = { shelf: '<path d="M5 5v14M9.5 5v14M14 7l3.5 12M3 19.5h18"/>', covers: '<rect x="4" y="4" width="6.5" height="7"/><rect x="13.5" y="4" width="6.5" height="7"/><rect x="4" y="14" width="6.5" height="6"/><rect x="13.5" y="14" width="6.5" height="6"/>', list: '<path d="M4 6h16M4 12h16M4 18h16"/>' };
const options = (map, v) => Object.entries(map).map(([k, [l]]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${l}</option>`).join('');

function drawLibrary() {
  const out = books.filter(b => b.loanTo).length;
  main.innerHTML = `<header class="head"><div><h1>Librerija ta' Jack</h1><p>${count(owned().length, 'book')}${out ? `, ${out} on loan` : ''}</p>
    ${books.length ? `<div class="search"><input id="q" type="search" placeholder="Title, author, ISBN, note" aria-label="Search your books" value="${esc(ui.q)}" autocomplete="off"></div>
    <div class="chips">${FILTERS.filter(([k]) => ui.status === k || (k === 'away' ? books.some(b => b.owned === false) : k !== 'loan' || out)).map(([k, l]) => `<button data-act="status" data-v="${k}" aria-pressed="${ui.status === k}">${l}</button>`).join('')}</div>` : ''}</div></header>
    ${books.length ? `<div class="tools"><select id="group" aria-label="Group">${options(GROUPS, ui.group)}</select><select id="sort" aria-label="Sort">${options(SORTS, ui.sort)}</select>
    <div class="seg">${Object.entries(VIEW_ICONS).map(([k, p]) => `<button data-act="view" data-v="${k}" aria-pressed="${ui.view === k}" aria-label="${k} view"><svg viewBox="0 0 24 24">${p}</svg></button>`).join('')}</div></div>` : ''}
    <p class="progress" id="progress" role="status"></p><section class="case" id="case"></section>`;
  drawProgress();
  drawCase();
}

// ---------- discover ----------
const recKey = b => norm(b.title) + '|' + norm(b.authors?.[0]);
const known = b => dismissed.includes(recKey(b)) || !!store.findDuplicate(books, b) || (b.workTitle && !!store.findDuplicate(books, { ...b, title: b.workTitle }));

function seedsFor() {
  if (ui.recSeed) return books.filter(b => b.id === ui.recSeed);
  const loved = books.filter(b => b.status !== 'wishlist' && b.rating >= 4).sort((a, b) => b.rating - a.rating);
  const pool = loved.length ? loved : books.filter(b => b.status !== 'wishlist');
  return [...pool].sort(() => Math.random() - 0.5).slice(0, cfg.key ? 15 : 4);
}

function drawDiscover() {
  const mine = books.filter(b => b.status !== 'wishlist').sort(SORTS.title[1]);
  main.innerHTML = `<header class="head"><div><h1>Discover</h1><p>${cfg.key ? 'Claude searches what readers of your books also liked.' : 'Matched on subjects and readers\' ratings from Open Library.'}</p></div></header>
  <div class="wrap">${mine.length ? `<div class="form"><label>More like<select id="recSeed"><option value="">${mine.some(b => b.rating >= 4) ? 'My favourites' : 'A mix of my books'}</option>${mine.map(b => `<option value="${esc(b.id)}" ${b.id === ui.recSeed ? 'selected' : ''}>${esc(b.title)}</option>`).join('')}</select></label>
    <label>Language<select id="recLang"><option value="">Any language</option>${['en', 'it', 'fr', 'de', 'es', 'pt', 'nl', 'mt'].map(c => `<option value="${c}" ${c === ui.recLang ? 'selected' : ''}>${langName(c)}</option>`).join('')}</select></label>
    ${cfg.key ? `<label>In the mood for (optional)<input id="recWish" value="${esc(ui.recWish)}" placeholder="Something short, set by the sea"></label>` : ''}
    ${recBusy ? '<div class="busy"><div>Looking for books you might like…</div><button class="link" data-act="rec-stop">Stop</button></div>' : `<button class="btn go" data-act="rec">${recs.length ? 'Suggest again' : 'Suggest books'}</button>`}
    ${recError ? `<p class="warn">${esc(recError)}</p>` : ''}</div>` : '<p>Add a few books first. Suggestions are built from what is on your shelves.</p><button class="btn go" data-act="add">Add books</button>'}
  <div>${recs.map((b, i) => `<article class="rec"><div class="mini">${cover(b)}</div><div><h3>${esc(b.title)}</h3><small>${esc(meta(b))}${b.votes > 4 ? `, ${b.stars.toFixed(1)} from ${b.votes.toLocaleString('en-GB')} readers` : ''}</small><p>${esc(b.why)}</p>
    <div class="btns"><button class="btn go" data-act="rec-want" data-v="${i}">Add to wishlist</button><button class="btn" data-act="rec-no" data-v="${i}">Not for me</button></div>
    <div class="links">${(b.link ? [['Where Claude found it', b.link]] : []).concat(bookLinks(b).slice(0, 1)).map(([l, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${l}</a>`).join('')}</div></div></article>`).join('')}</div></div>`;
}

async function suggest() {
  const seeds = seedsFor();
  recBusy = true; recError = ''; recAbort = new AbortController();
  drawIf('discover');
  try {
    const list = cfg.key
      ? await claude.recommend(cfg, { seeds, wish: ui.recWish, lang: langName(ui.recLang), owned: [...books.map(b => b.title), ...dismissed.map(k => k.split('|')[0])].slice(0, 1500) }, recAbort.signal)
      : await similarBooks(seeds, { lang: ui.recLang, skip: known });
    if (recAbort.signal.aborted) return;
    recs = list.filter(b => !known(b));
    if (!recs.length) recError = 'No new suggestions this time. Try another book or language.';
    store.setKV('recs', recs);
    for (const b of recs.filter(r => !r.cover)) {
      matchTitle(b).then(m => { if (m?.cover) { b.cover = m.cover; store.setKV('recs', recs); drawIf('discover'); } }).catch(() => {});
    }
  } catch (e) { if (!recAbort.signal.aborted) recError = cfg.key ? claude.explain(e) : 'Open Library did not answer. Check your connection and try again.'; }
  finally { recBusy = false; drawIf('discover'); }
}

// ---------- stats ----------
function tally(list, f) {
  const m = new Map();
  for (const b of list) for (const k of [].concat(f(b)).filter(Boolean)) m.set(k, (m.get(k) || 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
const bars = (title, rows) => rows.length ? `<section><h2>${title}</h2><div class="bars">${rows.slice(0, 7).map(([k, n], i) => `<div><span>${esc(k)}</span><i style="width:${100 * n / rows[0][1]}%;--c:${CLOTH[[0, 7, 2, 6, 8, 5, 13][i]][0]}"></i><em>${n}</em></div>`).join('')}</div></section>` : '';

function drawStats() {
  const mine = owned(), year = String(new Date().getFullYear()), done = books.filter(b => b.status === 'read' && b.finishedAt?.startsWith(year)).length;
  const lent = books.filter(b => b.loanTo).sort((a, b) => (a.loanDate || '').localeCompare(b.loanDate || ''));
  const pages = books.filter(b => b.status === 'read').reduce((t, b) => t + (b.pages || 0), 0);
  main.innerHTML = `<header class="head"><div><h1>${done} read in ${year}</h1><p>Your goal is ${count(cfg.goal, 'book')}. You can change it in Settings.</p></div></header><div class="wrap">
    <div class="meter" role="img" aria-label="${done} of ${cfg.goal}"><i style="width:${Math.min(100, 100 * done / cfg.goal)}%"></i></div>
    <div class="nums">${[[mine.length, 'on your shelves'], [mine.filter(b => b.status === 'unread').length, 'still unread'], [pages.toLocaleString('en-GB'), 'pages read']].map(([n, l]) => `<div><div class="fig">${n}</div><small>${l}</small></div>`).join('')}</div>
    ${lent.length ? `<section><h2>Out on loan</h2><div class="list">${lent.map(b => `<button class="item" data-act="open" data-id="${esc(b.id)}"><div class="mini">${cover(b)}</div><div><b>${esc(b.title)}</b><small>With ${esc(b.loanTo)}${b.loanDate ? ' since ' + niceDate(b.loanDate) : ''}</small></div></button>`).join('')}</div></section>` : ''}
    ${bars('Languages', tally(mine, b => langName(b.language)))}${bars('Genres', tally(mine, b => b.genres))}${bars('Fiction or not', tally(mine, b => b.kind))}${bars('Set in or about', tally(mine, b => b.places).filter(x => x[1] > 1))}
    ${bars('Authors you own most', tally(mine, b => b.authors).filter(x => x[1] > 1))}
    ${bars('Published in', tally(mine, b => b.year ? `${Math.floor(b.year / 10) * 10}s` : ''))}</div>`;
}

// ---------- settings ----------
const incomplete = () => books.filter(b => !b.cover || !b.year || !b.genres?.length || !b.language || !b.kind);
const uncategorised = () => books.filter(b => !b.genres?.length || !b.language || !b.kind);
const ASK = 40; // books per question to Claude, so the reply is not cut short
let catMsg = '';
let keyMsg = '', askPurge = false;
function purgeBox() {
  const n = books.filter(isImport).length;
  if (!n) return '';
  return askPurge ? `<p class="warn" role="alert">Remove ${count(n, 'imported book')} from this phone? Books you added another way stay.</p><div class="btns"><button class="btn go" data-act="purge">Yes, remove</button><button class="btn" data-act="purge-ask">Keep them</button></div>`
    : `<button class="btn" data-act="purge-ask">Remove ${count(n, 'imported book')}</button>`;
}
function drawSettings() {
  main.innerHTML = `<header class="head"><div><h1>Settings</h1><p>Your books are stored only on this phone.</p></div></header><div class="wrap">
  <section class="form"><h2>Backup</h2><p class="soft">${cfg.lastBackup ? `Last backup ${niceDate(cfg.lastBackup)}.` : 'No backup yet.'} Save one to iCloud Drive now and then. Deleting the app deletes its books.</p>
    <div class="btns"><button class="btn go" data-act="backup">Back up</button><label class="btn">Restore<input type="file" id="restore" accept=".json,application/json"></label></div></section>
  <section class="form"><h2>Move books in or out</h2><p class="soft">Import a CSV from Goodreads, StoryGraph, LibraryThing or this app.</p>
    <div class="btns"><label class="btn">Import CSV<input type="file" id="csv" accept=".csv,.tsv,text/csv,text/plain"></label><button class="btn" data-act="export">Export CSV</button></div>${purgeBox()}</section>
  <section class="form"><h2>Reading goal</h2><label>Books a year<input id="goal" type="number" inputmode="numeric" min="1" max="999" value="${cfg.goal}"></label></section>
  <section class="form"><h2>Shelf</h2><label>Size of the spines<select id="spines">${options(SIZES, cfg.spines)}</select></label></section>
  ${incomplete().length ? `<section class="form"><h2>Missing details</h2><p class="soft">${count(incomplete().length, 'book')} without a cover, genre, language or year.</p><button class="btn" data-act="fill" ${queue.length ? 'disabled' : ''}>${queue.length ? `Working, ${queue.length} to go` : 'Fill in what can be found'}</button>
    ${!queue.length && uncategorised().length ? `<p class="soft">Claude can look up the ${count(uncategorised().length, 'book')} still without a category, free, in your Claude app${uncategorised().length > ASK ? `, ${ASK} at a time` : ''}. Copy the question, paste it into a new chat, then copy the reply and come back.</p>
    <div class="btns"><button class="btn" data-act="cat-copy">Copy question</button><a class="btn" href="https://claude.ai/new" target="_blank" rel="noopener">Open Claude</a><button class="btn" data-act="cat-paste">Paste reply</button></div>
    <details><summary>Paste by hand instead</summary><label>Claude's reply<textarea id="cat-text"></textarea></label><button class="btn" data-act="cat-read" style="margin-top:8px">Read the reply</button></details>` : ''}${catMsg ? `<p class="note" role="status">${esc(catMsg)}</p>` : ''}</section>` : ''}
  <section><h2>Where book details come from</h2><p class="soft" style="margin-top:8px">Open Library and Google Books for every book, plus the national libraries of Germany, France and Sweden when the ISBN comes from there. Maltese books come from the National Book Council's ISBN list of December 2026, which is stored in the app.</p></section>
  <details class="extra" ${cfg.key || keyMsg ? 'open' : ''}><summary>Optional paid extra: Claude API key</summary><section class="form"><p class="soft">You do not need this. A Claude API key lets the app read shelf photos by itself, search the web for rare ISBNs and write better suggestions. It is paid per use, separate from a Claude subscription. Create one at <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener">platform.claude.com</a>, and set a monthly spend limit there.</p>
    <label>API key<input id="key" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="sk-ant-…" value="${esc(cfg.key)}"></label>
    <label>Model<select id="model">${claude.MODELS.map(([id, l]) => `<option value="${id}" ${id === cfg.model ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <div class="btns"><button class="btn go" data-act="key-save">Save and test</button>${cfg.key ? '<button class="btn" data-act="key-forget">Remove key</button>' : ''}</div>${keyMsg ? `<p role="status">${esc(keyMsg)}</p>` : ''}
    <small>The key stays on this phone and is sent only to Anthropic. It is not included in backups.</small></section></details>
  <section><h2>Version ${APP_VERSION}</h2>${RELEASES.map(([v, day, list], i) => `<div class="release"><b>${i ? v : 'New in ' + v}</b> <small>${day}</small><ul>${list.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>`).join('')}
    <button class="btn" data-act="update">Check for an update</button></section></div>`;
}

const PAGES = { library: drawLibrary, discover: drawDiscover, stats: drawStats, settings: drawSettings };
function draw() {
  PAGES[ui.tab]();
  document.querySelectorAll('#tabs [data-v]').forEach(b => (b.dataset.v === ui.tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
}
// Background work must not redraw a page while someone is typing in it.
const typing = el => el.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
function drawIf(tab) { if (ui.tab === tab && !typing(main)) draw(); }

// ---------- toast ----------
let toastT;
const toastEl = $('#toast'); // held here because redrawing a sheet drops whatever is inside it
function toast(text, label, fn) {
  const t = toastEl;
  t.innerHTML = `<span>${esc(text)}</span>${label ? `<button>${esc(label)}</button>` : ''}`;
  // Inside an open sheet, otherwise the sheet would cover it.
  (sheet.open ? sheet : document.body).append(t);
  t.hidden = false;
  if (label) $('button', t).onclick = () => { t.hidden = true; fn(); };
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, label ? 8000 : 4000);
}

// ---------- spine colours ----------
const coverKey = b => b.cover.length + b.cover.slice(-40);
let tinting = false;
async function tintSpines() {
  if (tinting) return;
  tinting = true;
  const todo = () => books.find(b => canRead(b.cover) && b.tintFor !== coverKey(b) && !tried.has(b.id + coverKey(b)));
  for (let b, n = 1; (b = todo()); n++) {
    const key = coverKey(b);
    tried.add(b.id + key);
    // Some sites do not let an app read their pictures; those books keep the drawn colour.
    const tint = await colourOf(b.cover).catch(() => null);
    if (books.includes(b) && coverKey(b) === key && tint !== null) { Object.assign(b, { tint, tintFor: key }); await store.putBooks([b]).catch(() => {}); if (n % 10 === 0) drawIf('library'); }
  }
  tinting = false;
  drawIf('library');
}
const tried = new Set(); // asked for during this visit

// ---------- looking up details in the background ----------
const queue = [];
let working = false;
const byId = id => drafts.find(d => d.id === id) || books.find(b => b.id === id);
const EMPTY_ONLY = ['title', 'subtitle', 'authors', 'publisher', 'year', 'pages', 'language', 'genres', 'kind', 'topics', 'places', 'firstYear', 'stars', 'votes', 'work', 'description', 'cover'];

function fill(b, found) {
  for (const k of EMPTY_ONLY) { const v = b[k]; if (!(Array.isArray(v) ? v.length : v) && found[k]) b[k] = found[k]; }
  if (found.source && !(b.source || '').includes(found.source)) b.source = [b.source, found.source].filter(Boolean).join(', ');
}
function enqueue(list) { for (const b of list) if (!queue.includes(b.id)) queue.push(b.id); work(); }

// Books waiting for details carry _state 'wait', which is saved, so a long import carries on after the app is closed.
let paused = false, misses = 0;
function drawProgress() {
  const el = $('#progress'), n = books.filter(b => b._state === 'wait').length;
  if (el) el.textContent = !n ? '' : paused ? `${count(n, 'book')} still to look up. The book databases are not answering; trying again in a minute.` : `Finding genres, languages and covers: ${count(n, 'book')} to go. Keep the app open.`;
}
function resume() { paused = false; misses = 0; enqueue(books.filter(b => b._state === 'wait')); drawProgress(); }
function enrich(list) { for (const b of list) b._state = 'wait'; store.putBooks(list).catch(() => {}); enqueue(list); }

const lacking = b => !b.cover || !b.genres?.length || !b.kind || !b.authors?.length || !b.language;
/** Fills one book from the databases. Says 'ok', 'miss', or 'offline' when nothing could be reached. */
async function lookUp(b) {
  let state = 'miss', failed = false;
  if (b.isbn && b.title && isbnLanguage(b.isbn) === 'en') {
    const e = await editionByIsbn(b.isbn).catch(() => { failed = true; });
    if (e) { fill(b, e); state = 'ok'; }
  } else if (b.isbn) {
    const r = await lookupIsbn(b.isbn);
    if (r.found) { fill(b, r.book); state = 'ok'; }
    else if (cfg.key && !b.title) { const f = await claude.findIsbn(cfg, b.isbn); if (f) { fill(b, f); state = 'ok'; } }
    else if (r.offline) failed = true;
  }
  if (b.title && (state !== 'ok' || lacking(b))) {
    const world = () => matchTitle(b).catch(() => { failed = true; return null; });
    const m = b.language === 'mt' ? await maltaMatch(b) || await world() : await world() || await maltaMatch(b);
    if (m) {
      const { title, language, subjects, year, ...rest } = m;
      // Another edition's language only counts when it carries the same title, and its year is the work's, not this copy's.
      fill(b, { ...rest, year: b.isbn ? null : year, language: isbnLanguage(b.isbn) || (titleMatch(title, b.title) > 0.9 && !(language === 'en' && notEnglish(b.title)) ? language : '') });
      state = 'ok';
    }
  }
  if (!b.language) b.language = isbnLanguage(b.isbn);
  if (!b.kind) b.kind = kindOf(b.genres);
  return state !== 'ok' && failed ? 'offline' : state;
}

async function work() {
  if (working || paused) return;
  working = true;
  while (queue.length && !paused) {
    const id = queue[0], b = byId(id);
    if (b) {
      let state;
      try { state = await lookUp(b); } catch { state = navigator.onLine ? 'miss' : 'offline'; }
      misses = state === 'offline' ? misses + 1 : 0;
      if (drafts.includes(b)) { b._state = state; if (state !== 'ok' && !b.title) b._keep = false; else markDup(b); saveDrafts(); drawDrafts(); }
      else if (books.includes(b)) {
        if (state === 'offline') b._state = 'wait'; else delete b._state;
        await save(b); tintSpines();
        // Redrawing hundreds of spines for every book would make the shelves jump about.
        if (queue.length % 10 === 1 || queue.length < 10) drawIf('library'); else drawProgress();
        if (openId === id && !editing) drawBook();
      }
    }
    queue.shift();
    if (misses > 2 && queue.length) {
      for (const d of drafts) if (queue.includes(d.id)) d._state = 'offline';
      queue.length = 0; paused = true; saveDrafts(); drawDrafts(); drawProgress();
      setTimeout(resume, 60000);
    }
    drawIf('settings');
  }
  working = false;
}

function readCategories(text) {
  let list;
  try { list = claude.lastJSON(text).books; } catch { /* handled below */ }
  if (!Array.isArray(list)) { catMsg = 'That is not a reply with a list of books. Copy the whole reply and try again.'; return draw(); }
  const done = [], ids = cfg.asked || [], arr = v => (Array.isArray(v) ? v : []).map(String).slice(0, 4);
  for (const x of list) {
    const b = books.find(y => y.id === ids[x?.n - 1]);
    // The number must still point at the same title, or a mixed-up reply would mislabel books.
    if (!b || titleMatch(x.title, b.title) < 0.5) continue;
    const genres = arr(x.genres).filter(g => GENRE_NAMES.includes(g)).slice(0, 3);
    fill(b, { genres, kind: ['Fiction', 'Non-fiction'].includes(x.kind) ? x.kind : kindOf(genres), language: langCode(x.language), topics: arr(x.topics), places: arr(x.places),
      firstYear: Number(x.firstYear) || null, description: String(x.description || '') });
    done.push(b);
  }
  store.putBooks(done).catch(() => toast('This phone could not save the change. Check free storage.'));
  const left = uncategorised().length;
  catMsg = done.length ? `Updated ${count(done.length, 'book')}.${left ? ` ${left} still to sort; copy the next question.` : ''}` : 'None of those books matched the question you copied. Copy the question again.';
  draw();
}

function markDup(d) {
  const mine = store.findDuplicate(books, d), dup = mine || store.findDuplicate(drafts.slice(0, drafts.indexOf(d)), d);
  // These update the copy already in the app, so they stay ticked.
  d._merge = !mine ? '' : isImport(d) ? 'You have this. Adds your rating and dates' : isOwned(mine) ? (d.spine ? 'You have this. Adds its spine' : '') : 'On your lists. Moves to your shelves';
  if (dup && !d._merge && !d._dup) d._keep = false;
  d._dup = !dup || d._merge ? '' : mine ? 'You already have this' : 'Already in this list';
}

/** Puts a found book into the copy the app already has. */
function mergeInto(b, d, status, shelf, as) {
  if (isImport(d)) {
    if (b.status === 'wishlist' && (d.status !== 'unread' || as === 'own')) Object.assign(b, { status: d.status, owned: as !== 'away' });
    else if (as === 'own') b.owned = true;
    for (const k of ['rating', 'finishedAt', 'notes', 'isbn', 'publisher', 'year', 'pages', 'language', 'series', 'firstYear']) if (!b[k] && d[k]) b[k] = d[k];
    if (b.status === 'unread' && d.status === 'read') b.status = 'read';
    if (!b.tags?.length) b.tags = d.tags;
    return;
  }
  if (d.spine) Object.assign(b, { spine: d.spine, spineShape: d.spineShape });
  if (isOwned(b)) return;
  // The copy in hand decides the edition; a title read off a spine only fills gaps.
  for (const k of ['isbn', 'publisher', 'year', 'pages', 'language', 'cover']) if (d[k] && (d.isbn || !b[k])) b[k] = d[k];
  fill(b, d);
  if (b.status === 'wishlist') b.status = status;
  b.owned = true; b.shelf ||= shelf;
  b.source = d.source || 'Scanned'; // no longer just an import, so removing imports leaves it alone
}

function addDrafts(list, { keep = true, enrich = true } = {}) {
  const made = list.map(x => { const { sure = true, ...rest } = x; return store.makeBook({ ...rest, _keep: keep && sure, _state: enrich ? 'wait' : 'ok', _sure: sure }); });
  for (const d of made) { drafts.push(d); markDup(d); }
  saveDrafts(); drawDrafts();
  if (enrich) enqueue(made);
  return made;
}

function retry() {
  const again = drafts.filter(d => d._state === 'offline');
  for (const d of again) { d._state = 'wait'; if (!d.title) d._keep = true; }
  drawDrafts(); enqueue(again);
}
window.addEventListener('online', () => { retry(); resume(); });

// ---------- add books ----------
const MODES = {
  photo: ['Photograph a shelf', 'Adds every book it can read on the spines', '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'],
  scan: ['Scan barcodes', 'One after another, no stopping', '<path d="M4 8V5h3M20 8V5h-3M4 16v3h3M20 16v3h-3M8 9v6M11 9v6M13.5 9v6M16 9v6"/>'],
  search: ['ISBN or title', 'Type a number, title or author', '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.6-4.6"/>'],
  paste: ['Paste a list', 'One book on each line', '<path d="M8 5H5v15h14V5h-3M9 3h6v4H9zM8 12h8M8 16h5"/>'],
  manual: ['Type it in', 'For books no database knows', '<path d="M5 19l1-4L16 5l3 3L9 18zM14 7l3 3"/>'],
};
const bar = (title, back) => `<div class="bar">${back ? `<button class="icon" data-act="add-back" aria-label="Back"><svg viewBox="0 0 24 24"><path d="M14 6l-6 6 6 6"/></svg></button>` : ''}<h2 id="sheet-title">${esc(title)}</h2><button class="icon" data-act="close" aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>`;
const shelfNames = () => tally(books, b => b.shelf).map(x => x[0]);

function openAdd(mode = '') {
  if (mode === 'manual') return openNew();
  stopAdd();
  openId = null; editing = false;
  Object.assign(add, { mode, busy: '', error: '', info: '' });
  drawAdd();
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
  if (mode === 'scan') liveScan();
}
async function havePhoto() {
  if (!hasPhoto()) { const kept = await store.getKV('photo').catch(() => null); if (kept) await keepPhoto(kept).catch(() => {}); }
  return hasPhoto();
}
function stopAdd() { add.stop?.(); add.stop = null; add.abort?.abort(); add.abort = null; }

function drawAdd() {
  const m = add.mode;
  const mode = {
    '': `<div class="modes">${Object.entries(MODES).map(([k, [t, s, p]], i) => `<button data-act="mode" data-v="${k}" class="${i ? '' : 'big'}"><svg viewBox="0 0 24 24">${p}</svg><span>${t}<small>${s}</small></span></button>`).join('')}</div>`,
    photo: cfg.key ? `<p>Stand close, hold the phone level and fit about 10 to 40 books in each photo. Good light helps.</p>
        <div class="btns"><label class="btn go">Take a photo<input type="file" id="shelf-cam" accept="image/*" capture="environment"></label><label class="btn">Choose photos<input type="file" id="shelf-pics" accept="image/*" multiple></label></div>`
      : `<p>Your Claude app reads the photo and this app adds the books. It is free with your normal Claude account.</p>
        <ol class="steps"><li><div><b>Take the photo, then choose it here</b><p>Use the iPhone camera. A close-up of 1 to 10 spines, standing or stacked, lets the app cut out each real spine; a whole shelf of up to 40 is fine for just adding books.</p><label class="btn go">${hasPhoto() ? 'Choose another photo' : 'Choose the photo'}<input type="file" id="spines-pic" accept="image/*"></label>${hasPhoto() ? `<img class="thumb" src="${photoThumb()}" alt="The chosen photo">` : ''}</div></li>
        <li><div><b>Copy the instructions</b><p>They tell Claude how to list your books and where each spine is.</p><button class="btn go" data-act="copy-prompt">Copy instructions</button></div></li>
        <li><div><b>Send both to Claude</b><p>Start a new chat, attach the same photo, paste the instructions and send.</p><a class="btn" href="https://claude.ai/new" target="_blank" rel="noopener">Open Claude</a></div></li>
        <li><div><b>Bring the reply back</b><p>Copy Claude's whole reply, return here and tap Paste.</p><button class="btn go" data-act="paste-reply">Paste reply</button>
        <details><summary>Paste by hand instead</summary><label>Claude's reply<textarea id="paste"></textarea></label><button class="btn" data-act="paste-go" style="margin-top:8px">Read the list</button></details></div></li></ol>`,
    scan: `<div class="cam" id="cam"><video playsinline muted></video></div><p>Hold the barcode on the back cover inside the frame. Each book is added to the list below.</p>
      <label class="btn">Read a barcode from a photo<input type="file" id="code-pic" accept="image/*"></label>`,
    search: `<form id="find" class="form"><label>ISBN, title or author<input id="find-q" type="search" enterkeyhint="search" autocomplete="off" placeholder="978… or Il nome della rosa"></label>
      <label>Prefer editions in<select id="find-lang"><option value="">Any language</option>${LANGS.slice(0, 20).map(c => `<option value="${c}">${langName(c)}</option>`).join('')}</select></label><button class="btn go">Search</button></form>`,
    paste: `<label>One book per line, as "Title - Author" or an ISBN<textarea id="paste" style="min-height:180px"></textarea></label><button class="btn go" data-act="paste-go">Read the list</button>`,
  }[m];
  sheet.innerHTML = bar(m ? MODES[m][0] : 'Add books', m) + `<div class="body">${mode}<div id="add-msg"></div><div id="drafts"></div></div>`;
  drawMsg(); drawDrafts();
}
function drawMsg() {
  const el = $('#add-msg');
  if (el) el.innerHTML = (add.busy ? `<div class="busy" role="status"><div>${esc(add.busy)}</div>${add.abort ? '<button class="link" data-act="add-stop">Stop</button>' : ''}</div>` : '')
    + (add.error ? `<p class="warn" role="alert">${esc(add.error)}</p>` : '') + (add.info ? `<p class="note">${esc(add.info)}</p>` : '');
}

// Goodreads lists every book ever logged, so an import asks what each kind means here.
const IMPORT_AS = {
  had: ['Books you have read or started', [['away', 'I do not own them'], ['own', 'They are on my shelves'], ['skip', 'Leave them out']]],
  want: ['Books you want to read', [['wish', 'Put them on my wishlist'], ['own', 'They are on my shelves'], ['skip', 'Leave them out']]],
};
const importGroup = g => drafts.filter(d => d._group === g);
const importChoices = () => Object.entries(IMPORT_AS).map(([g, [label, opts]]) => {
  const list = importGroup(g);
  return list.length ? `<label>${label} (${list.length})<select data-import="${g}">${opts.map(([k, l]) => `<option value="${k}" ${k === list[0]._as ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : '';
}).join('');
function importAs(group, as) {
  for (const d of importGroup(group)) { d._as = as; d._keep = as !== 'skip' && !d._dup; }
  saveDrafts(); drawDrafts();
}

function drawDrafts() {
  const el = $('#drafts');
  if (!el) return;
  if (!drafts.length) { el.innerHTML = ''; return; }
  if (el.contains(document.activeElement) && document.activeElement.id === 'to-shelf') return;
  const n = drafts.filter(d => d._keep).length, asks = drafts.some(d => !d._group);
  el.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between"><h2>Check the list</h2><span>${drafts.some(d => d._state === 'offline') ? '<button class="link" data-act="retry" style="margin-right:14px">Try again</button>' : ''}<button class="link" data-act="drafts-clear">Clear</button></span></div>${importChoices()}${drafts.some(d => d.spine) ? '<button class="link" data-act="no-spines">Add the books without these spine pictures</button>' : ''}
    ${drafts.map(d => `<div class="pick"><label><input type="checkbox" data-draft="${d.id}" ${d._keep ? 'checked' : ''} ${d.title ? '' : 'disabled'} aria-label="Add ${esc(d.title || d.isbn)}"></label>${d.spine ? `<img class="cut" src="${esc(safeCover(d.spine))}" alt="Spine cut from the photo">` : `<div class="mini">${cover(d)}</div>`}
      <button class="edit" data-act="draft-edit" data-id="${d.id}"><b>${esc(d.title || (d._state === 'wait' ? 'Looking up ' + d.isbn : 'Not found: ' + d.isbn))}</b><small>${esc(meta(d))}</small>
      ${d._dup ? `<small class="warn">${d._dup}</small>` : d._merge ? `<small>${d._merge}</small>` : d._state === 'offline' ? '<small class="warn">Could not reach the book databases</small>' : !d.title && d._state !== 'wait' ? '<small class="warn">Tap to type the title</small>' : !d._sure ? '<small class="warn">Not sure, tap to check</small>' : d._state === 'wait' ? '<small>Finding details…</small>' : ''}</button></div>`).join('')}
    <div class="addbar"><div class="two"><label>Put them on shelf<input id="to-shelf" list="shelves" value="${esc(cfg.lastShelf)}" placeholder="Living room, top"></label>${asks ? `<label>Mark them as<select id="to-status">${Object.entries(STATUS).map(([k, l]) => `<option value="${k}" ${k === (add.status || 'unread') ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}</div>
    <datalist id="shelves">${shelfNames().map(s => `<option value="${esc(s)}">`).join('')}</datalist><button class="btn go wide" data-act="drafts-add" ${n ? '' : 'disabled'}>Add ${count(n, 'book')}</button></div>`;
}

async function busy(text, fn) {
  const ctl = new AbortController();
  add.abort = ctl; Object.assign(add, { busy: text, error: '', info: '' }); drawMsg();
  try { await fn(ctl.signal); }
  catch (e) { if (!ctl.signal.aborted) add.error = claude.explain(e); }
  finally { if (add.abort === ctl) { add.abort = null; add.busy = ''; drawMsg(); } }
}

const readPhotos = files => busy('Preparing the photo…', async signal => {
  let found = 0, missed = 0;
  for (const [i, f] of [...files].entries()) {
    const which = files.length > 1 ? ` ${i + 1} of ${files.length}` : '';
    add.busy = `Reading photo${which}. This can take a minute; keep the app open.`; drawMsg();
    let tiles;
    try { tiles = await shelfTiles(f); } catch { throw new Error('That photo could not be opened. Try taking it again.'); }
    const r = await claude.readShelf(cfg, tiles, signal);
    if (signal.aborted) return;
    found += r.books.length; missed += r.unreadable;
    addDrafts(r.books);
  }
  add.info = found ? `Found ${count(found, 'book')}.${missed ? ` ${count(missed, 'spine')} could not be read; try a closer photo or scan ${missed === 1 ? 'it' : 'them'}.` : ''}` : 'No readable spines in that photo. Move closer or add light, then try again.';
});

function scanned(isbn) {
  $('#cam')?.classList.add('hit'); setTimeout(() => $('#cam')?.classList.remove('hit'), 500);
  if (drafts.some(d => d.isbn === isbn)) { toast('Already in the list'); return; }
  if (!drafts.length) add.info = '';
  addDrafts([{ isbn }]);
  toast(`Scanned ${isbn}${isbnRegion(isbn) ? ', ' + isbnRegion(isbn) : ''}`);
}
async function liveScan() {
  const video = $('#cam video');
  try {
    const stop = await startScanner(video, scanned);
    if (video.isConnected && add.mode === 'scan' && sheet.open) add.stop = stop; else stop();
  } catch (e) {
    if (!video.isConnected) return;
    $('#cam').hidden = true;
    add.error = e.name === 'NotAllowedError' ? 'The camera is blocked. Allow it for this app in iPhone Settings, or use a photo of the barcode below.' : 'The camera could not start here. Use a photo of the barcode below.';
    drawMsg();
  }
}

const find = (q, lang) => busy('Searching…', async signal => {
  const isbn = toIsbn13(q), digits = cleanIsbn(q);
  if (isbn) { if (drafts.some(d => d.isbn === isbn)) { add.info = 'That ISBN is already in the list.'; return; } addDrafts([{ isbn }]); return; }
  if (/^[\d\sXx-]+$/.test(q) && digits.length >= 9) { add.error = 'That ISBN has a wrong digit. Check it against the back cover.'; return; }
  const [local, world] = await Promise.allSettled([maltaSearch(q), searchBooks(q, { lang })]);
  if (world.status === 'rejected' && !local.value?.length) throw new Error('Could not reach Open Library. Try again in a moment.');
  const list = [...(world.value || []), ...(local.value || [])];
  if (lang === 'mt') list.reverse();
  if (signal.aborted) return;
  drafts = drafts.filter(d => d._keep || !d._result);
  if (!list.length) { add.info = 'Nothing found. Try fewer words, or type the book in.'; drawDrafts(); return; }
  addDrafts(list.map(({ workTitle, subjects, ...b }) => ({ ...b, _result: true })), { keep: false, enrich: false });
  add.info = 'Tick the ones you own.';
});

async function commitDrafts() {
  cfg.lastShelf = $('#to-shelf').value.trim(); saveCfg();
  const status = $('#to-status')?.value || 'unread', chosen = drafts.filter(d => d._keep && d.title);
  const made = [], merged = new Map(), waiting = [];
  for (const d of chosen) {
    const { _keep, _state, _dup, _merge, _sure, _result, _group, _as, _corners, ...b } = d, mine = _merge && store.findDuplicate(books, d);
    if (mine) {
      if (!merged.has(mine)) merged.set(mine, structuredClone(mine));
      mergeInto(mine, b, status, cfg.lastShelf, _as); mine.updatedAt = new Date().toISOString();
      if (_state === 'wait') waiting.push(mine);
      continue;
    }
    if (_as === 'wish') b.status = 'wishlist';
    else if (!_group && b.status === 'unread') b.status = status;
    if (_as === 'away') b.owned = false;
    if (isOwned(b)) b.shelf ||= cfg.lastShelf;
    made.push({ ...b, addedAt: new Date().toISOString() });
  }
  const undoMerged = () => merged.forEach((old, b) => { for (const k of Object.keys(b)) delete b[k]; Object.assign(b, old); });
  try { await store.putBooks([...made, ...merged.keys()]); } catch { undoMerged(); toast('This phone could not save the books. Check free storage.'); return; }
  books.push(...made);
  tintSpines();
  // Everything new gets its genre, language and cover looked up, imports included.
  enrich([...new Set([...waiting, ...made.filter(b => lacking(b) || !b.year)])]);
  // Books still being looked up stay in the queue by id, so their details arrive later.
  drafts = drafts.filter(d => !chosen.includes(d) && !d._result);
  await saveDrafts();
  navigator.storage?.persist?.();
  const all = [...made, ...merged.keys()];
  add.info = ''; ui.status = !all.length || all.some(isOwned) ? 'all' : all.every(b => b.status === 'wishlist') ? 'wishlist' : 'away'; ui.tab = 'library'; ui.q = '';
  draw();
  if (!drafts.length) closeSheet(); else drawAdd();
  toast([made.length && `Added ${count(made.length, 'book')}`, merged.size && `Updated ${count(merged.size, 'book')}`].filter(Boolean).join('. '), 'Undo', async () => {
    undoMerged(); await store.putBooks([...merged.keys()]); await store.removeBooks(made.map(b => b.id));
    books = books.filter(b => !made.includes(b));
    draw();
  });
}

// ---------- one book ----------
let fresh = null; // a book being typed in, or a draft being corrected
const told = new Set(); // books whose description was already asked for
async function addDescription(b) {
  if (!b?.work || b.description || told.has(b.id)) return;
  told.add(b.id);
  const text = await describe(b.work).catch(() => '');
  if (text && !b.description && books.includes(b)) { await save(b, { description: text }); if (openId === b.id && !editing) drawBook(); }
}
function openBook(id) { stopAdd(); openId = id; editing = false; fresh = null; drawBook(); addDescription(books.find(b => b.id === id)); if (!sheet.open) sheet.showModal(); sheet.scrollTop = 0; }
function openNew() { stopAdd(); fresh = store.makeBook({ shelf: cfg.lastShelf, source: 'Typed in' }); openId = null; editing = true; drawEdit(fresh, 'New book'); if (!sheet.open) sheet.showModal(); sheet.scrollTop = 0; }

function drawBook() {
  const b = books.find(x => x.id === openId);
  if (!b) return closeSheet();
  if (sheet.open && typing(sheet)) return;
  const tags = tagsOf(b), more = $('#more-sort')?.open && $('#more-sort').dataset.id === b.id;
  const genres = [...new Set([...GENRE_NAMES, ...books.flatMap(x => x.genres || [])])].sort((x, y) => x.localeCompare(y));
  const facts = [['First published', b.firstYear && b.firstYear !== b.year ? b.firstYear : ''], ['This edition', [b.publisher, b.year].filter(Boolean).join(', ')], ['Pages', b.pages], ['Series', b.series],
    ['Readers\' rating', b.votes > 4 ? `${b.stars.toFixed(1)} of 5, from ${b.votes.toLocaleString('en-GB')} on Open Library` : ''], ['ISBN', b.isbn && b.isbn + (isbnRegion(b.isbn) ? ', ' + isbnRegion(b.isbn) : '')], ['Details from', b.source]].filter(x => x[1]);
  sheet.innerHTML = bar('') + `<div class="body"><div class="hero">${cover(b)}<div><h2>${esc(b.title)}</h2>${b.subtitle ? `<p class="soft">${esc(b.subtitle)}</p>` : ''}<p>${esc(authorsText(b))}</p><label class="link">Use my own cover photo<input type="file" id="cover-now" accept="image/*"></label></div></div>
    ${tags.length ? `<div class="tags">${tags.map(t => `<button data-act="tag" data-v="${esc(t)}" aria-label="Show my books tagged ${esc(t)}">${esc(t)}</button>`).join('')}</div>` : b._state === 'wait' ? '<p class="soft">Finding genre and language…</p>' : ''}
    <div class="two"><label>Fiction or not<select id="set-kind">${['', 'Fiction', 'Non-fiction'].map(k => `<option value="${k}" ${k === (b.kind || '') ? 'selected' : ''}>${k || 'Not set'}</option>`).join('')}</select></label>
    <label>Main genre<select id="set-genre">${['', ...genres].map(g => `<option ${g === (b.genres?.[0] || '') ? 'selected' : ''} value="${esc(g)}">${esc(g || 'Not set')}</option>`).join('')}<option value="+">Another genre…</option></select></label></div>
    ${isOwned(b) ? `<label>Shelf<input data-field="shelf" list="shelves" value="${esc(b.shelf)}" placeholder="Living room, top"></label><datalist id="shelves">${shelfNames().map(s => `<option value="${esc(s)}">`).join('')}</datalist>` : ''}
    <details class="extra" id="more-sort" data-id="${esc(b.id)}" ${more ? 'open' : ''}><summary>More sorting options</summary><div class="two">
      <label>Language<select data-field="language"><option value="">Not set</option>${[...new Set([...LANGS, b.language].filter(Boolean))].map(c => `<option value="${esc(c)}" ${c === b.language ? 'selected' : ''}>${esc(langName(c))}</option>`).join('')}</select></label>
      <label>Year<input data-field="year" type="number" inputmode="numeric" value="${b.year ?? ''}"></label>
      <label>Author<input data-field="authors" value="${esc(authorsText(b))}"></label>
      <label>Title<input data-field="title" value="${esc(b.title)}"></label>
      <label>Added on<input data-field="addedAt" type="date" value="${esc((b.addedAt || '').slice(0, 10))}"></label>
      <label>Rating<select data-field="rating">${[0, 1, 2, 3, 4, 5].map(n => `<option value="${n}" ${n === (b.rating || 0) ? 'selected' : ''}>${n ? `${n} of 5` : 'Not rated'}</option>`).join('')}</select></label></div></details>
    <div class="pills">${Object.entries(STATUS).map(([k, l]) => `<button data-act="set-status" data-v="${k}" aria-pressed="${b.status === k}">${l}</button>`).join('')}</div>
    <div class="stars" role="group" aria-label="Your rating">${[1, 2, 3, 4, 5].map(n => `<button data-act="rate" data-v="${n}" class="${n <= b.rating ? 'on' : ''}" aria-label="${n} of 5" aria-pressed="${n === b.rating}">★</button>`).join('')}</div>
    ${b.description ? `<p>${esc(b.description.replace(/<[^>]*>/g, ' ').slice(0, 700))}</p>` : ''}
    ${facts.length ? `<dl class="facts">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : ''}
    <div class="links">${bookLinks(b).map(([l, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${l}</a>`).join('')}</div>
    ${b.status === 'reading' ? `<label>Page you are on${b.pages ? ` of ${b.pages}` : ''}<input data-field="page" type="number" inputmode="numeric" min="0" value="${b.page ?? ''}"></label>${b.pages && b.page ? `<div class="meter"><i style="width:${Math.min(100, 100 * b.page / b.pages)}%"></i></div>` : ''}` : ''}
    ${b.status === 'read' ? `<label>Finished on<input data-field="finishedAt" type="date" value="${esc(b.finishedAt)}"></label>` : ''}
    ${b.owned === false && b.status !== 'wishlist' ? '<p class="note">You read this but do not own it.</p><button class="btn" data-act="own">I own this book</button>' : ''}
    <label>Notes<textarea data-field="notes">${esc(b.notes)}</textarea></label>
    ${isOwned(b) ? `<section class="form"><h3>Spine on the shelf</h3><div class="spine-row"><div style="--z:${sizeOf()}">${spine(b).replace('data-act="open"', 'disabled')}</div><div class="btns"><label class="btn">${b.spine ? 'New spine photo' : 'Use a spine photo'}<input type="file" id="spine-pic" accept="image/*"></label>${hasPhoto() ? '<button class="btn" data-act="spine-last">Cut from last photo</button>' : ''}${b.spine ? '<button class="btn" data-act="spine-none">Use drawn spine</button>' : ''}</div></div><small>One photo of a whole shelf can be used for each book on it.</small></section>` : ''}
    <div class="btns"><button class="btn go" data-act="like-this">Find similar books</button><button class="btn" data-act="edit">Edit details</button>${isOwned(b) ? '<button class="btn" data-act="own">I do not own this</button>' : ''}<button class="btn" data-act="delete">Remove</button></div>
    ${isOwned(b) ? `<details class="extra" ${b.loanTo ? 'open' : ''}><summary>Lend this book</summary><div class="two"><label>Lent to<input data-field="loanTo" value="${esc(b.loanTo)}" placeholder="Nobody"></label><label>Since<input data-field="loanDate" type="date" value="${esc(b.loanDate)}"></label></div></details>` : ''}</div>`;
}

async function openCrop(file) {
  const b = books.find(x => x.id === openId);
  editing = true;
  sheet.innerHTML = bar('Cut out the spine') + `<div class="body"><p>Tap the spine of ${esc(b.title)} to bring the frame there, then pull each yellow dot to a corner of the spine. It can lean or lie flat.</p><div id="crop"></div>
    <div class="btns"><button class="btn go" data-act="spine-save">Use this spine</button><button class="btn" data-act="spine-turn">Turn photo</button><button class="btn" data-act="spine-back">Cancel</button></div></div>`;
  sheet.scrollTop = 0;
  try { await startCrop($('#crop'), file); } catch { ACT['spine-back'](); toast('That photo could not be opened.'); }
}

function drawEdit(b, title) {
  const f = (k, label, extra = '') => `<label>${label}<input name="${k}" value="${esc(Array.isArray(b[k]) ? b[k].join(', ') : b[k] ?? '')}" ${extra}></label>`;
  sheet.innerHTML = bar(title) + `<form id="edit" class="body"><div class="hero">${cover(b)}<div class="btns"><label class="btn">Use my own photo<input type="file" id="cover-pic" accept="image/*"></label></div></div>
    ${b.isbn && !b.title ? `<p class="note">No free database has ISBN ${esc(b.isbn)}. Look it up, then type what you find:</p><div class="links">${bookLinks(b).map(([l, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${l}</a>`).join('')}</div>` : ''}${f('title', 'Title', 'required')}${f('subtitle', 'Subtitle')}${f('authors', 'Authors, separated by commas')}${f('isbn', 'ISBN', 'inputmode="numeric"')}
    <div class="two">${f('publisher', 'Publisher')}${f('year', 'Year', 'type="number" inputmode="numeric"')}${f('pages', 'Pages', 'type="number" inputmode="numeric"')}<label>Language<select name="language"><option value="">Not set</option>${LANGS.map(c => `<option value="${c}" ${c === b.language ? 'selected' : ''}>${langName(c)}</option>`).join('')}</select></label></div>
    ${f('genres', 'Genres, separated by commas')}<label>Fiction or not<select name="kind">${['', 'Fiction', 'Non-fiction'].map(k => `<option value="${k}" ${k === (b.kind || '') ? 'selected' : ''}>${k || 'Not set'}</option>`).join('')}</select></label>${f('topics', 'Topics, separated by commas')}${f('places', 'Places, separated by commas')}${f('series', 'Series')}${f('shelf', 'Shelf')}<p class="warn" id="edit-msg" role="alert"></p><button class="btn go wide">Save</button></form>`;
}

async function submitEdit(form) {
  const v = Object.fromEntries(new FormData(form)), split = s => s.split(',').map(x => x.trim()).filter(Boolean);
  const isbn = v.isbn.trim() ? toIsbn13(v.isbn) : '';
  if (isbn === null) { $('#edit-msg').textContent = 'That ISBN has a wrong digit. Check it, or leave it empty.'; return; }
  const patch = { ...v, title: v.title.trim(), isbn, authors: split(v.authors), genres: split(v.genres), topics: split(v.topics), places: split(v.places), year: Number(v.year) || null, pages: Number(v.pages) || null };
  if (!patch.title) { $('#edit-msg').textContent = 'Add a title first.'; return; }
  const b = fresh || books.find(x => x.id === openId);
  if (b._pic) { patch.cover = b._pic; delete b._pic; }
  if (drafts.includes(b)) {
    Object.assign(b, patch, { _keep: true, _sure: true, _state: 'ok', _dup: '' }); markDup(b);
    saveDrafts(); fresh = null; openAdd(add.mode === 'scan' ? '' : add.mode); return;
  }
  const isNew = !books.includes(b);
  await save(b, patch);
  fresh = null; draw(); openBook(b.id); tintSpines();
  if (isNew) { toast('Added to your library'); if (lacking(b) || !b.year) enrich([b]); }
}

function closeSheet() { stopAdd(); openId = null; editing = false; fresh = null; document.body.append(toastEl); if (sheet.open) sheet.close(); }
sheet.addEventListener('close', () => { stopAdd(); openId = null; editing = false; fresh = null; document.body.append(toastEl); draw(); });

// ---------- files ----------
async function giveFile(name, type, text) {
  const file = new File([text], name, { type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return true;
}

async function restore(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { /* handled below */ }
  if (data?.app !== 'home-library' || !Array.isArray(data.books)) return toast('That is not a backup from this app.');
  const have = new Map(books.map(b => [b.id, b]));
  // The newer copy of a book wins, so restoring an old backup never undoes later edits.
  const list = data.books.filter(b => b?.id && b.title).map(b => store.makeBook(b)).filter(b => (b.updatedAt || b.addedAt) > (have.get(b.id)?.updatedAt || have.get(b.id)?.addedAt || ''));
  await store.putBooks(list);
  books = await store.loadBooks();
  dismissed = [...new Set([...dismissed, ...(data.dismissed || [])])]; store.setKV('dismissed', dismissed);
  draw(); toast(`Restored ${count(list.length, 'book')}`);
}

async function importCSV(file) {
  const list = booksFromCSV(await file.text());
  if (!list.length) return toast('No books found in that file. It needs a Title column.');
  openAdd('');
  addDrafts(list, { enrich: false });
  add.info = `Read ${count(list.length, 'book')} from the file. Choose what to do with them below, and untick any you do not want.`; drawMsg();
  $('#add-msg').scrollIntoView({ block: 'start' });
}

// ---------- events ----------
const ACT = {
  tab: v => { if (sheet.open) closeSheet(); ui.tab = v; keyMsg = ''; askPurge = false; saveUI(); draw(); scrollTo(0, 0); },
  view: v => { ui.view = v; saveUI(); draw(); },
  status: v => { ui.status = v; saveUI(); const x = $('.chips').scrollLeft; draw(); $('.chips').scrollLeft = x; },
  open: (v, id) => openBook(id),
  close: closeSheet,
  add: () => openAdd(), mode: v => openAdd(v), 'add-back': () => openAdd(),
  'add-stop': () => { add.abort?.abort(); add.abort = null; add.busy = ''; drawMsg(); },
  'copy-prompt': async () => { try { await navigator.clipboard.writeText(claude.PASTE_PROMPT); toast('Copied. Now open the Claude app.'); } catch { toast('Copying was blocked on this phone.'); } },
  'paste-reply': async () => {
    let text = '';
    try { text = await navigator.clipboard.readText(); } catch { /* refused: the box below still works */ }
    if (!text.trim() || text === claude.PASTE_PROMPT) { $('.steps details').open = true; add.error = text ? "That is still the instructions. Copy Claude's reply first." : 'Nothing could be pasted. Paste the reply into the box instead.'; return drawMsg(); }
    $('#paste').value = text; ACT['paste-go']();
  },
  'paste-go': async () => {
    const list = booksFromText($('#paste').value);
    if (!list.length) { add.error = 'No books found in that text.'; return drawMsg(); }
    $('#paste').value = ''; add.error = ''; add.info = `Read ${count(list.length, 'book')}.`;
    if (add.mode === 'photo' && await havePhoto()) {
      let cut = 0;
      for (const b of list) { const got = b.sure !== false && cutCorners(b._corners); if (got) { Object.assign(b, got); cut++; } }
      if (cut) add.info += ` Cut out ${count(cut, 'spine')}. Check each picture shows the right book.`;
    }
    for (const b of list) delete b._corners;
    drawMsg(); addDrafts(list);
    $('#add-msg').scrollIntoView({ block: 'start' });
  },
  'draft-edit': (v, id) => { stopAdd(); fresh = drafts.find(d => d.id === id); editing = true; drawEdit(fresh, 'Correct this book'); sheet.scrollTop = 0; },
  'drafts-clear': () => { const old = drafts; drafts = []; saveDrafts(); drawDrafts(); toast('List cleared', 'Undo', () => { drafts = old; saveDrafts(); drawDrafts(); }); },
  'drafts-add': commitDrafts, retry,
  'set-status': v => {
    const b = books.find(x => x.id === openId), patch = { status: v };
    if (v === 'read' && !b.finishedAt) patch.finishedAt = today();
    save(b, patch); drawBook();
  },
  rate: v => { const b = books.find(x => x.id === openId); save(b, { rating: b.rating === Number(v) ? 0 : Number(v) }); drawBook(); },
  edit: () => { editing = true; drawEdit(books.find(b => b.id === openId), 'Edit details'); sheet.scrollTop = 0; },
  delete: async () => {
    const b = books.find(x => x.id === openId);
    await store.removeBook(b.id); books = books.filter(x => x !== b); closeSheet(); draw();
    toast(`Removed ${b.title}`, 'Undo', async () => { await save(b); draw(); });
  },
  'like-this': () => { ui.recSeed = openId; ui.tab = 'discover'; closeSheet(); draw(); scrollTo(0, 0); if (!recBusy) suggest(); },
  rec: suggest, 'rec-stop': () => { recAbort.abort(); recBusy = false; draw(); },
  'rec-want': async v => {
    const { workTitle, subjects, score, shared, why, because, link, ...b } = recs.splice(v, 1)[0];
    await save(store.makeBook({ ...b, status: 'wishlist', notes: why || '' })); store.setKV('recs', recs); draw(); toast('Added to your wishlist');
  },
  'rec-no': v => { dismissed.push(recKey(recs.splice(v, 1)[0])); store.setKV('dismissed', dismissed); store.setKV('recs', recs); draw(); },
  'no-spines': () => { for (const d of drafts) if (d.spine) { d.spine = ''; markDup(d); } saveDrafts(); drawDrafts(); },
  'spine-last': () => openCrop(),
  'spine-turn': () => { turnPhoto(); startCrop($('#crop')); },
  'spine-back': () => { editing = false; drawBook(); },
  'spine-save': async () => {
    const cut = cutSpine();
    if (!cut) return toast('The corners are crossed or too close together. Move them to the corners of the spine.');
    await save(books.find(x => x.id === openId), cut); editing = false; drawBook(); toast('Spine changed');
  },
  'spine-none': async () => { await save(books.find(x => x.id === openId), { spine: '' }); drawBook(); },
  update: async () => {
    if (!navigator.onLine) return toast('You are offline.');
    const reg = await navigator.serviceWorker?.getRegistration();
    if (!reg) return location.reload();
    try { await reg.update(); } catch { return toast('Could not check. Try again in a moment.'); }
    toast(reg.installing || reg.waiting ? 'Downloading the new version…' : `Version ${APP_VERSION} is the latest.`);
  },
  'purge-ask': () => { askPurge = !askPurge; draw(); },
  purge: async () => {
    const gone = books.filter(isImport), oldDrafts = drafts;
    try { await store.removeBooks(gone.map(b => b.id)); } catch { toast('This phone could not remove the books. Try again.'); return; }
    books = books.filter(b => !gone.includes(b)); drafts = drafts.filter(d => !isImport(d)); saveDrafts();
    askPurge = false; draw();
    toast(`Removed ${count(gone.length, 'imported book')}`, 'Undo', async () => { await store.putBooks(gone); books.push(...gone); drafts = oldDrafts; saveDrafts(); draw(); });
  },
  own: async () => { const b = books.find(x => x.id === openId); await save(b, { owned: b.owned === false }); drawBook(); },
  backup: async () => {
    const clean = books.map(({ _pic, _state, ...b }) => b);
    if (await giveFile(`library-backup-${today()}.json`, 'application/json', JSON.stringify({ app: 'home-library', version: 1, savedAt: new Date().toISOString(), books: clean, dismissed }))) { cfg.lastBackup = today(); saveCfg(); draw(); }
  },
  export: () => giveFile(`library-${today()}.csv`, 'text/csv', booksToCSV(books)),
  fill: () => { catMsg = ''; paused = false; misses = 0; enrich(incomplete()); draw(); },
  'cat-copy': async () => {
    const list = uncategorised().slice(0, ASK);
    cfg.asked = list.map(b => b.id); saveCfg(); catMsg = '';
    try { await navigator.clipboard.writeText(claude.categoryPrompt(list, GENRE_NAMES)); toast('Copied. Now open the Claude app.'); } catch { toast('Copying was blocked on this phone.'); }
  },
  'cat-paste': async () => {
    let text = '';
    try { text = await navigator.clipboard.readText(); } catch { /* refused: the box below still works */ }
    if (!text.trim() || text.startsWith('Search the web (Goodreads')) { catMsg = text ? "That is still the question. Copy Claude's reply first." : 'Nothing could be pasted. Open "Paste by hand instead".'; return draw(); }
    readCategories(text);
  },
  'cat-read': () => readCategories($('#cat-text').value),
  tag: v => { closeSheet(); Object.assign(ui, { tab: 'library', q: '#' + v }); if (!shown().length) ui.status = 'all'; draw(); scrollTo(0, 0); },
  'key-save': async () => {
    cfg.key = $('#key').value.trim(); cfg.model = $('#model').value; await saveCfg();
    if (!cfg.key) { keyMsg = 'No key saved.'; return draw(); }
    keyMsg = 'Testing…'; draw();
    try { await claude.testKey(cfg); keyMsg = 'The key works.'; } catch (e) { keyMsg = claude.explain(e); }
    if (ui.tab === 'settings') draw();
  },
  'key-forget': () => { cfg.key = ''; keyMsg = 'Key removed from this phone.'; saveCfg(); draw(); },
};

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  // iPhone keeps a field focused when a button is tapped; leaving it first saves what was typed.
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) document.activeElement.blur();
  ACT[el.dataset.act](el.dataset.v, el.dataset.id);
});
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'q') { ui.q = t.value; drawCase(); }
  else if (t.id === 'recWish') ui.recWish = t.value;
  else if (t.id === 'to-shelf') cfg.lastShelf = t.value;
});
document.addEventListener('change', async e => {
  const t = e.target, files = t.type === 'file' ? [...t.files] : null;
  if (t.dataset.import) importAs(t.dataset.import, t.value);
  else if (t.dataset.draft) { drafts.find(d => d.id === t.dataset.draft)._keep = t.checked; saveDrafts(); drawDrafts(); }
  else if (t.dataset.field) {
    const b = books.find(x => x.id === openId), k = t.dataset.field, v = t.value.trim();
    const patch = { [k]: k === 'page' || k === 'year' ? Number(v) || null : k === 'rating' ? Number(v) : k === 'authors' ? v.split(',').map(x => x.trim()).filter(Boolean) : v };
    // A book cannot be left without a title or a date, so clearing those puts the old value back.
    if ((k === 'title' || k === 'addedAt') && !v) return drawBook();
    if (k === 'addedAt') patch.addedAt = new Date(v + 'T12:00').toISOString();
    if (k === 'loanTo') patch.loanDate = patch.loanTo ? b.loanDate || today() : '';
    await save(b, patch);
    if (k === 'loanTo') { const d = $('[data-field=loanDate]'); if (d) d.value = b.loanDate; }
    if (['language', 'year', 'authors', 'title', 'rating'].includes(k)) { if (t.tagName === 'SELECT') t.blur(); drawBook(); }
  }
  else if (t.id === 'to-status') add.status = t.value;
  else if (t.id === 'group' || t.id === 'sort' || t.id === 'recLang' || t.id === 'recSeed') { ui[t.id] = t.value; saveUI(); if (ui.tab === 'library') drawCase(); }
  else if (t.id === 'spines') { cfg.spines = t.value; saveCfg(); }
  else if (t.id === 'set-kind' || t.id === 'set-genre') {
    const b = books.find(x => x.id === openId);
    if (t.value === '+') { ACT.edit(); $('[name=genres]').focus(); return; }
    if (t.id === 'set-kind') await save(b, { kind: t.value });
    else { const genres = [t.value, ...(b.genres || []).slice(1)].filter((g, i, l) => g && l.indexOf(g) === i); await save(b, { genres, kind: kindOf(genres.slice(0, 1)) || b.kind }); }
    t.blur(); drawBook();
  }
  else if (t.id === 'goal') { cfg.goal = Math.max(1, Number(t.value) || 12); saveCfg(); }
  else if (files?.length) {
    t.value = '';
    if (t.id === 'restore') restore(files[0]);
    else if (t.id === 'csv') importCSV(files[0]);
    else if (t.id === 'shelf-cam' || t.id === 'shelf-pics') readPhotos(files);
    else if (t.id === 'code-pic') busy('Reading the barcode…', async () => { const i = await isbnFromPhoto(files[0]); if (i) scanned(i); else add.error = 'No ISBN barcode in that photo. Get closer, or type the number under it.'; });
    else if (t.id === 'spines-pic') {
      try { const copy = await keepPhoto(files[0]); drawAdd(); await store.setKV('photo', copy).catch(() => {}); } catch { toast('That photo could not be opened.'); }
    }
    else if (t.id === 'spine-pic') openCrop(files[0]);
    else if (t.id === 'cover-now') {
      const b = books.find(x => x.id === openId);
      try { await save(b, { cover: await coverFromPhoto(files[0]) }); drawBook(); tintSpines(); toast('Cover changed'); } catch { toast('That photo could not be opened.'); }
    }
    else if (t.id === 'cover-pic') {
      const b = fresh || books.find(x => x.id === openId);
      try { b._pic = await coverFromPhoto(files[0]); $('.hero .cover').innerHTML = `<img src="${b._pic}" alt="">`; } catch { toast('That photo could not be opened.'); }
    }
  }
});
document.addEventListener('submit', e => {
  e.preventDefault();
  if (e.target.id === 'edit') submitEdit(e.target);
  if (e.target.id === 'find') { const q = $('#find-q').value.trim(); if (q) { $('#find-q').blur(); find(q, $('#find-lang').value); } }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (add.stop) { add.stop(); add.stop = null; } } else if (sheet.open && add.mode === 'scan' && $('#cam')) liveScan(); });

// ---------- start ----------
(async () => {
  try {
    const [b, u, c, d, r, x] = await Promise.all([store.loadBooks(), ...['ui', 'cfg', 'drafts', 'recs', 'dismissed'].map(store.getKV)]);
    books = b; Object.assign(ui, u); Object.assign(cfg, c); drafts = d || []; recs = r || []; dismissed = x || [];
  } catch { toast('This browser is blocking storage, so books cannot be saved. Turn off private browsing.'); }
  draw();
  enqueue(drafts.filter(d => d._state === 'wait')); resume(); tintSpines();
  if (cfg.version && cfg.version !== APP_VERSION) toast(`Updated to version ${APP_VERSION}`, "What's new", () => { ACT.tab('settings'); scrollTo(0, document.body.scrollHeight); });
  if (cfg.version !== APP_VERSION) { cfg.version = APP_VERSION; saveCfg(); }
  if ('serviceWorker' in navigator) {
    const running = navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').catch(() => {});
    // The new files are in place, but this page is still the old one until it reloads.
    if (running) navigator.serviceWorker.addEventListener('controllerchange', () => toast('A new version is ready', 'Restart', () => location.reload()));
  }
})();
