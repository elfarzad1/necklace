import { BENCHMARK_HEIGHT, BENCHMARK_SCENARIOS, BENCHMARK_WIDTH, percentile, type BenchmarkSample } from './trackingBenchmark';

export interface BenchmarkCalibration { offsetX: number; offsetY: number; widthScale: number }
export const DEFAULT_CALIBRATION: BenchmarkCalibration = { offsetX: 0, offsetY: 0, widthScale: 1 };
const CALIBRATION_STEP = 0.2;

type Pose = NonNullable<BenchmarkSample['raw']>;
export function calibratePose<T extends Pose>(pose: T, calibration: BenchmarkCalibration): T {
  return { ...pose, x: pose.x + calibration.offsetX * pose.width, y: pose.y + calibration.offsetY * pose.width, width: pose.width * calibration.widthScale };
}

function score(samples: BenchmarkSample[], calibration: BenchmarkCalibration): number | null {
  const errors = samples.flatMap((sample) => {
    if (!sample.raw || sample.reference.width <= 0) return [];
    const pose = calibratePose(sample.raw, calibration);
    const position = Math.hypot(pose.x - sample.reference.x, (pose.y - sample.reference.y) * BENCHMARK_HEIGHT / BENCHMARK_WIDTH) / sample.reference.width;
    const width = Math.abs(pose.width - sample.reference.width) / sample.reference.width;
    return [position + 0.5 * width];
  });
  return percentile(errors, 0.95);
}

export function optimizeCalibration(samples: BenchmarkSample[], current: BenchmarkCalibration) {
  const train = samples.filter((sample) => ['still', 'slow', 'distance'].includes(sample.scenario));
  const validation = samples.filter((sample) => ['fast', 'tilt', 'head', 'shoulders', 'shoulderYaw', 'random'].includes(sample.scenario));
  const enough = (group: BenchmarkSample[], minimum = 30) => group.length >= minimum && group.filter((sample) => sample.raw && sample.raw.width > 0.01).length / group.length >= 0.8;
  if (!enough(train) || !enough(validation)) return { calibration: current, accepted: false, reason: 'insufficient-detections', before: null, after: null };
  for (const scenario of new Set(samples.map((sample) => sample.scenario))) {
    const group = samples.filter((sample) => sample.scenario === scenario);
    const planned = BENCHMARK_SCENARIOS.find((item) => item.id === scenario)?.frames ?? 60;
    if (!enough(group, Math.max(12, Math.ceil(planned * 0.2)))) return { calibration: current, accepted: false, reason: 'insufficient-detections', before: null, after: null };
  }
  const validTrain = train.filter((sample) => sample.raw && sample.raw.width > 0.01);
  const median = (values: number[]) => percentile(values, 0.5) ?? 0;
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
  const targetCandidate: BenchmarkCalibration = {
    offsetX: clamp(median(validTrain.map((sample) => (sample.reference.x - sample.raw!.x) / sample.raw!.width)), -0.5, 0.5),
    offsetY: clamp(median(validTrain.map((sample) => (sample.reference.y - sample.raw!.y) / sample.raw!.width)), -0.5, 0.5),
    widthScale: clamp(median(validTrain.map((sample) => sample.reference.width / sample.raw!.width)), 0.65, 1.5),
  };
  const candidate: BenchmarkCalibration = {
    offsetX: current.offsetX + (targetCandidate.offsetX - current.offsetX) * CALIBRATION_STEP,
    offsetY: current.offsetY + (targetCandidate.offsetY - current.offsetY) * CALIBRATION_STEP,
    widthScale: current.widthScale + (targetCandidate.widthScale - current.widthScale) * CALIBRATION_STEP,
  };
  const before = score(validation, current);
  const after = score(validation, candidate);
  const trainBefore = score(train, current);
  const trainAfter = score(train, candidate);
  const scenarioScores = [...new Set(validation.map((sample) => sample.scenario))].map((scenario) => {
    const group = validation.filter((sample) => sample.scenario === scenario);
    const oldScore = score(group, current);
    const newScore = score(group, candidate);
    return { scenario, before: oldScore, after: newScore, passed: oldScore !== null && newScore !== null && newScore <= oldScore * 1.05 + 1e-8 };
  });
  const checks = {
    validationImproved: before !== null && after !== null && after < before * 0.97,
    trainingNotWorse: trainBefore !== null && trainAfter !== null && trainAfter <= trainBefore,
    scenariosNotWorse: scenarioScores.every((result) => result.passed),
  };
  const accepted = Object.values(checks).every(Boolean);
  return { calibration: accepted ? candidate : current, accepted, reason: accepted ? 'improved' : 'validation-not-improved', before, after, candidate, targetCandidate, stepFraction: CALIBRATION_STEP, trainBefore, trainAfter, scenarioScores, checks };
}
