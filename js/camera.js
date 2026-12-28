// Barcode reading (live and from a photo) and shelf-photo preparation.
import { toIsbn13 } from './isbn.js';

let readerP;
function reader() {
  return readerP ||= (async () => {
    if ('BarcodeDetector' in window && (await BarcodeDetector.getSupportedFormats()).includes('ean_13')) {
      const d = new BarcodeDetector({ formats: ['ean_13'] });
      return async c => (await d.detect(c)).map(x => toIsbn13(x.rawValue)).find(Boolean) || null;
    }
    // iPhone Safari has no BarcodeDetector, so ZXing does the reading.
    await new Promise((ok, no) => {
      const s = Object.assign(document.createElement('script'), { src: 'vendor/zxing.min.js', onload: ok, onerror: no });
      document.head.append(s);
    });
    const Z = window.ZXing, r = new Z.MultiFormatReader();
    r.setHints(new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13]], [Z.DecodeHintType.TRY_HARDER, true]]));
    return async c => {
      try {
        const src = new Z.HTMLCanvasElementLuminanceSource(c);
        return toIsbn13(r.decodeWithState(new Z.BinaryBitmap(new Z.HybridBinarizer(src))).getText());
      } catch { return null; }
    };
  })().catch(e => { readerP = null; throw e; });
}

/** Starts the rear camera and calls onIsbn for each new book. Returns a stop function. */
export async function startScanner(video, onIsbn) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } });
  let on = true, last = '', lastAt = 0;
  const stop = () => { on = false; stream.getTracks().forEach(t => t.stop()); video.srcObject = null; };
  try {
    video.srcObject = stream;
    await video.play();
    const read = await reader(), c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
    (async () => {
      while (on) {
        const w = video.videoWidth, h = video.videoHeight;
        if (w) {
          // Only the band inside the on-screen guide, which keeps each pass fast.
          const cw = w * 0.86, ch = h * 0.4, k = Math.min(1, 1000 / cw);
          c.width = cw * k; c.height = ch * k;
          g.drawImage(video, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, c.width, c.height);
          const isbn = await read(c);
          if (isbn && on && (isbn !== last || Date.now() - lastAt > 4000)) onIsbn(isbn);
          if (isbn) { last = isbn; lastAt = Date.now(); }
        }
        await new Promise(r => setTimeout(r, 120));
      }
    })();
  } catch (e) { stop(); throw e; }
  return stop;
}

export async function loadPhoto(file, max) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return c;
}

export async function isbnFromPhoto(file) {
  const read = await reader();
  for (const size of [1600, 900, 2400]) {
    const hit = await read(await loadPhoto(file, size));
    if (hit) return hit;
  }
  return null;
}

/** Splits a shelf photo into overlapping close-ups, so small spine lettering survives. */
export function tileBoxes(w, h, side = 1500) {
  const along = (len, n) => {
    if (n === 1) return [[0, len]];
    const size = len / (n - (n - 1) * 0.15);
    return Array.from({ length: n }, (_, i) => [Math.round(i * size * 0.85), Math.round(size)]);
  };
  const cols = Math.min(3, Math.ceil(w / (side * 1.15))), rows = Math.min(3, Math.ceil(h / (side * 1.15)));
  return along(h, rows).flatMap(([y, th]) => along(w, cols).map(([x, tw]) => [x, y, tw, th]));
}

export async function shelfTiles(file) {
  const src = await loadPhoto(file, 3600);
  return tileBoxes(src.width, src.height).map(([x, y, w, h]) => {
    const k = Math.min(1, 1568 / Math.max(w, h)), c = document.createElement('canvas');
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext('2d').drawImage(src, x, y, w, h, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.86).split(',')[1];
  });
}

export const coverFromPhoto = async file => (await loadPhoto(file, 420)).toDataURL('image/jpeg', 0.8);
