import { shoulderWeight, type BenchmarkTransform } from './trackingBenchmark';

/**
 * Renders one frame of the "teacher" scene: the studio mannequin photo placed, scaled,
 * rolled and bent exactly as `benchmarkTransform` commands. Ground truth for the same
 * frame comes from `transformReference` in trackingBenchmark.ts, so what is drawn here
 * and what is expected there must stay in lockstep. This is the single source of truth
 * for both the interactive lab (TrackingLab.tsx) and the headless loop.
 */
export function drawSyntheticFrame(
  context: CanvasRenderingContext2D,
  image: CanvasImageSource,
  imageWidth: number,
  imageHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  transform: BenchmarkTransform
): void {
  context.fillStyle = '#dedbd5';
  context.fillRect(0, 0, canvasWidth, canvasHeight);
  context.save();
  context.translate(canvasWidth * (0.5 + transform.x), canvasHeight * (0.5 + transform.y));
  context.rotate(transform.roll);
  context.scale(transform.scale, transform.scale);
  if (transform.headRoll || transform.shoulderRoll || transform.shoulderYaw) {
    const stripHeight = 6;
    for (let stripY = 0; stripY < canvasHeight; stripY += stripHeight) {
      const weight = shoulderWeight((stripY + stripHeight / 2) / canvasHeight);
      const localRoll = (transform.headRoll ?? 0) * (1 - weight) + (transform.shoulderRoll ?? 0) * weight;
      context.save();
      context.translate(0, -canvasHeight * 0.05);
      context.rotate(localRoll);
      context.translate(0, canvasHeight * 0.05);
      const yaw = (transform.shoulderYaw ?? 0) * weight;
      const leftScale = Math.cos(yaw) * (1 - 0.28 * Math.sin(yaw));
      const rightScale = Math.cos(yaw) * (1 + 0.28 * Math.sin(yaw));
      const height = Math.min(stripHeight + 2, canvasHeight - stripY);
      context.drawImage(image, 0, stripY / canvasHeight * imageHeight, imageWidth / 2, height / canvasHeight * imageHeight, -canvasWidth / 2 * leftScale, stripY - canvasHeight / 2, canvasWidth / 2 * leftScale + 1, height);
      context.drawImage(image, imageWidth / 2, stripY / canvasHeight * imageHeight, imageWidth / 2, height / canvasHeight * imageHeight, 0, stripY - canvasHeight / 2, canvasWidth / 2 * rightScale, height);
      context.restore();
    }
  } else {
    context.drawImage(image, -canvasWidth / 2, -canvasHeight / 2, canvasWidth, canvasHeight);
  }
  context.restore();
}
