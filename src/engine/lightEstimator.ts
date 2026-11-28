import type { LightState } from './types';

export interface LightEstimateResult {
  azimuthDeg: number;
  elevationDeg: number;
  intensity: number;
  ambientColor: [number, number, number];
}

/**
 * Estimates dominant key light direction, intensity, and color temperature
 * directly from a small RGBA sample of the camera or portrait frame.
 */
export function estimateLightFromPixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  roi?: { cx: number; cy: number; radius: number }
): LightEstimateResult {
  const cx = roi ? Math.round(roi.cx * width) : Math.round(width * 0.5);
  const cy = roi ? Math.round(roi.cy * height) : Math.round(height * 0.42);
  const rad = roi ? Math.round(roi.radius * Math.min(width, height)) : Math.round(Math.min(width, height) * 0.34);

  const minX = Math.max(0, cx - rad);
  const maxX = Math.min(width - 1, cx + rad);
  const minY = Math.max(0, cy - rad);
  const maxY = Math.min(height - 1, cy + rad);

  let leftLuma = 0;
  let leftWeight = 0;
  let rightLuma = 0;
  let rightWeight = 0;
  let topLuma = 0;
  let topWeight = 0;
  let bottomLuma = 0;
  let bottomWeight = 0;

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let totalCount = 0;

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const idx = (y * width + x) * 4;
      const r = rgba[idx] / 255;
      const g = rgba[idx + 1] / 255;
      const b = rgba[idx + 2] / 255;
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;

      sumR += r;
      sumG += g;
      sumB += b;
      totalCount++;

      const nx = (x - cx) / Math.max(1, rad);
      const ny = (y - cy) / Math.max(1, rad);

      if (nx < -0.05) {
        const w = -nx;
        leftLuma += luma * w;
        leftWeight += w;
      } else if (nx > 0.05) {
        const w = nx;
        rightLuma += luma * w;
        rightWeight += w;
      }

      if (ny < -0.05) {
        const w = -ny;
        topLuma += luma * w;
        topWeight += w;
      } else if (ny > 0.05) {
        const w = ny;
        bottomLuma += luma * w;
        bottomWeight += w;
      }
    }
  }

  if (totalCount === 0) {
    return {
      azimuthDeg: -28,
      elevationDeg: 45,
      intensity: 1.0,
      ambientColor: [1.0, 0.97, 0.92],
    };
  }

  const avgLeft = leftWeight > 0 ? leftLuma / leftWeight : 0.5;
  const avgRight = rightWeight > 0 ? rightLuma / rightWeight : 0.5;
  const avgTop = topWeight > 0 ? topLuma / topWeight : 0.5;
  const avgBottom = bottomWeight > 0 ? bottomLuma / bottomWeight : 0.5;

  const horizDiff = avgRight - avgLeft; // positive => light coming from right (+)
  const vertDiff = avgTop - avgBottom;  // positive => light coming from top

  const azimuthDeg = Math.max(-72, Math.min(72, horizDiff * 240));
  const elevationDeg = Math.max(18, Math.min(74, 42 + vertDiff * 95));

  const meanLuma = (sumR * 0.299 + sumG * 0.587 + sumB * 0.114) / totalCount;
  const intensity = Math.max(0.75, Math.min(1.45, 0.72 + meanLuma * 0.85));

  // Normalize ambient color tint gently around white so jewelry keeps true metal hue
  const avgR = sumR / totalCount;
  const avgG = sumG / totalCount;
  const avgB = sumB / totalCount;
  const maxC = Math.max(0.01, avgR, avgG, avgB);
  const blend = 0.28; // subtle realistic scene tint without over-coloring
  const ambientColor: [number, number, number] = [
    (1 - blend) + blend * (avgR / maxC),
    (1 - blend) + blend * (avgG / maxC),
    (1 - blend) + blend * (avgB / maxC),
  ];

  return { azimuthDeg, elevationDeg, intensity, ambientColor };
}

export function smoothLightState(
  prev: LightState,
  target: LightEstimateResult,
  alpha = 0.08
): LightState {
  return {
    ...prev,
    azimuthDeg: prev.azimuthDeg + (target.azimuthDeg - prev.azimuthDeg) * alpha,
    elevationDeg: prev.elevationDeg + (target.elevationDeg - prev.elevationDeg) * alpha,
    intensity: prev.intensity + (target.intensity - prev.intensity) * alpha,
    ambientColor: [
      prev.ambientColor[0] + (target.ambientColor[0] - prev.ambientColor[0]) * alpha,
      prev.ambientColor[1] + (target.ambientColor[1] - prev.ambientColor[1]) * alpha,
      prev.ambientColor[2] + (target.ambientColor[2] - prev.ambientColor[2]) * alpha,
    ],
  };
}
