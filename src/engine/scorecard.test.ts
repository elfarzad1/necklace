import test from 'node:test';
import assert from 'node:assert/strict';
import { BENCHMARK_HEIGHT, BENCHMARK_WIDTH, type BenchmarkSample } from './trackingBenchmark';
import { buildScorecard, compareScorecards } from './scorecard';

const ref = { x: 0.5, y: 0.54, width: 0.27, roll: 0 };
function sample(scenario: BenchmarkSample['scenario'], frame: number, dx: number, dy: number, widthRatio = 1, drop = false): BenchmarkSample {
  const pose = { x: ref.x + dx, y: ref.y + dy, width: ref.width * widthRatio, roll: 0 };
  return { scenario, frame, elapsedMs: frame * 33.3, detectionMs: 20, renderMs: 0, reference: ref, raw: drop ? null : pose, filtered: drop ? null : pose };
}

test('constant offset is pure bias: residual error is ~0', () => {
  const dy = 0.09 * ref.width * BENCHMARK_WIDTH / BENCHMARK_HEIGHT; // 9% of width, as in real reports
  const samples = Array.from({ length: 60 }, (_, i) => sample('still', i, 0, dy));
  const card = buildScorecard(samples);
  assert.ok(Math.abs(card.scenarios.still.biasY! - 9) < 0.05);
  assert.ok(card.scenarios.still.residualP95! < 0.05);
  assert.ok(Math.abs(card.scenarios.still.absP95! - 9) < 0.05);
});

test('zero-mean wobble shows up as residual, not bias', () => {
  const samples = Array.from({ length: 60 }, (_, i) => sample('slow', i, (i % 2 ? 1 : -1) * 0.02, 0));
  const s = buildScorecard(samples).scenarios.slow;
  assert.ok(Math.abs(s.biasX!) < 0.01);
  assert.ok(s.residualP95! > 5);
});

test('width ratio and detection rate are reported', () => {
  const samples = Array.from({ length: 50 }, (_, i) => sample('distance', i, 0, 0, 0.9, i % 10 === 0));
  const s = buildScorecard(samples).scenarios.distance;
  assert.equal(s.detectionRate, 90);
  assert.equal(s.widthRatio, 0.9);
  assert.ok(Math.abs(s.widthErrP95! - 10) < 0.01);
});

test('compareScorecards flags regressions and improvements, ignores noise', () => {
  const mk = (dx: number) => buildScorecard(Array.from({ length: 40 }, (_, i) => sample('fast', i, (i % 2 ? 1 : -1) * dx, 0)));
  const base = mk(0.02);
  assert.equal(compareScorecards(base, mk(0.0205)).verdicts.length, 0);
  const worse = compareScorecards(base, mk(0.04));
  assert.equal(worse.passed, false);
  assert.ok(worse.verdicts.some((v) => v.metric === 'residualP95' && v.change === 'regression'));
  const better = compareScorecards(base, mk(0.005));
  assert.equal(better.passed, true);
  assert.ok(better.verdicts.some((v) => v.change === 'improvement'));
});
