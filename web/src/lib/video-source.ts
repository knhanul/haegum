import type HlsType from "hls.js";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { isPhone } from "./phone";

export type Quality = "auto" | "720" | "480" | "original";
export const qualityNames: Record<Quality, string> = { auto: "자동", 480: "데이터 절약", 720: "고화질", original: "원본" };
const KEY = "haegum.quality";
function initial(): Quality {
  if (!isPhone()) return "original"; // PC 와 태블릿은 원본 그대로
  const v = localStorage.getItem(KEY);
  return v !== null && v in qualityNames ? (v as Quality) : "auto";
}
// 아이폰과 사파리는 HLS 를 스스로 재생한다. 안드로이드 크롬도 된다고 답하지만 버퍼를 길게 잡으려고 hls.js 를 쓴다
const native = () => navigator.vendor.startsWith("Apple") && document.createElement("video").canPlayType("application/vnd.apple.mpegurl") !== "";

/**
 * 영상 주소를 고른다. 스마트폰은 용량을 줄인 변환본(HLS)을, 변환본이 없으면 원본을 쓴다.
 * 원본과 아이폰은 src 로, 그 밖의 변환본은 hls.js 로 붙인다.
 */
export function useVideoSource(video: RefObject<HTMLVideoElement | null>, id: string | null | undefined, onFatal: () => void) {
  const [quality, setQualityState] = useState<Quality>(initial), [round, setRound] = useState(0);
  const base = id ? `/api/v1/videos/${id}` : undefined, stream = base && `${base}/stream`;
  const [src, setSrc] = useState<string | undefined>(quality === "original" ? stream : undefined);
  const [mobile, setMobile] = useState<boolean | null>(null); // 변환본이 있는지. 아직 모르면 null
  const fatal = useRef(onFatal);
  fatal.current = onFatal;

  useEffect(() => {
    if (!base) return;
    if (quality === "original") { setSrc(stream); return; }
    let live = true, hls: HlsType | undefined;
    const url = `${base}/hls/${quality === "auto" ? "master" : quality}.m3u8`;
    void (async () => {
      const found = await fetch(url, { method: "HEAD" }).then((r) => r.ok, () => false);
      if (!live) return;
      setMobile(found);
      if (!found) return setSrc(stream);
      if (native()) return setSrc(url);
      const Hls = await import("hls.js/light").then((m) => m.default, () => null);
      if (!live) return;
      if (!Hls?.isSupported() || !video.current) return setSrc(stream);
      // 통신이 잠깐 끊겨도 이어지도록 미리 넉넉히 받는다. CSP 때문에 blob 작업자는 쓰지 않는다
      const h = (hls = new Hls({ enableWorker: false, maxBufferLength: 90, maxMaxBufferLength: 180, backBufferLength: 120 }));
      let recovered = false;
      h.on(Hls.Events.ERROR, (_, d) => {
        if (!d.fatal) return;
        if (d.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) { recovered = true; h.recoverMediaError(); return; }
        h.stopLoad();
        fatal.current();
      });
      h.loadSource(url);
      h.attachMedia(video.current);
    })();
    return () => { live = false; hls?.destroy(); setSrc(undefined); };
  }, [base, stream, quality, round, video]);

  const setQuality = useCallback((q: Quality) => { try { localStorage.setItem(KEY, q); } catch { /* 이번만 적용한다 */ } setQualityState(q); }, []);
  /** 처음부터 다시 연결한다 */
  const reload = useCallback(() => { if (video.current?.getAttribute("src") === stream) video.current!.load(); else setRound((n) => n + 1); }, [stream, video]);
  return { src, stream, quality, mobile, setQuality, reload };
}
