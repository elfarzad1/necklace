import type { TrackerLike } from '../engine/labRunner';
import { BENCHMARK_HEIGHT, BENCHMARK_WIDTH } from '../engine/trackingBenchmark';
import type { NeckPose } from '../engine/types';

export interface OracleOptions {
  /** Constant vertical offset, % of neck width (positive = lower). Mimics a mislabeled anchor. */
  biasYPercent?: number;
  biasXPercent?: number;
  /** Zero-mean gaussian position noise, % of neck width. */
  noisePercent?: number;
  /** Reported width = truth * widthScale. */
  widthScale?: number;
  /** Answer is this many frames old, mimicking inference latency. */
  lagFrames?: number;
  seed?: number;
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A tracker that knows the teacher's answer and degrades it in controlled, known ways.
 * It exists to test the test: if the loop cannot measure a known 9 % bias or a known
 * 3-frame lag correctly, no MediaPipe number from it can be trusted.
 */
export class OracleTracker implements TrackerLike {
  private history: Pick<NeckPose, 'x' | 'y' | 'width' | 'roll'>[] = [];
  private random: () => number;
  constructor(private options: OracleOptions = {}) {
    this.random = mulberry32(options.seed ?? 7);
  }

  setTruth(truth: Pick<NeckPose, 'x' | 'y' | 'width' | 'roll'>): void {
    this.history.push(truth);
    if (this.history.length > 64) this.history.shift();
  }

  private gauss(): number {
    const u = Math.max(1e-9, this.random());
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * this.random());
  }

  detectFrame(): { pose: NeckPose } | null {
    const lag = Math.max(0, Math.round(this.options.lagFrames ?? 0));
    const truth = this.history[Math.max(0, this.history.length - 1 - lag)];
    if (!truth) return null;
    const noise = (this.options.noisePercent ?? 0) / 100 * truth.width;
    const biasX = (this.options.biasXPercent ?? 0) / 100 * truth.width;
    const biasY = (this.options.biasYPercent ?? 0) / 100 * truth.width * BENCHMARK_WIDTH / BENCHMARK_HEIGHT;
    return {
      pose: {
        x: truth.x + biasX + this.gauss() * noise,
        y: truth.y + biasY + this.gauss() * noise * BENCHMARK_WIDTH / BENCHMARK_HEIGHT,
        width: truth.width * (this.options.widthScale ?? 1),
        roll: truth.roll,
        yaw: 0, pitch: 0, distanceCm: 55, neckWidthCm: 12, confidence: 1, source: 'mediapipe',
      },
    };
  }

  getLastTimings() {
    return { faceMs: 1, shoulderMs: null, shoulderAgeMs: null };
  }
}
