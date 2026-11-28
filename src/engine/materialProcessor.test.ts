import test from 'node:test';
import assert from 'node:assert/strict';
import { processNecklacePixels } from './materialProcessor';

test('processNecklacePixels removes outer white background while preserving inner white diamond highlight', () => {
  const w = 24;
  const h = 24;
  const rgba = new Uint8ClampedArray(w * h * 4);

  // Fill entire image with pure white background
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = 255;
    rgba[i * 4 + 1] = 255;
    rgba[i * 4 + 2] = 255;
    rgba[i * 4 + 3] = 255;
  }

  // Draw a closed gold ring (r between 5 and 9) around a pure white diamond core (r < 5)
  const cx = 12;
  const cy = 12;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dist = Math.hypot(x - cx, y - cy);
      if (dist >= 4.2 && dist <= 8.5) {
        const p = (y * w + x) * 4;
        rgba[p] = 212;
        rgba[p + 1] = 175;
        rgba[p + 2] = 55;
        rgba[p + 3] = 255;
      }
    }
  }

  const mat = processNecklacePixels(rgba, w, h);

  // Cropped width should be smaller than 24 (trimmed outer white margin)
  assert.ok(mat.width <= 24 && mat.width >= 15, `expected tight crop width, got ${mat.width}`);

  // Top-left corner of cropped image should be transparent background
  assert.equal(mat.albedoData[3], 0);

  // Center of cropped image (the enclosed white diamond highlight!) must remain opaque
  const midX = Math.floor(mat.width / 2);
  const midY = Math.floor(mat.height / 2);
  const centerAlpha = mat.albedoData[(midY * mat.width + midX) * 4 + 3];
  assert.equal(centerAlpha, 255, 'inner white diamond pixel must not be erased by flood-fill');

  // Center normal should point roughly outward (+Z => R~128, G~128) and have non-zero bevel height
  const centerHeight = mat.materialData[(midY * mat.width + midX) * 4 + 2];
  assert.ok(centerHeight > 120, `expected high bevel relief inside pendant, got ${centerHeight}`);
});

test('processNecklacePixels generates tilted Sobel normals on edges of foreground shape', () => {
  const w = 32;
  const h = 32;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = 250;
    rgba[i * 4 + 1] = 250;
    rgba[i * 4 + 2] = 250;
    rgba[i * 4 + 3] = 255;
  }

  // Solid gold disc
  for (let y = 8; y < 24; y++) {
    for (let x = 8; x < 24; x++) {
      if (Math.hypot(x - 16, y - 16) <= 7) {
        const p = (y * w + x) * 4;
        rgba[p] = 200;
        rgba[p + 1] = 160;
        rgba[p + 2] = 45;
      }
    }
  }

  const mat = processNecklacePixels(rgba, w, h);
  const midY = Math.floor(mat.height / 2);
  const leftEdgeNx = mat.materialData[(midY * mat.width + 5) * 4];
  const rightEdgeNx = mat.materialData[(midY * mat.width + (mat.width - 6)) * 4];

  assert.ok(leftEdgeNx < 128, `left bevel normal X should tilt left (<128), got ${leftEdgeNx}`);
  assert.ok(rightEdgeNx > 128, `right bevel normal X should tilt right (>128), got ${rightEdgeNx}`);
});

test('processNecklacePixels removes large uniform white hole inside a closed-loop chain', () => {
  const w = 64;
  const h = 64;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = 255;
    rgba[i * 4 + 1] = 255;
    rgba[i * 4 + 2] = 255;
    rgba[i * 4 + 3] = 255;
  }

  // Draw a large closed gold ring enclosing >20% white interior
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dist = Math.hypot(x - 32, y - 32);
      if (dist >= 18 && dist <= 23) {
        const p = (y * w + x) * 4;
        rgba[p] = 212;
        rgba[p + 1] = 175;
        rgba[p + 2] = 55;
      }
    }
  }

  const mat = processNecklacePixels(rgba, w, h);
  const midX = Math.floor(mat.width / 2);
  const midY = Math.floor(mat.height / 2);
  const innerAlpha = mat.albedoData[(midY * mat.width + midX) * 4 + 3];
  assert.equal(innerAlpha, 0, 'large uniform white hole inside closed chain must be transparent');
});

