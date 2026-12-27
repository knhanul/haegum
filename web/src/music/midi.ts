import { writeXml, type Line } from "./build";

/** 표준 MIDI 파일을 읽어 악보로 바꾼다. MIDI 에는 음표 모양이 없으므로 가장 가까운 박에 맞춘 결과다 */
export function midiToXml(buf: ArrayBuffer, title: string): string {
  const v = new DataView(buf), id = (at: number) => String.fromCharCode(...new Uint8Array(buf, at, 4));
  const bad = () => new Error("MIDI 파일을 읽지 못했습니다.");
  try {
    if (id(0) !== "MThd") throw bad();
    const tpq = v.getUint16(12);
    if (tpq & 0x8000 || !tpq) throw new Error("이 MIDI 는 박 정보가 없어 악보로 바꿀 수 없습니다.");
    const tempos: [number, number][] = [];
    let beats = 4, beatType = 4, fifths = 0, p = 8 + v.getUint32(4), meter = false;
    const lines: Line[] = [];
    while (p < v.byteLength - 8) {
      const kind = id(p), end = p + 8 + v.getUint32(p + 4);
      p += 8;
      if (kind !== "MTrk") { p = end; continue; }
      const open = new Map<number, number>(), by = new Map<number, Line["notes"]>();
      let t = 0, status = 0, name = "";
      const varlen = () => { let n = 0, b: number; do { b = v.getUint8(p++); n = (n << 7) | (b & 127); } while (b & 128); return n; };
      while (p < end) {
        t += varlen();
        if (v.getUint8(p) & 128) status = v.getUint8(p++);
        if (status === 0xff) {
          const type = v.getUint8(p++), len = varlen(), q = t / tpq;
          if (type === 0x51) tempos.push([q, 60_000_000 / ((v.getUint8(p) << 16) | v.getUint16(p + 1))]);
          if (type === 0x58 && !meter) { meter = true; beats = v.getUint8(p); beatType = 2 ** v.getUint8(p + 1); }
          if (type === 0x59 && t === 0) fifths = v.getInt8(p);
          if (type === 0x03) name = new TextDecoder().decode(new Uint8Array(buf, p, len));
          p += len;
        } else if (status === 0xf0 || status === 0xf7) { const len = varlen(); p += len; }
        else {
          const cmd = status >> 4, ch = status & 15, a = v.getUint8(p++), b = cmd === 12 || cmd === 13 ? 0 : v.getUint8(p++), key = ch * 128 + a;
          if (cmd === 9 && b > 0) open.set(key, t);
          else if ((cmd === 8 || cmd === 9) && open.has(key)) {
            if (ch !== 9) { const l = by.get(ch) ?? []; const s = snap(open.get(key)! / tpq); l.push({ start: s, dur: Math.max(0.25, snap(t / tpq) - s), midi: a }); by.set(ch, l); }
            open.delete(key);
          }
        }
      }
      for (const [ch, notes] of by) lines.push({ name: name || `파트 ${lines.length + 1}${by.size > 1 ? ` (${ch + 1})` : ""}`, notes });
      p = end;
    }
    if (!lines.length) throw new Error("MIDI 파일에 음이 없습니다.");
    return writeXml(lines, { beats, beatType, fifths, tempo: tempos[0]?.[1] ?? 120, tempos, title });
  } catch (e) { throw e instanceof RangeError ? bad() : e; }
}
/** 16분음표와 셋잇단 자리 중 가까운 곳 */
function snap(q: number) { const b = Math.floor(q), f = q - b; return b + [0, 0.25, 1 / 3, 0.5, 2 / 3, 0.75, 1].reduce((a, x) => (Math.abs(x - f) < Math.abs(a - f) ? x : a)); }
