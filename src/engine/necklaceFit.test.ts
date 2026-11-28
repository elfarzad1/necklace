import test from 'node:test';
import assert from 'node:assert/strict';
import { findChainAttachments, necklaceAnchorOffset, necklaceWidthForNeck } from './necklaceFit';
import { projectNeckPoint } from './neckMesh';

test('fitted attachment points span the estimated neck for different product shapes', () => {
  const neckWidth = 0.2;
  const collarWidth = neckWidth * 1.48;
  for (const attachments of [{ left: 0.08, right: 0.92, height: 0.1 }, { left: 0.17, right: 0.83, height: 0.42 }]) {
    const width = necklaceWidthForNeck(collarWidth, attachments, 0.85, 1, 1);
    const pose = { x: 0.5, y: 0.5, width, roll: 0, yaw: 0, pitch: 0 };
    const left = projectNeckPoint(attachments.left, attachments.height, pose, 0.85, 1, 1);
    const right = projectNeckPoint(attachments.right, attachments.height, pose, 0.85, 1, 1);
    assert.ok(Math.abs(right.screenX - left.screenX - neckWidth) < 0.015);
  }
});

test('open chain attachment detection ignores the pendant', () => {
  const width = 100;
  const height = 100;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 5; y < 25; y++) {
    rgba[(y * width + 12) * 4 + 3] = 255;
    rgba[(y * width + 87) * 4 + 3] = 255;
  }
  for (let x = 40; x < 60; x++) rgba[(90 * width + x) * 4 + 3] = 255;
  const attachment = findChainAttachments(rgba, new Uint8Array(width * height), width, height);
  assert.ok(Math.abs(attachment.left - 0.125) < 0.001);
  assert.ok(Math.abs(attachment.right - 0.875) < 0.001);
});

test('attachment height and width remain aligned to the neck at different body angles', () => {
  const collarWidth = 0.29;
  const attachments = { left: 0.08, right: 0.92, height: 0.3 };
  for (const yaw of [0, 0.45, -0.45]) {
    const fittedWidth = necklaceWidthForNeck(collarWidth, attachments, 0.85, 0.9, 1, yaw);
    const pose = { x: 0, y: 0, width: fittedWidth, roll: 0, yaw, pitch: 0 };
    const left = projectNeckPoint(attachments.left, attachments.height, pose, 0.85, 0.9, 1);
    const right = projectNeckPoint(attachments.right, attachments.height, pose, 0.85, 0.9, 1);
    const offset = necklaceAnchorOffset(collarWidth, fittedWidth, attachments, 0.85, 0.9, 1, 1, yaw, 0, 0);
    assert.ok(Math.abs(right.screenX - left.screenX - collarWidth / 1.48 * Math.cos(yaw)) < 0.001);
    assert.ok(Math.abs((left.screenY + right.screenY) / 2 + offset.y + collarWidth / (1.48 * 2)) < 0.001);
  }
});
