import type { NeckPose } from './types';

export const BENCHMARK_WIDTH = 480;
export const BENCHMARK_HEIGHT = 640;
export const BENCHMARK_FPS = 30;

export const BENCHMARK_SCENARIOS = [
  { id: 'still', label: 'سکون', frames: 60 },
  { id: 'slow', label: 'حرکت آهسته', frames: 90 },
  { id: 'fast', label: 'حرکت سریع', frames: 90 },
  { id: 'distance', label: 'نزدیک و دور', frames: 90 },
  { id: 'tilt', label: 'خم‌شدن در صفحه', frames: 90 },
  { id: 'head', label: 'حرکت مستقل سر', frames: 90 },
  { id: 'shoulders', label: 'حرکت مستقل شانه', frames: 90 },
  { id: 'shoulderYaw', label: 'چرخش تقریبی شانه حول محور عمودی', frames: 120 },
  { id: 'random', label: 'حرکت ترکیبی تصادفی', frames: 180 },
] as const;

export type ScenarioId = typeof BENCHMARK_SCENARIOS[number]['id'];
export interface BenchmarkTransform { x: number; y: number; scale: number; roll: number; headRoll?: number; shoulderRoll?: number; shoulderYaw?: number }
export interface BenchmarkSample {
  scenario: ScenarioId;
  frame: number;
  elapsedMs: number;
  detectionMs: number;
  renderMs: number;
  sourcePreparationMs?: number;
  reference: Pick<NeckPose, 'x' | 'y' | 'width' | 'roll'>;
  raw: (Pick<NeckPose, 'x' | 'y' | 'width' | 'roll'> & Partial<Pick<NeckPose, 'source' | 'yaw'>>) | null;
  filtered: (Pick<NeckPose, 'x' | 'y' | 'width' | 'roll'> & Partial<Pick<NeckPose, 'source' | 'yaw'>>) | null;
  neckThicknessRatio?: number;
  measuredNeckWidth?: number | null;
  neckMeasurementAttempted?: boolean;
  commandedShoulderYaw?: number;
  faceInferenceMs?: number | null;
  shoulderInferenceMs?: number | null;
  shoulderAgeMs?: number | null;
}

export function realtimeBenchmarkFrame(elapsedMs: number, totalFrames: number): number | null {
  const frame = Math.floor(Math.max(0, elapsedMs) * BENCHMARK_FPS / 1000);
  return frame < totalFrames ? frame : null;
}

export function shoulderWeight(y: number): number {
  return Math.max(0, Math.min(1, (y - 0.43) / 0.18));
}

function randomWaypoint(seed: number, channel: number, point: number): number {
  let value = (seed ^ Math.imul(channel + 1, 0x9e3779b1) ^ Math.imul(point + 1, 0x85ebca6b)) >>> 0;
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  return ((value ^ (value >>> 16)) >>> 0) / 0xffffffff * 2 - 1;
}

function randomMotion(seed: number, channel: number, frame: number): number {
  const position = frame / 45;
  const point = Math.floor(position);
  const fraction = position - point;
  const blend = fraction * fraction * (3 - 2 * fraction);
  return randomWaypoint(seed, channel, point) * (1 - blend) + randomWaypoint(seed, channel, point + 1) * blend;
}

export function benchmarkTransform(scenario: ScenarioId, frame: number, seed = 1): BenchmarkTransform {
  const time = frame / BENCHMARK_FPS;
  const transform = { x: 0, y: 0, scale: 1, roll: 0 };
  if (scenario === 'slow') transform.x = 0.12 * Math.sin(2 * Math.PI * time / 3);
  if (scenario === 'fast') transform.x = 0.12 * Math.sin(2 * Math.PI * time / 0.8);
  if (scenario === 'distance') transform.scale = 1 + 0.17 * Math.sin(2 * Math.PI * time / 3);
  if (scenario === 'tilt') transform.roll = 0.16 * Math.sin(2 * Math.PI * time / 3);
  if (scenario === 'head') return { ...transform, headRoll: 0.16 * Math.sin(2 * Math.PI * time / 3) };
  if (scenario === 'shoulders') return { ...transform, shoulderRoll: 0.12 * Math.sin(2 * Math.PI * time / 3) };
  if (scenario === 'shoulderYaw') return { ...transform, shoulderYaw: 0.55 * Math.sin(2 * Math.PI * time / 3) };
  if (scenario === 'random') return {
    x: randomMotion(seed, 0, frame) * 0.1,
    y: randomMotion(seed, 1, frame) * 0.05,
    scale: 1 + randomMotion(seed, 2, frame) * 0.13,
    roll: randomMotion(seed, 3, frame) * 0.08,
    shoulderRoll: randomMotion(seed, 4, frame) * 0.1,
    shoulderYaw: randomMotion(seed, 5, frame) * 0.55,
    headRoll: randomMotion(seed, 6, frame) * 0.1,
  };
  return transform;
}

export function transformReference(
  reference: Pick<NeckPose, 'x' | 'y' | 'width' | 'roll'>,
  transform: BenchmarkTransform
): Pick<NeckPose, 'x' | 'y' | 'width' | 'roll'> {
  const aspect = BENCHMARK_WIDTH / BENCHMARK_HEIGHT;
  const bodyWeight = shoulderWeight(reference.y);
  const shoulderRoll = (transform.shoulderRoll ?? 0) * bodyWeight + (transform.headRoll ?? 0) * (1 - bodyWeight);
  const referenceDx = reference.x - 0.5;
  const referenceDy = reference.y - 0.45;
  const bodyX = 0.5 + referenceDx * Math.cos(shoulderRoll) - referenceDy * Math.sin(shoulderRoll) / aspect;
  const bodyY = 0.45 + referenceDx * Math.sin(shoulderRoll) * aspect + referenceDy * Math.cos(shoulderRoll);
  const dx = (bodyX - 0.5) * transform.scale;
  const dy = (bodyY - 0.5) * transform.scale;
  const cos = Math.cos(transform.roll);
  const sin = Math.sin(transform.roll);
  return {
    x: 0.5 + transform.x + dx * cos - dy * sin / aspect,
    y: 0.5 + transform.y + dx * sin * aspect + dy * cos,
    width: reference.width * transform.scale,
    roll: reference.roll + transform.roll + (transform.shoulderRoll ?? 0) * bodyWeight,
  };
}

export function percentile(values: number[], fraction: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((first, second) => first - second);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1))];
}

export function estimateMotionLagMs(samples: BenchmarkSample[], scenario: 'slow' | 'fast'): number | null {
  const motion = samples.filter((sample) => sample.scenario === scenario);
  let bestError = Infinity;
  let bestLag: number | null = null;
  for (let lag = 0; lag <= 300; lag += 10) {
    let index = 0;
    const pairs = motion.flatMap((sample) => {
      const target = sample.elapsedMs - lag;
      while (index + 1 < motion.length && motion[index + 1].elapsedMs <= target) index++;
      const first = motion[index];
      const second = motion[index + 1];
      if (!sample.filtered || !first || target < first.elapsedMs || (target > first.elapsedMs && !second)) return [];
      const span = second ? second.elapsedMs - first.elapsedMs : 0;
      if (target > first.elapsedMs && (!span || span > 250)) return [];
      const fraction = span ? (target - first.elapsedMs) / span : 0;
      return [{ actual: sample.filtered.x, reference: first.reference.x + (second ? second.reference.x - first.reference.x : 0) * fraction }];
    });
    if (pairs.length < 12) continue;
    const bias = pairs.reduce((sum, pair) => sum + pair.actual - pair.reference, 0) / pairs.length;
    const error = pairs.reduce((sum, pair) => sum + (pair.actual - pair.reference - bias) ** 2, 0) / pairs.length;
    if (error < bestError) {
      bestError = error;
      bestLag = lag;
    }
  }
  return bestLag;
}

export function summarizeBenchmark(samples: BenchmarkSample[]) {
  const detected = samples.filter((sample) => sample.filtered !== null);
  const errors = detected.map(({ reference, filtered }) => {
    const dx = filtered!.x - reference.x;
    const dy = (filtered!.y - reference.y) * BENCHMARK_HEIGHT / BENCHMARK_WIDTH;
    return Math.hypot(dx, dy) / reference.width * 100;
  });
  const scaleErrors = detected.map(({ reference, filtered }) =>
    Math.abs(filtered!.width - reference.width) / reference.width * 100
  );
  const rollErrors = detected.map(({ reference, filtered }) => {
    const difference = filtered!.roll - reference.roll;
    return Math.abs(Math.atan2(Math.sin(difference), Math.cos(difference))) * 180 / Math.PI;
  });
  const still = detected.filter((sample) => sample.scenario === 'still');
  const meanX = still.reduce((sum, sample) => sum + sample.filtered!.x, 0) / (still.length || 1);
  const meanY = still.reduce((sum, sample) => sum + sample.filtered!.y, 0) / (still.length || 1);
  const jitter = still.map((sample) => Math.hypot(
    sample.filtered!.x - meanX,
    (sample.filtered!.y - meanY) * BENCHMARK_HEIGHT / BENCHMARK_WIDTH
  ) / sample.reference.width * 100);
  const elapsedMs = samples.length > 1 ? samples[samples.length - 1].elapsedMs - samples[0].elapsedMs : 0;
  const commandedYaw = samples.filter((sample) => sample.scenario === 'shoulderYaw' && sample.commandedShoulderYaw !== undefined).map((sample) => sample.commandedShoulderYaw!);
  const detectedYaw = samples.filter((sample) => sample.scenario === 'shoulderYaw' && sample.filtered?.source === 'mediapipe-shoulders' && sample.filtered.yaw !== undefined).map((sample) => sample.filtered!.yaw!);
  const angleRange = (values: number[]) => values.length > 1 ? (Math.max(...values) - Math.min(...values)) * 180 / Math.PI : null;
  return {
    frames: samples.length,
    detectedFrames: detected.length,
    detectionRate: samples.length ? detected.length / samples.length * 100 : 0,
    shoulderTrackingRate: samples.length ? samples.filter((sample) => sample.raw?.source === 'mediapipe-shoulders').length / samples.length * 100 : 0,
    centerErrorP95Percent: percentile(errors, 0.95),
    rollErrorP95Deg: percentile(rollErrors, 0.95),
    scaleErrorP95Percent: percentile(scaleErrors, 0.95),
    stillJitterP95Percent: percentile(jitter, 0.95),
    detectionP95Ms: percentile(samples.map((sample) => sample.detectionMs), 0.95),
    renderP95Ms: percentile(samples.map((sample) => sample.renderMs), 0.95),
    sourcePreparationP95Ms: percentile(samples.flatMap((sample) => sample.sourcePreparationMs === undefined ? [] : [sample.sourcePreparationMs]), 0.95),
    faceInferenceP95Ms: percentile(samples.flatMap((sample) => sample.faceInferenceMs == null ? [] : [sample.faceInferenceMs]), 0.95),
    shoulderInferenceP95Ms: percentile(samples.flatMap((sample) => sample.shoulderInferenceMs == null ? [] : [sample.shoulderInferenceMs]), 0.95),
    commandedYawRangeDeg: angleRange(commandedYaw),
    detectedYawRangeDeg: angleRange(detectedYaw),
    processedFps: elapsedMs > 0 ? (samples.length - 1) * 1000 / elapsedMs : null,
    fastMotionLagMs: estimateMotionLagMs(samples, 'fast'),
  };
}
