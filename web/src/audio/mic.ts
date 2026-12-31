import { useCallback, useEffect, useRef, useState } from "react";
import type { Frame } from "../pitch/yin";
import { wake } from "./engine";

export type MicState = "off" | "asking" | "on" | "denied" | "missing" | "lost" | "unsupported";
export const micText: Record<MicState, string> = {
  off: "", asking: "브라우저가 마이크를 써도 되는지 묻고 있습니다. 허용을 눌러 주세요.", on: "",
  denied: "마이크 사용이 막혀 있습니다. 주소창 왼쪽의 사이트 설정에서 마이크를 허용한 뒤 다시 눌러 주세요.",
  missing: "마이크를 찾지 못했습니다. 연결을 확인해 주세요.", lost: "마이크 연결이 끊겼습니다. 다시 켜 주세요.", unsupported: "이 브라우저는 마이크를 쓸 수 없습니다.",
};
type Raw = (t: number, x: Float32Array) => void;

/** 마이크는 하나만 연다. 쓰는 화면이 모두 놓으면 장치도 바로 놓는다 */
class Mic {
  state: MicState = "off";
  stream: MediaStream | null = null;
  private users = new Set<object>();
  private subs = new Set<() => void>();
  readonly frames = new Set<(f: Frame[]) => void>();
  readonly raw = new Set<Raw>();
  private nodes: { src: MediaStreamAudioSourceNode; cap: AudioWorkletNode; worker: Worker } | null = null;
  private opening: Promise<boolean> | null = null;
  device = "";

  subscribe(f: () => void) { this.subs.add(f); return () => { this.subs.delete(f); }; }
  private set(s: MicState) { this.state = s; this.subs.forEach((f) => f()); }
  open(user: object): Promise<boolean> {
    this.users.add(user);
    if (this.state === "on") return Promise.resolve(true);
    return (this.opening ??= this.start().finally(() => { this.opening = null; }));
  }
  private async start(): Promise<boolean> {
    if (!navigator.mediaDevices?.getUserMedia || !("AudioWorkletNode" in window)) { this.set("unsupported"); return false; }
    this.set("asking");
    try {
      const c = await wake();
      // 음정과 박자를 재려면 브라우저의 소리 다듬기를 꺼야 한다
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1, ...(this.device ? { deviceId: this.device } : {}) } });
      await c.audioWorklet.addModule("/worklets/capture.js");
      const worker = new Worker(new URL("../pitch/worker.ts", import.meta.url), { type: "module" });
      worker.postMessage({ rate: c.sampleRate });
      worker.onmessage = (e: MessageEvent<Frame[]>) => this.frames.forEach((f) => f(e.data));
      const src = c.createMediaStreamSource(this.stream), cap = new AudioWorkletNode(c, "capture", { numberOfOutputs: 0 });
      cap.port.onmessage = (e: MessageEvent<{ t: number; x: Float32Array }>) => { this.raw.forEach((f) => f(e.data.t, e.data.x)); worker.postMessage(e.data, [e.data.x.buffer]); };
      src.connect(cap);
      this.nodes = { src, cap, worker };
      this.stream.getAudioTracks()[0].onended = () => { this.release(); this.set("lost"); };
      if (!this.users.size) { this.release(); this.set("off"); return false; } // 묻는 사이에 화면을 떠남
      this.set("on");
      return true;
    } catch (e) {
      this.release();
      const n = (e as Error).name;
      this.set(n === "NotAllowedError" || n === "SecurityError" ? "denied" : "missing");
      return false;
    }
  }
  private release() {
    this.stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    this.nodes?.src.disconnect(); this.nodes?.cap.port.close(); this.nodes?.worker.terminate();
    this.nodes = null; this.stream = null;
  }
  close(user: object) {
    if (!this.users.delete(user) || this.users.size) return;
    this.release();
    if (this.state !== "asking") this.set("off");
  }
}
export const mic = new Mic();

export function useMic(onFrames?: (f: Frame[]) => void) {
  const [state, setState] = useState<MicState>(mic.state);
  const key = useRef({}), cb = useRef(onFrames);
  cb.current = onFrames;
  const [mine, setMine] = useState(false);
  useEffect(() => mic.subscribe(() => setState(mic.state)), []);
  useEffect(() => {
    if (!mine) return;
    const f = (x: Frame[]) => cb.current?.(x);
    mic.frames.add(f);
    return () => { mic.frames.delete(f); };
  }, [mine]);
  const off = useCallback(() => { mic.close(key.current); setMine(false); }, []);
  useEffect(() => {
    const k = key.current, hide = () => { if (document.visibilityState === "hidden") off(); };
    document.addEventListener("visibilitychange", hide); // 보이지 않는 화면이 마이크를 잡고 있지 않게 한다
    return () => { document.removeEventListener("visibilitychange", hide); mic.close(k); };
  }, [off]);
  const on = useCallback(async () => { const ok = await mic.open(key.current); setMine(ok); return ok; }, []);
  return { on, off, active: mine && state === "on", state: mine || state === "asking" || state === "denied" || state === "missing" || state === "lost" || state === "unsupported" ? state : ("off" as MicState) };
}
