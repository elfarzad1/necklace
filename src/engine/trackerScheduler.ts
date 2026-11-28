/**
 * Frame scheduling for the two MediaPipe models.
 *
 * Face (~50 ms) and pose (~40 ms) used to run back-to-back on the same frame, so
 * the worst frame cost was their sum (~86 ms P95 in our reports). Here they never
 * share a frame: when the shoulder model is due, that tick runs pose only and
 * reuses the previous face landmarks (at most one frame old). Worst frame cost
 * becomes max(face, pose), and the pose interval stretches on slow devices.
 */

export const MIN_POSE_INTERVAL_MS = 120;
export const MAX_POSE_INTERVAL_MS = 320;
export const FACE_REUSE_MAX_AGE_MS = 80;

export interface SchedulerInput {
  ts: number;
  poseAvailable: boolean;
  lastPoseTs: number;
  lastFaceTs: number;
  hasFace: boolean;
  lastPoseMs: number | null;
}

export function poseIntervalMs(lastPoseMs: number | null): number {
  if (lastPoseMs === null || !Number.isFinite(lastPoseMs)) return MIN_POSE_INTERVAL_MS;
  return Math.max(MIN_POSE_INTERVAL_MS, Math.min(MAX_POSE_INTERVAL_MS, lastPoseMs * 3));
}

/** Shoulder data stays usable for two intervals plus slack, never less than 350 ms. */
export function shoulderMaxAgeMs(lastPoseMs: number | null): number {
  return Math.max(350, poseIntervalMs(lastPoseMs) * 2 + 100);
}

export function planFrame(s: SchedulerInput): { runFace: boolean; runPose: boolean } {
  const poseDue = s.poseAvailable && s.ts - s.lastPoseTs >= poseIntervalMs(s.lastPoseMs);
  const faceFresh = s.hasFace && s.ts - s.lastFaceTs <= FACE_REUSE_MAX_AGE_MS && s.ts >= s.lastFaceTs;
  if (poseDue && faceFresh) return { runFace: false, runPose: true };
  return { runFace: true, runPose: false };
}
