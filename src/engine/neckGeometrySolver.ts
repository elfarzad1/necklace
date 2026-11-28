import type { NeckPose } from './types';

export interface Landmark3D {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}

const HUMAN_IPD_CM = 6.3;
const HUMAN_FACE_WIDTH_CM = 13.8;

/**
 * Estimates camera distance in centimeters using pinhole projection
 * and anatomical inter-pupillary / cheekbone dimensions.
 */
export function estimateCameraDistanceCm(
  leftEye: Landmark3D,
  rightEye: Landmark3D,
  leftCheek: Landmark3D,
  rightCheek: Landmark3D,
  aspectRatio: number,
  fovDeg = 58
): number {
  const halfFovRad = ((fovDeg * 0.5) * Math.PI) / 180;
  const focalNorm = 0.5 / Math.tan(halfFovRad);

  const eyeDx = rightEye.x - leftEye.x;
  const eyeDy = (rightEye.y - leftEye.y) / Math.max(0.4, aspectRatio);
  const eyeDistNorm = Math.hypot(eyeDx, eyeDy);

  const cheekDx = rightCheek.x - leftCheek.x;
  const cheekDy = (rightCheek.y - leftCheek.y) / Math.max(0.4, aspectRatio);
  const cheekDistNorm = Math.hypot(cheekDx, cheekDy);

  const distFromEyes = eyeDistNorm > 0.015 ? (HUMAN_IPD_CM * focalNorm) / eyeDistNorm : 65;
  const distFromFace = cheekDistNorm > 0.03 ? (HUMAN_FACE_WIDTH_CM * focalNorm) / cheekDistNorm : 65;

  const blended = distFromEyes * 0.68 + distFromFace * 0.32;
  return Math.max(20, Math.min(160, blended));
}

/**
 * Computes head/neck 3D Euler orientation (yaw, pitch, roll) directly from
 * anatomical 3D landmarks so it is fast and immune to matrix layout differences.
 */
export function computeOrientationFromLandmarks(
  leftEye: Landmark3D,
  rightEye: Landmark3D,
  leftCheek: Landmark3D,
  rightCheek: Landmark3D,
  forehead: Landmark3D,
  chin: Landmark3D,
  noseTip: Landmark3D,
  aspectRatio: number
): { yaw: number; pitch: number; roll: number } {
  // Roll from eye line in physical aspect-corrected space
  const edx = rightEye.x - leftEye.x;
  const edy = (rightEye.y - leftEye.y) / Math.max(0.4, aspectRatio);
  const roll = Math.max(-0.75, Math.min(0.75, Math.atan2(edy, edx)));

  // Yaw from both 3D Z-depth difference across cheeks AND nose-to-cheek asymmetry
  const cheekSpan = Math.max(0.04, Math.hypot(rightCheek.x - leftCheek.x, (rightCheek.y - leftCheek.y) / Math.max(0.4, aspectRatio)));
  const zDiff = rightCheek.z - leftCheek.z;
  const yawFromZ = Math.atan2(zDiff, cheekSpan);

  const cheekMidX = (leftCheek.x + rightCheek.x) * 0.5;
  const noseOffset = (noseTip.x - cheekMidX) / (cheekSpan * 0.5);
  const yawFromNose = Math.asin(Math.max(-0.92, Math.min(0.92, noseOffset * 0.72)));

  const yaw = Math.max(-0.88, Math.min(0.88, yawFromZ * 0.45 + yawFromNose * 0.55));

  // Pitch from forehead-to-chin Z tilt + nose vertical ratio
  const faceHeight = Math.max(0.04, Math.hypot(chin.x - forehead.x, (chin.y - forehead.y) / Math.max(0.4, aspectRatio)));
  const pitchFromZ = Math.atan2(chin.z - forehead.z, faceHeight);
  const pitch = Math.max(-0.55, Math.min(0.55, pitchFromZ));

  return { yaw, pitch, roll };
}

/**
 * Extracts head pitch, yaw, roll (radians) from a 4x4 transformation matrix.
 */
export function extractEulerFromMatrix4(m: Float32Array | number[]): {
  yaw: number;
  pitch: number;
  roll: number;
} {
  if (m.length < 16) return { yaw: 0, pitch: 0, roll: 0 };
  const r10 = m[1];
  const r00 = m[0];
  const r20 = m[2];
  const r21 = m[6];
  const r22 = m[10];

  const sy = Math.sqrt(r00 * r00 + r10 * r10);
  let pitch: number;
  let yaw: number;
  let roll: number;

  if (sy > 1e-5) {
    pitch = Math.atan2(r21, r22);
    yaw = Math.atan2(-r20, sy);
    roll = Math.atan2(r10, r00);
  } else {
    pitch = Math.atan2(-m[9], m[5]);
    yaw = Math.atan2(-r20, sy);
    roll = 0;
  }

  return {
    yaw: Math.max(-0.88, Math.min(0.88, yaw)),
    pitch: Math.max(-0.55, Math.min(0.55, pitch)),
    roll: Math.max(-0.75, Math.min(0.75, roll)),
  };
}

/**
 * Scans a small oriented region across the neck (below the chin) to measure
 * the real silhouette width of the person's neck in the live frame.
 */
export function measureNeckWidthFromPixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  neckCenterX: number,
  neckCenterY: number,
  rollRad: number,
  priorNeckWidthNorm: number
): number {
  const cosR = Math.cos(rollRad);
  const sinR = Math.sin(rollRad);

  const maxSearchNorm = Math.min(0.32, Math.max(0.1, priorNeckWidthNorm * 0.95));
  const maxSteps = Math.max(8, Math.round(maxSearchNorm * width));

  const sampleRgb = (nx: number, ny: number): [number, number, number] | null => {
    const px = Math.round(nx * width);
    const py = Math.round(ny * height);
    if (px < 0 || px >= width || py < 0 || py >= height) return null;
    const i = (py * width + px) * 4;
    return [rgba[i], rgba[i + 1], rgba[i + 2]];
  };

  const sliceWidths: number[] = [];
  const sliceOffsets = [-0.03, 0.0, 0.03];

  for (const vOff of sliceOffsets) {
    const scx = neckCenterX - sinR * vOff;
    const scy = neckCenterY + cosR * vOff;

    const centerSample = sampleRgb(scx, scy);
    if (!centerSample) continue;

    let refR = centerSample[0];
    let refG = centerSample[1];
    let refB = centerSample[2];
    const leftRef = sampleRgb(scx - 1 / width, scy);
    const rightRef = sampleRgb(scx + 1 / width, scy);
    if (leftRef && rightRef) {
      refR = (refR + leftRef[0] + rightRef[0]) / 3;
      refG = (refG + leftRef[1] + rightRef[1]) / 3;
      refB = (refB + leftRef[2] + rightRef[2]) / 3;
    }

    const scanDirection = (dir: -1 | 1): number => {
      let prevR = refR;
      let prevG = refG;
      let prevB = refB;
      const minSteps = Math.max(3, Math.round(priorNeckWidthNorm * 0.28 * width));

      for (let s = 2; s <= maxSteps; s++) {
        const distNorm = s / width;
        const sx = scx + dir * cosR * distNorm;
        const sy = scy + dir * sinR * distNorm * (width / Math.max(1, height));
        const pix = sampleRgb(sx, sy);
        if (!pix) return distNorm;

        const distFromSkin = Math.hypot(pix[0] - refR, pix[1] - refG, pix[2] - refB);
        const stepEdge = Math.hypot(pix[0] - prevR, pix[1] - prevG, pix[2] - prevB);
        prevR = pix[0];
        prevG = pix[1];
        prevB = pix[2];

        if (s >= minSteps && (distFromSkin > 50 || stepEdge > 36)) {
          return distNorm;
        }
      }
      return priorNeckWidthNorm * 0.5;
    };

    const leftSpan = scanDirection(-1);
    const rightSpan = scanDirection(1);
    const totalSpan = leftSpan + rightSpan;
    if (totalSpan > priorNeckWidthNorm * 0.62 && totalSpan < priorNeckWidthNorm * 1.42) {
      sliceWidths.push(totalSpan);
    }
  }

  if (sliceWidths.length === 0) return priorNeckWidthNorm;
  sliceWidths.sort((a, b) => a - b);
  return sliceWidths[Math.floor(sliceWidths.length / 2)];
}

export interface LandmarkSolveInput {
  faceLandmarks: Landmark3D[];
  faceMatrix?: Float32Array | number[] | null;
  poseLandmarks?: Landmark3D[] | null;
  /** Optional calibrated neck-to-jaw width multiplier (0.78..1.25) */
  neckThicknessRatio?: number;
  aspectRatio: number;
  mirrored: boolean;
}

/**
 * Zero-readback, Warby-Parker-speed 3D NeckPose solver from MediaPipe FaceLandmarker.
 * Anchors to the stable cranial ear-to-ear spine axis + chin pitch compensation
 * so the necklace snaps tightly onto the neck and scales immediately with distance.
 */
export function solveNeckGeometry(input: LandmarkSolveInput): NeckPose | null {
  const lm = input.faceLandmarks;
  if (!lm || lm.length < 460) return null;

  const mx = (pt: Landmark3D): Landmark3D => ({
    x: input.mirrored ? 1 - pt.x : pt.x,
    y: pt.y,
    z: pt.z,
  });

  const chin = mx(lm[152]);
  const forehead = mx(lm[10]);
  const noseTip = mx(lm[1]);
  const leftEye = mx(lm[33]);
  const rightEye = mx(lm[263]);
  const leftCheek = mx(lm[234]);
  const rightCheek = mx(lm[454]);
  const leftJaw = mx(lm[172]);
  const rightJaw = mx(lm[397]);

  // 1. Instant physical distance (cm) -> drives instant proportional scale
  const distanceCm = estimateCameraDistanceCm(
    leftEye,
    rightEye,
    leftCheek,
    rightCheek,
    input.aspectRatio
  );

  // 2. Direct 3D landmark orientation (instant, zero matrix ambiguity)
  const orientation = computeOrientationFromLandmarks(
    lm[33],
    lm[263],
    lm[234],
    lm[454],
    lm[10],
    lm[152],
    lm[1],
    input.aspectRatio
  );
  const yaw = input.mirrored ? -orientation.yaw : orientation.yaw;
  const roll = input.mirrored ? -orientation.roll : orientation.roll;
  const { pitch } = orientation;

  // 3. Stable spine-based collarbone anchor (ear midpoint + chin pitch compensation)
  const earMidX = (leftCheek.x + rightCheek.x) * 0.5;
  const earMidY = (leftCheek.y + rightCheek.y) * 0.5;
  const cheekSpanNorm = Math.hypot(
    rightCheek.x - leftCheek.x,
    (rightCheek.y - leftCheek.y) / Math.max(0.4, input.aspectRatio)
  );
  // Compensate cheekSpan when head turns sideways (cos(yaw)) so scale stays locked!
  const trueFaceWidthNorm = cheekSpanNorm / Math.max(0.55, Math.cos(yaw * 0.85));

  // Spine axis tilts by roll; downward drop to sternal notch is ~1.12 * trueFaceWidth * aspectRatio
  const sinR = Math.sin(roll);
  const cosR = Math.cos(roll);
  const dropDistY = trueFaceWidthNorm * 1.15 * input.aspectRatio;
  const pitchComp = Math.sin(pitch) * trueFaceWidthNorm * 0.25 * input.aspectRatio;

  const spineAnchorX = earMidX - sinR * dropDistY;
  const spineAnchorY = earMidY + cosR * dropDistY + pitchComp;

  // Blend 65% rock-solid spine anchor + 35% chin-relative anchor
  const faceHeightY = Math.max(0.06, chin.y - forehead.y);
  const chinAnchorX = chin.x - sinR * faceHeightY * 0.42;
  const chinAnchorY = chin.y + cosR * faceHeightY * 0.42;

  let anchorX = spineAnchorX * 0.65 + chinAnchorX * 0.35;
  let anchorY = spineAnchorY * 0.65 + chinAnchorY * 0.35;

  const pLm = input.poseLandmarks;
  let finalRoll = roll;
  let finalYaw = yaw;
  let finalPitch = pitch;
  let shoulderSpan: number | null = null;
  if (pLm && pLm.length > 12) {
    const shL = mx(pLm[11]);
    const shR = mx(pLm[12]);
    const shDx = shR.x - shL.x;
    const shDy = (shR.y - shL.y) / Math.max(0.4, input.aspectRatio);
    const shSpan = Math.hypot(shDx, shDy);
    if (shSpan > 0.14 && [pLm[11], pLm[12]].every((shoulder) =>
      Number.isFinite(shoulder.x) && Number.isFinite(shoulder.y) && Number.isFinite(shoulder.z) &&
      shoulder.x >= 0 && shoulder.x <= 1 && shoulder.y >= 0 && shoulder.y <= 1 &&
      (shoulder.visibility === undefined || shoulder.visibility >= 0.5)
    )) {
      const rawShRoll = Math.atan2(shDy, shDx);
      const bodyRoll =
        Math.abs(rawShRoll) > Math.PI * 0.5 ? rawShRoll - Math.sign(rawShRoll) * Math.PI : rawShRoll;
      const shoulderDirection = Math.sign(pLm[12].x - pLm[11].x) || 1;
      const unmirroredYaw = Math.atan2((pLm[12].z - pLm[11].z) * shoulderDirection, shSpan) * 0.85;
      finalRoll = bodyRoll;
      finalYaw = Math.max(-0.75, Math.min(0.75, input.mirrored ? -unmirroredYaw : unmirroredYaw));
      finalPitch = 0;
      shoulderSpan = shSpan;
      const collarOffset = shSpan * 0.12;
      anchorX = (shL.x + shR.x) * 0.5 + Math.sin(bodyRoll) * collarOffset;
      anchorY = (shL.y + shR.y) * 0.5 - Math.cos(bodyRoll) * collarOffset * input.aspectRatio;
    }
  }

  // 4. Automatic proportional neck & collar width (yaw-compensated so turning doesn't shrink necklace!)
  const jawSpan = Math.hypot(
    rightJaw.x - leftJaw.x,
    (rightJaw.y - leftJaw.y) / Math.max(0.4, input.aspectRatio)
  );
  const unforeshortenedJaw = jawSpan / Math.max(0.6, Math.cos(finalYaw * 0.8));
  const thicknessRatio = Math.max(0.78, Math.min(1.25, input.neckThicknessRatio ?? 1.0));
  const neckBasis = shoulderSpan === null ? unforeshortenedJaw * 0.88 : shoulderSpan * 0.27 / Math.max(0.6, Math.cos(finalYaw));
  const neckNorm = Math.max(0.08, Math.min(0.48, neckBasis * thicknessRatio));
  const collarWidth = Math.max(0.15, Math.min(0.72, neckNorm * 1.48));

  const halfFovRad = ((58 * 0.5) * Math.PI) / 180;
  const focalNorm = 0.5 / Math.tan(halfFovRad);
  const neckWidthCm = Math.max(8.5, Math.min(18.5, (neckNorm * distanceCm) / focalNorm));

  return {
    x: Math.max(0.12, Math.min(0.88, anchorX)),
    y: Math.max(0.18, Math.min(0.88, anchorY)),
    width: collarWidth,
    roll: finalRoll,
    yaw: finalYaw,
    pitch: finalPitch,
    distanceCm: Math.round(distanceCm),
    neckWidthCm: Number(neckWidthCm.toFixed(1)),
    confidence: 0.96,
    source: shoulderSpan === null ? 'mediapipe' : 'mediapipe-shoulders',
  };
}
