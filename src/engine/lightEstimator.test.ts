import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateLightFromPixels } from './lightEstimator';
import { detectNeckPoseFromPixels } from './neckTracker';

test('estimateLightFromPixels detects left-lit vs right-lit portrait gradients', () => {
  const w = 32;
  const h = 32;
  const leftLit = new Uint8ClampedArray(w * h * 4);
  const rightLit = new Uint8ClampedArray(w * h * 4);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const t = x / (w - 1);
      const lVal = Math.round(220 * (1 - t) + 40 * t);
      const rVal = Math.round(40 * (1 - t) + 220 * t);

      leftLit[i] = lVal;
      leftLit[i + 1] = lVal;
      leftLit[i + 2] = lVal;
      leftLit[i + 3] = 255;

      rightLit[i] = rVal;
      rightLit[i + 1] = rVal;
      rightLit[i + 2] = rVal;
      rightLit[i + 3] = 255;
    }
  }

  const resLeft = estimateLightFromPixels(leftLit, w, h);
  const resRight = estimateLightFromPixels(rightLit, w, h);

  assert.ok(resLeft.azimuthDeg < -15, `expected negative azimuth for left key light, got ${resLeft.azimuthDeg}`);
  assert.ok(resRight.azimuthDeg > 15, `expected positive azimuth for right key light, got ${resRight.azimuthDeg}`);
});

test('detectNeckPoseFromPixels locates face/neck pinch below chin', () => {
  const w = 64;
  const h = 64;
  const rgba = new Uint8ClampedArray(w * h * 4);

  // Dark background
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = 25;
    rgba[i * 4 + 1] = 25;
    rgba[i * 4 + 2] = 30;
    rgba[i * 4 + 3] = 255;
  }

  // Paint synthetic warm skin silhouette: wide head (y 10..28, halfWidth 12), narrow neck (y 29..42, halfWidth 6), wider shoulders (y 43..60)
  for (let y = 10; y < 60; y++) {
    let halfW = 12;
    if (y >= 29 && y <= 40) halfW = 6;
    else if (y > 40) halfW = 18;
    for (let x = 32 - halfW; x <= 32 + halfW; x++) {
      const i = (y * w + x) * 4;
      rgba[i] = 215;
      rgba[i + 1] = 165;
      rgba[i + 2] = 135;
    }
  }

  const fallback = {
    x: 0.5,
    y: 0.6,
    width: 0.25,
    roll: 0,
    yaw: 0,
    pitch: 0,
    distanceCm: 55,
    neckWidthCm: 11.5,
    confidence: 0,
  };
  const pose = detectNeckPoseFromPixels(rgba, w, h, fallback);

  assert.ok(Math.abs(pose.x - 0.5) < 0.08, `expected centered x near 0.5, got ${pose.x}`);
  assert.ok(pose.y > 0.45 && pose.y < 0.72, `expected collarbone y near neck base, got ${pose.y}`);
  assert.ok(pose.confidence > 0.5, `expected high tracking confidence, got ${pose.confidence}`);
});
