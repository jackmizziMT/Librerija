import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { maltaIsbn, maltaSearch, maltaMatch } from '../js/malta.js';
import { toIsbn13, isbnRegion } from '../js/isbn.js';
import { plainName, langCode, titleMatch, authorMatch, yearOf } from '../js/text.js';
import { booksFromCSV, booksToCSV, booksFromText } from '../js/csv.js';
import { findDuplicate, makeBook } from '../js/store.js';
import { genresFrom, kindOf } from '../js/sources.js';
import { inkFor, mainColour, bestLine, mapper } from '../js/spine.js';
import fs from 'node:fs';
import { APP_VERSION } from '../js/version.js';
import { tileBoxes } from '../js/camera.js';
import { planPack, readPack } from '../js/pack.js';

test('ISBN: checks digits, converts ISBN-10, ignores other barcodes', () => {
  assert.equal(toIsbn13('978-0-14-032872-1'), '9780140328721');
  assert.equal(toIsbn13('0140328726'), '9780140328721');
  assert.equal(toIsbn13('080442957X'), '9780804429573');
  assert.equal(toIsbn13('9780140328722'), null);
  assert.equal(toIsbn13('4006381333931'), null);
});
test('ISBN: names the region', () => {
  assert.equal(isbnRegion('9788804668237'), 'Italy');
  assert.equal(isbnRegion('9789995712345'), 'Malta');
  assert.equal(isbnRegion('9789993212345'), 'Malta');
  assert.equal(isbnRegion('9791012345678'), 'France');
});
test('text helpers', () => {
  assert.equal(plainName('Kafka, Franz [Verfasser]'), 'Franz Kafka');
  assert.equal(plainName('Camus, Albert (1913-1960). Auteur du texte'), 'Albert Camus');
  assert.equal(plainName('Zetterling, Niklas, 1963-'), 'Niklas Zetterling');
  assert.equal(langCode('ger'), 'de'); assert.equal(langCode('Italian'), 'it');
  assert.ok(titleMatch('Il nome della rosa', 'Il nome della rosa: romanzo') > 0.9);
  assert.ok(titleMatch('Emma', 'Middlemarch') < 0.1);
  assert.ok(authorMatch('Gabriel García Márquez', 'Garcia Marquez, Gabriel'));
  assert.equal(yearOf('March 1998'), 1998);
});
test('genres come from a fixed list', () => {
  assert.deepEqual(genresFrom(['Fiction', 'Italian language']), ['Fiction']);
  assert.equal(genresFrom(['Detective and mystery stories', 'Novela de misterio', 'Fiction'])[0], 'Mystery and crime');
  assert.deepEqual(genresFrom([]), []);
});
test('CSV: Goodreads export, quotes and line breaks', () => {
  const [b] = booksFromCSV('Title,Author,Additional Authors,ISBN,ISBN13,My Rating,Number of Pages,Date Read,Exclusive Shelf,My Review\r\n"Emma, a novel",Jane Austen,"A. Editor, B. Editor","=""0141439580""","=""9780141439587""",4,474,2024/03/05,read,"Line one\nsaid ""hi"""\r\n');
  assert.deepEqual([b.title, b.authors, b.isbn, b.rating, b.status, b.finishedAt], ['Emma, a novel', ['Jane Austen', 'A. Editor', 'B. Editor'], '9780141439587', 4, 'read', '2024-03-05']);
  assert.equal(b.notes, 'Line one\nsaid "hi"');
});
test('CSV: our export reads back', () => {
  const src = makeBook({ title: 'L\'Étranger; "poche"', authors: ['Albert Camus'], isbn: '9782070360024', status: 'reading', language: 'fr', shelf: 'Hall', genres: ['Novel', 'Classic'], loanTo: 'Ana' });
  const [b] = booksFromCSV(booksToCSV([src]));
  for (const k of ['title', 'authors', 'isbn', 'status', 'language', 'shelf', 'genres', 'loanTo']) assert.deepEqual(b[k], src[k], k);
});
test('CSV: tells owned, read and wanted books apart', () => {
  const l = booksFromCSV('Title,Exclusive Shelf,Owned Copies\nA,read,0\nB,to-read,0\nC,read,1\nD,gave-up,0\n');
  assert.deepEqual(l.map(b => [b._group, b._as]), [['had', 'away'], ['want', 'wish'], ['', ''], ['had', 'away']]);
  assert.equal(booksFromCSV('Title,Author\nE,Someone\n')[0]._group, '');
  const out = booksFromCSV(booksToCSV([makeBook({ title: 'Mine' }), makeBook({ title: 'Borrowed', status: 'read', owned: false })]));
  assert.deepEqual(out.map(b => b._as), ['', 'away']);
});
test('CSV: series leaves the title, own Goodreads shelves become tags', () => {
  const [b] = booksFromCSV('Title,Author,Bookshelves,Original Publication Year\n"Dune (Dune, #1)",Frank Herbert,"to-read, sci-fi",1965\n');
  assert.deepEqual([b.title, b.series, b.tags, b.firstYear], ['Dune', 'Dune, #1', ['sci fi'], 1965]);
  assert.equal(booksFromCSV('Title\n1Q84 (Books 1 and 2)\n')[0].title, '1Q84 (Books 1 and 2)');
});
test('fiction or non-fiction', () => {
  assert.equal(kindOf(genresFrom(['Fiction, historical, general', 'Sicily'])), 'Fiction');
  assert.equal(kindOf(genresFrom(['Nonfiction', 'Economics', 'Finance'])), 'Non-fiction');
  assert.equal(kindOf(['Children']), ''); assert.equal(kindOf([]), '');
});
test('duplicates: a missing subtitle is the same book, another subtitle is not', () => {
  const have = [makeBook({ title: 'Sapiens: A Brief History', authors: ['Yuval Noah Harari'] })];
  assert.ok(findDuplicate(have, { id: 'x', title: 'Sapiens', authors: ['Harari'] }));
  assert.ok(!findDuplicate(have, { id: 'x', title: 'Sapiens: A Graphic History', authors: ['Harari'] }));
});
test('pasted lists: JSON inside a reply, and plain lines', () => {
  const [a] = booksFromText('Here you go:\n```json\n{"books":[{"title":"Emma","author":"Jane Austen","language":"en","confidence":"low"}]}\n```');
  assert.equal(a.title, 'Emma'); assert.equal(a.sure, false);
  const l = booksFromText('1. Il Gattopardo - Tomasi di Lampedusa\n1984 by George Orwell\n9780140328721');
  assert.deepEqual(l.map(x => x.title), ['Il Gattopardo', '1984', '']); assert.equal(l[2].isbn, '9780140328721');
});
test('duplicates', () => {
  const have = [makeBook({ title: 'Emma', authors: ['Jane Austen'] })];
  assert.ok(findDuplicate(have, { id: 'x', title: 'EMMA', authors: ['Austen'] }));
  assert.ok(!findDuplicate(have, { id: 'x', title: 'Emma', authors: ['Kate Beaton'] }));
});
test('photo tiles cover the whole picture', () => {
  for (const [w, h] of [[3600, 2700], [2700, 3600], [1200, 900], [3600, 1000]]) {
    const t = tileBoxes(w, h);
    assert.ok(Math.max(...t.map(b => b[0] + b[2])) >= w - 2 && Math.max(...t.map(b => b[1] + b[3])) >= h - 2 && t.length <= 9);
  }
});

test('Maltese books: ISBN, search and title match', async () => {
  const file = await readFile(new URL('../data/malta.tsv', import.meta.url), 'utf8');
  globalThis.fetch = async () => new Response(file);
  const b = await maltaIsbn('9789995763886');
  assert.deepEqual([b.title, b.authors, b.publisher, b.year], ['Jarmuk', ['Stephen Lughermo'], 'Horizons Communications', 2017]);
  assert.equal((await maltaSearch('ilsien pajjizi grech')).length > 0, true);
  const m = await maltaMatch({ title: 'Jarmuk', authors: ['Stephen Lughermo'] });
  assert.equal(m.title, 'Jarmuk'); assert.equal(m.isbn, undefined);
  assert.equal(await maltaMatch({ title: 'Jarmuk', authors: ['Jane Austen'] }), null);
});
test('spine colour: vivid beats paper, lettering stays readable', () => {
  const px = (n, c) => Array.from({ length: n }, () => [...c, 255]).flat();
  assert.equal(mainColour([...px(50, [250, 250, 250]), ...px(40, [200, 20, 30])]), '#c8141e');
  assert.equal(mainColour(px(9, [255, 255, 255])), '#ffffff');
  assert.equal(inkFor('#c8141e'), '#fff'); assert.equal(inkFor('#ffd23f'), '#1b0f20');
});
test('a slanted edge is followed, a far one is not', () => {
  const e = Array.from({ length: 20 }, (_, y) => Array.from({ length: 60 }, (_, x) => (x === Math.round(20 + 4 * (y + 0.5) / 20) ? 70 : x === 45 ? 200 : 1)));
  assert.deepEqual(bestLine(e, 22, 6), [20, 24]);
});
test('corners map to corners', () => {
  const q = [[10, 5], [90, 12], [95, 200], [4, 190]], at = mapper(q);
  [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([u, v], i) => at(u, v).forEach((n, k) => assert.ok(Math.abs(n - q[i][k]) < 1e-6)));
});
test('release: the offline copy has the same version and every file', () => {
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(sw.includes(`'library-${APP_VERSION}'`));
  for (const f of fs.readdirSync(new URL('../js', import.meta.url))) assert.ok(sw.includes(`js/${f}`), f);
});
test('bookcase pack: places books without touching what the owner entered', () => {
  const text = (...b) => JSON.stringify({ app: 'home-library-pack', cases: [{ id: 'lr1', room: 'Living room', name: 'By the window', shelves: 5 }], books: b });
  const at = (ref, title, n, x) => ({ ref, title, authors: title ? ['Morgan Housel'] : [], place: { case: 'lr1', shelf: 2, at: n }, spine: 'data:image/jpeg;base64,AA', spineShape: 0.1, ...x });
  const mine = makeBook({ title: 'The Psychology of Money', authors: ['Morgan Housel'], rating: 5, notes: 'Gift', status: 'read', owned: false });
  const other = makeBook({ title: 'Emma', authors: ['Jane Austen'] });
  const pack = readPack(text(at('a', 'The Psychology of Money', 1), at('b', 'The Psychology of Money', 2), at('c', '', 3), at('d', 'Lost', 4, { place: { case: 'nowhere', shelf: 1, at: 1 } })));
  const one = planPack([mine, other], pack);
  assert.equal(one.updated.length, 1); assert.equal(one.added.length, 2); // a second copy and an unnamed spine
  const u = one.updated[0];
  assert.deepEqual([u.id, u.rating, u.notes, u.status, u.owned, u.place.at], [mine.id, 5, 'Gift', 'read', true, 1]);
  assert.equal(mine.place, undefined); // planning changes nothing
  // The same pack again, corrected: books move and get names, none are added.
  const now = [u, other, ...one.added];
  const two = planPack(now, readPack(text(at('a', 'The Psychology of Money', 2), at('b', 'The Psychology of Money', 1), at('c', 'Same as Ever', 3))));
  assert.equal(two.added.length, 0); assert.deepEqual(two.updated.map(b => b.place.at), [2, 1, 3]); assert.equal(two.updated[2].title, 'Same as Ever');
  assert.equal(readPack('{"app":"home-library"}'), null);
});
