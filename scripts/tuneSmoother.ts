/**
 * Offline sweep of the pose smoother (no browser, no MediaPipe needed).
 * Teacher = exact scenario truth; student = truth + realistic tracker noise -> OneEuro filters.
 * Noise levels come from real still-scenario reports (raw std ~0.65-0.85 % of neck width).
 *   tsx scripts/tuneSmoother.ts
 */
import { OneEuroFilter } from '../src/engine/neckMesh';
import { buildScorecard } from '../src/engine/scorecard';
import {
  BENCHMARK_FPS, BENCHMARK_HEIGHT, BENCHMARK_SCENARIOS, BENCHMARK_WIDTH,
  benchmarkTransform, transformReference, type BenchmarkSample,
} from '../src/engine/trackingBenchmark';

const reference = { x: 0.5, y: 0.54, width: 0.27, roll: 0 };
const NOISE = { x: 0.65, y: 0.84, width: 0.83 }; // % of neck width

function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(Math.max(1e-9, r()))) * Math.cos(2 * Math.PI * r());

export interface Params { xyMin: number; xyBeta: number; wMin: number; wBeta: number; rollMin: number; rollBeta: number }
export const CURRENT: Params = { xyMin: 0.5, xyBeta: 20, wMin: 0.8, wBeta: 10, rollMin: 1.5, rollBeta: 0.8 };

export function evaluate(p: Params, seed = 3) {
  const r = rng(seed);
  const samples: BenchmarkSample[] = [];
  for (const sc of BENCHMARK_SCENARIOS) {
    const fx = new OneEuroFilter(p.xyMin, p.xyBeta), fy = new OneEuroFilter(p.xyMin, p.xyBeta);
    const fw = new OneEuroFilter(p.wMin, p.wBeta), fr = new OneEuroFilter(p.rollMin, p.rollBeta);
    for (let frame = 0; frame < sc.frames; frame++) {
      const truth = transformReference(reference, benchmarkTransform(sc.id, frame, 1));
      const nz = (pct: number) => gauss(r) * pct / 100 * truth.width;
      const raw = { x: truth.x + nz(NOISE.x), y: truth.y + nz(NOISE.y) * BENCHMARK_WIDTH / BENCHMARK_HEIGHT, width: truth.width + nz(NOISE.width), roll: truth.roll };
      const dt = 1 / BENCHMARK_FPS;
      const filtered = { x: fx.filter(raw.x, dt), y: fy.filter(raw.y, dt), width: fw.filter(raw.width, dt), roll: fr.filter(raw.roll, dt) };
      samples.push({ scenario: sc.id, frame, elapsedMs: frame * 1000 / BENCHMARK_FPS, detectionMs: 0, renderMs: 0, reference: truth, raw, filtered });
    }
  }
  return buildScorecard(samples);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const rows: { p: Params; score: number; still: number; fast: number; slow: number; distance: number; tilt: number }[] = [];
  for (const xyMin of [0.5, 1, 1.5, 2, 3]) for (const xyBeta of [20, 40, 80, 150, 300]) for (const wBeta of [10, 40, 100]) for (const rollBeta of [0.8, 5, 20]) {
    const p = { ...CURRENT, xyMin, xyBeta, wBeta, rollBeta, wMin: 0.8, rollMin: 1.5 };
    const c = evaluate(p);
    rows.push({ p, score: c.overall.trackingScore!, still: c.scenarios.still.residualP95!, fast: c.scenarios.fast.residualP95!, slow: c.scenarios.slow.residualP95!, distance: c.scenarios.distance.widthErrP95!, tilt: c.scenarios.tilt.rollErrP95Deg! });
  }
  rows.sort((a, b) => a.score - b.score);
  const cur = evaluate(CURRENT);
  console.log('current  score', cur.overall.trackingScore, 'still', cur.scenarios.still.residualP95, 'fast', cur.scenarios.fast.residualP95, 'slow', cur.scenarios.slow.residualP95, 'distWerr', cur.scenarios.distance.widthErrP95, 'tiltRoll', cur.scenarios.tilt.rollErrP95Deg);
  for (const r of rows.slice(0, 8)) console.log(JSON.stringify(r.p), 'score', r.score, 'still', r.still, 'fast', r.fast, 'slow', r.slow, 'distWerr', r.distance, 'tiltRoll', r.tilt);
}
