import { useEffect, useRef } from "react";

let worker: Worker | null = null, n = 0, line = Promise.resolve<unknown>(null);
const wait = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>();
const call = (m: object) => new Promise<any>((ok, no) => {
  if (!worker) { worker = new Worker(new URL("./verovio.worker.ts", import.meta.url), { type: "module" }); worker.onmessage = (e) => { const r = wait.get(e.data.id); wait.delete(e.data.id); if (e.data.error) r?.no(new Error(e.data.error)); else r?.ok(e.data); }; }
  wait.set(++n, { ok, no }); worker.postMessage({ ...m, id: n });
});
/** 악보 조각 하나를 그림으로 그린다. 그리개는 하나를 나눠 쓰므로 차례로 부른다 */
const draw = (xml: string) => { const r = line.then(async () => { await call({ op: "load", xml, width: 6000, height: 3000, scale: 40, measures: [], flow: true }); return ((await call({ op: "page", page: 1 })) as { svg: string }).svg; }); line = r.catch(() => null); return r; };

/** 마디 하나짜리 악보를 칸에 꽉 차게 보여 준다. 표시나 누르기는 없다 */
export function Engraving({ xml, className = "" }: { xml: string; className?: string }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    void draw(xml).then((svg) => {
      if (!live || !el.current) return;
      const doc = new DOMParser().parseFromString(svg, "image/svg+xml"); doc.querySelectorAll("style, script, foreignObject").forEach((x) => x.remove());
      const node = document.importNode(doc.documentElement, true); node.setAttribute("width", "100%"); node.setAttribute("height", "100%"); node.setAttribute("preserveAspectRatio", "xMidYMid meet"); el.current.replaceChildren(node);
    }, () => {});
    return () => { live = false; };
  }, [xml]);
  return <div ref={el} className={`sheet-svg engrave text-ink ${className}`} />;
}
