import { Link } from "react-router";
import { Glyph } from "../components/glyph";
import { Icon, Page } from "../components/ui";
import { instruments } from "../lib/menu";

/** 휴대전화의 악기 화면. 악기마다 배우는 일을 한곳에 모은다. 악기가 늘면 아래로 이어진다 */
export default function InstrumentPage() {
  return <Page title={instruments.length === 1 ? instruments[0].name : "악기"}><div className="grid max-w-xl gap-8">{instruments.map((m) => <section key={m.id} aria-label={m.name}>
    {instruments.length > 1 && <h2 className="mb-1 font-title text-xl">{m.name}</h2>}
    <i className="strings wide" aria-hidden="true">{Array.from({ length: m.strings || 1 }, (_, i) => <b key={i} />)}</i>
    <ul>{m.items.map((e) => <li key={e.to}><Link className="flex min-h-[76px] items-center gap-4 border-b border-line active:bg-tint" to={e.to}><Glyph name={e.glyph} size={30} className="flex-none text-blue-dark" /><span className="min-w-0 flex-1"><b className="block text-lg leading-tight">{e.name}</b><span className="text-sm text-muted">{e.tip}</span></span><span className="text-muted"><Icon name="right" size={18} /></span></Link></li>)}</ul>
  </section>)}</div></Page>;
}
