// On-device camera guide lines. Nothing here calls the AI.
// Pages: a bright region against a darker background, found in a tiny copy of the frame.
// Objects: Google's MediaPipe object detector (EfficientDet-Lite0), running in the browser.

const MODEL = 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite';
const SKIP = new Set(['person', 'dining table', 'bed', 'couch', 'chair', 'toilet', 'tv', 'refrigerator']);
const SMALL_W = 96;

let small;
export function findPage(video) {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw) return null;
  const w = SMALL_W, h = Math.max(8, Math.round((SMALL_W * vh) / vw));
  small ||= document.createElement('canvas');
  small.width = w; small.height = h;
  const c = small.getContext('2d', { willReadFrequently: true });
  c.drawImage(video, 0, 0, w, h);
  const px = c.getImageData(0, 0, w, h).data;
  const n = w * h, grey = new Uint8Array(n), hist = new Array(256).fill(0);
  for (let i = 0; i < n; i++) {
    const g = (px[i * 4] * 77 + px[i * 4 + 1] * 150 + px[i * 4 + 2] * 29) >> 8;
    grey[i] = g; hist[g]++;
  }
  // Otsu's threshold splits light from dark
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, t = 128;
  for (let i = 0; i < 256; i++) {
    wB += hist[i]; if (!wB) continue;
    const wF = n - wB; if (!wF) break;
    sumB += i * hist[i];
    const mB = sumB / wB, mF = (sum - sumB) / wF, v = wB * wF * (mB - mF) ** 2;
    if (v > best) { best = v; t = i; }
  }
  // largest bright connected region
  const seen = new Uint8Array(n), stack = new Int32Array(n);
  let bestRegion = null;
  for (let s = 0; s < n; s++) {
    if (seen[s] || grey[s] <= t) continue;
    let top = 0, count = 0, inside = 0;
    let minX = w, minY = h, maxX = 0, maxY = 0;
    let tl = s, tr = s, br = s, bl = s;
    const key = (i) => [i % w, (i / w) | 0];
    stack[top++] = s; seen[s] = 1;
    while (top) {
      const i = stack[--top], x = i % w, y = (i / w) | 0;
      count++; inside += grey[i];
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      const [tlx, tly] = key(tl), [trx, try_] = key(tr), [brx, bry] = key(br), [blx, bly] = key(bl);
      if (x + y < tlx + tly) tl = i;
      if (x - y > trx - try_) tr = i;
      if (x + y > brx + bry) br = i;
      if (x - y < blx - bly) bl = i;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j >= 0 && !seen[j] && grey[j] > t) { seen[j] = 1; stack[top++] = j; }
      }
    }
    if (!bestRegion || count > bestRegion.count) bestRegion = { count, inside, minX, minY, maxX, maxY, corners: [tl, tr, br, bl] };
  }
  if (!bestRegion) return null;
  const { count, inside, minX, minY, maxX, maxY, corners } = bestRegion;
  const boxArea = (maxX - minX + 1) * (maxY - minY + 1);
  const outside = n - count ? (sum - inside) / (n - count) : 0;
  const ok = count / n > 0.12 && count / n < 0.9 && count / boxArea > 0.7 && inside / count - outside > 45;
  if (!ok) return null;
  const sx = vw / w, sy = vh / h;
  return { kind: 'page', points: corners.map((i) => [((i % w) + 0.5) * sx, (((i / w) | 0) + 0.5) * sy]) };
}

let detector = null, loading = null;
export function loadObjects() {
  loading ||= (async () => {
    const { FilesetResolver, ObjectDetector } = await import('@mediapipe/tasks-vision');
    const files = await FilesetResolver.forVisionTasks('/mediapipe');
    const make = (delegate) => ObjectDetector.createFromOptions(files, {
      baseOptions: { modelAssetPath: MODEL, delegate },
      runningMode: 'VIDEO', scoreThreshold: 0.35, maxResults: 5,
    });
    detector = await make('GPU').catch(() => make('CPU'));
    return detector;
  })().catch((e) => { console.warn('Object guide unavailable', e); return null; });
  return loading;
}

export function findObject(video, now) {
  if (!detector || !video.videoWidth) return null;
  let res;
  try { res = detector.detectForVideo(video, now); } catch { return null; }
  const vw = video.videoWidth, vh = video.videoHeight;
  let best = null, bestScore = 0;
  for (const d of res.detections || []) {
    const cat = d.categories?.[0];
    const b = d.boundingBox;
    if (!cat || !b || SKIP.has(cat.categoryName)) continue;
    const cx = (b.originX + b.width / 2) / vw - 0.5, cy = (b.originY + b.height / 2) / vh - 0.5;
    const size = (b.width * b.height) / (vw * vh);
    const s = cat.score * Math.sqrt(size) * (1.2 - Math.hypot(cx, cy));
    if (s > bestScore) { bestScore = s; best = b; }
  }
  if (!best) return null;
  const { originX: x, originY: y, width: bw, height: bh } = best;
  return { kind: 'object', points: [[x, y], [x + bw, y], [x + bw, y + bh], [x, y + bh]] };
}

// Smooth the outline so it does not jump around
export function smooth(prev, next, k = 0.5) {
  if (!prev || !next || prev.kind !== next.kind) return next;
  return { kind: next.kind, points: next.points.map(([x, y], i) => [prev.points[i][0] + (x - prev.points[i][0]) * k, prev.points[i][1] + (y - prev.points[i][1]) * k]) };
}

// Draw onto a canvas that sits over a video shown with object-fit: cover
export function draw(canvas, video, shape) {
  const dpr = window.devicePixelRatio || 1;
  const cw = canvas.clientWidth, ch = canvas.clientHeight;
  if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
    canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
  }
  const c = canvas.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, cw, ch);
  if (!shape || !video.videoWidth) return;
  const scale = Math.max(cw / video.videoWidth, ch / video.videoHeight);
  const ox = (cw - video.videoWidth * scale) / 2, oy = (ch - video.videoHeight * scale) / 2;
  const pts = shape.points.map(([x, y]) => [ox + x * scale, oy + y * scale]);
  c.lineJoin = 'round';
  for (const [width, colour] of [[20, '#000'], [11, '#ffd400']]) {
    c.beginPath();
    pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.closePath();
    c.lineWidth = width; c.strokeStyle = colour; c.stroke();
  }
}
