import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNeckDrapeMesh,
  mapSourcePoseToStage,
  OneEuroFilter,
  projectNeckPoint,
  stepPendulumPhysics,
} from './neckMesh';

test('buildNeckDrapeMesh creates valid indexed grid', () => {
  const mesh = buildNeckDrapeMesh(10, 8);
  assert.equal(mesh.uvs.length, 11 * 9 * 2);
  assert.equal(mesh.indices.length, 10 * 8 * 6);
});

test('mapSourcePoseToStage scales neck width accurately from 16:9 video to 4:3 or 3:4 canvas', () => {
  const pose = {
    x: 0.5,
    y: 0.55,
    width: 0.15,
    roll: 0,
    yaw: 0,
    pitch: 0,
    distanceCm: 55,
    neckWidthCm: 11.5,
    confidence: 0.9,
  };
  // 16:9 (1280x720) into 3:4 (420x560): scaleX = 0.75 / 1.7777 = 0.421875
  const mapped = mapSourcePoseToStage(pose, 1280, 720, 420, 560);
  assert.ok(Math.abs(mapped.x - 0.5) < 0.001);
  assert.ok(Math.abs(mapped.y - 0.55) < 0.001);
  assert.ok(mapped.width > 0.34 && mapped.width < 0.37, `expected cropped width ~0.355, got ${mapped.width}`);
});

test('projectNeckPoint curves edges backward in Z and reduces visibility on extreme yaw', () => {
  const pose = { x: 0.5, y: 0.55, width: 0.25, roll: 0, yaw: 0, pitch: 0 };
  const center = projectNeckPoint(0.5, 0.5, pose, 1.0, 1.0, 0.75);
  const leftEdge = projectNeckPoint(0.0, 0.5, pose, 1.0, 1.0, 0.75);
  const rightEdge = projectNeckPoint(1.0, 0.5, pose, 1.0, 1.0, 0.75);

  assert.ok(center.depthZ > leftEdge.depthZ, 'center should sit further forward than left edge');
  assert.ok(center.depthZ > rightEdge.depthZ, 'center should sit further forward than right edge');
  assert.equal(center.frontVisibility, 1);

  // When turning head strongly right, center pendant orbits sideways and right edge wraps behind neck
  const centerFront = projectNeckPoint(0.5, 0.9, pose, 1.0, 1.0, 0.75);
  const centerTurned = projectNeckPoint(0.5, 0.9, { ...pose, yaw: 0.6 }, 1.0, 1.0, 0.75);
  assert.ok(
    centerTurned.screenX > centerFront.screenX + 0.015,
    `expected pendant to orbit sideways on yaw turn, got ${centerTurned.screenX} vs ${centerFront.screenX}`
  );

  const turned = projectNeckPoint(1.0, 0.5, { ...pose, yaw: 0.65 }, 1.0, 1.0, 0.75);
  assert.ok(turned.frontVisibility < 0.5, `expected side occlusion on yaw turn, got ${turned.frontVisibility}`);
});

test('drape sizing keeps the neck attachment fixed while extending the pendant', () => {
  const pose = { x: 0.5, y: 0.55, width: 0.2, roll: 0, yaw: 0, pitch: 0 };
  const attachment = projectNeckPoint(0.15, 0.3, pose, 0.85, 1, 1, 1, 1, 0.3);
  const stretchedAttachment = projectNeckPoint(0.15, 0.3, pose, 0.85, 1, 1, 1, 1.4, 0.3);
  const pendant = projectNeckPoint(0.5, 0.9, pose, 0.85, 1, 1, 1, 1, 0.3);
  const stretchedPendant = projectNeckPoint(0.5, 0.9, pose, 0.85, 1, 1, 1, 1.4, 0.3);
  assert.equal(stretchedAttachment.screenX, attachment.screenX);
  assert.equal(stretchedAttachment.screenY, attachment.screenY);
  assert.ok(stretchedPendant.screenY > pendant.screenY + 0.04);
});

test('OneEuroFilter dampens jitter and converges to target', () => {
  const filter = new OneEuroFilter(1.5, 0.05);
  let out = 0;
  for (let i = 0; i < 40; i++) {
    const noisy = 0.5 + (i % 2 === 0 ? 0.02 : -0.02);
    out = filter.filter(noisy, 1 / 60);
  }
  assert.ok(Math.abs(out - 0.5) < 0.015, `expected smoothed convergence near 0.5, got ${out}`);
});

test('OneEuroFilter uses raw velocity and responds to movement without amplifying a stationary offset', () => {
  const adaptive = new OneEuroFilter(1.5, 1);
  const fixed = new OneEuroFilter(1.5, 0);
  adaptive.filter(0, 1 / 60);
  fixed.filter(0, 1 / 60);
  let moving = 0;
  let slow = 0;
  for (let index = 0; index < 60; index++) {
    const value = (index + 1) / 60;
    moving = adaptive.filter(value, 1 / 60);
    slow = fixed.filter(value, 1 / 60);
  }
  assert.ok(moving > slow);
  for (let index = 0; index < 120; index++) moving = adaptive.filter(1, 1 / 60);
  assert.ok(Math.abs(moving - 1) < 0.001);
  adaptive.reset();
  assert.equal(adaptive.filter(0.2, 1 / 60), 0.2);
});

test('stepPendulumPhysics settles toward resting angle', () => {
  let state = { swayAngle: 0.2, swayVel: 0, lastAnchorX: 0.5 };
  for (let i = 0; i < 120; i++) {
    state = stepPendulumPhysics(state, 0.5, 0, 1 / 60);
  }
  assert.ok(Math.abs(state.swayAngle) < 0.01, `expected pendulum to settle, got ${state.swayAngle}`);
});
