export type PcmChunk = {
  sampleRate: number;
  channels: 1;
  pcmS16le: Uint8Array;
};

export type PlayerOptions = {
  /** 初始缓冲（秒），越大越稳但延迟更高 */
  initialBufferSec: number;
  /** 允许的最小排程提前量（秒） */
  scheduleAheadSec: number;
  /** 嘴型驱动：增益（越大嘴越张） */
  mouthGain: number;
  /** 嘴型驱动：非线性曲线指数（>1 更“稳”，<1 更“敏感”） */
  mouthGamma: number;
  /** 嘴型驱动：开嘴攻击时间（ms），越小越跟手但更抖 */
  mouthAttackMs: number;
  /** 嘴型驱动：闭嘴释放时间（ms），越大越不抖但更拖尾 */
  mouthReleaseMs: number;
  /** 嘴型驱动：静音门限（低于该值视为 0） */
  mouthFloor: number;
};

export type RmsCallback = (rms: number) => void;

export class PcmStreamPlayer {
  private ctx: AudioContext | null = null;
  private nextTime = 0;
  private started = false;
  private bufferedSec = 0;
  private opts: PlayerOptions;
  private onRms?: RmsCallback;
  private mouthEnv = 0;
  private lastRmsTsMs = 0;

  constructor(opts?: Partial<PlayerOptions>) {
    this.opts = {
      initialBufferSec: opts?.initialBufferSec ?? 0.12,
      scheduleAheadSec: opts?.scheduleAheadSec ?? 0.18,
      mouthGain: opts?.mouthGain ?? 2.6,
      mouthGamma: opts?.mouthGamma ?? 1.6,
      mouthAttackMs: opts?.mouthAttackMs ?? 55,
      mouthReleaseMs: opts?.mouthReleaseMs ?? 140,
      mouthFloor: opts?.mouthFloor ?? 0.02,
    };
  }

  setRmsCallback(cb?: RmsCallback) {
    this.onRms = cb;
  }

  async ensureContext() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.nextTime = this.ctx.currentTime;
      this.started = false;
      this.bufferedSec = 0;
    }
    if (this.ctx.state === "suspended") await this.ctx.resume();
  }

  stop() {
    if (this.ctx) {
      try {
        this.ctx.close();
      } catch {}
    }
    this.ctx = null;
    this.nextTime = 0;
    this.started = false;
    this.bufferedSec = 0;
    this.mouthEnv = 0;
    this.lastRmsTsMs = 0;
    if (this.onRms) this.onRms(0);
  }

  push(chunk: PcmChunk) {
    if (!this.ctx) return;
    const { sampleRate, pcmS16le } = chunk;
    const samples = pcmS16le.byteLength / 2;
    if (samples <= 0) return;

    const float32 = new Float32Array(samples);
    let sumSq = 0;
    for (let i = 0; i < samples; i++) {
      const lo = pcmS16le[i * 2];
      const hi = pcmS16le[i * 2 + 1];
      // int16 little-endian
      let v = (hi << 8) | lo;
      if (v & 0x8000) v = v - 0x10000;
      const f = v / 32768;
      float32[i] = f;
      sumSq += f * f;
    }
    const rms = Math.sqrt(sumSq / samples); // 0..~1
    const nowMs = performance.now();
    const dtMs = this.lastRmsTsMs ? Math.max(1, nowMs - this.lastRmsTsMs) : 16;
    this.lastRmsTsMs = nowMs;

    // 1) 门限：过滤底噪
    const floored = Math.max(0, rms - this.opts.mouthFloor);
    // 2) 增益 + clamp
    const gained = Math.min(1, Math.max(0, floored * this.opts.mouthGain));
    // 3) 非线性：更接近“嘴巴开合感”
    const curved = Math.pow(gained, this.opts.mouthGamma);
    // 4) attack/release envelope：抑制抖动
    const attack = Math.max(1, this.opts.mouthAttackMs);
    const release = Math.max(1, this.opts.mouthReleaseMs);
    const tau = curved > this.mouthEnv ? attack : release;
    const alpha = 1 - Math.exp(-dtMs / tau);
    this.mouthEnv = this.mouthEnv + (curved - this.mouthEnv) * alpha;
    this.onRms?.(this.mouthEnv);

    const ab = this.ctx.createBuffer(1, samples, sampleRate);
    ab.getChannelData(0).set(float32);
    const src = this.ctx.createBufferSource();
    src.buffer = ab;
    src.connect(this.ctx.destination);

    const duration = samples / sampleRate;
    this.bufferedSec += duration;

    if (!this.started) {
      // 等积攒到 initialBufferSec 再开始排程，降低断裂
      if (this.bufferedSec < this.opts.initialBufferSec) return;
      this.started = true;
      this.nextTime = Math.max(this.ctx.currentTime + 0.02, this.nextTime);
    }

    // 保证排程时间不会落后太多
    if (this.nextTime < this.ctx.currentTime) {
      this.nextTime = this.ctx.currentTime + 0.02;
    }

    src.start(this.nextTime);
    this.nextTime += duration;

    // 轻量背压：如果排程太靠后（缓冲过大），让 nextTime 逐渐贴近 currentTime + scheduleAhead
    const target = this.ctx.currentTime + this.opts.scheduleAheadSec;
    if (this.nextTime - target > 0.6) {
      this.nextTime = target;
    }
  }
}

