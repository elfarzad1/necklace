import test from 'node:test';
import assert from 'node:assert/strict';
import { fitWithin } from './imageImport';
import { planFrame, poseIntervalMs, shoulderMaxAgeMs } from './trackerScheduler';

const base = { poseAvailable: true, lastPoseTs: 0, lastFaceTs: 1000, hasFace: true, lastPoseMs: 40 };

test('face and pose never run on the same frame', () => {
  for (let ts = 1000; ts < 3000; ts += 16) {
    const plan = planFrame({ ...base, ts, lastPoseTs: ts - 500, lastFaceTs: ts - 16 });
    assert.equal(plan.runFace && plan.runPose, false);
    assert.equal(plan.runFace || plan.runPose, true);
  }
});

test('pose-only tick when shoulders are due and face is fresh', () => {
  assert.deepEqual(planFrame({ ...base, ts: 1016, lastPoseTs: 800 }), { runFace: false, runPose: true });
});

test('face runs when pose is not yet due, or face landmarks are stale', () => {
  assert.deepEqual(planFrame({ ...base, ts: 1016, lastPoseTs: 950 }), { runFace: true, runPose: false });
  assert.deepEqual(planFrame({ ...base, ts: 1400, lastPoseTs: 0 }), { runFace: true, runPose: false });
  assert.deepEqual(planFrame({ ...base, ts: 1016, lastPoseTs: 0, hasFace: false }), { runFace: true, runPose: false });
});

test('pose never planned when shoulder model is unavailable', () => {
  assert.equal(planFrame({ ...base, ts: 1016, lastPoseTs: 0, poseAvailable: false }).runPose, false);
});

test('pose interval adapts to slow devices and stays bounded', () => {
  assert.equal(poseIntervalMs(null), 120);
  assert.equal(poseIntervalMs(20), 120);
  assert.equal(poseIntervalMs(80), 240);
  assert.equal(poseIntervalMs(500), 320);
  assert.ok(shoulderMaxAgeMs(500) > poseIntervalMs(500) * 2);
  assert.equal(shoulderMaxAgeMs(20), 350);
});

test('fitWithin caps the long edge, keeps aspect, never upscales', () => {
  assert.deepEqual(fitWithin(4000, 3000, 1600), { width: 1600, height: 1200, scale: 0.4 });
  assert.deepEqual(fitWithin(3000, 4000, 1600), { width: 1200, height: 1600, scale: 0.4 });
  assert.deepEqual(fitWithin(800, 600, 1600), { width: 800, height: 600, scale: 1 });
  assert.equal(fitWithin(0, 0, 1600).width, 1);
});
