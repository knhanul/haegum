import { kid, readScore, serialize } from "./model";

const kids = (e: Element, n: string) => Array.from(e.children).filter((c) => c.localName === n);
/** 한 파트의 몇 마디만 떼어 낸 악보. 앞에서 정한 조표, 박자, 음자리표를 첫 마디로 옮겨 온다. 음표 id 는 그대로다 */
export function excerpt(xml: string, part: number, from: number, to: number): string {
  const s = readScore(xml), root = s.doc.documentElement, parts = kids(root, "part"), p = parts[part] ?? parts[0], pid = p.getAttribute("id");
  const list = kid(root, "part-list")!;
  Array.from(list.children).forEach((x) => { if (x.getAttribute("id") !== pid) x.remove(); });
  parts.forEach((x) => { if (x !== p) x.remove(); });
  const ms = kids(p, "measure"), keep = new Map<string, Element>();
  ms.forEach((m, i) => {
    const a = kid(m, "attributes");
    if (i <= from && a) for (const c of Array.from(a.children)) if (c.localName !== "measure-style") keep.set(c.localName + (c.getAttribute("number") ?? ""), c);
    if (i < from || i > to) m.remove(); else m.setAttribute("id", `x${i}`);
  });
  const first = kids(p, "measure")[0];
  if (first && keep.size) {
    kid(first, "attributes")?.remove();
    const a = s.doc.createElementNS(root.namespaceURI, "attributes"), order = ["divisions", "key", "time", "staves", "part-symbol", "instruments", "clef", "staff-details", "transpose"];
    a.append(...[...keep.values()].sort((x, y) => order.indexOf(x.localName) - order.indexOf(y.localName)));
    first.prepend(a);
  }
  for (const n of Array.from(root.children)) if (["work", "movement-title", "identification", "credit", "defaults"].includes(n.localName)) n.remove();
  return serialize(s.doc);
}
