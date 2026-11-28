import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeOrientationFromLandmarks,
  estimateCameraDistanceCm,
  extractEulerFromMatrix4,
  measureNeckWidthFromPixels,
  solveNeckGeometry,
  type Landmark3D,
} from './neckGeometrySolver';

function makeFaceLandmarks(scale = 1, yawShift = 0): Landmark3D[] {
  const lm: Landmark3D[] = Array.from({ length: 468 }, () => ({ x: 0.5, y: 0.35, z: 0 }));
  lm[10] = { x: 0.5, y: 0.35 - 0.17 * scale, z: 0 }; // forehead
  lm[152] = { x: 0.5 + yawShift * 0.3, y: 0.35 + 0.11 * scale, z: 0 }; // chin
  lm[1] = { x: 0.5 + yawShift, y: 0.35, z: -0.05 * scale }; // nose tip
  lm[33] = { x: 0.5 - 0.06 * scale, y: 0.35 - 0.05 * scale, z: 0 }; // left eye
  lm[263] = { x: 0.5 + 0.06 * scale, y: 0.35 - 0.05 * scale, z: 0 }; // right eye
  lm[234] = { x: 0.5 - 0.11 * scale, y: 0.35 - 0.01 * scale, z: -yawShift * 0.5 }; // left cheek
  lm[454] = { x: 0.5 + 0.11 * scale, y: 0.35 - 0.01 * scale, z: yawShift * 0.5 }; // right cheek
  lm[172] = { x: 0.5 - 0.09 * scale, y: 0.35 + 0.07 * scale, z: 0 }; // left jaw
  lm[397] = { x: 0.5 + 0.09 * scale, y: 0.35 + 0.07 * scale, z: 0 }; // right jaw
  return lm;
}

function makeShoulders(): Landmark3D[] {
  const pose: Landmark3D[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.6, z: 0, visibility: 1 }));
  pose[11] = { x: 0.3, y: 0.6, z: 0, visibility: 1 };
  pose[12] = { x: 0.7, y: 0.6, z: 0, visibility: 1 };
  return pose;
}

test('necklace follows shoulders rather than independent head movement', () => {
  const face = makeFaceLandmarks();
  const movedHead = makeFaceLandmarks(1, 0.06);
  movedHead[33] = { ...movedHead[33], y: 0.28 };
  movedHead[263] = { ...movedHead[263], y: 0.34 };
  const shoulders = makeShoulders();
  const normal = solveNeckGeometry({ faceLandmarks: face, poseLandmarks: shoulders, aspectRatio: 1.33, mirrored: false });
  const turnedHead = solveNeckGeometry({ faceLandmarks: movedHead, poseLandmarks: shoulders, aspectRatio: 1.33, mirrored: false });
  assert.ok(normal && turnedHead);
  assert.equal(normal.source, 'mediapipe-shoulders');
  for (const key of ['x', 'y', 'width', 'roll', 'yaw', 'pitch'] as const) assert.equal(normal[key], turnedHead[key], key);

  const movedShoulders = makeShoulders();
  movedShoulders[11] = { ...movedShoulders[11], x: 0.35, y: 0.57 };
  movedShoulders[12] = { ...movedShoulders[12], x: 0.75, y: 0.63 };
  const turnedBody = solveNeckGeometry({ faceLandmarks: face, poseLandmarks: movedShoulders, aspectRatio: 1.33, mirrored: false });
  assert.ok(turnedBody);
  assert.ok(turnedBody.x > normal.x + 0.04);
  assert.ok(turnedBody.roll > 0.1);
});

test('shoulder pose mirrors correctly and unreliable shoulders use face fallback', () => {
  const face = makeFaceLandmarks();
  const shoulders = makeShoulders();
  shoulders[12] = { ...shoulders[12], y: 0.65, z: 0.08 };
  const normal = solveNeckGeometry({ faceLandmarks: face, poseLandmarks: shoulders, aspectRatio: 1.33, mirrored: false });
  const mirrored = solveNeckGeometry({ faceLandmarks: face, poseLandmarks: shoulders, aspectRatio: 1.33, mirrored: true });
  assert.ok(normal && mirrored);
  assert.ok(Math.abs(normal.x + mirrored.x - 1) < 1e-8);
  assert.ok(Math.abs(normal.y - mirrored.y) < 1e-8);
  assert.ok(Math.abs(normal.roll + mirrored.roll) < 1e-8);
  assert.ok(Math.abs(normal.yaw + mirrored.yaw) < 1e-8);
  shoulders[11].visibility = 0.1;
  const fallback = solveNeckGeometry({ faceLandmarks: face, poseLandmarks: shoulders, aspectRatio: 1.33, mirrored: false });
  assert.equal(fallback?.source, 'mediapipe');
});

test('shoulder depth changes produce signed rotation about the vertical axis', () => {
  const face = makeFaceLandmarks();
  for (const yaw of [-0.5, 0, 0.5]) {
    const shoulders = makeShoulders();
    shoulders[11] = { x: 0.5 - Math.cos(yaw) * 0.2, y: 0.6, z: -Math.sin(yaw) * 0.2, visibility: 1 };
    shoulders[12] = { x: 0.5 + Math.cos(yaw) * 0.2, y: 0.6, z: Math.sin(yaw) * 0.2, visibility: 1 };
    const pose = solveNeckGeometry({ faceLandmarks: face, poseLandmarks: shoulders, aspectRatio: 1, mirrored: false });
    assert.ok(pose);
    assert.ok(Math.abs(pose.yaw - yaw * 0.85) < 1e-8);
  }
});

test('estimateCameraDistanceCm scales inversely with eye/cheek separation', () => {
  const farEyes: [Landmark3D, Landmark3D] = [
    { x: 0.47, y: 0.35, z: 0 },
    { x: 0.53, y: 0.35, z: 0 },
  ];
  const farCheeks: [Landmark3D, Landmark3D] = [
    { x: 0.43, y: 0.4, z: 0 },
    { x: 0.57, y: 0.4, z: 0 },
  ];

  const closeEyes: [Landmark3D, Landmark3D] = [
    { x: 0.41, y: 0.35, z: 0 },
    { x: 0.59, y: 0.35, z: 0 },
  ];
  const closeCheeks: [Landmark3D, Landmark3D] = [
    { x: 0.32, y: 0.4, z: 0 },
    { x: 0.68, y: 0.4, z: 0 },
  ];

  const distFar = estimateCameraDistanceCm(farEyes[0], farEyes[1], farCheeks[0], farCheeks[1], 1.33);
  const distClose = estimateCameraDistanceCm(closeEyes[0], closeEyes[1], closeCheeks[0], closeCheeks[1], 1.33);

  assert.ok(distFar > distClose * 2.2, `expected far (${distFar}) > 2.2x close (${distClose})`);
});

test('measureNeckWidthFromPixels detects exact width of skin neck against dark background', () => {
  const w = 128;
  const h = 96;
  const rgba = new Uint8ClampedArray(w * h * 4);

  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = 20;
    rgba[i * 4 + 1] = 22;
    rgba[i * 4 + 2] = 26;
    rgba[i * 4 + 3] = 255;
  }

  for (let y = 30; y < 75; y++) {
    for (let x = 52; x < 76; x++) {
      const i = (y * w + x) * 4;
      rgba[i] = 212;
      rgba[i + 1] = 166;
      rgba[i + 2] = 138;
    }
  }

  const measured = measureNeckWidthFromPixels(rgba, w, h, 0.5, 0.52, 0, 0.21);
  assert.ok(
    Math.abs(measured - 0.1875) < 0.035,
    `expected measured neck width ~0.1875, got ${measured}`
  );
});

test('solveNeckGeometry snaps scale proportionally to distance and detects yaw turn', () => {
  const normal = solveNeckGeometry({
    faceLandmarks: makeFaceLandmarks(1.0, 0),
    aspectRatio: 1.33,
    mirrored: false,
  });
  const closer = solveNeckGeometry({
    faceLandmarks: makeFaceLandmarks(1.6, 0),
    aspectRatio: 1.33,
    mirrored: false,
  });
  const turned = solveNeckGeometry({
    faceLandmarks: makeFaceLandmarks(1.0, 0.06),
    aspectRatio: 1.33,
    mirrored: false,
  });

  assert.ok(normal && closer && turned);
  assert.ok(closer.width > normal.width * 1.45, `closer width ${closer.width} should scale up from ${normal.width}`);
  assert.ok(closer.distanceCm < normal.distanceCm * 0.7, `closer distance ${closer.distanceCm} should drop`);
  assert.ok(turned.yaw > 0.25, `turned head should produce strong positive yaw, got ${turned.yaw}`);
});

test('computeOrientationFromLandmarks detects eye-line roll', () => {
  const lm = makeFaceLandmarks(1.0, 0);
  lm[33] = { x: 0.44, y: 0.28, z: 0 };
  lm[263] = { x: 0.56, y: 0.34, z: 0 };
  const orient = computeOrientationFromLandmarks(lm[33], lm[263], lm[234], lm[454], lm[10], lm[152], lm[1], 1.33);
  assert.ok(orient.roll > 0.2, `expected positive roll from tilted eye line, got ${orient.roll}`);
});

test('mirrored camera pose reflects position and orientation', () => {
  const landmarks = makeFaceLandmarks(1, 0.04);
  landmarks[33] = { ...landmarks[33], y: 0.28 };
  landmarks[263] = { ...landmarks[263], y: 0.34 };
  const original = solveNeckGeometry({ faceLandmarks: landmarks, aspectRatio: 1.33, mirrored: false });
  const mirrored = solveNeckGeometry({ faceLandmarks: landmarks, aspectRatio: 1.33, mirrored: true });

  assert.ok(original && mirrored);
  assert.ok(Math.abs(original.x + mirrored.x - 1) < 1e-6);
  assert.ok(Math.abs(original.y - mirrored.y) < 1e-6);
  assert.ok(Math.abs(original.roll + mirrored.roll) < 1e-6);
  assert.ok(Math.abs(original.yaw + mirrored.yaw) < 1e-6);
  assert.equal(original.pitch, mirrored.pitch);
});

test('extractEulerFromMatrix4 recovers yaw and roll from 4x4 rotation matrix', () => {
  const angle = 0.25;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const mat = [
    c, 0, -s, 0,
    0, 1, 0, 0,
    s, 0, c, 0,
    0, 0, 0, 1,
  ];
  const euler = extractEulerFromMatrix4(mat);
  assert.ok(Math.abs(euler.yaw - angle) < 0.01, `expected yaw ~${angle}, got ${euler.yaw}`);
});
