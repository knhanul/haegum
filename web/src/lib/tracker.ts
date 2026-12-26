export type Range = [number, number];

/** 이어서 본 구간만 모은다. 탐색으로 건너뛴 시간, 버퍼링, 일시정지는 넣지 않는다. 단위는 밀리초 */
export class WatchTracker {
  private last: { media: number; wall: number } | null = null;
  private ranges: Range[] = [];
  private practice = 0;

  /** 재생 중 주기적으로, 그리고 멈추거나 속도를 바꾸기 직전에 부른다 */
  tick(media: number, wall: number, rate: number) {
    const p = this.last;
    this.last = { media, wall };
    if (!p) return;
    const moved = media - p.media;
    // 흐른 시간으로 갈 수 있는 거리보다 멀리 갔으면 재생이 아니라 이동이다
    if (moved <= 0 || moved > (wall - p.wall) * rate * 1.25 + 300) return;
    this.practice += moved / rate;
    const tail = this.ranges.at(-1);
    if (tail && Math.abs(tail[1] - p.media) < 1) tail[1] = media;
    else this.ranges.push([p.media, media]);
  }

  /** 탐색, 일시정지, 버퍼링 뒤에는 새로 시작한다 */
  reset() { this.last = null; }

  take(): { watched: Range[]; practice: number } {
    const watched = this.ranges.map(([a, b]): Range => [Math.floor(a), Math.ceil(b)]).filter(([a, b]) => b > a);
    const practice = Math.round(this.practice);
    this.ranges = [];
    this.practice = 0;
    return { watched, practice };
  }
}
