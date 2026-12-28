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
  last = { src: await loadPhoto(file, 3600), quad: null };
  // A copy is saved because the phone may close the app while the owner is in Claude.
  return new Promise(ok => last.src.toBlob(ok, 'image/jpeg', 0.85));
}
export const photoThumb = () => { const c = document.createElement('canvas'), { src } = last; c.height = 160; c.width = Math.round(160 * src.width / src.height); c.getContext('2d').drawImage(src, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.7); };

// --- cutting a leaning spine out straight ---

/** Maps the unit square onto four corners (top left, top right, bottom right, bottom left), perspective included. */
export function mapper([[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
  const dx1 = x1 - x2, dx2 = x3 - x2, sx = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, sy = y0 - y1 + y2 - y3;
  const den = dx1 * dy2 - dx2 * dy1, g = (sx * dy2 - dx2 * sy) / den, h = (dx1 * sy - sx * dy1) / den;
  const a = x1 - x0 + g * x1, b = x3 - x0 + h * x3, d = y1 - y0 + g * y1, e = y3 - y0 + h * y3;
  return (u, v) => { const w = g * u + h * v + 1; return [(a * u + b * v + x0) / w, (d * u + e * v + y0) / w]; };
}
const far = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
const breadth = q => (far(q[0], q[1]) + far(q[3], q[2])) / 2, length = q => (far(q[1], q[2]) + far(q[0], q[3])) / 2;

/** Redraws the four-cornered area of the photo as an upright w by h picture. */
function straighten(src, quad, w, h) {
  const xs = quad.map(p => p[0]), ys = quad.map(p => p[1]), x = Math.max(0, Math.min(...xs) - 2), y = Math.max(0, Math.min(...ys) - 2);
  const bw = Math.min(src.width, Math.max(...xs) + 2) - x, bh = Math.min(src.height, Math.max(...ys) + 2) - y;
  // Shrinking first keeps small lettering smooth.
  const k = Math.min(1, 1.5 * h / length(quad)), t = document.createElement('canvas'), tg = t.getContext('2d', { willReadFrequently: true });
  t.width = Math.max(2, Math.ceil(bw * k)); t.height = Math.max(2, Math.ceil(bh * k)); tg.imageSmoothingQuality = 'high';
  tg.drawImage(src, x, y, bw, bh, 0, 0, t.width, t.height);
  const from = tg.getImageData(0, 0, t.width, t.height).data, out = new ImageData(w, h), at = mapper(quad);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const [px, py] = at((i + 0.5) / w, (j + 0.5) / h);
    const fx = Math.min(t.width - 1.001, Math.max(0, (px - x) * k - 0.5)), fy = Math.min(t.height - 1.001, Math.max(0, (py - y) * k - 0.5));
    const ix = fx | 0, iy = fy | 0, rx = fx - ix, ry = fy - iy, o = (iy * t.width + ix) * 4, below = o + t.width * 4, n = (j * w + i) * 4;
    for (let c = 0; c < 3; c++) out.data[n + c] = (from[o + c] * (1 - rx) + from[o + 4 + c] * rx) * (1 - ry) + (from[below + c] * (1 - rx) + from[below + 4 + c] * rx) * ry;
    out.data[n + 3] = 255;
  }
  const c = document.createElement('canvas');
  c.width = w; c.height = h; c.getContext('2d').putImageData(out, 0, 0);
  return c;
}

/** The straight, possibly slanted line that best divides two books near column `at`. `edges[y][x]` is how sharply the picture changes there. */
export function bestLine(edges, at, reach) {
  const rows = edges.length, wide = edges[0].length, lo = Math.max(1, Math.round(at - reach)), hi = Math.min(wide - 1, Math.round(at + reach));
  let best = [at, at], top = 0;
  for (let a = lo; a <= hi; a++) for (let b = lo; b <= hi; b++) {
    let v = 0;
    for (let y = 0; y < rows; y++) v += edges[y][Math.round(a + (b - a) * (y + 0.5) / rows)];
    v *= 1 - 0.4 * (Math.abs(a - at) + Math.abs(b - at)) / (2 * reach + 1);
    if (v > top) { top = v; best = [a, b]; }
  }
  return best;
}

/** Claude's corners are close but not exact, so both long sides are moved to the nearest real edge. */
function tighten(src, quad) {
  const PAD = 0.3, W = 160, H = 60, out = mapper(quad);
  // A strip a little wider than the spine, already standing upright.
  const wider = [out(-PAD, 0), out(1 + PAD, 0), out(1 + PAD, 1), out(-PAD, 1)];
  const px = straighten(src, wider, W, H).getContext('2d').getImageData(0, 0, W, H).data;
  const edges = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => {
    if (!x) return 0;
    const i = (y * W + x) * 4;
    return Math.min(70, Math.abs(px[i] - px[i - 4]) + Math.abs(px[i + 1] - px[i - 3]) + Math.abs(px[i + 2] - px[i - 2]));
  }));
  const unit = W / (1 + 2 * PAD), at = mapper(wider), [l0, l1] = bestLine(edges, PAD * unit, unit * 0.2), [r0, r1] = bestLine(edges, (1 + PAD) * unit, unit * 0.2);
  const trim = unit * 0.02; // keeps the shadow between two books out of the picture
  return [at((l0 + trim) / W, 0), at((r0 - trim) / W, 0), at((r1 - trim) / W, 1), at((l1 + trim) / W, 1)];
}

const picture = (src, quad) => {
  const h = Math.min(480, Math.round(length(quad))), w = Math.max(1, Math.round(h * breadth(quad) / length(quad)));
  return { spine: straighten(src, quad, w, h).toDataURL('image/jpeg', 0.86), spineShape: w / h };
};

/** Cuts out the spine Claude pointed at: its four corners as they appear in the photo, clockwise from the top left, in thousandths. */
export function cutCorners(corners) {
  if (!last || !Array.isArray(corners)) return null;
  const { src } = last, box = corners.length === 4 && corners.every(Number.isFinite);
  const list = box ? [[corners[0], corners[1]], [corners[2], corners[1]], [corners[2], corners[3]], [corners[0], corners[3]]] : corners;
  if (list.length !== 4 || !list.every(p => Array.isArray(p) && p.length === 2 && p.every(v => v >= -20 && v <= 1020))) return null;
  let q = list.map(([x, y]) => [x / 1000 * src.width, y / 1000 * src.height]);
  // A book lying in a stack is stood up so that its title reads downwards.
  if (breadth(q) > length(q)) q = [q[3], q[0], q[1], q[2]];
  if (breadth(q) < 20 || length(q) < 60) return null;
  return picture(src, tighten(src, q));
}

const limit = (v, a, z) => Math.min(z, Math.max(a, v));
const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

/** Shows the photo with a four-cornered frame to fit over one spine. Without a file, the last photo is used again. */
export async function startCrop(box, file) {
  if (file) last = { src: await loadPhoto(file, 3600), quad: null };
  const st = last, { src } = st;
  let zoom = 1;
  st.quad ||= src.width > src.height * 1.2 ? rect(0.42, 0.08, 0.12, 0.84) : rect(0.35, 0.05, 0.3, 0.9);
  box.innerHTML = `<div class="crop"><div class="crop-in"><svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true"><path class="dim" fill-rule="evenodd"/><path class="shape"/></svg>
    ${['Top left', 'Top right', 'Bottom right', 'Bottom left'].map((n, i) => `<button class="dot" data-i="${i}" aria-label="${n} corner. Arrow keys move it."></button>`).join('')}</div></div>
    <label>Zoom<input type="range" min="1" max="8" step="0.1" value="1"></label>`;
  const view = box.querySelector('.crop'), inner = box.querySelector('.crop-in'), shape = box.querySelector('.shape'), dots = [...box.querySelectorAll('.dot')], slider = box.querySelector('input');
  inner.prepend(src);
  const place = () => {
    const d = 'M' + st.quad.map(p => p.join(' ')).join('L') + 'Z';
    shape.setAttribute('d', d); box.querySelector('.dim').setAttribute('d', 'M0 0H1V1H0Z' + d);
    const [mx, my] = [0, 1].map(k => st.quad.reduce((t, p) => t + p[k], 0) / 4);
    // Each dot sits just outside its corner, so a thin spine stays visible and easy to grab.
    dots.forEach((el, i) => { const [x, y] = st.quad[i]; Object.assign(el.style, { left: x * 100 + '%', top: y * 100 + '%', transform: `translate(${x < mx ? -100 : 0}%,${y < my ? -100 : 0}%)` }); el.dataset.at = (y < my ? 'n' : 's') + (x < mx ? 'w' : 'e'); });
  };
  const size = () => {
    const pad = 38, fit = Math.min(view.clientWidth - pad * 2, (view.clientHeight - pad * 2) * src.width / src.height);
    inner.style.width = fit * zoom + 'px';
    const [mx, my] = [0, 1].map(k => st.quad.reduce((t, p) => t + p[k], 0) / 4);
    view.scrollLeft = mx * inner.offsetWidth + pad - view.clientWidth / 2;
    view.scrollTop = my * inner.offsetHeight + pad - view.clientHeight / 2;
  };
  const shift = (quad, dx, dy) => {
    const xs = quad.map(p => p[0]), ys = quad.map(p => p[1]);
    dx = limit(dx, -Math.min(...xs), 1 - Math.max(...xs)); dy = limit(dy, -Math.min(...ys), 1 - Math.max(...ys));
    st.quad = quad.map(([x, y]) => [x + dx, y + dy]); place();
  };
  slider.oninput = () => { zoom = Number(slider.value); size(); };
  // Tapping the photo brings the frame there.
  inner.onclick = e => {
    if (e.target.closest('.dot, .shape')) return;
    const r = inner.getBoundingClientRect(), [mx, my] = [0, 1].map(k => st.quad.reduce((t, p) => t + p[k], 0) / 4);
    shift(st.quad, (e.clientX - r.left) / r.width - mx, (e.clientY - r.top) / r.height - my);
  };
  const drag = (el, i) => {
    el.onpointerdown = e => {
      e.preventDefault(); el.setPointerCapture(e.pointerId);
      const start = st.quad, r = inner.getBoundingClientRect();
      el.onpointermove = m => {
        const dx = (m.clientX - e.clientX) / r.width, dy = (m.clientY - e.clientY) / r.height;
        if (i === undefined) return shift(start, dx, dy);
        st.quad = start.map((p, j) => (j === i ? [limit(p[0] + dx, 0, 1), limit(p[1] + dy, 0, 1)] : p)); place();
      };
      el.onpointerup = el.onpointercancel = () => { el.onpointermove = null; };
    };
  };
  drag(shape);
  dots.forEach((el, i) => {
    drag(el, i);
    el.onkeydown = e => {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (d) { e.preventDefault(); st.quad = st.quad.map((p, j) => (j === i ? [limit(p[0] + d[0] * 0.003, 0, 1), limit(p[1] + d[1] * 0.003, 0, 1)] : p)); place(); }
    };
  });
  place(); size();
}

/** Turns the photo a quarter clockwise. */
export function turnPhoto() {
  const { src, quad } = last, c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = src.height; c.height = src.width;
  g.translate(c.width, 0); g.rotate(Math.PI / 2); g.drawImage(src, 0, 0);
  const t = quad && quad.map(([x, y]) => [1 - y, x]);
  last = { src: c, quad: t && [t[3], t[0], t[1], t[2]] };
}

/** The framed spine as an upright picture; one lying in a stack is stood up. Null when the corners are crossed or too close. */
export function cutSpine() {
  const { src, quad } = last;
  let q = quad.map(([x, y]) => [x * src.width, y * src.height]);
  const turn = q.map((p, i) => { const a = q[(i + 1) % 4], b = q[(i + 2) % 4]; return (a[0] - p[0]) * (b[1] - a[1]) - (a[1] - p[1]) * (b[0] - a[0]); });
  if (!turn.every(v => v > 0)) return null;
  if (breadth(q) > length(q)) q = [q[3], q[0], q[1], q[2]];
  return breadth(q) < 8 || length(q) < 40 ? null : picture(src, q);
}
