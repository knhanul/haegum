/** 앱 전체가 쓰는 오디오 문맥 하나. 소리 종류마다 음량을 따로 둔다 */
export const buses = ["piano", "click", "janggu", "drone", "rec", "song"] as const;
export type Bus = (typeof buses)[number];
export const busNames: Record<Bus, string> = { piano: "피아노", click: "메트로놈", janggu: "장구", drone: "기준음", rec: "녹음 듣기", song: "반주 음원" };
export const defaultVolumes: Record<Bus, number> = { piano: 0.8, click: 0.6, janggu: 0.8, drone: 0.5, rec: 1, song: 0.8 };

let ctx: AudioContext | null = null;
const gains = {} as Record<Bus, GainNode>;
const volumes = { ...defaultVolumes };

function create() {
  ctx = new AudioContext({ latencyHint: "interactive" });
  const limit = new DynamicsCompressorNode(ctx, { threshold: -6, ratio: 12, attack: 0.003, release: 0.15 });
  limit.connect(ctx.destination);
  for (const b of buses) { gains[b] = new GainNode(ctx, { gain: volumes[b] ** 2 }); gains[b].connect(limit); }
  return ctx;
}
/** 사용자가 누른 순간에 부른다. iPhone 은 그때만 소리를 켤 수 있다 */
export async function wake(): Promise<AudioContext> {
  const c = ctx ?? create();
  if (c.state !== "running") await Promise.race([c.resume(), new Promise((_, no) => setTimeout(() => no(new Error("소리를 켜지 못했습니다. 화면을 한 번 더 눌러 주세요.")), 3000))]);
  return c;
}
export const context = () => ctx ?? create();
export const running = () => ctx?.state === "running";
export const out = (b: Bus) => { context(); return gains[b]; };
export function setVolume(b: Bus, v: number) { volumes[b] = v; if (ctx) gains[b].gain.setTargetAtTime(v ** 2, ctx.currentTime, 0.015); }
export const now = () => context().currentTime;

/** 한 번에 하나만 소리 낸다. 다른 것이 시작하면 앞의 것이 멈춘다 */
let current: { key: object; stop: () => void } | null = null;
export function takeStage(key: object, stop: () => void) {
  if (current && current.key !== key) current.stop();
  current = { key, stop };
}
export function leaveStage(key: object) { if (current?.key === key) current = null; }
