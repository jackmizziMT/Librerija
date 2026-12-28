// Spine colours taken from covers, and cutting a real spine out of a photo.
import { loadPhoto } from './camera.js';

/** The colour a cover is remembered by: the most common one, with vivid colours counting for more than paper white. */
export function mainColour(px) {
  const bins = new Map();
  for (let i = 0; i < px.length; i += 4) {
    const [r, g, b] = [px[i], px[i + 1], px[i + 2]], max = Math.max(r, g, b), vivid = max ? (max - Math.min(r, g, b)) / max : 0;
    const k = (r >> 5) << 6 | (g >> 5) << 3 | b >> 5, bin = bins.get(k) || [0, 0, 0, 0, 0];
    bin[0] += (0.35 + vivid) * (max < 40 ? 0.5 : 1); bin[1] += r; bin[2] += g; bin[3] += b; bin[4]++;
    bins.set(k, bin);
  }
  const top = [...bins.values()].sort((a, b) => b[0] - a[0])[0];
  return top ? '#' + top.slice(1, 4).map(v => Math.round(v / top[4]).toString(16).padStart(2, '0')).join('') : '';
}

/** White or near-black lettering, whichever reads better on the colour. */
export function inkFor(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (light + 0.05) >= (light + 0.05) / 0.058 ? '#fff' : '#1b0f20';
}

/** Reads a cover's colour. Only covers from Open Library and the owner's own photos may be read by an app. */
export const canRead = cover => /^(data:image\/|https:\/\/covers\.openlibrary\.org\/)/.test(cover || '');
export async function colourOf(cover) {
  const img = new Image();
  if (!cover.startsWith('data:')) {
    const r = await fetch(cover, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    img.src = URL.createObjectURL(await r.blob());
  } else img.src = cover;
  await img.decode();
  URL.revokeObjectURL(img.src);
  if (img.naturalWidth < 5) return ''; // the databases answer "no cover" with a single dot
  const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
  c.width = 32; c.height = 48;
  g.drawImage(img, 0, 0, 32, 48);
  return mainColour(g.getImageData(0, 0, 32, 48).data);
}

let last = null; // the latest photo, so one picture of a shelf serves many books
export const hasPhoto = () => !!last;
export async function keepPhoto(file) {
  last = { src: await loadPhoto(file, 3600), box: null };
  // A copy is saved because the phone may close the app while the owner is in Claude.
  return new Promise(ok => last.src.toBlob(ok, 'image/jpeg', 0.85));
}
export const photoThumb = () => { const c = document.createElement('canvas'), { src } = last; c.height = 160; c.width = Math.round(160 * src.width / src.height); c.getContext('2d').drawImage(src, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.7); };

/** Moves a guessed edge to the strongest vertical line near it, which is where one book ends and the next begins. */
export function snap(edges, at, reach) {
  let best = at, top = 0;
  for (let i = Math.max(1, Math.round(at - reach)); i <= Math.min(edges.length - 1, Math.round(at + reach)); i++) {
    const v = edges[i] * (1 - 0.5 * Math.abs(i - at) / (reach + 1));
    if (v > top) { top = v; best = i; }
  }
  return best;
}

/** Cuts the spine Claude pointed at: box is [left, top, right, bottom] in thousandths of the photo. */
export function cutBox(box) {
  if (!last || !Array.isArray(box) || box.length !== 4 || !box.every(v => v >= 0 && v <= 1000)) return null;
  const { src } = last;
  let [x0, y0, x1, y1] = box.map((v, i) => v / 1000 * (i % 2 ? src.height : src.width));
  if (x1 - x0 < 24 || y1 - y0 < 24) return null;
  const lying = x1 - x0 > y1 - y0;
  if (!lying) {
    // Compare neighbouring columns through the middle of the spine, at a size where print does not count as an edge.
    const pad = (x1 - x0) * 0.3, from = Math.max(0, x0 - pad), to = Math.min(src.width, x1 + pad), W = 200, H = 40;
    const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
    c.width = W; c.height = H; g.imageSmoothingQuality = 'high';
    g.drawImage(src, from, y0 + (y1 - y0) * 0.1, to - from, (y1 - y0) * 0.8, 0, 0, W, H);
    const px = g.getImageData(0, 0, W, H).data, edges = new Array(W).fill(0), k = (to - from) / W;
    for (let x = 1; x < W; x++) for (let y = 0; y < H; y++) { const i = (y * W + x) * 4; edges[x] += Math.min(60, Math.abs(px[i] - px[i - 4]) + Math.abs(px[i + 1] - px[i - 3]) + Math.abs(px[i + 2] - px[i - 2])); }
    const reach = (x1 - x0) * 0.2 / k, l = snap(edges, (x0 - from) / k, reach), t = snap(edges, (x1 - from) / k, reach);
    x0 = from + l * k; x1 = from + t * k;
  }
  const w = x1 - x0, h = y1 - y0, long = Math.min(480, Math.round(Math.max(w, h))), short = Math.max(1, Math.round(long * Math.min(w, h) / Math.max(w, h)));
  const c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = short; c.height = long;
  if (lying) { g.translate(short, 0); g.rotate(Math.PI / 2); g.drawImage(src, x0, y0, w, h, 0, 0, long, short); }
  else g.drawImage(src, x0, y0, w, h, 0, 0, short, long);
  return { spine: c.toDataURL('image/jpeg', 0.84), spineShape: short / long };
}

/** Shows the photo with a frame to drag over one spine. Without a file, the last photo is used again. */
export async function startCrop(box, file) {
  if (file) last = { src: await loadPhoto(file, 3600), box: null };
  const st = last;
  let zoom = 1;
  box.innerHTML = `<div class="crop"><div class="crop-in"><div class="frame" tabindex="0" role="group" aria-label="Frame around the spine. Arrow keys move it.">${['nw', 'ne', 'sw', 'se'].map(k => `<i data-h="${k}"></i>`).join('')}</div></div></div>
    <label>Zoom<input type="range" min="1" max="8" step="0.1" value="1"></label>`;
  const view = box.querySelector('.crop'), inner = box.querySelector('.crop-in'), frame = box.querySelector('.frame'), slider = box.querySelector('input');
  const { src } = st, limit = (v, a, z) => Math.min(z, Math.max(a, v));
  st.box ||= { x: 0.35, y: 0.05, w: 0.3, h: 0.9 };
  inner.prepend(src);
  const place = () => { const b = st.box; Object.assign(frame.style, { left: b.x * 100 + '%', top: b.y * 100 + '%', width: b.w * 100 + '%', height: b.h * 100 + '%' }); };
  const size = () => {
    const pad = 38, fit = Math.min(view.clientWidth - pad * 2, (view.clientHeight - pad * 2) * src.width / src.height);
    inner.style.width = fit * zoom + 'px';
    view.scrollLeft = (st.box.x + st.box.w / 2) * inner.offsetWidth + pad - view.clientWidth / 2;
    view.scrollTop = (st.box.y + st.box.h / 2) * inner.offsetHeight + pad - view.clientHeight / 2;
  };
  slider.oninput = () => { zoom = Number(slider.value); size(); };
  // Tapping the photo brings the frame there.
  src.onclick = e => {
    const r = inner.getBoundingClientRect(), b = st.box;
    b.x = limit((e.clientX - r.left) / r.width - b.w / 2, 0, 1 - b.w); b.y = limit((e.clientY - r.top) / r.height - b.h / 2, 0, 1 - b.h); place();
  };
  frame.onpointerdown = e => {
    e.preventDefault(); frame.setPointerCapture(e.pointerId);
    const h = e.target.dataset.h || '', b = { ...st.box }, r = inner.getBoundingClientRect(), min = 0.006;
    frame.onpointermove = m => {
      const dx = (m.clientX - e.clientX) / r.width, dy = (m.clientY - e.clientY) / r.height, n = { ...b };
      if (!h) { n.x = limit(b.x + dx, 0, 1 - b.w); n.y = limit(b.y + dy, 0, 1 - b.h); }
      if (h.includes('w')) { n.x = limit(b.x + dx, 0, b.x + b.w - min); n.w = b.x + b.w - n.x; }
      if (h.includes('e')) n.w = limit(b.w + dx, min, 1 - b.x);
      if (h.includes('n')) { n.y = limit(b.y + dy, 0, b.y + b.h - min); n.h = b.y + b.h - n.y; }
      if (h.includes('s')) n.h = limit(b.h + dy, min, 1 - b.y);
      st.box = n; place();
    };
    frame.onpointerup = frame.onpointercancel = () => { frame.onpointermove = null; };
  };
  frame.onkeydown = e => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], b = st.box;
    if (d) { e.preventDefault(); b.x = limit(b.x + d[0] * 0.005, 0, 1 - b.w); b.y = limit(b.y + d[1] * 0.005, 0, 1 - b.h); place(); }
  };
  place(); size();
}

/** Turns the photo a quarter clockwise, for spines photographed lying down. */
export function turnPhoto() {
  const { src, box: b } = last, c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = src.height; c.height = src.width;
  g.translate(c.width, 0); g.rotate(Math.PI / 2); g.drawImage(src, 0, 0);
  last = { src: c, box: b && { x: 1 - b.y - b.h, y: b.x, w: b.h, h: b.w } };
}

/** The framed spine as a small picture with its shape, or null when it is lying down. */
export function cutSpine() {
  const { src, box: b } = last, w = b.w * src.width, h = b.h * src.height;
  if (w >= h) return null;
  const c = document.createElement('canvas');
  c.height = Math.min(480, Math.round(h)); c.width = Math.max(1, Math.round(c.height * w / h));
  c.getContext('2d').drawImage(src, b.x * src.width, b.y * src.height, w, h, 0, 0, c.width, c.height);
  return { spine: c.toDataURL('image/jpeg', 0.84), spineShape: c.width / c.height };
}
