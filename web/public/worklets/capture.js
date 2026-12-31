// 마이크 소리를 1024 표본씩 모아 오디오 시각과 함께 보낸다. 아무 소리도 내보내지 않는다
class Capture extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(1024); this.n = 0; this.t = 0; }
  process(inputs) {
    const x = inputs[0] && inputs[0][0];
    if (!x) return true;
    if (this.n === 0) this.t = currentTime;
    this.buf.set(x, this.n);
    this.n += x.length;
    if (this.n >= this.buf.length) { this.port.postMessage({ t: this.t, x: this.buf }, [this.buf.buffer]); this.buf = new Float32Array(1024); this.n = 0; }
    return true;
  }
}
registerProcessor("capture", Capture);
