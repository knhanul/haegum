import { useEffect, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { api, get, useGet } from "../lib/api";
import { bytes, clock, plain, when } from "../lib/format";
import type { AdminFile, Course, Lesson, LessonDocument, ScanItem, ScanRun, StorageStatus, Suggestion } from "../lib/types";
import { usePhone } from "../lib/phone";
import { pendingTakes } from "../audio/recorder";
import { Chips, Confirm, Failed, Icon, Loading, Page } from "../components/ui";
import { lessonLabel } from "../components/lesson-row";
import { useSession } from "../app";
import { ConverterSettings, HaegumSettings, KeySettings, SoundSettings, Trash } from "./settings-practice";
import { setLook, useLook, type Frame, type Theme } from "../lib/look";
import advanced from "../../../data/advanced-textbook-mapping.json";
import intermediate from "../../../data/intermediate-textbook-mapping.json";

const tabs = [["look", "화면"], ["sound", "소리와 마이크"], ["haegum", "해금"], ["keys", "단축키와 페달"], ["library", "강의 자료"], ["convert", "악보 변환기"], ["trash", "휴지통"], ["account", "재생과 계정"]] as const;

export function SettingsPage() {
  const { me, settings, saveSettings, logout } = useSession();
  const [params, setParams] = useSearchParams();
  const [keep, setKeep] = useState(0); // 로그아웃 앞에 알려 줄, 아직 올리지 못한 녹음 수
  const [version, setVersion] = useState(0); // 스캔이나 편집 뒤에 아래 목록을 다시 읽는다
  const changed = () => setVersion((v) => v + 1);
  const tab = params.get("lesson") ? "library" : tabs.some(([k]) => k === params.get("tab")) ? params.get("tab")! : "look";
  const phone = usePhone(), list = phone && !params.get("tab") && !params.get("lesson");
  if (list) return (
    <Page title="설정" back="/more">
      <ul className="overflow-hidden rounded-2xl bg-tint">{tabs.map(([k, n]) => <li key={k} className="border-b border-line last:border-0"><Link className="flex min-h-14 items-center gap-3 px-4 active:bg-blue-soft" to={`/settings?tab=${k}`}><span className="flex-1 font-semibold">{n}</span><span className="text-muted"><Icon name="right" size={18} /></span></Link></li>)}</ul>
      <Link className="btn mt-4 w-full" to="/videos">동영상 관리</Link>
    </Page>
  );
  return (
    <Page title={phone ? tabs.find(([k]) => k === tab)![1] : "설정"} back="/settings">
      {!phone && <div className="mb-8 flex gap-2 overflow-x-auto pb-1" role="tablist">{tabs.map(([k, n]) => <button key={k} role="tab" aria-selected={tab === k} className="chip flex-none" onClick={() => setParams({ tab: k }, { replace: true })}>{n}</button>)}</div>}
      {tab === "look" && <LookSettings />}{tab === "sound" && <SoundSettings />}{tab === "haegum" && <HaegumSettings />}{tab === "keys" && <KeySettings />}{tab === "trash" && <Trash />}{tab === "convert" && <ConverterSettings />}
      {tab === "library" && <div className="grid gap-12">
        <p className="-mb-6 flex flex-wrap items-center gap-2 text-muted">연주 구간을 정하거나 강의별 악보를 넣으려면 <Link className="btn btn-small" to="/videos">동영상 관리</Link></p>
        <Storage onApplied={changed} />
        <Courses key={`c${version}`} />
        <LessonEditor key={`l${version}`} initial={params.get("lesson")} />
        <Mapping key={`m${version}`} onApplied={changed} />
      </div>}
      {tab === "account" && <section>
          <h2 className="mb-3 text-xl">재생과 계정</h2>
          <label className="flex max-w-xs items-center gap-3">처음 여는 강의의 속도
            <select className="field w-28" value={settings.default_rate} onChange={(e) => saveSettings({ default_rate: Number(e.target.value) })}>
              {[0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.25, 1.5, 2].map((r) => <option key={r} value={r}>{r}배속</option>)}
            </select>
          </label>
          <p className="mt-5 text-muted">{me.nickname ? `${me.nickname} 님으로 로그인했습니다.` : "누니 ID로 로그인했습니다."} {when(me.expires_at)}에 다시 로그인해야 합니다.</p>
          <button className="btn mt-3" onClick={() => void pendingTakes().then((l) => (l.length ? setKeep(l.length) : logout()))}>로그아웃</button>
          {keep > 0 && <Confirm text={`아직 올리지 못한 녹음 ${keep}개가 이 기기에만 있습니다. 로그아웃해도 지우지는 않지만, 다시 로그인해 녹음 화면에서 올려야 다른 기기에서도 들을 수 있습니다.`} yes="로그아웃" onYes={logout} onClose={() => setKeep(0)} />}
        </section>}
    </Page>
  );
}

function LookSettings() {
  const v = useLook();
  return <section className="grid max-w-xl gap-6">
    <div><h2 className="mb-2 text-base">밝기</h2><Chips label="밝기" options={[["auto", "기기 설정대로"], ["light", "밝게"], ["dark", "어둡게"]] as [Theme, string][]} value={v.theme} onChange={(theme) => setLook({ theme })} /></div>
    <div><h2 className="mb-2 text-base">화면 틀</h2><Chips label="화면 틀" options={[["auto", "화면 크기에 맞게"], ["pc", "PC"], ["tablet", "태블릿"], ["phone", "휴대폰"]] as [Frame, string][]} value={v.frame} onChange={(frame) => setLook({ frame })} /><p className="mt-2 text-sm text-muted">이 기기에만 적용됩니다. 태블릿에서 PC 틀이나 휴대폰 틀을 골라 고정할 때 쓰세요. PC 브라우저에서는 창 크기를 따릅니다.</p></div>
  </section>;
}

const useRun = () => {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await fn(); } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };
  return { error, busy, run };
};

// ---- NAS 와 스캔 ----

const scanState: Record<ScanRun["state"], string> = { running: "진행 중", ready: "확인 대기", applied: "반영함", failed: "실패", superseded: "새 스캔으로 대체됨" };

function Storage({ onApplied }: { onApplied: () => void }) {
  const { data, error, reload } = useGet<StorageStatus>("/admin/storage/status");
  const [scan, setScan] = useState<(ScanRun & { items: ScanItem[] }) | null>(null);
  const [result, setResult] = useState("");
  const act = useRun();
  const watch = async (id: string) => {
    for (;;) {
      const s = await get<ScanRun & { items: ScanItem[] }>(`/admin/scans/${id}`);
      setScan(s);
      if (s.state !== "running") return;
      await new Promise((r) => setTimeout(r, 700));
    }
  };
  const start = () => act.run(async () => {
    setResult("");
    const { id } = await api<{ id: string }>("POST", "/admin/scans");
    await watch(id);
    reload();
  });
  // 확인하지 않고 나갔던 미리보기를 다시 보여 준다
  useEffect(() => {
    const s = data?.last_scan;
    if (s && !scan && (s.state === "ready" || s.state === "running")) void act.run(() => watch(s.id));
  }, [data]);

  if (error) return <section><h2 className="mb-3 text-xl">NAS 연결</h2><Failed message={error} retry={reload} /></section>;
  if (!data) return <section><h2 className="mb-3 text-xl">NAS 연결</h2><Loading what="NAS 상태를 확인하는 중입니다" /></section>;
  const s = data.storage, ok = s.state === "ok";
  const last = data.last_scan, good = data.last_successful_scan;
  return (
    <section>
      <h2 className="mb-3 text-xl">NAS 연결</h2>
      <div className="rounded-2xl border border-line p-5">
        <p className="flex flex-wrap items-center gap-2"><span className={`badge ${ok ? "badge-good" : "badge-bad"}`}>{ok ? "연결됨" : "연결 안 됨"}</span>{!ok && <span>{data.message}</span>}</p>
        <dl className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
          <dt className="text-muted">마지막 연결 성공</dt><dd>{s.last_ok_at ? when(s.last_ok_at) : "서버를 시작한 뒤 아직 없음"}</dd>
          <dt className="text-muted">마지막 스캔 시도</dt><dd>{last ? `${when(last.started_at)} · ${scanState[last.state]}${last.error ? ` · ${last.error}` : ""}` : "없음"}</dd>
          <dt className="text-muted">마지막으로 성공한 스캔</dt><dd>{good ? `${when(good.started_at)} · 영상 ${good.counts.videos}개, PDF ${good.counts.documents}개` : "없음"}</dd>
          <dt className="text-muted">등록한 자료</dt><dd>{Object.values(data.media).reduce((a, b) => a + b, 0)}개{data.media.pending ? ` · 분석 대기 ${data.media.pending}개` : ""}{data.media.missing ? ` · NAS 에 없음 ${data.media.missing}개` : ""}{data.media.failed ? ` · 확인 필요 ${data.media.failed}개` : ""}</dd>
        </dl>
        <div className="mt-4 flex flex-wrap gap-2">
          <button className="btn btn-primary" disabled={act.busy} onClick={start}>{act.busy ? "스캔하는 중" : "NAS 스캔하기"}</button>
          <button className="btn" onClick={reload}>상태 새로고침</button>
        </div>
      </div>
      <div className="mt-3 grid gap-3">
        {act.error && <Failed message={act.error} />}
        {scan?.state === "failed" && <Failed message={`${scan.error} 등록한 강의와 기록은 그대로입니다.`} />}
        {result && <p className="notice" role="status">{result}</p>}
        {scan?.state === "ready" && <ScanPreview key={scan.id} scan={scan} onDone={(m) => { setScan(null); setResult(m); reload(); onApplied(); }} />}
      </div>
    </section>
  );
}

interface Choice { action: string; media_id?: string; suggestion?: Suggestion }
const changeLabel = { new: "새 파일", changed: "바뀐 파일", returned: "돌아온 파일", missing: "없어진 파일" };

function ScanPreview({ scan, onDone }: { scan: ScanRun & { items: ScanItem[] }; onDone: (message: string) => void }) {
  const [choice, setChoice] = useState<Record<string, Choice>>(() => Object.fromEntries(scan.items.map((i) => [i.id, { action: i.default_action, suggestion: i.suggestion }])));
  const [show, setShow] = useState<"check" | "all">("check");
  const act = useRun();
  const c = scan.counts;
  const needs = (i: ScanItem) => !!i.reasons?.length || !!i.duplicate_of || !!i.relink?.length || i.change === "missing";
  const review = scan.items.filter(needs);
  const items = show === "check" && review.length ? review : scan.items;
  const put = (id: string, v: Partial<Choice>) => setChoice((s) => ({ ...s, [id]: { ...s[id], ...v } }));
  const apply = () => act.run(async () => {
    const decisions = scan.items.map((i) => ({ item_id: i.id, action: choice[i.id].action, media_id: choice[i.id].media_id ?? "", suggestion: choice[i.id].action === "add" ? choice[i.id].suggestion ?? null : null }));
    const r = await api<Record<string, number>>("POST", `/admin/scans/${scan.id}/apply`, { decisions });
    onDone(`반영했습니다. 추가 ${r.added}, 갱신 ${r.updated}, 다시 연결 ${r.relinked}, 없어짐 표시 ${r.missing}, 건너뜀 ${r.skipped}`);
  });
  if (!scan.items.length) return <p className="notice" role="status">바뀐 것이 없습니다. 파일 {c.found}개가 등록한 내용과 같습니다.</p>;
  const adding = scan.items.filter((i) => choice[i.id].action === "add").length;
  return (
    <div className="rounded-2xl border border-line p-4 sm:p-5">
      <h3 className="text-lg">바뀐 내용 확인</h3>
      <p className="mt-1 text-muted">새 파일 {c.new}개, 바뀐 파일 {c.changed}개, 없어진 파일 {c.missing}개{c.duplicate > 0 && `, 중복 후보 ${c.duplicate}개`}. 반영하기 전에는 아무것도 바뀌지 않습니다.</p>
      {review.length > 0 && (
        <div className="mt-3 flex gap-2">
          <button className="chip" aria-pressed={show === "check"} onClick={() => setShow("check")}>확인할 것 {review.length}</button>
          <button className="chip" aria-pressed={show === "all"} onClick={() => setShow("all")}>전체 {scan.items.length}</button>
        </div>
      )}
      <ul className="mt-3 max-h-[60dvh] overflow-auto border-y border-line">
        {items.map((i) => {
          const v = choice[i.id], g = v.suggestion;
          return (
            <li key={i.id} className="grid gap-2 border-b border-line py-3 last:border-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="badge">{changeLabel[i.change]}</span>
                <span className="font-semibold">{i.name}</span>
                <span className="text-sm text-muted">{i.folder && `${i.folder} · `}{i.kind === "document" ? "PDF" : "영상"} · {bytes(i.size_bytes)}</span>
              </div>
              {(i.reasons?.length || i.duplicate_of) && <p className="text-sm text-warn">{[...(i.reasons ?? []), ...(i.duplicate_of ? [`같은 파일로 보임: ${i.duplicate_of}`] : [])].join(" · ")}</p>}
              <div className="flex flex-wrap items-center gap-2">
                <select className="field field-small w-auto" aria-label={`${i.name} 처리`} value={v.action === "relink" ? `relink:${v.media_id}` : v.action}
                  onChange={(e) => { const [action, media_id] = e.target.value.split(":"); put(i.id, { action, media_id }); }}>
                  {i.change === "new" && <option value="add">새로 등록</option>}
                  {(i.change === "changed" || i.change === "returned") && <option value="update">갱신</option>}
                  {i.change === "missing" && <option value="missing">없음으로 표시(기록 유지)</option>}
                  {i.relink?.map((r) => <option key={r.media_id} value={`relink:${r.media_id}`}>기존 자료에 연결: {r.name} ({r.reason})</option>)}
                  <option value="skip">이번에는 건너뛰기</option>
                </select>
                {v.action === "add" && g && (
                  <>
                    <input className="field field-small w-28" aria-label="과정" title="과정" value={g.course_title} onChange={(e) => put(i.id, { suggestion: { ...g, course_title: e.target.value } })} />
                    <select className="field field-small w-auto" aria-label="강의 구분" value={g.lesson_type} onChange={(e) => put(i.id, { suggestion: { ...g, lesson_type: e.target.value as Suggestion["lesson_type"] } })}><option value="lecture">강의</option><option value="performance">연주</option></select>
                    <label className="flex items-center gap-1 text-sm"><input className="field field-small w-16" inputMode="numeric" aria-label="강의 번호" value={g.lesson_no ?? ""} onChange={(e) => put(i.id, { suggestion: { ...g, lesson_no: Number(e.target.value.replace(/\D/g, "")) || null } })} />강</label>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {act.error && <div className="mt-3"><Failed message={act.error} /></div>}
      <button className="btn btn-primary mt-4" disabled={act.busy} onClick={apply}>{adding ? `${adding}개 등록하고 반영하기` : "반영하기"}</button>
    </div>
  );
}

// ---- 과정 ----

function Courses() {
  const { data, error, reload } = useGet<Course[]>("/courses?include_disabled=1");
  const [title, setTitle] = useState("");
  const act = useRun();
  return (
    <section>
      <h2 className="mb-3 text-xl">과정</h2>
      {error ? <Failed message={error} retry={reload} /> : !data ? <Loading /> : (
        <ul className="grid gap-2">{data.map((c) => <CourseRow key={c.id} course={c} onSaved={reload} />)}</ul>
      )}
      <form className="mt-3 flex max-w-md gap-2" onSubmit={(e) => { e.preventDefault(); void act.run(async () => { await api("POST", "/admin/courses", { title }); setTitle(""); reload(); }); }}>
        <input className="field" placeholder="새 과정 이름" aria-label="새 과정 이름" value={title} onChange={(e) => setTitle(e.target.value)} />
        <button className="btn" disabled={!title.trim() || act.busy}>과정 추가</button>
      </form>
      {act.error && <div className="mt-2"><Failed message={act.error} /></div>}
    </section>
  );
}

function CourseRow({ course: c, onSaved }: { course: Course; onSaved: () => void }) {
  const [title, setTitle] = useState(c.title);
  const [order, setOrder] = useState(String(c.sort_order));
  const act = useRun();
  const dirty = title !== c.title || order !== String(c.sort_order);
  const save = (body: object) => act.run(async () => { await api("PATCH", `/admin/courses/${c.id}`, body); onSaved(); });
  return (
    <li>
      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); void save({ title, sort_order: Number(order) || 0 }); }}>
        <input className="field field-small w-48" aria-label="과정 이름" value={title} onChange={(e) => setTitle(e.target.value)} />
        <label className="flex items-center gap-1 text-sm text-muted">순서<input className="field field-small w-16" inputMode="numeric" value={order} onChange={(e) => setOrder(e.target.value.replace(/\D/g, ""))} /></label>
        <span className="text-sm text-muted">강의 {c.lecture_count} · 연주 {c.performance_count}</span>
        {dirty && <button className="btn btn-small btn-primary" disabled={act.busy}>저장</button>}
        <button type="button" className="btn btn-small" disabled={act.busy} onClick={() => save({ enabled: !c.enabled })}>{c.enabled ? "숨기기" : "다시 보이기"}</button>
      </form>
      {act.error && <Failed message={act.error} />}
    </li>
  );
}

// ---- 강의와 교재 연결 ----

function LessonEditor({ initial }: { initial: string | null }) {
  const courses = useGet<Course[]>("/courses?include_disabled=1");
  const [course, setCourse] = useState("");
  const [open, setOpen] = useState(initial ?? "");
  const [q, setQ] = useState("");
  const first = useGet<Lesson>(initial && !course ? `/lessons/${initial}` : null);
  useEffect(() => { if (first.data) setCourse(first.data.course_id); }, [first.data]);
  const lessons = useGet<Lesson[]>(course ? `/courses/${course}/lessons?include_disabled=1` : null);
  const files = useGet<AdminFile[]>("/admin/storage/files");
  const list = (lessons.data ?? []).filter((l) => plain(l.title + l.song_title).includes(plain(q)));
  return (
    <section id="lessons">
      <h2 className="mb-3 text-xl">강의와 교재 연결</h2>
      <div className="grid max-w-2xl gap-2 sm:grid-cols-2">
        <select className="field" aria-label="편집할 과정" value={course} onChange={(e) => { setCourse(e.target.value); setOpen(""); }}>
          <option value="">과정을 고르세요</option>{courses.data?.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
        </select>
        {course && <input className="field" type="search" placeholder="강의 찾기" aria-label="편집할 강의 찾기" value={q} onChange={(e) => setQ(e.target.value)} />}
      </div>
      {(lessons.error || files.error) && <div className="mt-3"><Failed message={lessons.error || files.error} retry={() => { lessons.reload(); files.reload(); }} /></div>}
      <ul className="mt-3">
        {list.map((l) => (
          <li key={l.id} className="border-b border-line">
            <button className="flex w-full items-center gap-3 rounded-xl py-3 text-left hover:bg-tint" aria-expanded={open === l.id} onClick={() => setOpen(open === l.id ? "" : l.id)}>
              <span className="w-16 flex-none font-bold text-blue-dark">{lessonLabel(l) || "연주"}</span>
              <span className="min-w-0 flex-1">{l.title}{l.song_title && l.song_title !== l.title && <span className="text-muted"> · {l.song_title}</span>}</span>
              {!l.enabled && <span className="badge">숨김</span>}
              <span className="text-sm text-muted">{l.document_count ? `교재 ${l.document_count}` : "교재 없음"}</span>
            </button>
            {open === l.id && files.data && <LessonForm lesson={l} courses={courses.data ?? []} files={files.data} onSaved={lessons.reload} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

const Labeled = ({ label, children }: { label: string; children: ReactNode }) => <label className="block text-sm text-muted">{label}<span className="mt-1 block text-ink">{children}</span></label>;
const digits = (s: string) => s.replace(/\D/g, "");

function LessonForm({ lesson: l, courses, files, onSaved }: { lesson: Lesson; courses: Course[]; files: AdminFile[]; onSaved: () => void }) {
  const [f, setF] = useState({ title: l.title, song_title: l.song_title, course_id: l.course_id, lesson_type: l.lesson_type, lesson_no: String(l.lesson_no ?? ""), part_no: String(l.part_no ?? ""), week_no: String(l.week_no ?? ""), video_id: l.video?.id ?? "", enabled: l.enabled });
  const [sort, setSort] = useState("");
  const [saved, setSaved] = useState(false);
  const act = useRun();
  const put = (v: Partial<typeof f>) => { setSaved(false); setF({ ...f, ...v }); };
  const save = () => act.run(async () => {
    await api("PATCH", `/admin/lessons/${l.id}`, {
      title: f.title, song_title: f.song_title, course_id: f.course_id, lesson_type: f.lesson_type, lesson_no: Number(f.lesson_no) || 0, part_no: Number(f.part_no) || 0, week_no: Number(f.week_no) || 0,
      ...(f.video_id ? { video_id: f.video_id } : {}), ...(sort ? { sort_order: Number(sort) } : {}), enabled: f.enabled,
    });
    setSaved(true);
    onSaved();
  });
  return (
    <div className="mb-4 rounded-2xl bg-tint p-4">
      <form className="grid gap-3 sm:grid-cols-6" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="sm:col-span-3"><Labeled label="제목"><input className="field" value={f.title} onChange={(e) => put({ title: e.target.value })} /></Labeled></div>
        <div className="sm:col-span-3"><Labeled label="곡명"><input className="field" value={f.song_title} onChange={(e) => put({ song_title: e.target.value })} /></Labeled></div>
        <div className="sm:col-span-2"><Labeled label="과정"><select className="field" value={f.course_id} onChange={(e) => put({ course_id: e.target.value })}>{courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</select></Labeled></div>
        <Labeled label="구분"><select className="field" value={f.lesson_type} onChange={(e) => put({ lesson_type: e.target.value as Lesson["lesson_type"] })}><option value="lecture">강의</option><option value="performance">연주</option></select></Labeled>
        <Labeled label="강 번호"><input className="field" inputMode="numeric" value={f.lesson_no} onChange={(e) => put({ lesson_no: digits(e.target.value) })} /></Labeled>
        <Labeled label="파트"><input className="field" inputMode="numeric" value={f.part_no} onChange={(e) => put({ part_no: digits(e.target.value) })} /></Labeled>
        <Labeled label="주차"><input className="field" inputMode="numeric" value={f.week_no} onChange={(e) => put({ week_no: digits(e.target.value) })} /></Labeled>
        <div className="sm:col-span-4"><Labeled label="영상"><select className="field" value={f.video_id} onChange={(e) => put({ video_id: e.target.value })}>
          {!f.video_id && <option value="">없음</option>}
          {files.filter((x) => x.kind === "video").map((x) => <option key={x.id} value={x.id}>{x.name}{x.duration_ms ? ` (${clock(x.duration_ms)})` : ""}{x.status === "missing" ? " · NAS 에 없음" : ""}</option>)}
        </select></Labeled></div>
        <div className="sm:col-span-2"><Labeled label="순서 직접 정하기"><input className="field" inputMode="numeric" placeholder={`지금 ${l.sort_order}`} value={sort} onChange={(e) => setSort(digits(e.target.value))} /></Labeled></div>
        <label className="flex min-h-11 items-center gap-2 sm:col-span-6"><input type="checkbox" className="size-5" checked={f.enabled} onChange={(e) => put({ enabled: e.target.checked })} />강의 목록에 보이기</label>
        <div className="flex items-center gap-3 sm:col-span-6"><button className="btn btn-primary" disabled={act.busy}>강의 저장</button>{saved && <span role="status" className="text-sm">저장했습니다</span>}</div>
      </form>
      {act.error && <div className="mt-3"><Failed message={act.error} /></div>}
      <DocumentEditor lessonId={l.id} books={files.filter((x) => x.kind === "document")} onSaved={onSaved} />
    </div>
  );
}

interface DocRow { id: string; document_id: string; start: string; end: string; score: string }

function DocumentEditor({ lessonId, books, onSaved }: { lessonId: string; books: AdminFile[]; onSaved: () => void }) {
  const docs = useGet<LessonDocument[]>(`/lessons/${lessonId}/documents`);
  const [rows, setRows] = useState<DocRow[] | null>(null);
  const [saved, setSaved] = useState(false);
  const act = useRun();
  useEffect(() => { if (docs.data) setRows(docs.data.map((d) => ({ id: d.id, document_id: d.document_id, start: String(d.start_page), end: String(d.end_page), score: String(d.score_page ?? "") }))); }, [docs.data]);
  if (docs.error) return <Failed message={docs.error} retry={docs.reload} />;
  if (!rows) return null;
  const put = (i: number, v: Partial<DocRow>) => { setSaved(false); setRows(rows.map((r, j) => (j === i ? { ...r, ...v } : r))); };
  const save = () => act.run(async () => {
    const documents = rows.map((r) => {
      const old = docs.data?.find((d) => d.id === r.id);
      const start = Number(r.start), end = Number(r.end);
      const keep = old && old.default_page >= start && old.default_page <= end ? old.default_page : null;
      return { id: r.id, document_id: r.document_id, start_page: start, end_page: end, score_page: Number(r.score) || null, default_page: keep };
    });
    docs.set(await api<LessonDocument[]>("PUT", `/admin/lessons/${lessonId}/documents`, { documents }));
    setSaved(true);
    onSaved();
  });
  return (
    <div className="mt-5 border-t border-edge pt-4">
      <h3 className="mb-2">연결한 교재</h3>
      {!books.length && <p className="text-sm text-muted">등록한 PDF 가 없습니다. 먼저 NAS 를 스캔해 주세요.</p>}
      <ul className="grid gap-2">
        {rows.map((r, i) => (
          <li key={r.id || `new-${i}`} className="flex flex-wrap items-center gap-2">
            <select className="field field-small w-auto max-w-full" aria-label="교재" value={r.document_id} onChange={(e) => put(i, { document_id: e.target.value })}>{books.map((b) => <option key={b.id} value={b.id}>{b.name}{b.page_count ? ` (${b.page_count}쪽)` : ""}</option>)}</select>
            {([["start", "시작"], ["end", "끝"], ["score", "악보"]] as const).map(([k, label]) => <label key={k} className="flex items-center gap-1 text-sm">{label}<input className="field field-small w-16" inputMode="numeric" value={r[k]} onChange={(e) => put(i, { [k]: digits(e.target.value) })} />쪽</label>)}
            <button className="btn btn-small" onClick={() => { setSaved(false); setRows(rows.filter((_, j) => j !== i)); }}>빼기</button>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button className="btn btn-small" disabled={!books.length} onClick={() => setRows([...rows, { id: "", document_id: books[0].id, start: "", end: "", score: "" }])}>교재 추가</button>
        <button className="btn btn-small btn-primary" disabled={act.busy || rows.some((r) => !r.start || !r.end)} onClick={save}>교재 저장</button>
        {saved && <span role="status" className="text-sm">저장했습니다</span>}
      </div>
      {act.error && <div className="mt-2"><Failed message={act.error} /></div>}
    </div>
  );
}

// ---- 매핑 가져오기 ----

interface MappingRow { lesson_no: number; start_page: number; end_page: number; score_page: number | null; song_title: string; lesson_title?: string; state: "new" | "unchanged" | "error"; error?: string }

function Mapping({ onApplied }: { onApplied: () => void }) {
  const courses = useGet<Course[]>("/courses");
  const books = useGet<AdminFile[]>("/admin/storage/files?kind=document");
  const [course, setCourse] = useState("");
  const [book, setBook] = useState("");
  const [source, setSource] = useState<{ name: string; format: string; content: string } | null>(null);
  const [rows, setRows] = useState<MappingRow[] | null>(null);
  const act = useRun();
  const send = (apply: boolean) => act.run(async () => {
    const r = await api<{ applied: boolean; rows: MappingRow[] }>("POST", "/admin/document-mappings/import", { course_id: course, document_id: book, format: source!.format, content: source!.content, apply });
    setRows(r.rows);
    if (r.applied) onApplied();
  });
  const bad = rows?.filter((r) => r.state === "error").length ?? 0, fresh = rows?.filter((r) => r.state === "new").length ?? 0;
  const pick = (v: typeof source) => { setSource(v); setRows(null); };
  return (
    <section>
      <h2 className="mb-1 text-xl">교재 쪽 한꺼번에 연결하기</h2>
      <p className="mb-3 text-muted">과정과 PDF 를 고른 뒤 쪽 번호 표를 가져옵니다. 강의 하나만 고치려면 위의 강의 편집을 쓰세요.</p>
      <div className="grid max-w-2xl gap-2 sm:grid-cols-2">
        <select className="field" aria-label="연결할 과정" value={course} onChange={(e) => { setCourse(e.target.value); setRows(null); }}><option value="">과정을 고르세요</option>{courses.data?.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</select>
        <select className="field" aria-label="연결할 PDF" value={book} onChange={(e) => { setBook(e.target.value); setRows(null); }}><option value="">교재 PDF 를 고르세요</option>{books.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
        {[intermediate, advanced].map((t) => <button key={t.title} className="btn" aria-pressed={source?.name === t.title} onClick={() => pick({ name: t.title, format: "json", content: JSON.stringify(t) })}>{t.title} 표 쓰기</button>)}
        <label className="btn sm:col-span-2">CSV·JSON 파일 고르기
          <input type="file" accept=".csv,.json" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; if (f) pick({ name: f.name, format: f.name.toLowerCase().endsWith(".json") ? "json" : "csv", content: await f.text() }); }} />
        </label>
      </div>
      <button className="btn btn-primary mt-3" disabled={!course || !book || !source || act.busy} onClick={() => send(false)}>{source ? `${source.name} 미리보기` : "미리보기"}</button>
      {act.error && <div className="mt-3"><Failed message={act.error} /></div>}
      {rows && (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[520px] text-left">
            <thead><tr className="border-b border-line text-sm text-muted"><th className="py-2">강의</th><th>쪽</th><th>악보</th><th>곡명</th><th>결과</th></tr></thead>
            <tbody>{rows.map((r, i) => (
              <tr key={i} className="border-b border-line"><td className="py-2">{r.lesson_no}강</td><td>{r.start_page}~{r.end_page}</td><td>{r.score_page ?? "-"}</td><td>{r.song_title}</td>
                <td>{r.state === "error" ? <span className="text-bad">{r.error}</span> : r.state === "unchanged" ? "이미 연결됨" : `${r.lesson_title}에 연결`}</td></tr>
            ))}</tbody>
          </table>
          {bad > 0 ? <p className="mt-3 text-bad">{bad}줄을 고쳐야 반영할 수 있습니다.</p> : fresh > 0 && <button className="btn btn-primary mt-3" disabled={act.busy} onClick={() => send(true)}>{fresh}개 연결하기</button>}
        </div>
      )}
    </section>
  );
}
