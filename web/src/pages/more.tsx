import { useState } from "react";
import { Link } from "react-router";
import { useSession } from "../app";
import { useEngine } from "../components/shell";
import { Confirm, Icon, Page } from "../components/ui";
import { bytes, when } from "../lib/format";
import { useRemote } from "../lib/link";
import { dropScore, useOffline, wipeOffline } from "../lib/offline";

export default function MorePage() {
  const { me } = useSession(), rem = useRemote(), eng = useEngine(), off = useOffline(), busy = (eng?.queued ?? 0) + (eng?.running ?? 0);
  const groups = [
    [["/remote", "link", "PC 리모컨과 음정계", rem.room && !rem.room.host ? (rem.state === "on" ? "연결됨" : "다시 연결 중") : "PC에 연결하기"], ["/setlists", "list2", "공연 순서", ""], ["/offline", "down", "인터넷 없이 보는 악보", off.kept.length ? `${off.kept.length}개` : ""]],
    [["/dictionary", "dict", "운지 사전", ""], ["/import", "import", "여러 악보 한 번에 등록", busy ? `변환 ${busy}건 남음` : ""], ["/drills", "drill", "악보 읽기 문제", ""]],
    [["/lessons", "lesson", "강의실", ""], ["/journal", "journal", "연습일지", ""], ["/settings", "gear", "설정", me.nickname]],
  ] as const;
  return <Page title="더보기" back={undefined}><div className="grid gap-5">{groups.map((g, i) => <ul key={i} className="border-y border-line">{g.map(([to, icon, name, note]) => <li key={to} className="border-b border-line last:border-0"><Link className="flex min-h-14 items-center gap-3.5 active:bg-tint" to={to}><span className="text-muted"><Icon name={icon} /></span><span className="flex-1 font-semibold">{name}</span>{note && <span className="text-sm text-muted">{note}</span>}<span className="text-muted"><Icon name="right" size={18} /></span></Link></li>)}</ul>)}</div></Page>;
}

export function OfflinePage() {
  const v = useOffline(), [ask, setAsk] = useState(false), total = v.kept.reduce((a, k) => a + k.bytes, 0);
  return (
    <Page title="인터넷 없이 보는 악보" back="/more">
      <div className="max-w-2xl">
        <p className="text-sm text-muted">곡 화면에서 고른 악보만 이 기기에 저장됩니다. 30일 동안 한 번도 접속하지 않으면 열리지 않고, 로그아웃하거나 다른 계정으로 로그인하면 지워집니다.</p>
        {v.away && <p className="mt-3 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn" role="status">지금은 인터넷이 끊겨 있어 저장한 악보만 볼 수 있습니다. 바꾼 내용은 다시 연결된 뒤에 저장하세요.</p>}
        <ul className="mt-4 border-t border-line">{v.kept.map((k) => <li key={k.id} className="flex items-center gap-2 border-b border-line py-2"><Link className="min-w-0 flex-1 py-1" to={`/practice/${k.id}`}><span className="song block truncate">{k.title}</span><span className="text-sm text-muted">{bytes(k.bytes)}, {when(k.saved_at)} 저장</span></Link><Link className="btn btn-small" to={`/stand/${k.id}`}>보면대</Link><button className="iconbtn" aria-label={`${k.title} 이 기기에서 지우기`} onClick={() => void dropScore(k.id)}><Icon name="close" size={18} /></button></li>)}</ul>
        {v.kept.length ? <div className="mt-4 flex items-center justify-between text-sm text-muted"><span>모두 {bytes(total)}</span><button className="btn btn-small" onClick={() => setAsk(true)}>모두 지우기</button></div> : <p className="py-8 text-center text-muted">저장한 악보가 없습니다. 곡을 열고 악보의 더 보기에서 이 기기에 저장을 누르세요.</p>}
      </div>
      {ask && <Confirm text="이 기기에 저장한 악보를 모두 지울까요? 서버의 악보는 그대로입니다." yes="모두 지우기" onYes={() => void wipeOffline()} onClose={() => setAsk(false)} />}
    </Page>
  );
}
