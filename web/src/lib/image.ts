import type { FileView } from "./types";

type Pt = [number, number];
export const fullCorners: Pt[] = [[0, 0], [1, 0], [1, 1], [0, 1]];

/** 네 점 원근 변환의 계수. (u,v) 0~1 을 원본 자리로 옮긴다 */
export function homography(c: Pt[]): (u: number, v: number) => Pt {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = c;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3, det = dx1 * dy2 - dx2 * dy1 || 1e-9;
  const g = (dx3 * dy2 - dx2 * dy3) / det, h = (dx1 * dy3 - dx3 * dy1) / det;
  const a = x1 - x0 + g * x1, b = x3 - x0 + h * x3, d = y1 - y0 + g * y1, e = y3 - y0 + h * y3;
  return (u, v) => { const w = g * u + h * v + 1; return [(a * u + b * v + x0) / w, (d * u + e * v + y0) / w]; };
}
export const rotated = (v: FileView) => (((v.rotate ?? 0) % 360) + 360) % 360;

/** 보기 설정(회전, 네 꼭짓점, 기울기, 대비)을 적용한 새 캔버스. 원본 파일은 그대로 둔다. maxSide 는 결과의 긴 변 */
export function applyView(src: CanvasImageSource, sw: number, sh: number, v: FileView, maxSide: number, gray = false): HTMLCanvasElement {
  // 먼저 바로 세운다
  const r = rotated(v), flip = r === 90 || r === 270, rw = flip ? sh : sw, rh = flip ? sw : sh;
  const c = v.corners ?? fullCorners, len = (p: Pt, q: Pt) => Math.hypot((p[0] - q[0]) * rw, (p[1] - q[1]) * rh);
  let w = Math.max(len(c[0], c[1]), len(c[3], c[2])), h = Math.max(len(c[0], c[3]), len(c[1], c[2]));
  const k = Math.min(1, maxSide / Math.max(w, h));
  w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k));
  const up = document.createElement("canvas");
  up.width = Math.round(rw * k); up.height = Math.round(rh * k);
  const g = up.getContext("2d", { willReadFrequently: true })!;
  g.fillStyle = "#fff"; g.fillRect(0, 0, up.width, up.height);
  g.translate(up.width / 2, up.height / 2); g.rotate(((r + (v.tilt ?? 0)) * Math.PI) / 180); g.imageSmoothingQuality = "high";
  g.drawImage(src, (-sw * k) / 2, (-sh * k) / 2, sw * k, sh * k);
  const plain = !v.corners && !v.contrast && !gray;
  if (plain) return up;
  const inp = g.getImageData(0, 0, up.width, up.height), out = new ImageData(w, h), at = homography(c), iw = up.width, ih = up.height, d = inp.data, o = out.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [u, t] = at((x + 0.5) / w, (y + 0.5) / h), fx = Math.min(iw - 1.001, Math.max(0, u * iw - 0.5)), fy = Math.min(ih - 1.001, Math.max(0, t * ih - 0.5)), ix = fx | 0, iy = fy | 0, ax = fx - ix, ay = fy - iy, p = (iy * iw + ix) * 4, q = (y * w + x) * 4;
    for (let m = 0; m < 3; m++) o[q + m] = (d[p + m] * (1 - ax) + d[p + 4 + m] * ax) * (1 - ay) + (d[p + iw * 4 + m] * (1 - ax) + d[p + iw * 4 + 4 + m] * ax) * ay;
    o[q + 3] = 255;
  }
  if (gray || v.contrast) flatten(out, v.contrast ?? 0, gray);
  const res = document.createElement("canvas");
  res.width = w; res.height = h;
  res.getContext("2d")!.putImageData(out, 0, 0);
  return res;
}

/** 사진의 그늘을 종이 밝기로 나눠 없애고 대비를 높인다 */
function flatten(img: ImageData, contrast: number, gray: boolean) {
  const { width: w, height: h, data: d } = img, cell = Math.max(16, Math.round(Math.max(w, h) / 48)), gw = Math.ceil(w / cell), gh = Math.ceil(h / cell), paper = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    const v: number[] = [];
    for (let y = gy * cell; y < Math.min(h, (gy + 1) * cell); y += 3) for (let x = gx * cell; x < Math.min(w, (gx + 1) * cell); x += 3) { const p = (y * w + x) * 4; v.push(0.3 * d[p] + 0.59 * d[p + 1] + 0.11 * d[p + 2]); }
    v.sort((a, b) => a - b);
    paper[gy * gw + gx] = Math.max(60, v[Math.floor(v.length * 0.85)] ?? 255);
  }
  const k = 1 + contrast * 2;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const fx = Math.min(gw - 1, Math.max(0, x / cell - 0.5)), fy = Math.min(gh - 1, Math.max(0, y / cell - 0.5)), ix = Math.min(gw - 2, fx | 0) < 0 ? 0 : Math.min(gw - 2, fx | 0), iy = Math.min(gh - 2, fy | 0) < 0 ? 0 : Math.min(gh - 2, fy | 0), nx = Math.min(gw - 1, ix + 1), ny = Math.min(gh - 1, iy + 1), ax = fx - ix, ay = fy - iy;
    const b = (paper[iy * gw + ix] * (1 - ax) + paper[iy * gw + nx] * ax) * (1 - ay) + (paper[ny * gw + ix] * (1 - ax) + paper[ny * gw + nx] * ax) * ay, p = (y * w + x) * 4;
    if (gray) { const l = 0.3 * d[p] + 0.59 * d[p + 1] + 0.11 * d[p + 2]; d[p] = d[p + 1] = d[p + 2] = 255 - (255 - Math.min(255, (l / b) * 255)) * k; }
    else for (let m = 0; m < 3; m++) d[p + m] = 255 - (255 - Math.min(255, (d[p + m] / b) * 255)) * k;
  }
}

/** 오선이 가장 또렷하게 가로로 눕는 각도(도). 확실하지 않으면 0 */
export function estimateTilt(src: CanvasImageSource, sw: number, sh: number): number {
  const w = 700, h = Math.round((sh / sw) * w), c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(src, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data, dark: [number, number][] = [];
  let mean = 0;
  for (let i = 0; i < d.length; i += 4) mean += d[i + 1];
  mean /= d.length / 4;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 2) if (d[(y * w + x) * 4 + 1] < mean * 0.72) dark.push([x - w / 2, y - h / 2]);
  if (dark.length < 500) return 0;
  const score = (deg: number) => { const t = Math.tan((deg * Math.PI) / 180), rows = new Float64Array(h * 2); for (const [x, y] of dark) { const r = Math.round(y + x * t + h); if (r >= 0 && r < rows.length) rows[r]++; } let s = 0; for (let i = 1; i < rows.length; i++) s += (rows[i] - rows[i - 1]) ** 2; return s; };
  let best = 0, top = score(0);
  const zero = top;
  for (let a = -6; a <= 6; a += 0.25) { const s = score(a); if (s > top) { top = s; best = a; } }
  return top > zero * 1.15 ? best : 0;
}
export const toBlob = (c: HTMLCanvasElement, type = "image/png", q?: number) => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("그림을 만들지 못했습니다."))), type, q));
