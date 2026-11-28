import test from 'node:test';
import assert from 'node:assert/strict';
import { measureNeckContour, NeckThicknessCalibrator } from './neckCalibration';

function portrait(width: number, height: number, rightEdge: number): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4;
      const skin = x >= width * 0.39 && x < width * rightEdge;
      pixels[index] = skin ? 205 : 30;
      pixels[index + 1] = skin ? 160 : 25;
      pixels[index + 2] = skin ? 130 : 20;
      pixels[index + 3] = 255;
    }
  }
  return pixels;
}

test('contour measurement finds both neck edges at different resolutions', () => {
  const pose = { x: 0.5, y: 0.6, width: 0.2 * 1.48, roll: 0 };
  for (const [width, height] of [[192, 144], [384, 288]]) {
    const measured = measureNeckContour(portrait(width, height, 0.61), width, height, pose);
    assert.ok(measured);
    assert.ok(Math.abs(measured.width - 0.22) < 0.02, `${measured.width}`);
  }
});

test('missing neck edge does not change the calibrated width', () => {
  const pose = { x: 0.5, y: 0.6, width: 0.2 * 1.48, roll: 0 };
  const measurement = measureNeckContour(portrait(192, 144, 1), 192, 144, pose);
  assert.equal(measurement, null);
  const calibration = new NeckThicknessCalibrator();
  assert.equal(calibration.update(measurement, pose.width), 1);
});

test('calibration rejects isolated outliers and remains stable through missing measurements', () => {
  const calibration = new NeckThicknessCalibrator();
  for (let index = 0; index < 20; index++) {
    const measured = index === 8 ? 0.14 : 0.24;
    calibration.update({ width: measured, confidence: 1 }, 0.2 * 1.48 * calibration.getRatio());
  }
  const ratio = calibration.getRatio();
  assert.ok(ratio > 1.15 && ratio < 1.21, `${ratio}`);
  assert.equal(calibration.update(null, 0.2 * 1.48 * ratio), ratio);
  calibration.reset();
  assert.equal(calibration.getRatio(), 1);
});
