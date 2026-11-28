import {
  BENCHMARK_HEIGHT, BENCHMARK_WIDTH, estimateMotionLagMs, percentile, type BenchmarkSample,
} from './trackingBenchmark';

/**
 * Compact, comparable score of one lab run (a few KB instead of a multi-MB report).
 * All position/scale errors are percentages of the reference neck width.
 *
 * Key idea: absolute error is split into `bias` (constant offset, mostly the approximate
 * reference label / anchor definition) and `residual` (bias removed, i.e. real tracking
 * error: lag, jitter, scale drift). They need different fixes, so they are scored apart.
 */
export interface ScenarioScore {
  frames: number;
  detectionRate: number;
  absP95: number | null;
  biasX: number | null;
  biasY: number | null;
  residualP95: number | null;
  widthRatio: number | null;
  widthErrP95: number | null;
  rollBiasDeg: number | null;
  rollErrP95Deg: number | null;
  lagMs: number | null;
}

export interface Scorecard {
  version: 1;
  meta: Record<string, string | number | boolean | null>;
  overall: ScenarioScore & { trackingScore: number | null; detectionP95Ms: number | null; faceP95Ms: number | null; shoulderP95Ms: number | null };
  scenarios: Record<string, ScenarioScore>;
}

const mean = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const r = (value: number | null, digits = 2) => value === null ? null : Number(value.toFixed(digits));
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

export function scoreSamples(samples: BenchmarkSample[]): ScenarioScore {
  const det = samples.filter((s) => s.filtered && s.reference.width > 0);
  const ex = det.map((s) => (s.filtered!.x - s.reference.x) / s.reference.width * 100);
  const ey = det.map((s) => (s.filtered!.y - s.reference.y) * BENCHMARK_HEIGHT / BENCHMARK_WIDTH / s.reference.width * 100);
  const biasX = mean(ex);
  const biasY = mean(ey);
  const abs = ex.map((x, i) => Math.hypot(x, ey[i]));
  const res = ex.map((x, i) => Math.hypot(x - (biasX ?? 0), ey[i] - (biasY ?? 0)));
  const widthRatios = det.map((s) => s.filtered!.width / s.reference.width);
  const widthErr = widthRatios.map((ratio) => Math.abs(ratio - 1) * 100);
  const rollDiff = det.map((s) => wrap(s.filtered!.roll - s.reference.roll) * 180 / Math.PI);
  const lagScenario = samples.some((s) => s.scenario === 'fast') ? 'fast' : samples.some((s) => s.scenario === 'slow') ? 'slow' : null;
  return {
    frames: samples.length,
    detectionRate: r(samples.length ? det.length / samples.length * 100 : 0, 1)!,
    absP95: r(percentile(abs, 0.95)),
    biasX: r(biasX),
    biasY: r(biasY),
    residualP95: r(percentile(res, 0.95)),
    widthRatio: r(mean(widthRatios), 3),
    widthErrP95: r(percentile(widthErr, 0.95)),
    rollBiasDeg: r(mean(rollDiff)),
    rollErrP95Deg: r(percentile(rollDiff.map(Math.abs), 0.95)),
    lagMs: lagScenario ? estimateMotionLagMs(samples, lagScenario) : null,
  };
}

export function buildScorecard(samples: BenchmarkSample[], meta: Scorecard['meta'] = {}): Scorecard {
  const ids = [...new Set(samples.map((s) => s.scenario))];
  const scenarios: Record<string, ScenarioScore> = {};
  for (const id of ids) {
    const group = samples.filter((s) => s.scenario === id);
    const score = scoreSamples(group);
    if (id === 'slow' || id === 'fast') score.lagMs = estimateMotionLagMs(group, id);
    else score.lagMs = null;
    scenarios[id] = score;
  }
  // One number to optimise: mean over scenarios of (residual + half the scale error).
  const parts = Object.values(scenarios).flatMap((s) => s.residualP95 === null || s.widthErrP95 === null ? [] : [s.residualP95 + 0.5 * s.widthErrP95]);
  const col = (pick: (s: BenchmarkSample) => number | null | undefined) => samples.flatMap((s) => { const v = pick(s); return v == null ? [] : [v]; });
  return {
    version: 1,
    meta,
    overall: {
      ...scoreSamples(samples),
      lagMs: scenarios.fast?.lagMs ?? scenarios.slow?.lagMs ?? null,
      trackingScore: r(mean(parts)),
      detectionP95Ms: r(percentile(samples.map((s) => s.detectionMs), 0.95), 1),
      faceP95Ms: r(percentile(col((s) => s.faceInferenceMs), 0.95), 1),
      shoulderP95Ms: r(percentile(col((s) => s.shoulderInferenceMs), 0.95), 1),
    },
    scenarios,
  };
}

export interface Thresholds {
  /** A metric must worsen by more than max(absolute, relative * baseline) to count as a regression. */
  absolutePoints: number;
  relative: number;
  detectionDropPoints: number;
}
export const DEFAULT_THRESHOLDS: Thresholds = { absolutePoints: 1.0, relative: 0.1, detectionDropPoints: 2 };

export interface Verdict {
  scenario: string;
  metric: string;
  baseline: number;
  current: number;
  change: 'regression' | 'improvement';
}

export function compareScorecards(baseline: Scorecard, current: Scorecard, t: Thresholds = DEFAULT_THRESHOLDS): { passed: boolean; verdicts: Verdict[] } {
  const verdicts: Verdict[] = [];
  const lowerIsBetter = ['absP95', 'residualP95', 'widthErrP95', 'rollErrP95Deg'] as const;
  for (const id of Object.keys(current.scenarios)) {
    const base = baseline.scenarios[id];
    const cur = current.scenarios[id];
    if (!base) continue;
    for (const metric of lowerIsBetter) {
      const b = base[metric];
      const c = cur[metric];
      if (b === null || c === null) continue;
      const margin = Math.max(t.absolutePoints, t.relative * b);
      if (c > b + margin) verdicts.push({ scenario: id, metric, baseline: b, current: c, change: 'regression' });
      else if (c < b - margin) verdicts.push({ scenario: id, metric, baseline: b, current: c, change: 'improvement' });
    }
    if (cur.detectionRate < base.detectionRate - t.detectionDropPoints) {
      verdicts.push({ scenario: id, metric: 'detectionRate', baseline: base.detectionRate, current: cur.detectionRate, change: 'regression' });
    }
  }
  return { passed: !verdicts.some((v) => v.change === 'regression'), verdicts };
}
