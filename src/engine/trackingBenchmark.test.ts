import test from 'node:test';
import assert from 'node:assert/strict';
import { benchmarkTransform, estimateMotionLagMs, realtimeBenchmarkFrame, summarizeBenchmark, transformReference, type BenchmarkSample } from './trackingBenchmark';

test('real-time scenario advances on elapsed time even if frames are skipped', () => {
  assert.equal(realtimeBenchmarkFrame(0, 90), 0);
  assert.equal(realtimeBenchmarkFrame(100, 90), 3);
  assert.equal(realtimeBenchmarkFrame(1000, 90), 30);
  assert.equal(realtimeBenchmarkFrame(3000, 90), null);
  assert.deepEqual(benchmarkTransform('fast', realtimeBenchmarkFrame(1000, 90)!), benchmarkTransform('fast', 30));
});

test('reference follows the same pixel-space rotation and scaling as the image', () => {
  const point = { x: 0.5, y: 0.6, width: 0.2, roll: 0 };
  const moved = transformReference(point, { x: 0.1, y: 0, scale: 2, roll: Math.PI / 2 });
  assert.ok(Math.abs(moved.x - (0.6 - 0.2 / 0.75)) < 1e-10);
  assert.ok(Math.abs(moved.y - 0.5) < 1e-10);
  assert.equal(moved.width, 0.4);
});

test('head and shoulder scenarios move independently', () => {
  const head = benchmarkTransform('head', 22);
  const shoulders = benchmarkTransform('shoulders', 22);
  assert.ok(head.headRoll && !head.shoulderRoll);
  assert.ok(shoulders.shoulderRoll && !shoulders.headRoll);
  const reference = { x: 0.5, y: 0.6, width: 0.2, roll: 0 };
  assert.notEqual(transformReference(reference, shoulders).x, reference.x);
  assert.equal(transformReference(reference, head).roll, 0);
});

test('random motion is continuous, reproducible with its seed, and exercises multiple axes', () => {
  const initial = benchmarkTransform('random', 50, 123);
  assert.deepEqual(initial, benchmarkTransform('random', 50, 123));
  assert.notDeepEqual(initial, benchmarkTransform('random', 50, 456));
  const next = benchmarkTransform('random', 51, 123);
  assert.ok(Math.abs(initial.x - next.x) < 0.015);
  assert.ok(Math.abs(initial.y - next.y) < 0.01);
  assert.ok(Math.abs(initial.shoulderYaw!) > 0.001);
  assert.ok(Math.abs(initial.scale - 1) > 0.001);
  assert.ok(Math.abs(benchmarkTransform('shoulderYaw', 22).shoulderYaw!) > 0.5);
});

test('commanded and detected shoulder yaw ranges remain separate', () => {
  const reference = { x: 0.5, y: 0.5, width: 0.2, roll: 0 };
  const samples: BenchmarkSample[] = [-0.5, 0.5].map((yaw, frame) => {
    const filtered = { ...reference, source: 'mediapipe-shoulders' as const, yaw: yaw / 2 };
    return { scenario: 'shoulderYaw', frame, elapsedMs: frame * 40, detectionMs: 1, renderMs: 1, reference, raw: filtered, filtered, commandedShoulderYaw: yaw };
  });
  const summary = summarizeBenchmark(samples);
  assert.ok(Math.abs(summary.commandedYawRangeDeg! - 180 / Math.PI) < 1e-8);
  assert.ok(Math.abs(summary.detectedYawRangeDeg! - 90 / Math.PI) < 1e-8);
});

test('summary reports missing detections without treating them as zero error', () => {
  const reference = { x: 0.5, y: 0.5, width: 0.2, roll: 0 };
  const samples: BenchmarkSample[] = [
    { scenario: 'still', frame: 0, elapsedMs: 0, detectionMs: 10, renderMs: 1, reference, raw: reference, filtered: reference },
    { scenario: 'still', frame: 1, elapsedMs: 50, detectionMs: 20, renderMs: 2, reference, raw: null, filtered: null },
  ];
  const result = summarizeBenchmark(samples);
  assert.equal(result.detectionRate, 50);
  assert.equal(result.centerErrorP95Percent, 0);
  assert.equal(result.detectionP95Ms, 20);
  assert.equal(result.processedFps, 20);
  assert.equal(summarizeBenchmark([samples[1]]).centerErrorP95Percent, null);
});

test('summary distinguishes shoulder tracking from face fallback and reports angle error', () => {
  const reference = { x: 0.5, y: 0.5, width: 0.2, roll: 0 };
  const shoulderPose = { ...reference, roll: Math.PI / 18, source: 'mediapipe-shoulders' as const };
  const facePose = { ...reference, source: 'mediapipe' as const };
  const samples: BenchmarkSample[] = [
    { scenario: 'head', frame: 0, elapsedMs: 0, detectionMs: 10, renderMs: 1, reference, raw: shoulderPose, filtered: shoulderPose },
    { scenario: 'head', frame: 1, elapsedMs: 50, detectionMs: 10, renderMs: 1, reference, raw: facePose, filtered: facePose },
  ];
  const summary = summarizeBenchmark(samples);
  assert.equal(summary.shoulderTrackingRate, 50);
  assert.ok(Math.abs(summary.rollErrorP95Deg! - 10) < 1e-8);
});

test('motion lag finds a known delayed trajectory despite a fixed position bias', () => {
  const samples: BenchmarkSample[] = Array.from({ length: 80 }, (_, frame) => {
    const reference = { x: 0.5 + benchmarkTransform('fast', frame).x, y: 0.5, width: 0.2, roll: 0 };
    const filtered = { ...reference, x: 0.53 + benchmarkTransform('fast', Math.max(0, frame - 2)).x };
    return { scenario: 'fast', frame, elapsedMs: frame * 40, detectionMs: 1, renderMs: 1, reference, raw: filtered, filtered };
  });
  assert.equal(estimateMotionLagMs(samples, 'fast'), 80);
});

test('motion lag handles irregular timestamps and skipped frame indices', () => {
  const samples: BenchmarkSample[] = Array.from({ length: 50 }, (_, index) => {
    const elapsedMs = index * 67 + (index % 3) * 3;
    const frame = Math.floor(elapsedMs * 30 / 1000);
    const reference = { x: 0.5 + benchmarkTransform('fast', elapsedMs * 30 / 1000).x, y: 0.5, width: 0.2, roll: 0 };
    const filtered = { ...reference, x: 0.53 + benchmarkTransform('fast', Math.max(0, elapsedMs - 80) * 30 / 1000).x };
    return { scenario: 'fast', frame, elapsedMs, detectionMs: 1, renderMs: 1, reference, raw: filtered, filtered };
  });
  assert.ok(Math.abs(estimateMotionLagMs(samples, 'fast')! - 80) <= 10);
});
