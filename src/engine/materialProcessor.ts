import type { ProcessedMaterial } from './types';
import { detectBackChainMask } from './backChainMask';
import { findChainAttachments } from './necklaceFit';

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/**
 * Pure CPU processor that turns ANY 2D necklace photograph into a cropped
 * alpha-cutout albedo + packed (NormalX, NormalY, ReliefHeight, SpecularMask) map.
 *
 * Uses border-seeded BFS flood-fill so bright white diamonds or pearls inside
 * the necklace are NEVER erased when removing a white studio background.
 */
export function processNecklacePixels(
  srcRgba: Uint8ClampedArray,
  srcWidth: number,
  srcHeight: number,
  options?: { bgTolerance?: number; normalStrength?: number }
): ProcessedMaterial {
  const totalPixels = srcWidth * srcHeight;
  const bgTolerance = options?.bgTolerance ?? 36;
  const normalStrength = options?.normalStrength ?? 3.4;

  // 1. Check if the source already carries meaningful alpha transparency
  let transparentBorderCount = 0;
  const borderSampleCount = (srcWidth + srcHeight) * 2;
  for (let x = 0; x < srcWidth; x++) {
    if (srcRgba[x * 4 + 3] < 200) transparentBorderCount++;
    if (srcRgba[((srcHeight - 1) * srcWidth + x) * 4 + 3] < 200) transparentBorderCount++;
  }
  for (let y = 0; y < srcHeight; y++) {
    if (srcRgba[y * srcWidth * 4 + 3] < 200) transparentBorderCount++;
    if (srcRgba[(y * srcWidth + (srcWidth - 1)) * 4 + 3] < 200) transparentBorderCount++;
  }

  const hasExistingAlpha = transparentBorderCount > borderSampleCount * 0.15;
  const alpha = new Uint8ClampedArray(totalPixels);

  // Sample average corner background color for flood-fill & halo decontamination
  const corners = [
    0,
    srcWidth - 1,
    (srcHeight - 1) * srcWidth,
    srcHeight * srcWidth - 1,
  ];
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  for (const idx of corners) {
    bgR += srcRgba[idx * 4];
    bgG += srcRgba[idx * 4 + 1];
    bgB += srcRgba[idx * 4 + 2];
  }
  bgR /= corners.length;
  bgG /= corners.length;
  bgB /= corners.length;

  if (hasExistingAlpha) {
    for (let i = 0; i < totalPixels; i++) {
      alpha[i] = srcRgba[i * 4 + 3];
    }
  } else {
    // Border-seeded BFS flood-fill
    const bgMask = new Uint8Array(totalPixels); // 1 = background, 0 = foreground
    const visited = new Uint8Array(totalPixels);
    const queue = new Int32Array(totalPixels);
    let head = 0;
    let tail = 0;

    const tolSq = bgTolerance * bgTolerance;
    const enqueueIfBg = (idx: number) => {
      if (visited[idx]) return;
      visited[idx] = 1;
      const p = idx * 4;
      const dr = srcRgba[p] - bgR;
      const dg = srcRgba[p + 1] - bgG;
      const db = srcRgba[p + 2] - bgB;
      if (dr * dr + dg * dg + db * db <= tolSq) {
        bgMask[idx] = 1;
        queue[tail++] = idx;
      }
    };

    for (let x = 0; x < srcWidth; x++) {
      enqueueIfBg(x);
      enqueueIfBg((srcHeight - 1) * srcWidth + x);
    }
    for (let y = 1; y < srcHeight - 1; y++) {
      enqueueIfBg(y * srcWidth);
      enqueueIfBg(y * srcWidth + (srcWidth - 1));
    }

    while (head < tail) {
      const idx = queue[head++];
      const x = idx % srcWidth;
      const y = (idx - x) / srcWidth;
      if (x > 0) enqueueIfBg(idx - 1);
      if (x < srcWidth - 1) enqueueIfBg(idx + 1);
      if (y > 0) enqueueIfBg(idx - srcWidth);
      if (y < srcHeight - 1) enqueueIfBg(idx + srcWidth);
    }

    // Also remove large uniform-background enclosed holes (e.g. inside a closed-loop necklace)
    // while keeping small/faceted white diamonds and pearls intact.
    const innerVisited = new Uint8Array(totalPixels);
    const minHolePixels = Math.max(120, Math.floor(totalPixels * 0.02));
    const innerTolSq = (bgTolerance * 0.88) * (bgTolerance * 0.88);
    const compQueue = new Int32Array(totalPixels);

    for (let start = 0; start < totalPixels; start++) {
      if (visited[start] || innerVisited[start]) continue;
      const sp = start * 4;
      const sdr = srcRgba[sp] - bgR;
      const sdg = srcRgba[sp + 1] - bgG;
      const sdb = srcRgba[sp + 2] - bgB;
      if (sdr * sdr + sdg * sdg + sdb * sdb > innerTolSq) continue;

      let cHead = 0;
      let cTail = 0;
      let edgeRoughnessSum = 0;
      innerVisited[start] = 1;
      compQueue[cTail++] = start;

      while (cHead < cTail) {
        const idx = compQueue[cHead++];
        const x = idx % srcWidth;
        const y = (idx - x) / srcWidth;

        // Measure local color smoothness against right neighbor
        if (x + 1 < srcWidth) {
          const p0 = idx * 4;
          const p1 = (idx + 1) * 4;
          edgeRoughnessSum +=
            Math.abs(srcRgba[p0] - srcRgba[p1]) +
            Math.abs(srcRgba[p0 + 1] - srcRgba[p1 + 1]) +
            Math.abs(srcRgba[p0 + 2] - srcRgba[p1 + 2]);
        }

        const neighbors = [
          x > 0 ? idx - 1 : -1,
          x < srcWidth - 1 ? idx + 1 : -1,
          y > 0 ? idx - srcWidth : -1,
          y < srcHeight - 1 ? idx + srcWidth : -1,
        ];
        for (const n of neighbors) {
          if (n < 0 || visited[n] || innerVisited[n]) continue;
          innerVisited[n] = 1;
          const np = n * 4;
          const dr = srcRgba[np] - bgR;
          const dg = srcRgba[np + 1] - bgG;
          const db = srcRgba[np + 2] - bgB;
          if (dr * dr + dg * dg + db * db <= innerTolSq) {
            compQueue[cTail++] = n;
          }
        }
      }

      const avgRoughness = edgeRoughnessSum / Math.max(1, cTail);
      // Large and smooth => studio background trapped inside closed chain loop
      if (cTail >= minHolePixels && avgRoughness < 14) {
        for (let k = 0; k < cTail; k++) {
          bgMask[compQueue[k]] = 1;
        }
      }
    }

    // Soft anti-aliased edge feathering for pixels adjacent to flood-filled bg
    const softMax = bgTolerance * 1.65;
    for (let i = 0; i < totalPixels; i++) {
      if (bgMask[i]) {
        alpha[i] = 0;
        continue;
      }
      const x = i % srcWidth;
      const y = (i - x) / srcWidth;
      const touchesBg =
        (x > 0 && bgMask[i - 1]) ||
        (x < srcWidth - 1 && bgMask[i + 1]) ||
        (y > 0 && bgMask[i - srcWidth]) ||
        (y < srcHeight - 1 && bgMask[i + srcWidth]);

      if (!touchesBg) {
        alpha[i] = 255;
      } else {
        const p = i * 4;
        const dist = Math.hypot(srcRgba[p] - bgR, srcRgba[p + 1] - bgG, srcRgba[p + 2] - bgB);
        const t = Math.max(0, Math.min(1, (dist - bgTolerance * 0.72) / (softMax - bgTolerance * 0.72)));
        alpha[i] = clampByte(t * 255);
      }
    }
  }

  // 2. Find tight bounding box around foreground pixels
  let minX = srcWidth;
  let minY = srcHeight;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < srcHeight; y++) {
    for (let x = 0; x < srcWidth; x++) {
      if (alpha[y * srcWidth + x] > 18) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  // Fallback if image was completely empty
  if (maxX < minX || maxY < minY) {
    minX = 0;
    minY = 0;
    maxX = srcWidth - 1;
    maxY = srcHeight - 1;
  }

  const pad = 4;
  minX = Math.max(0, minX - pad);
  minY = Math.max(0, minY - pad);
  maxX = Math.min(srcWidth - 1, maxX + pad);
  maxY = Math.min(srcHeight - 1, maxY + pad);

  const width = maxX - minX + 1;
  const height = maxY - minY + 1;
  const outCount = width * height;

  const albedoData = new Uint8ClampedArray(outCount * 4);
  const luma = new Float32Array(outCount);
  const bevelDist = new Float32Array(outCount);

  // Copy cropped albedo + compute luminance and initial edge mask
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sIdx = (minY + y) * srcWidth + (minX + x);
      const dIdx = y * width + x;
      const a = alpha[sIdx];
      let r = srcRgba[sIdx * 4];
      let g = srcRgba[sIdx * 4 + 1];
      let b = srcRgba[sIdx * 4 + 2];

      // Gentle halo decontamination on semi-transparent boundary pixels
      if (!hasExistingAlpha && a > 0 && a < 245) {
        const invA = 255 / Math.max(a, 32);
        r = clampByte((r - bgR * (1 - a / 255)) * Math.min(invA, 1.35));
        g = clampByte((g - bgG * (1 - a / 255)) * Math.min(invA, 1.35));
        b = clampByte((b - bgB * (1 - a / 255)) * Math.min(invA, 1.35));
      }

      albedoData[dIdx * 4] = r;
      albedoData[dIdx * 4 + 1] = g;
      albedoData[dIdx * 4 + 2] = b;
      albedoData[dIdx * 4 + 3] = a;

      luma[dIdx] = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      bevelDist[dIdx] = a > 30 ? 999 : 0;
    }
  }

  // 3. Fast 2-pass chamfer distance transform for smooth rounded 3D bevel relief
  const maxBevel = 8;
  for (let y = 1; y < height; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      if (bevelDist[i] === 0) continue;
      const d = Math.min(
        bevelDist[i],
        bevelDist[i - 1] + 1,
        bevelDist[i - width] + 1,
        bevelDist[i - width - 1] + 1.414,
        bevelDist[i - width + 1] + 1.414
      );
      bevelDist[i] = d;
    }
  }
  for (let y = height - 2; y >= 0; y--) {
    for (let x = width - 2; x >= 1; x--) {
      const i = y * width + x;
      if (bevelDist[i] === 0) continue;
      const d = Math.min(
        bevelDist[i],
        bevelDist[i + 1] + 1,
        bevelDist[i + width] + 1,
        bevelDist[i + width + 1] + 1.414,
        bevelDist[i + width - 1] + 1.414
      );
      bevelDist[i] = d;
    }
  }

  // Combine rounded bevel silhouette + micro-luminance detail into relief height
  const relief = new Float32Array(outCount);
  for (let i = 0; i < outCount; i++) {
    const a = albedoData[i * 4 + 3] / 255;
    if (a < 0.02) {
      relief[i] = 0;
      continue;
    }
    const edgeT = Math.min(1, bevelDist[i] / maxBevel);
    // Spherical dome curve: sqrt(1 - (1 - t)^2) gives plump curved gold/gem profile
    const dome = Math.sqrt(Math.max(0, 1 - (1 - edgeT) * (1 - edgeT)));
    relief[i] = (dome * 0.65 + luma[i] * 0.35) * a;
  }

  // 4. Sobel 3x3 normal map + specular/gemstone brilliance mask
  const materialData = new Uint8ClampedArray(outCount * 4);
  for (let y = 0; y < height; y++) {
    const ym = Math.max(0, y - 1);
    const yp = Math.min(height - 1, y + 1);
    for (let x = 0; x < width; x++) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(width - 1, x + 1);
      const i = y * width + x;

      const tl = relief[ym * width + xm];
      const tc = relief[ym * width + x];
      const tr = relief[ym * width + xp];
      const ml = relief[y * width + xm];
      const mr = relief[y * width + xp];
      const bl = relief[yp * width + xm];
      const bc = relief[yp * width + x];
      const br = relief[yp * width + xp];

      const dx = tr + 2 * mr + br - (tl + 2 * ml + bl);
      const dy = bl + 2 * bc + br - (tl + 2 * tc + tr);

      let nx = -dx * normalStrength;
      let ny = -dy * normalStrength;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;

      // Specular & gemstone facet brilliance:
      // High local luma contrast (facets/links) + saturation (emeralds/gold)
      const r = albedoData[i * 4];
      const g = albedoData[i * 4 + 1];
      const b = albedoData[i * 4 + 2];
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      const localContrast = Math.abs(luma[i] - (tc + bc + ml + mr) * 0.25) * 4.5;
      const specMask = Math.min(1, 0.45 + luma[i] * 0.35 + localContrast * 0.55 + sat * 0.25);

      materialData[i * 4] = clampByte((nx * 0.5 + 0.5) * 255);
      materialData[i * 4 + 1] = clampByte((ny * 0.5 + 0.5) * 255);
      materialData[i * 4 + 2] = clampByte(relief[i] * 255);
      materialData[i * 4 + 3] = clampByte(specMask * 255);
    }
  }

  // Detect whether top rows form a closed loop (clasp at top) vs open U-collar
  let topCenterOpaque = 0;
  const topBandH = Math.max(2, Math.floor(height * 0.08));
  const midStart = Math.floor(width * 0.4);
  const midEnd = Math.floor(width * 0.6);
  for (let y = 0; y < topBandH; y++) {
    for (let x = midStart; x < midEnd; x++) {
      if (albedoData[(y * width + x) * 4 + 3] > 100) topCenterOpaque++;
    }
  }
  const topCenterRatio = topCenterOpaque / Math.max(1, topBandH * (midEnd - midStart));
  const claspFadeRatio = topCenterRatio > 0.04 ? 0.18 : 0.07;

  const backChainMask = detectBackChainMask(albedoData, width, height);
  return {
    width,
    height,
    albedoData,
    materialData,
    backChainMask,
    attachments: findChainAttachments(albedoData, backChainMask, width, height),
    claspFadeRatio,
  };
}

/**
 * Browser helper: loads an image URL or File into a downscaled max-768px canvas
 * and extracts ProcessedMaterial in ~8-15ms once per necklace selection.
 */
export async function loadNecklaceMaterial(
  src: string,
  maxDim = 768
): Promise<ProcessedMaterial> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error(`Failed to load necklace image: ${src}`));
    el.src = src;
  });

  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(32, Math.round(img.naturalWidth * scale));
  const h = Math.max(32, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D context unavailable for material processing');
  ctx.drawImage(img, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);

  return processNecklacePixels(imgData.data, w, h);
}
