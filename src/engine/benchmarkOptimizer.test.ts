import test from 'node:test';
import assert from 'node:assert/strict';
import { calibratePose, DEFAULT_CALIBRATION, optimizeCalibration } from './benchmarkOptimizer';
import type { BenchmarkSample, ScenarioId } from './trackingBenchmark';

function samplesFor(scenario: ScenarioId, offset: number, count = 40): BenchmarkSample[] {
  return Array.from({ length: count }, (_, frame) => {
    const reference = { x: 0.5, y: 0.54, width: 0.25, roll: 0 };
    const raw = { ...reference, x: reference.x + offset, width: 0.2 };
    return { scenario, frame, elapsedMs: frame * 33, detectionMs: 5, renderMs: 1, reference, raw, filtered: raw };
  });
}

test('calibration is accepted only when it also improves held-out motion', () => {
  const samples = [...samplesFor('still', 0.04), ...samplesFor('fast', 0.04)];
  const result = optimizeCalibration(samples, DEFAULT_CALIBRATION);
  assert.equal(result.accepted, true);
  assert.ok(result.after !== null && result.before !== null && result.after < result.before);
  const pose = calibratePose(samples[0].raw!, result.calibration);
  assert.ok(Math.abs(pose.x - samples[0].reference.x) < Math.abs(samples[0].raw!.x - samples[0].reference.x));
  assert.ok(Math.abs(pose.width - samples[0].reference.width) < Math.abs(samples[0].raw!.width - samples[0].reference.width));
  assert.ok('stepFraction' in result && result.stepFraction === 0.2);
});

test('a bounded training step can improve held-out scenarios without the full correction regression', () => {
  const training = samplesFor('still', 0.04);
  const fast = samplesFor('fast', 0.04);
  const shoulders = samplesFor('shoulders', 0.005);
  const result = optimizeCalibration([...training, ...fast, ...shoulders], DEFAULT_CALIBRATION);
  assert.equal(result.accepted, true);
  assert.ok('candidate' in result && 'targetCandidate' in result && result.candidate && result.targetCandidate);
  const error = (calibration: typeof DEFAULT_CALIBRATION) => {
    const sample = shoulders[0];
    const pose = calibratePose(sample.raw!, calibration);
    return Math.abs(pose.x - sample.reference.x) / sample.reference.width + 0.5 * Math.abs(pose.width - sample.reference.width) / sample.reference.width;
  };
  if ('candidate' in result && 'targetCandidate' in result && result.candidate && result.targetCandidate) {
    assert.ok(error(result.candidate) <= error(DEFAULT_CALIBRATION) * 1.05);
    assert.ok(error(result.targetCandidate) > error(DEFAULT_CALIBRATION) * 1.05);
  }
});

test('calibration rejects insufficient tracking and held-out regressions', () => {
  assert.equal(optimizeCalibration(samplesFor('still', 0.04), DEFAULT_CALIBRATION).reason, 'insufficient-detections');
  const training = samplesFor('still', 0.08);
  const validation = samplesFor('fast', -0.08);
  const result = optimizeCalibration([...training, ...validation], DEFAULT_CALIBRATION);
  assert.equal(result.accepted, false);
  assert.ok('scenarioScores' in result && result.scenarioScores?.some((item) => item.scenario === 'fast' && !item.passed));
  assert.ok('candidate' in result && result.candidate);
});
