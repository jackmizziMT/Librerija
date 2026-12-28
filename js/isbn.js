// ISBN validation, conversion and "which country's catalogue knows this book" hints.

export const cleanIsbn = s => String(s || '').toUpperCase().replace(/[^0-9X]/g, '');

export function isValid13(s) {
  if (!/^97[89]\d{10}$/.test(s)) return false;
  const sum = [...s].reduce((t, d, i) => t + Number(d) * (i % 2 ? 3 : 1), 0);
  return sum % 10 === 0;
}

export function isValid10(s) {
  if (!/^\d{9}[\dX]$/.test(s)) return false;
  const sum = [...s].reduce((t, d, i) => t + (d === 'X' ? 10 : Number(d)) * (10 - i), 0);
  return sum % 11 === 0;
}

function to13(s10) {
  const base = '978' + s10.slice(0, 9);
  const sum = [...base].reduce((t, d, i) => t + Number(d) * (i % 2 ? 3 : 1), 0);
  return base + ((10 - (sum % 10)) % 10);
}

/** Any ISBN spelling to a checked ISBN-13, or null. */
export function toIsbn13(raw) {
  const s = cleanIsbn(raw);
  if (isValid13(s)) return s;
  if (isValid10(s)) return to13(s);
  return null;
}

// Registration groups: longest prefix wins.
const GROUPS = {
  9780: 'English-language', 9781: 'English-language', 9782: 'French-language', 9783: 'German-language',
  97880: 'Czechia / Slovakia', 97882: 'Norway', 97883: 'Poland', 97884: 'Spain', 97886: 'Serbia and region',
  97887: 'Denmark', 97888: 'Italy', 97890: 'Netherlands / Belgium', 97894: 'Netherlands / Belgium', 97891: 'Sweden',
  97892: 'International / EU bodies', 978951: 'Finland', 978952: 'Finland', 978953: 'Croatia', 978954: 'Bulgaria',
  978619: 'Bulgaria', 978960: 'Greece', 978618: 'Greece', 978961: 'Slovenia', 978963: 'Hungary', 978615: 'Hungary',
  978972: 'Portugal', 978989: 'Portugal', 978973: 'Romania', 978606: 'Romania', 978609: 'Lithuania',
  978605: 'Türkiye', 978975: 'Türkiye', 978617: 'Ukraine', 978966: 'Ukraine',
  9789949: 'Estonia', 9789985: 'Estonia', 9789934: 'Latvia', 9789984: 'Latvia', 9789955: 'Lithuania',
  9789986: 'Lithuania', 9789935: 'Iceland', 9789979: 'Iceland', 9789963: 'Cyprus', 9789918: 'Malta',
  97899909: 'Malta', 97899932: 'Malta', 97899957: 'Malta',
  97910: 'France', 97912: 'Italy', 97913: 'Spain', 9798: 'United States',
};

export function isbnRegion(isbn13) {
  for (let n = 8; n >= 4; n--) {
    const hit = GROUPS[String(isbn13).slice(0, n)];
    if (hit) return hit;
  }
  return '';
}
