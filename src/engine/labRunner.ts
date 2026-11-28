import { measureNeckContour, NeckThicknessCalibrator } from './neckCalibration';
import { NeckPoseSmoother } from './neckTracker';
import { drawSyntheticFrame } from './syntheticScene';
import {
  BENCHMARK_FPS, BENCHMARK_HEIGHT, BENCHMARK_SCENARIOS, BENCHMARK_WIDTH,
  benchmarkTransform, realtimeBenchmarkFrame, transformReference, type BenchmarkSample, type ScenarioId,
} from './trackingBenchmark';
import type { NeckPose } from './types';

type RefPose = Pick<NeckPose, 'x' | 'y' | 'width' | 'roll'>;

/** Anything that turns a frame into a NeckPose: MediaPipe in production, an oracle in self-tests. */
export interface TrackerLike {
  detectFrame(source: HTMLCanvasElement, timestampMs: number, mirrored: boolean, neckThicknessRatio?: number): { pose: NeckPose } | null;
  getLastTimings(): { faceMs: number | null; shoulderMs: number | null; shoulderAgeMs: number | null };
  /** Only oracle trackers use this: the teacher tells them the exact answer. */
  setTruth?(truth: RefPose): void;
}

export interface LabFrameEvent {
  scenario: ScenarioId;
  frame: number;
  source: HTMLCanvasElement;
  pose: NeckPose | null;
  expected: RefPose;
}

export interface LabOptions {
  tracker: TrackerLike;
  image: CanvasImageSource;
  imageWidth: number;
  imageHeight: number;
  reference: RefPose;
  seed?: number;
  scenarios?: ScenarioId[];
  /**
   * deterministic: every frame is processed with virtual 30 fps timestamps, so accuracy numbers
   *                depend only on the code, not on how fast the device is. Use this for the loop.
   * realtime:      frames are paced by requestAnimationFrame and dropped when slow; use it on a
   *                real device to measure latency and effective fps.
   */
  mode?: 'deterministic' | 'realtime';
  onFrame?: (event: LabFrameEvent) => void | Promise<void>;
  onProgress?: (text: string) => void;
}

const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));

export async function runLab(options: LabOptions): Promise<BenchmarkSample[]> {
  const { tracker, image, imageWidth, imageHeight, reference } = options;
  const seed = options.seed ?? 1;
  const mode = options.mode ?? 'deterministic';
  const scenarios = BENCHMARK_SCENARIOS.filter((s) => !options.scenarios || options.scenarios.includes(s.id));

  const source = document.createElement('canvas');
  source.width = BENCHMARK_WIDTH;
  source.height = BENCHMARK_HEIGHT;
  const context = source.getContext('2d');
  const sampler = document.createElement('canvas');
  sampler.width = 192;
  sampler.height = Math.round(sampler.width * BENCHMARK_HEIGHT / BENCHMARK_WIDTH);
  const samplerContext = sampler.getContext('2d', { willReadFrequently: true });
  if (!context || !samplerContext) throw new Error('2D canvas unavailable');

  const smoother = new NeckPoseSmoother();
  const neckCalibration = new NeckThicknessCalibrator();
  const samples: BenchmarkSample[] = [];
  const frameMs = 1000 / BENCHMARK_FPS;
  const virtualStart = 1000;
  let virtualIndex = 0;
  let sampleTick = 0;
  let lastNow = 0;
  let scheduled = performance.now();
  const realStart = performance.now();

  for (const scenario of scenarios) {
    let scenarioStart: number | null = null;
    let previousFrame = -1;
    for (let det = 0; ; det++) {
      let now: number;
      let frame: number | null;
      if (mode === 'deterministic') {
        if (det >= scenario.frames) break;
        frame = det;
        now = virtualStart + virtualIndex * frameMs;
        virtualIndex++;
      } else {
        now = await nextFrame();
        while (now < scheduled) now = await nextFrame();
        scheduled = Math.max(scheduled + frameMs, now);
        scenarioStart ??= now;
        frame = realtimeBenchmarkFrame(now - scenarioStart, scenario.frames);
        if (frame === null) break;
        if (frame <= previousFrame) continue;
      }

      const transform = benchmarkTransform(scenario.id, frame, seed);
      const expected = transformReference(reference, transform);
      const prepStart = performance.now();
      drawSyntheticFrame(context, image, imageWidth, imageHeight, source.width, source.height, transform);
      const sourcePreparationMs = performance.now() - prepStart;

      tracker.setTruth?.(expected);
      const detectStart = performance.now();
      const result = tracker.detectFrame(source, now, false, neckCalibration.getRatio());
      const detectionMs = performance.now() - detectStart;

      sampleTick++;
      let measuredNeckWidth: number | null = null;
      const neckMeasurementAttempted = !!result && sampleTick % 10 === 0;
      if (result && neckMeasurementAttempted) {
        samplerContext.drawImage(source, 0, 0, sampler.width, sampler.height);
        const pixels = samplerContext.getImageData(0, 0, sampler.width, sampler.height).data;
        const measurement = measureNeckContour(pixels, sampler.width, sampler.height, result.pose);
        measuredNeckWidth = measurement?.width ?? null;
        neckCalibration.update(measurement, result.pose.width);
      }

      const dt = mode === 'deterministic' ? 1 / BENCHMARK_FPS : Math.max(0.001, (now - (lastNow || now - frameMs)) / 1000);
      lastNow = now;
      const pose = result ? smoother.smooth(result.pose, dt) : null;
      const timing = tracker.getLastTimings();
      samples.push({
        scenario: scenario.id, frame,
        elapsedMs: mode === 'deterministic' ? now - virtualStart : now - realStart,
        detectionMs, renderMs: 0, sourcePreparationMs,
        reference: expected, raw: result?.pose ?? null, filtered: pose,
        neckThicknessRatio: neckCalibration.getRatio(), measuredNeckWidth, neckMeasurementAttempted,
        commandedShoulderYaw: transform.shoulderYaw ?? 0,
        faceInferenceMs: timing.faceMs, shoulderInferenceMs: timing.shoulderMs, shoulderAgeMs: timing.shoulderAgeMs,
      });
      await options.onFrame?.({ scenario: scenario.id, frame, source, pose, expected });
      previousFrame = frame;
      if (samples.length % 30 === 0) options.onProgress?.(`${scenario.id} ${frame + 1}/${scenario.frames}`);
    }
    smoother.reset();
    neckCalibration.reset();
    sampleTick = 0;
  }
  return samples;
}
