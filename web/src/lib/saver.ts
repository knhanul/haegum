import type { Progress } from "./types";
import type { Range } from "./tracker";

export interface Payload {
  request_id: string; base_version: number; position_ms?: number; watched: Range[]; practice_ms: number; playback_rate?: number; complete?: boolean; favorite?: boolean;
}
export type SendResult = { ok: Progress } | { conflict: Progress };
export type SaveState = "saved" | "saving" | "unsaved";
export interface SaverEvents { state: (s: SaveState) => void; progress: (p: Progress) => void; conflict: (p: Progress) => void }

const empty = () => ({ watched: [] as Range[], practice_ms: 0, position_ms: undefined as number | undefined, playback_rate: undefined as number | undefined, complete: undefined as boolean | undefined, favorite: undefined as boolean | undefined });

/**
 * 한 강의의 학습 기록을 순서대로 하나씩 보낸다.
 * 실패한 요청은 같은 request_id 로 다시 보내 서버가 두 번 더하지 않게 한다.
 * 다른 기기가 먼저 저장했으면 시청 기록만 더하고, 위치는 사용자가 고를 때까지 보내지 않는다.
 */
export class ProgressSaver {
  private pending = empty();
  private inflight: Payload | null = null;
  private sending: Promise<void> | null = null;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private failures = 0;
  private held = false;
  private closed = false;

  constructor(
    private version: number,
    private send: (p: Payload, keepalive: boolean) => Promise<SendResult>,
    private on: SaverEvents,
    private newId: () => string,
  ) {}

  add(v: { watched?: Range[]; practice?: number; position?: number; rate?: number; complete?: boolean; favorite?: boolean }) {
    const p = this.pending;
    if (v.watched) p.watched.push(...v.watched);
    if (v.practice) p.practice_ms += v.practice;
    if (v.position !== undefined) p.position_ms = Math.max(0, Math.round(v.position));
    if (v.rate !== undefined) p.playback_rate = v.rate;
    if (v.complete !== undefined) p.complete = v.complete;
    if (v.favorite !== undefined) p.favorite = v.favorite;
  }

  private dirty() {
    const p = this.pending;
    return p.watched.length > 0 || p.practice_ms > 0 || (p.position_ms !== undefined && !this.held) || p.playback_rate !== undefined || p.complete !== undefined || p.favorite !== undefined;
  }

  /** 남은 기록을 모두 보낸다. 이미 보내는 중이면 끝난 뒤 이어서 보낸다 */
  flush(keepalive = false): Promise<void> {
    if (this.sending) return this.sending.then(() => (this.dirty() && !this.inflight ? this.flush(keepalive) : undefined));
    if (!this.inflight) {
      if (!this.dirty()) return Promise.resolve();
      const { position_ms, ...rest } = this.pending;
      this.inflight = { request_id: this.newId(), base_version: this.version, ...rest, position_ms: this.held ? undefined : position_ms };
      this.pending = empty();
      if (this.held) this.pending.position_ms = position_ms;
    }
    clearTimeout(this.retry);
    this.on.state("saving");
    this.sending = this.attempt(keepalive).finally(() => { this.sending = null; });
    return this.sending;
  }

  private async attempt(keepalive: boolean) {
    for (;;) {
      const p = this.inflight!;
      let r: SendResult;
      try {
        r = await this.send(p, keepalive);
      } catch {
        this.on.state("unsaved");
        this.failures++;
        if (!this.closed) this.retry = setTimeout(() => void this.flush(), Math.min(30_000, 2000 * 2 ** (this.failures - 1)));
        return;
      }
      this.failures = 0;
      if ("ok" in r) {
        this.version = r.ok.version;
        this.inflight = null;
        this.on.progress(r.ok);
        this.on.state("saved");
        return;
      }
      this.version = r.conflict.version;
      const mine = p.position_ms;
      if (mine !== undefined && Math.abs(mine - r.conflict.position_ms) > 3000) {
        this.held = true;
        this.pending.position_ms ??= mine;
        this.on.conflict(r.conflict);
      }
      this.inflight = { ...p, request_id: this.newId(), base_version: this.version, position_ms: this.held ? undefined : mine };
    }
  }

  /** 충돌 안내에서 고른 뒤. 다시 위치를 저장한다 */
  resolve(position: number) {
    this.held = false;
    this.pending.position_ms = Math.round(position);
    return this.flush();
  }

  /** 화면을 떠날 때. 마지막 기록을 보내고 더는 재시도하지 않는다 */
  close() {
    this.closed = true;
    clearTimeout(this.retry);
    return this.flush(true);
  }
}
