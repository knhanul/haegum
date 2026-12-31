/**
 * 음높이를 그대로 두고 길이를 바꾼다(WSOLA). 앞에서 잘라 붙인 조각과 물결이 가장 잘 이어지는 자리를 찾아 겹친다.
 * 한 번에 다 만들지 않고 조금씩 이어 만들 수 있게, 끝난 자리를 돌려주고 다음에 받는다.
 */
export interface Joint { at: number; tail: number } // at: 다음에 이어질 원본 위치, tail: 그 토막이 끝나야 했던 원본 위치
const GRAIN = 0.046, REACH = 0.012;

/** x 의 [a, b) 를 n 개의 표본으로 늘이거나 줄인다. 끝에 extra 만큼 더 만들어 다음 토막과 겹치게 한다 */
export function stretch(x: Float32Array[], rate: number, a: number, b: number, n: number, extra: number, joint?: Joint | null): { out: Float32Array[]; joint: Joint } {
  const half = Math.round((rate * GRAIN) / 2), reach = Math.round(rate * REACH), total = n + extra, step = (b - a) / n, lead = x[0], len = lead.length;
  const out = x.map(() => new Float32Array(total)), win = Float32Array.from({ length: half * 2 }, (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / half));
  const best = (want: number, like: number) => { // like 에서 이어지는 물결과 가장 닮은 자리
    let at = want, top = -Infinity;
    const score = (p: number, by: number) => { let s = 0, e = 1e-6; for (let i = 0; i < half; i += by) { const u = p + i, v = like + i; if (u < 0 || v < 0 || u >= len || v >= len) continue; s += lead[u] * lead[v]; e += lead[u] * lead[u]; } return s / Math.sqrt(e); };
    for (let d = -reach; d <= reach; d += 4) { const s = score(want + d, 4); if (s > top) { top = s; at = want + d; } }
    for (let d = at - 3, end = at + 3; d <= end; d++) { const s = score(d, 2); if (s > top) { top = s; at = d; } }
    return at;
  };
  // 앞 토막에서 바로 이어지면 그 물결을 잇고, 처음이거나 자리를 옮겼으면 정한 곳에서 시작한다
  let like = joint && Math.abs(joint.tail - a) < rate * 0.004 ? Math.round(joint.at) : null, last = 0, lastOut = 0;
  for (let k = 0, o = 0; o < total; k++, o += half) {
    const want = Math.round(a + o * step), p = like === null ? want : best(want, like);
    for (let c = 0; c < x.length; c++) { const src = x[c], dst = out[c]; for (let i = 0; i < half * 2 && o + i < total; i++) { const s = p + i; if (s >= 0 && s < len) dst[o + i] += src[s] * (k === 0 && i < half ? 1 : win[i]); } }
    if (o <= n) { last = p; lastOut = o; }
    like = p + half;
  }
  return { out, joint: { at: last + (n - lastOut), tail: b } };
}
