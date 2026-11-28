import test from 'node:test';
import assert from 'node:assert/strict';
import { applyBackChainMask, detectBackChainMask } from './backChainMask';

test('closed chain hides its back only inside the estimated neck boundaries', () => {
  const width = 100;
  const height = 100;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const radius = Math.hypot((x - 50) / 42, (y - 50) / 40);
      if (radius > 0.92 && radius < 1.04) rgba[(y * width + x) * 4 + 3] = 255;
    }
  }
  const mask = detectBackChainMask(rgba, width, height);
  assert.equal(mask[10 * width + 50], 255);
  assert.equal(mask[90 * width + 50], 0);
  const narrow = applyBackChainMask(rgba, mask, width, height, 0.5, 0.2);
  const wide = applyBackChainMask(rgba, mask, width, height, 0.5, 0.4);
  assert.equal(narrow[(10 * width + 50) * 4 + 3], 0);
  assert.equal(narrow[(90 * width + 50) * 4 + 3], 255);
  assert.ok(narrow[(23 * width + 80) * 4 + 3] > wide[(23 * width + 80) * 4 + 3]);
});

test('open U-shaped necklace is preserved', () => {
  const width = 100;
  const height = 100;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let x = 10; x < 90; x++) {
    const y = Math.round(20 + 65 * (1 - Math.abs(x - 50) / 40));
    rgba[(y * width + x) * 4 + 3] = 255;
  }
  const mask = detectBackChainMask(rgba, width, height);
  assert.equal(mask.some(Boolean), false);
  assert.deepEqual(applyBackChainMask(rgba, mask, width, height, 0.5, 0.35), rgba);
});
