import { projectNeckPoint } from './neckMesh';

export interface ChainAttachments {
  left: number;
  right: number;
  height: number;
}

export function findChainAttachments(
  rgba: Uint8ClampedArray,
  backMask: Uint8Array,
  width: number,
  height: number
): ChainAttachments {
  const closed = backMask.some((value) => value !== 0);
  const firstRow = Math.floor(height * (closed ? 0.22 : 0));
  const lastRow = Math.max(firstRow + 1, Math.ceil(height * (closed ? 0.68 : 0.25)));
  let left = width;
  let right = -1;
  let row = firstRow;
  if (closed) {
    let bestSpan = 0;
    for (let y = firstRow; y < Math.min(height, lastRow); y++) {
      let rowLeft = width;
      let rowRight = -1;
      for (let x = 0; x < width; x++) {
        if (rgba[(y * width + x) * 4 + 3] > 60) {
          rowLeft = Math.min(rowLeft, x);
          rowRight = x;
        }
      }
      if (rowRight - rowLeft > bestSpan) {
        bestSpan = rowRight - rowLeft;
        left = rowLeft;
        right = rowRight;
        row = y;
      }
    }
  } else {
    let rowSum = 0;
    let count = 0;
    for (let y = firstRow; y < Math.min(height, lastRow); y++) {
      for (let x = 0; x < width; x++) {
        if (rgba[(y * width + x) * 4 + 3] <= 60) continue;
        left = Math.min(left, x);
        right = Math.max(right, x);
        rowSum += y;
        count++;
      }
    }
    if (count) row = rowSum / count;
  }
  if (right - left < width * 0.3) return { left: 0, right: 1, height: 0.3 };
  return { left: (left + 0.5) / width, right: (right + 0.5) / width, height: (row + 0.5) / height };
}

export function necklaceWidthForNeck(
  collarWidth: number,
  attachments: ChainAttachments,
  neckDepth: number,
  materialAspect: number,
  distanceFactor: number,
  yaw = 0
): number {
  const targetWidth = collarWidth / 1.48 * Math.cos(yaw);
  const pose = { x: 0, y: 0, width: 0, roll: 0, yaw, pitch: 0 };
  let low = 0;
  let high = targetWidth * 3;
  for (let iteration = 0; iteration < 14; iteration++) {
    pose.width = (low + high) * 0.5;
    const left = projectNeckPoint(attachments.left, attachments.height, pose, neckDepth, materialAspect, 1, distanceFactor);
    const right = projectNeckPoint(attachments.right, attachments.height, pose, neckDepth, materialAspect, 1, distanceFactor);
    if (right.screenX - left.screenX < targetWidth) low = pose.width;
    else high = pose.width;
  }
  return (low + high) * 0.5;
}

export function necklaceAnchorOffset(
  collarWidth: number,
  fittedWidth: number,
  attachments: ChainAttachments,
  neckDepth: number,
  materialAspect: number,
  stageAspect: number,
  distanceFactor: number,
  yaw: number,
  pitch: number,
  roll: number
): { x: number; y: number } {
  const pose = { x: 0, y: 0, width: fittedWidth, roll: 0, yaw, pitch };
  const left = projectNeckPoint(attachments.left, attachments.height, pose, neckDepth, materialAspect, 1, distanceFactor);
  const right = projectNeckPoint(attachments.right, attachments.height, pose, neckDepth, materialAspect, 1, distanceFactor);
  const shift = -collarWidth / (1.48 * 2) - (left.screenY + right.screenY) / 2;
  return { x: -Math.sin(roll) * shift, y: Math.cos(roll) * shift * stageAspect };
}
