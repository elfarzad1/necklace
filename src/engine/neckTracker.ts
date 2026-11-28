import { measureNeckWidthFromPixels } from './neckGeometrySolver';
import { OneEuroFilter } from './neckMesh';
import type { NeckPose } from './types';

/**
 * Pure TypeScript 60fps skin-contour + neck-edge fallback tracker.
 * Used when MediaPipe .task weights are unavailable (e.g. offline) or on static images.
 */
export function detectNeckPoseFromPixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  fallbackPose: NeckPose
): NeckPose {
  const rowCounts = new Float32Array(height);
  const rowCenterX = new Float32Array(height);

  let totalSkin = 0;

  for (let y = 0; y < height; y++) {
    let count = 0;
    let sumX = 0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];

      const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
      const yLuma = 0.299 * r + 0.587 * g + 0.114 * b;

      const isSkin =
        yLuma > 38 &&
        cb >= 76 &&
        cb <= 130 &&
        cr >= 132 &&
        cr <= 176 &&
        r > b * 0.95;

      if (isSkin) {
        count++;
        sumX += x;
      }
    }

    if (count > 3) {
      rowCounts[y] = count;
      rowCenterX[y] = sumX / count;
      totalSkin += count;
    }
  }

  if (totalSkin < width * height * 0.04) {
    return { ...fallbackPose, confidence: 0.15, source: 'contour' };
  }

  // 1. Find peak face/head span in upper head region (6%..48%)
  let facePeakY = Math.round(height * 0.24);
  let facePeakSpan = 0;
  const upperLimit = Math.round(height * 0.48);

  for (let y = Math.round(height * 0.06); y < upperLimit; y++) {
    if (rowCounts[y] > facePeakSpan) {
      facePeakSpan = rowCounts[y];
      facePeakY = y;
    }
  }

  if (facePeakSpan < width * 0.08) {
    return { ...fallbackPose, confidence: 0.2, source: 'contour' };
  }

  // 2. Scan downward for narrowest neck pinch below chin
  const searchStart = Math.min(height - 4, facePeakY + Math.round(height * 0.08));
  const searchEnd = Math.min(height - 2, facePeakY + Math.round(height * 0.32));

  let neckPinchY = Math.round((searchStart + searchEnd) * 0.5);
  let minSpan = facePeakSpan * 1.1;

  for (let y = searchStart; y <= searchEnd; y++) {
    const span = rowCounts[y];
    if (span > facePeakSpan * 0.24 && span < minSpan) {
      minSpan = span;
      neckPinchY = y;
    }
  }

  const anchorYRow = Math.min(height - 2, neckPinchY + Math.round(height * 0.07));
  const anchorCenterPx =
    rowCounts[anchorYRow] > 4 ? rowCenterX[anchorYRow] : rowCenterX[neckPinchY] || width * 0.5;

  const priorNeckNorm = Math.max(0.08, Math.min(0.4, (minSpan / width) * 1.05));
  const faceCx = rowCenterX[facePeakY] || anchorCenterPx;
  const yawRaw = ((faceCx - anchorCenterPx) / Math.max(8, facePeakSpan)) * 1.6;
  const yaw = Math.max(-0.55, Math.min(0.55, yawRaw));

  const upperRow = Math.max(0, facePeakY - Math.round(height * 0.08));
  const lowerRow = Math.min(height - 1, neckPinchY);
  const dx = (rowCenterX[upperRow] || faceCx) - (rowCenterX[lowerRow] || anchorCenterPx);
  const dy = Math.max(4, lowerRow - upperRow);
  const roll = Math.max(-0.35, Math.min(0.35, Math.atan2(dx, dy) * 0.55));

  // Measure real neck edge width at neckPinchY
  const measuredNeckNorm = measureNeckWidthFromPixels(
    rgba,
    width,
    height,
    anchorCenterPx / width,
    neckPinchY / height,
    roll,
    priorNeckNorm
  );
  const collarWidth = Math.max(0.14, Math.min(0.56, measuredNeckNorm * 1.48));

  // Distance estimate from face width (~13.8 cm) at 58deg FOV
  const faceWidthNorm = facePeakSpan / width;
  const focalNorm = 0.5 / Math.tan((29 * Math.PI) / 180);
  const distanceCm = Math.round(Math.max(25, Math.min(150, (13.8 * focalNorm) / Math.max(0.05, faceWidthNorm))));
  const neckWidthCm = Number(
    Math.max(8.5, Math.min(18.5, (measuredNeckNorm * distanceCm) / focalNorm)).toFixed(1)
  );

  return {
    x: Math.max(0.16, Math.min(0.84, anchorCenterPx / width)),
    y: Math.max(0.25, Math.min(0.82, anchorYRow / height)),
    width: collarWidth,
    roll,
    yaw,
    pitch: 0.03,
    distanceCm,
    neckWidthCm,
    confidence: Math.min(1, totalSkin / (width * height * 0.16)),
    source: 'contour',
  };
}

/**
 * Stateful 1-Euro smoother across all NeckPose fields.
 */
export class NeckPoseSmoother {
  // Tuned in the teacher-student loop (scripts/tuneSmoother.ts) against exact scenario truth with
  // measured tracker noise (~0.7 % of neck width): fast-motion error 11.9 -> 3.4 %, slow 4.1 -> 1.5 %,
  // still jitter 0.64 -> 0.73 %. Higher beta = less lag while moving; min cutoff still kills jitter at rest.
  private fx = new OneEuroFilter(0.5, 150);
  private fy = new OneEuroFilter(0.5, 150);
  private fw = new OneEuroFilter(0.8, 40);
  private fRoll = new OneEuroFilter(1.5, 5);
  private fYaw = new OneEuroFilter(1.5, 0.8);
  private fPitch = new OneEuroFilter(1.5, 0.8);
  private fDist = new OneEuroFilter(3.5, 0.5);

  reset(): void {
    this.fx.reset();
    this.fy.reset();
    this.fw.reset();
    this.fRoll.reset();
    this.fYaw.reset();
    this.fPitch.reset();
    this.fDist.reset();
  }

  smooth(pose: NeckPose, dt: number): NeckPose {
    return {
      ...pose,
      x: this.fx.filter(pose.x, dt),
      y: this.fy.filter(pose.y, dt),
      width: this.fw.filter(pose.width, dt),
      roll: this.fRoll.filter(pose.roll, dt),
      yaw: this.fYaw.filter(pose.yaw, dt),
      pitch: this.fPitch.filter(pose.pitch, dt),
      distanceCm: Math.round(this.fDist.filter(pose.distanceCm, dt)),
    };
  }
}

/**
 * Smooth natural head + body turn & distance breathing for studio model demo mode.
 */
export function computeDemoMotionPose(base: NeckPose, timeSec: number): NeckPose {
  const distWave = Math.sin(timeSec * 0.7) * 5;
  const scaleFactor = base.distanceCm / Math.max(25, base.distanceCm + distWave);
  return {
    ...base,
    x: base.x + Math.sin(timeSec * 0.9) * 0.014,
    y: base.y + Math.sin(timeSec * 1.4) * 0.005,
    width: base.width * scaleFactor,
    yaw: base.yaw + Math.sin(timeSec * 0.9) * 0.36,
    roll: base.roll + Math.sin(timeSec * 0.65) * 0.075,
    pitch: base.pitch + Math.cos(timeSec * 1.1) * 0.045,
    distanceCm: Math.round(base.distanceCm + distWave),
  };
}
