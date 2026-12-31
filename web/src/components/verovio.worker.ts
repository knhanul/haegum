import createVerovioModule from "verovio/wasm";
import { VerovioToolkit } from "verovio/esm";

let kit: Promise<VerovioToolkit> | null = null;
const get = () => (kit ??= createVerovioModule().then((m: unknown) => new VerovioToolkit(m as never)));
type Req = { id: number; op: "load"; xml: string; width: number; height: number; scale: number; measures: string[]; flow?: boolean; paper?: boolean } | { id: number; op: "page"; page: number };
addEventListener("message", async (e: MessageEvent<Req>) => {
  const q = e.data;
  try {
    const tk = await get();
    if (q.op === "load") {
      tk.setOptions({ scale: q.scale, pageWidth: q.width, pageHeight: q.height, adjustPageHeight: !q.paper, breaks: q.flow ? "none" : "auto", footer: "none", header: "none", svgViewBox: true, adjustPageWidth: !!q.flow, pageMarginTop: q.paper ? 110 : 60, pageMarginBottom: 40, pageMarginLeft: 110, pageMarginRight: 40, spacingSystem: 14 } as never);
      if (!tk.loadData(q.xml)) throw new Error("악보를 그리지 못했습니다.");
      const pages = tk.getPageCount();
      postMessage({ id: q.id, pages, where: q.measures.map((m) => tk.getPageWithElement(m) as number), log: tk.getLog() });
    } else postMessage({ id: q.id, svg: tk.renderToSVG(q.page) });
  } catch (err) { postMessage({ id: q.id, error: (err as Error).message || "악보를 그리지 못했습니다." }); }
});
