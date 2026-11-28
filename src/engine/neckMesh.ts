import type { NeckPose } from './types';

export interface NeckMeshBuffers {
  /** Interleaved (u, v) grid coordinates */
  uvs: Float32Array;
  /** Triangle indices */
  indices: Uint16Array;
  cols: number;
  rows: number;
}

/**
 * Builds a reusable parametric grid for curving the 2D necklace onto a 3D neck cylinder.
 * 24x18 quads = 864 triangles (< 0.1ms GPU cost).
 */
export function buildNeckDrapeMesh(cols = 24, rows = 18): NeckMeshBuffers {
  const vertCount = (cols + 1) * (rows + 1);
  const uvs = new Float32Array(vertCount * 2);
  let ptr = 0;

  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      uvs[ptr++] = u;
      uvs[ptr++] = v;
    }
  }

  const indices = new Uint16Array(cols * rows * 6);
  let iPtr = 0;
  const stride = cols + 1;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = r * stride + c;
      const b = a + 1;
      const d = a + stride;
      const e = d + 1;
      indices[iPtr++] = a;
      indices[iPtr++] = d;
      indices[iPtr++] = b;
      indices[iPtr++] = b;
      indices[iPtr++] = d;
      indices[iPtr++] = e;
    }
  }

  return { uvs, indices, cols, rows };
}

export interface ProjectedNeckPoint {
  /** Normalized screen X (0..1) */
  screenX: number;
  /** Normalized screen Y (0..1) */
  screenY: number;
  /** Depth relative to neck center (+ = toward camera, - = behind neck) */
  depthZ: number;
  /** Visibility factor (1 = front, 0 = tucked behind neck silhouette) */
  frontVisibility: number;
}

/**
 * Pure parametric neck-cylinder projection (mirrors the WebGL vertex shader).
 * Kept in TypeScript for unit testing and Canvas2D fallback rendering.
 */
export function projectNeckPoint(
  u: number,
  v: number,
  pose: Pick<NeckPose, 'x' | 'y' | 'width' | 'roll' | 'yaw' | 'pitch'>,
  neckDepth: number,
  materialAspect: number,
  stageAspect: number,
  distanceFactor = 1,
  drapeScale = 1,
  attachmentHeight = 0.3
): ProjectedNeckPoint {
  // Angle around the front half of the neck cylinder (-80deg..+80deg)
  const maxTheta = 1.38 * Math.max(0.15, Math.min(1.4, neckDepth));
  const theta = (u - 0.5) * 2.0 * maxTheta;

  // Lower part of necklace (v -> 1, pendant) flattens out against upper chest
  const chestFlatten = 1.0 - 0.42 * v;
  const radius = pose.width * 0.56;

  // Local 3D coordinates around neck cylinder center
  let lx = Math.sin(theta) * (radius / Math.max(0.15, Math.sin(maxTheta))) * (0.85 + 0.15 * v);
  // Blend linear width at low neckDepth so neckDepth=0 is cleanly flat
  const flatX = (u - 0.5) * pose.width;
  lx = flatX * (1 - Math.min(1, neckDepth * 0.55)) + lx * Math.min(1, neckDepth * 0.55);
  const drop = Math.max(0, v - attachmentHeight);
  const transition = Math.max(0, Math.min(1, drop / 0.12));
  const blendDrape = transition * transition * (3 - 2 * transition);
  lx *= 1 + (drapeScale - 1) * blendDrape;

  const boxHeight = (pose.width / Math.max(0.3, materialAspect)) * stageAspect;
  const ly = (v - 0.38 + drop * (drapeScale - 1)) * boxHeight;
  const depthFactor = Math.min(1.3, neckDepth);
  const orbitR = radius * (0.48 - 0.16 * v) * Math.min(1.25, neckDepth);
  let lzPivot = orbitR + (Math.cos(theta) - 1.0) * radius * chestFlatten * depthFactor;

  // Subtle forward collarbone/chest drape sag
  lzPivot += Math.sin(v * Math.PI) * radius * 0.14 * depthFactor;

  // Rotate around neck spine Y-axis by yaw
  const cy = Math.cos(pose.yaw);
  const sy = Math.sin(pose.yaw);
  const rx = lx * cy + lzPivot * sy;
  const rz = -lx * sy + lzPivot * cy - orbitR;

  // Perspective foreshortening
  const persp = 1.0 / (1.0 - rz * 0.65 * Math.max(0.55, Math.min(1.9, distanceFactor)));

  // Rotate by head Roll in screen plane
  const cr = Math.cos(pose.roll);
  const sr = Math.sin(pose.roll);
  const px = rx * persp;
  const py = (ly + rz * Math.sin(pose.pitch) * 0.5) * persp;

  const screenX = pose.x + (px * cr - py * sr / stageAspect);
  const screenY = pose.y + (px * sr * stageAspect + py * cr);

  // Smooth visibility fade when the chain wraps past the side/back of the neck
  const normalZ = Math.cos(theta + pose.yaw);
  const frontVisibility = Math.max(0, Math.min(1, (normalZ + 0.18) / 0.38));

  return { screenX, screenY, depthZ: rz, frontVisibility };
}

/**
 * Converts a NeckPose normalized in the raw source video/image frame (e.g. 16:9 webcam)
 * into normalized coordinates on the cover-cropped Try-On canvas.
 */
export function mapSourcePoseToStage(
  pose: NeckPose,
  srcWidth: number,
  srcHeight: number,
  canvasWidth: number,
  canvasHeight: number
): NeckPose {
  if (srcWidth <= 0 || srcHeight <= 0 || canvasWidth <= 0 || canvasHeight <= 0) {
    return pose;
  }
  const srcAspect = srcWidth / srcHeight;
  const stageAspect = canvasWidth / canvasHeight;
  const scaleX = srcAspect > stageAspect ? stageAspect / srcAspect : 1;
  const scaleY = srcAspect > stageAspect ? 1 : srcAspect / stageAspect;

  return {
    ...pose,
    x: (pose.x - 0.5) / scaleX + 0.5,
    y: (pose.y - 0.5) / scaleY + 0.5,
    width: pose.width / scaleX,
  };
}

/**
 * Classic 1-Euro Filter for jitter-free yet fast-responding pose smoothing.
 */
export class OneEuroFilter {
  private prevX: number | null = null;
  private prevRawX: number | null = null;
  private prevDx = 0;

  constructor(
    private minCutoff = 1.4,
    private beta = 0.08,
    private dCutoff = 1.0
  ) {}

  reset(): void {
    this.prevX = null;
    this.prevRawX = null;
    this.prevDx = 0;
  }

  filter(value: number, dt: number): number {
    const safeDt = Math.max(1 / 240, Math.min(0.1, dt));
    if (this.prevX === null) {
      this.prevX = value;
      this.prevRawX = value;
      return value;
    }

    const alphaD = this.alpha(this.dCutoff, safeDt);
    const dx = (value - (this.prevRawX ?? value)) / safeDt;
    this.prevRawX = value;
    const edx = alphaD * dx + (1 - alphaD) * this.prevDx;
    this.prevDx = edx;

    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    const a = this.alpha(cutoff, safeDt);
    const filtered = a * value + (1 - a) * this.prevX;
    this.prevX = filtered;
    return filtered;
  }

  private alpha(cutoff: number, dt: number): number {
    const r = 2 * Math.PI * cutoff * dt;
    return r / (r + 1);
  }
}

export interface PendulumState {
  swayAngle: number;
  swayVel: number;
  lastAnchorX: number;
}

/**
 * Damped spring pendulum simulation so pendant reacts subtly to head movement.
 */
export function stepPendulumPhysics(
  state: PendulumState,
  anchorX: number,
  targetRoll: number,
  dt: number
): PendulumState {
  const safeDt = Math.max(0.001, Math.min(0.05, dt));
  const accelX = (anchorX - state.lastAnchorX) / safeDt;
  // Clamp sudden jump spikes (e.g. switching portrait)
  const clampedImpulse = Math.max(-0.4, Math.min(0.4, accelX * 0.45));

  // Gravity pulls pendant straight down (0 rad), head roll offsets frame
  const restoringTarget = -targetRoll * 0.25 - clampedImpulse;
  const stiffness = 42.0;
  const damping = 7.2;

  const angularAcc = stiffness * (restoringTarget - state.swayAngle) - damping * state.swayVel;
  const nextVel = state.swayVel + angularAcc * safeDt;
  const nextAngle = Math.max(-0.28, Math.min(0.28, state.swayAngle + nextVel * safeDt));

  return {
    swayAngle: nextAngle,
    swayVel: nextVel,
    lastAnchorX: anchorX,
  };
}
