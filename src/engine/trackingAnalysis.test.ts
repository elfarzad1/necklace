import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeTrackingReport } from './trackingAnalysis';
import { BENCHMARK_SCENARIOS, type BenchmarkSample } from './trackingBenchmark';

function samples(): (BenchmarkSample & { cycle: number })[] {
  return BENCHMARK_SCENARIOS.flatMap((scenario, scenarioIndex) => Array.from({ length: Math.max(20, Math.ceil(scenario.frames * 0.2)) }, (_, index) => {
    const reference = { x: 0.5, y: 0.5, width: 0.2, roll: 0 };
    const raw = { ...reference, source: 'mediapipe-shoulders' as const };
    return { cycle: 1, scenario: scenario.id, frame: index * 2, elapsedMs: (scenarioIndex * 40 + index) * 70, detectionMs: 20, renderMs: 1, reference, raw, filtered: raw, shoulderAgeMs: index * 2 };
  }));
}

test('analysis reports skipped real-time frames, timing distributions and provisional goals', () => {
  const data = samples().map((sample, index) => ({ ...sample, neckMeasurementAttempted: index % 10 === 0, measuredNeckWidth: index % 20 === 0 ? 0.15 : null }));
  const report = { version: 3, status: 'completed', cycles: [{ cycle: 1 }], samples: data };
  const result = analyzeTrackingReport(report);
  assert.equal(result.clock, 'realtime');
  assert.equal(result.scenarios.find((scenario) => scenario.id === 'still')?.skippedFrames, 40);
  assert.equal(result.gates.center.state, 'pass');
  assert.equal(result.gates.speed.state, 'fail');
  assert.equal(result.timings.shoulderAgeMs.count, report.samples.length);
  assert.ok(result.timings.shoulderAgeMs.p95! >= 38);
  assert.equal(result.contour.attempts, data.filter((sample) => sample.neckMeasurementAttempted).length);
  assert.equal(result.contour.successful, data.filter((sample) => sample.measuredNeckWidth !== null).length);
  assert.equal(result.targets.kind, 'provisional-synthetic');
});

test('old or incomplete reports do not claim frame drops or passing quality', () => {
  const old = analyzeTrackingReport({ version: 2, cycles: [{ cycle: 1 }], samples: samples() });
  assert.equal(old.scenarios[0].skippedFrames, null);
  assert.equal(old.contour.attempts, null);
  assert.ok(old.findings.some((finding) => finding.includes('قدیمی')));
  const incomplete = analyzeTrackingReport({ version: 3, cycles: [], samples: samples() });
  assert.equal(incomplete.complete, false);
  assert.equal(incomplete.gates.tracking.state, 'insufficient');
  assert.equal(incomplete.scenarios[0].skippedFrames, null);
});

test('invalid samples are excluded and prevent a misleading quality pass', () => {
  const data = samples();
  const result = analyzeTrackingReport({ version: 3, cycles: [{ cycle: 1 }], samples: [...data, { ...data[0], reference: { ...data[0].reference, width: 0 } }] });
  assert.equal(result.data.invalidSamples, 1);
  assert.equal(result.gates.center.state, 'insufficient');
  const reversed = [...data];
  [reversed[0], reversed[1]] = [reversed[1], reversed[0]];
  const unordered = analyzeTrackingReport({ version: 3, cycles: [{ cycle: 1 }], samples: reversed });
  assert.ok(unordered.data.sequenceErrors > 0);
  assert.equal(unordered.gates.tracking.state, 'insufficient');
  assert.throws(() => analyzeTrackingReport({ samples: [], cycles: [] }));
});
