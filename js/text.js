// Small text helpers shared by the whole app.

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const mainTitle = s => norm(String(s || '').split(/\s*[:(/]\s*/)[0]) || norm(s);

/** Word overlap between two titles, 0 to 1. */
export function titleMatch(a, b) {
  const x = new Set(mainTitle(a).split(' ')), y = new Set(mainTitle(b).split(' '));
  const both = [...x].filter(w => y.has(w)).length;
  return both ? (2 * both) / (x.size + y.size) : 0;
}

export function authorMatch(a, b) {
  const x = norm(a).split(' ').filter(w => w.length > 2), y = new Set(norm(b).split(' '));
  return x.some(w => y.has(w));
}

export const authorsText = b => (b.authors || []).join(', ');

/** "Eco, Umberto" becomes "Umberto Eco"; roles and dates are dropped. */
export function plainName(s) {
  s = String(s || '').replace(/\[.*?\]|\(.*?\)/g, '').replace(/\.\s*(Auteur|Traducteur|Préfacier|Éditeur).*$/i, '').trim();
  s = s.replace(/,?\s*\d{4}\s*-\s*(\d{4})?$/, '');
  const m = s.match(/^([^,]+),\s*([^,]+)$/);
  return (m ? `${m[2]} ${m[1]}` : s).replace(/\s+/g, ' ').trim();
}

export function sortName(b) {
  const parts = String(b.authors?.[0] || '~').trim().split(/\s+/);
  return norm(parts[parts.length - 1] + ' ' + parts.slice(0, -1).join(' ')) || '~';
}

const LANG3 = { eng: 'en', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', ita: 'it', spa: 'es', por: 'pt', dut: 'nl', nld: 'nl',
  mlt: 'mt', swe: 'sv', nor: 'no', nob: 'no', dan: 'da', fin: 'fi', pol: 'pl', cze: 'cs', ces: 'cs', slo: 'sk', slk: 'sk',
  slv: 'sl', hrv: 'hr', srp: 'sr', hun: 'hu', rum: 'ro', ron: 'ro', bul: 'bg', gre: 'el', ell: 'el', est: 'et', lav: 'lv',
  lit: 'lt', gle: 'ga', ice: 'is', isl: 'is', cat: 'ca', rus: 'ru', ukr: 'uk', tur: 'tr', lat: 'la', ara: 'ar', jpn: 'ja', chi: 'zh' };
export const LANGS = ['en', 'mt', 'it', 'fr', 'de', 'es', 'pt', 'nl', 'sv', 'da', 'no', 'fi', 'pl', 'cs', 'sk', 'sl', 'hr', 'hu', 'ro',
  'bg', 'el', 'et', 'lv', 'lt', 'ga', 'is', 'ca', 'ru', 'uk', 'tr', 'la', 'ar', 'ja', 'zh'];
const names = new Intl.DisplayNames(['en'], { type: 'language' });

export function langCode(s) {
  s = String(s || '').toLowerCase().trim();
  if (LANG3[s]) return LANG3[s];
  if (/^[a-z]{2}(-|$)/.test(s)) return s.slice(0, 2);
  return LANGS.find(c => names.of(c).toLowerCase() === s) || '';
}
export const langName = c => { try { return c ? names.of(c) : ''; } catch { return c; } };

export const yearOf = s => Number((String(s || '').match(/\b(1[4-9]\d\d|20\d\d)\b/) || [])[0]) || null;

export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function niceDate(s) {
  const [y, m, d] = String(s).split('-').map(Number);
  return y ? new Date(y, (m || 1) - 1, d || 1).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
}

/** The language an ISBN prefix points to, for countries where nearly every book is in one language. */
export const isbnLanguage = isbn => ([[/^(978[01]|9798)/, 'en'], [/^(9782|97910)/, 'fr'], [/^9783/, 'de'], [/^(97888|97912)/, 'it'], [/^97884/, 'es'],
  [/^97887/, 'da'], [/^97891/, 'sv'], [/^97882/, 'no'], [/^978(83)/, 'pl'], [/^978(90|94)/, 'nl'], [/^978(972|989)/, 'pt'], [/^978(960|618)/, 'el']]
  .find(([re]) => re.test(isbn || '')) || [])[1] || '';
/** A title that plainly is not English, whatever a database says about its edition. */
export const notEnglish = t => /^(l['’]|le |la |les |il |lo |gli |i |der |die |das |el |los |las |un |une |uno |una )|[àâçèêëìîïòôùûäöüßñħġżċ]|\b(della|delle|degli|dell['’]|du|des|und|och|y)\b/i.test(t || '');
