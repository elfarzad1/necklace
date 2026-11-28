import type { NeckPose } from './types';

export interface NeckMeasurement {
  width: number;
  confidence: number;
}

export function measureNeckContour(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  pose: Pick<NeckPose, 'x' | 'y' | 'width' | 'roll'> & Partial<Pick<NeckPose, 'yaw'>>
): NeckMeasurement | null {
  if (width < 16 || height < 16 || rgba.length < width * height * 4) return null;
  if (Math.abs(pose.yaw ?? 0) > 0.25 || Math.abs(pose.roll) > 0.35) return null;
  const prior = pose.width / 1.48;
  const aspect = width / height;
  const cosine = Math.cos(pose.roll);
  const sine = Math.sin(pose.roll);
  const minSteps = Math.max(3, Math.floor(prior * width * 0.24));
  const maxSteps = Math.ceil(prior * width * 0.8);
  const widths: number[] = [];

  const sample = (x: number, y: number): [number, number, number] | null => {
    const pixelX = Math.round(x * width);
    const pixelY = Math.round(y * height);
    if (pixelX < 0 || pixelX >= width || pixelY < 0 || pixelY >= height) return null;
    const index = (pixelY * width + pixelX) * 4;
    return [rgba[index], rgba[index + 1], rgba[index + 2]];
  };

  for (const offset of [-0.1, 0, 0.1]) {
    const vertical = prior * (offset - 0.5);
    const centerX = pose.x - sine * vertical;
    const centerY = pose.y + cosine * vertical * aspect;
    const center = sample(centerX, centerY);
    if (!center) continue;
    const findEdge = (direction: number): number | null => {
      let consecutive = 0;
      for (let step = minSteps; step <= maxSteps; step++) {
        const distance = step / width;
        const pixel = sample(centerX + direction * cosine * distance, centerY + direction * sine * distance * aspect);
        if (!pixel) return null;
        const difference = Math.hypot(pixel[0] - center[0], pixel[1] - center[1], pixel[2] - center[2]);
        consecutive = difference > 55 ? consecutive + 1 : 0;
        if (consecutive >= 2) return (step - 1) / width;
      }
      return null;
    };
    const left = findEdge(-1);
    const right = findEdge(1);
    if (left === null || right === null) continue;
    const measured = left + right;
    if (measured >= prior * 0.65 && measured <= prior * 1.45 && Math.abs(left - right) < prior * 0.45) widths.push(measured);
  }
  if (widths.length < 3) return null;
  widths.sort((left, right) => left - right);
  const median = widths[Math.floor(widths.length / 2)];
  const consistent = widths.filter((value) => Math.abs(value - median) <= prior * 0.12);
  if (consistent.length < 3) return null;
  return { width: median, confidence: consistent.length / 3 };
}

export class NeckThicknessCalibrator {
  private samples: number[] = [];
  private ratio = 1;

  reset(): void {
    this.samples = [];
    this.ratio = 1;
  }

  getRatio(): number {
    return this.ratio;
  }

  update(measurement: NeckMeasurement | null, poseWidth: number): number {
    if (!measurement || measurement.confidence < 1 || poseWidth <= 0) return this.ratio;
    const uncalibratedWidth = poseWidth / (1.48 * this.ratio);
    const sample = Math.max(0.78, Math.min(1.25, measurement.width / uncalibratedWidth));
    this.samples.push(sample);
    if (this.samples.length > 5) this.samples.shift();
    if (this.samples.length < 3) return this.ratio;
    const sorted = [...this.samples].sort((left, right) => left - right);
    const median = sorted[Math.floor(sorted.length / 2)];
    this.ratio += (median - this.ratio) * 0.12;
    return this.ratio;
  }
}
