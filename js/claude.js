// Optional Claude features. The key is the owner's own and is sent only to api.anthropic.com.
import { toIsbn13 } from './isbn.js';
import { langCode } from './text.js';

export const MODELS = [['claude-opus-5-6', 'Opus 5.6, most accurate'], ['claude-sonnet-5-6', 'Sonnet 5.6, about half the price']];

let sdk;
async function client(key) {
  sdk ||= (await import('../vendor/anthropic.js')).default;
  return new sdk({ apiKey: key, dangerouslyAllowBrowser: true });
}

/** Turns an API failure into something the owner can act on. */
export function explain(e) {
  if (!navigator.onLine) return 'You are offline. Try again when you have a connection.';
  if (sdk && e instanceof sdk.AuthenticationError) return 'Claude did not accept the key. Check it in Settings.';
  if (sdk && e instanceof sdk.PermissionDeniedError) return 'This key is not allowed to use the chosen model.';
  if (sdk && e instanceof sdk.RateLimitError) return 'Claude is limiting requests on this key. Wait a minute and try again.';
  if (sdk && e instanceof sdk.BadRequestError && /credit/i.test(e.message)) return 'The Claude account for this key is out of credit.';
  if (sdk && e instanceof sdk.APIConnectionError) return 'The connection dropped. Keep the app open while it works, then try again.';
  if (sdk && e instanceof sdk.APIError) return `Claude returned an error (${e.status || 'no status'}). Try again in a moment.`;
  return e.message || 'Something went wrong.';
}

export async function testKey({ key, model }) {
  await (await client(key)).models.retrieve(model);
}

async function ask({ key, model }, content, { schema, search, effort = 'medium', signal } = {}) {
  const c = await client(key), messages = [{ role: 'user', content }];
  const params = {
    model, max_tokens: 32000, messages, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
    output_config: { effort, ...(schema && { format: { type: 'json_schema', schema } }) },
    ...(search && { tools: [{ type: 'web_search_20260318', name: 'web_search', max_uses: search }] }),
  };
  let r;
  for (let i = 0; i < 4; i++) {
    r = await c.beta.messages.stream(params, { signal }).finalMessage();
    if (r.stop_reason !== 'pause_turn') break;
    messages.push({ role: 'assistant', content: r.content });
    if (r.container) params.container = r.container.id;
  }
  if (r.stop_reason === 'refusal') throw new Error('Claude declined this request.');
  if (r.stop_reason !== 'end_turn') throw new Error('The answer was cut short. Try with fewer books in one photo.');
  return r.content.filter(b => b.type === 'text').map(b => b.text).join('');
}

const SHELF_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['books', 'unreadable'],
  properties: {
    books: {
      type: 'array', items: {
        type: 'object', additionalProperties: false, required: ['title', 'author', 'language', 'publisher', 'confidence'],
        properties: {
          title: { type: 'string' }, author: { type: 'string' }, language: { type: 'string', description: 'ISO 639-1 code' },
          publisher: { type: 'string' }, confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
        },
      },
    },
    unreadable: { type: 'integer', description: 'Number of book spines you could see but not read' },
  },
};

const SHELF_RULES = `Read the spine of every book, left to right, top shelf first.
The owner is in Europe: expect editions in English, Italian, French, German, Maltese, Spanish and other languages, and spines printed bottom to top. Keep each title in the language printed on the spine; do not translate it.
Use the full author name when you recognise the book, even if the spine shows only a surname. Leave author empty if you cannot tell. Mark confidence low when you are guessing any part. Never invent a book for a spine you cannot read. List real duplicate copies twice.`;

export async function readShelf(cfg, tiles, signal) {
  const images = tiles.map(data => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } }));
  const overlap = tiles.length > 1 ? `\nThese ${tiles.length} images are overlapping sections of the same shelf photo, in order. List a book that appears in two sections once.` : '';
  const out = JSON.parse(await ask(cfg, [...images, { type: 'text', text: 'This is a photo of a home bookshelf.' + overlap + '\n' + SHELF_RULES }], { schema: SHELF_SCHEMA, signal }));
  return {
    unreadable: out.unreadable,
    books: out.books.filter(b => b.title.trim()).map(b => ({
      title: b.title.trim(), authors: b.author.trim() ? [b.author.trim()] : [], publisher: b.publisher, language: langCode(b.language),
      sure: b.confidence !== 'low', source: 'Shelf photo',
    })),
  };
}

/** For people without a key: paste this into the Claude app with the photo, then paste the reply back. */
export const PASTE_PROMPT = `The attached photo shows my bookshelf. ${SHELF_RULES}
Books lying in a stack count too; list them from top to bottom.
For each book also give corners: the four corners of its spine as they appear in the photo, clockwise from the top left one, each as [x, y] in thousandths of the photo's width and height, measured from the photo's top left. Follow the real corners when a book leans or lies at an angle, and leave out the front cover and the pages.
Reply with only JSON in this shape: {"books":[{"title":"","author":"","language":"en","confidence":"high","corners":[[120,40],[185,42],[188,960],[123,958]]}]}`;

/** Asks the free Claude app to look up categories the book databases do not have. */
export const categoryPrompt = (books, genres) => `Search the web (Goodreads, StoryGraph, publishers, national libraries) and categorise these ${books.length} books of mine.
${books.map((b, i) => `${i + 1}. ${b.title}${b.authors?.length ? ' | ' + b.authors.join(', ') : ''}${b.isbn ? ' | ISBN ' + b.isbn : ''}`).join('\n')}
For each: genres, one to three from this list only: ${genres.join(', ')}. kind, "Fiction" or "Non-fiction". language, the ISO 639-1 code of the edition as titled above. topics, up to four short themes. places, where it is set or what country it is about. firstYear, when it was first published. description, one plain sentence in your own words. Leave out anything you cannot find; do not guess.
Reply with only JSON in this shape, keeping my numbers: {"books":[{"n":1,"title":"","genres":["Historical fiction"],"kind":"Fiction","language":"it","topics":["Sicilian nobility"],"places":["Sicily"],"firstYear":1958,"description":""}]}`;

export const lastJSON = text => {
  const a = text.indexOf('{'), z = text.lastIndexOf('}');
  if (a < 0 || z < a) throw new Error('Claude did not send a list back. Try again.');
  return JSON.parse(text.slice(a, z + 1));
};

export async function findIsbn(cfg, isbn, signal) {
  const text = await ask(cfg, `Search the web for the book with ISBN ${isbn}. Free databases do not have it, so try national library catalogues, publishers and booksellers in the country the ISBN belongs to.
Reply with only JSON: {"found":true,"title":"","author":"","publisher":"","year":2001,"pages":300,"language":"it","genres":["Novel"],"source":"https://page-that-shows-this-isbn"}
Set found to false unless a page shows this exact ISBN. Use null for anything you did not find.`, { search: 5, effort: 'low', signal });
  const v = lastJSON(text);
  if (!v.found || !v.title) return null;
  return {
    title: String(v.title), authors: v.author ? [String(v.author)] : [], publisher: v.publisher || '', year: Number(v.year) || null,
    pages: Number(v.pages) || null, language: langCode(v.language), genres: (v.genres || []).map(String).slice(0, 4),
    source: /^https:\/\/([^/]+)/.exec(v.source || '')?.[1] || 'Web search',
  };
}

export async function recommend(cfg, { seeds, owned, wish, lang }, signal) {
  const row = b => `${b.title} | ${(b.authors || []).join(', ')}${b.rating ? ` | ${b.rating}/5` : ''}`;
  const text = await ask(cfg, `Recommend 8 books to someone in Europe.
Base it on these books of theirs:\n${seeds.map(row).join('\n')}
${wish ? `They asked for: ${wish}\n` : ''}${lang ? `Only books available in ${lang}.\n` : ''}Search the web for what readers of these books also like, on sites such as Goodreads, StoryGraph and LibraryThing. Include European authors, not only US bestsellers, and prefer editions sold in Europe.
Do not suggest anything they already have or have turned down:\n${owned.join('; ')}
Reply with only JSON: {"books":[{"title":"","author":"","year":2001,"because":"title of theirs it resembles","why":"one plain sentence, under 25 words","source":"https://page you used"}]}`, { search: 6, signal });
  return lastJSON(text).books.filter(b => b?.title).map(b => ({
    title: String(b.title), authors: b.author ? [String(b.author)] : [], year: Number(b.year) || null, why: String(b.why || ''),
    because: String(b.because || ''), link: /^https:\/\//.test(b.source || '') ? b.source : '', isbn: toIsbn13(b.isbn) || '', source: 'Claude',
  }));
}
