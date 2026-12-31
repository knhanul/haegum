import { useEffect, useMemo, useState } from "react";
import { getText } from "../lib/api";
import { excerpt } from "../music/excerpt";
import { readScore, serialize } from "../music/model";
import { Sheet, type Over } from "./sheet";

const cache = new Map<string, Promise<string>>();
export const cachedXml = (v: string) => { let p = cache.get(v); if (!p) { p = getText(`/versions/${v}/xml`); cache.set(v, p); p.catch(() => cache.delete(v)); if (cache.size > 12) cache.delete(cache.keys().next().value!); } return p; };

/** 음 하나를 높이를 알 수 없는 빗금으로 바꾼다 */
function maskNote(xml: string, id: string) {
  const s = readScore(xml), el = s.notes.find((n) => n.id === id)?.el; if (!el) return xml;
  const make = (n: string, t = "") => { const e = s.doc.createElementNS(el.namespaceURI, n); e.textContent = t; return e; }, p = Array.from(el.children).find((c) => c.localName === "pitch");
  if (p) { p.replaceChildren(make("step", "B"), make("octave", "4")); }
  for (const c of Array.from(el.children)) if (["accidental", "notations", "lyric", "notehead"].includes(c.localName)) c.remove();
  const before = Array.from(el.children).find((c) => ["notehead-text", "staff", "beam"].includes(c.localName)), h = make("notehead", "slash"); el.insertBefore(h, before ?? null);
  return serialize(s.doc);
}

/** 실제 악보에서 몇 마디만 보여 준다 */
export function Excerpt({ version, part, measure, note, span = 1, over, mask, className = "h-44" }: { version: string; part: number; measure: number; note?: string; span?: number; over?: Map<string, Over>; mask?: string; className?: string }) {
  const [xml, setXml] = useState(""), [err, setErr] = useState("");
  useEffect(() => { let live = true; setErr(""); cachedXml(version).then((x) => { if (live) setXml(x); }, (e: Error) => { if (live) setErr(e.message); }); return () => { live = false; }; }, [version]);
  const cut = useMemo(() => { if (!xml) return null; try { const p = part >= 0 ? part : Math.max(0, readScore(xml).notes.find((n) => n.id === note)?.part ?? 0), cutXml = excerpt(xml, p, Math.max(0, measure - span), measure + span), x = mask ? maskNote(cutXml, mask) : cutXml; return { xml: x, score: readScore(x) }; } catch { return null; } }, [xml, part, measure, span, note, mask]);
  if (err) return <p className="p-3 text-sm text-bad">{err}</p>;
  return <div className={`overflow-hidden rounded-lg border border-line bg-paper ${className}`}>{cut && cut.score.measures.length > 0 && <Sheet xml={cut.xml} score={cut.score} zoom={0.85} show={[]} marks={[]} hwang={63} follow={false} selected={note ? [note] : []} over={over} />}</div>;
}
