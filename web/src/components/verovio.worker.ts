import createVerovioModule from "verovio/wasm";
import { VerovioToolkit } from "verovio/esm";

let kit: Promise<VerovioToolkit> | null = null;
const get = () => (kit ??= createVerovioModule().then((m: unknown) => new VerovioToolkit(m as never)));
type Req = { id: number; op: "load"; xml: string; width: number; height: number; scale: number; measures: string[]; flow?: boolean; paper?: boolean } | { id: number; op: "page"; page: number };
// Verovio 는 타브 보표의 스타카토 같은 기호를 그리지 못하고 오류만 남긴다. 그릴 때만 덜어 내고 악보 자료는 그대로 둔다
const drawable = (xml: string) => (xml.includes("<sign>TAB</sign>") ? xml.replace(/<part id=[\s\S]*?<\/part>/g, (p) => (p.includes("<sign>TAB</sign>") ? p.replace(/<articulations>[\s\S]*?<\/articulations>/g, "") : p)) : xml);
addEventListener("message", async (e: MessageEvent<Req>) => {
  const q = e.data;
  try {
    const tk = await get();
    if (q.op === "load") {
      tk.setOptions({ scale: q.scale, pageWidth: q.width, pageHeight: q.height, adjustPageHeight: !q.paper, breaks: q.flow ? "none" : "auto", footer: "none", header: "none", svgViewBox: true, adjustPageWidth: !!q.flow, pageMarginTop: q.paper ? 110 : 60, pageMarginBottom: 40, pageMarginLeft: 110, pageMarginRight: 40, spacingSystem: 14 } as never);
      if (!tk.loadData(drawable(q.xml))) throw new Error("악보를 그리지 못했습니다.");
      const pages = tk.getPageCount();
      postMessage({ id: q.id, pages, where: q.measures.map((m) => tk.getPageWithElement(m) as number), log: tk.getLog() });
    } else postMessage({ id: q.id, svg: tk.renderToSVG(q.page) });
  } catch (err) { postMessage({ id: q.id, error: (err as Error).message || "악보를 그리지 못했습니다." }); }
});
