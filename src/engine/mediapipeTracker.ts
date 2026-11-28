import { FaceLandmarker, FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import { solveNeckGeometry, type Landmark3D } from './neckGeometrySolver';
import type { NeckPose } from './types';
import { planFrame, shoulderMaxAgeMs } from './trackerScheduler';

// Local copies first (run `npm run setup:mediapipe`): same-origin, cacheable by a service
// worker, and they work offline / on flaky mobile networks. Google CDN is the fallback.
const FACE_MODEL_URLS = [
  '/models/face_landmarker.task',
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
];
const POSE_MODEL_URLS = [
  '/models/pose_landmarker_lite.task',
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
];

async function createFirstWorking<T>(
  urls: string[],
  create: (modelAssetPath: string, delegate: 'GPU' | 'CPU') => Promise<T>
): Promise<T> {
  let lastError: unknown;
  for (const delegate of ['GPU', 'CPU'] as const) {
    for (const url of urls) {
      try {
        return await create(url, delegate);
      } catch (error) {
        lastError = error;
      }
    }
  }
  throw lastError ?? new Error('No MediaPipe model could be created');
}

export type TrackerStatus = 'idle' | 'loading' | 'ready' | 'fallback';

let tfliteFilterInstalled = false;

function installTfliteLogFilter(): void {
  if (tfliteFilterInstalled || typeof console === 'undefined') return;
  tfliteFilterInstalled = true;
  const origError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    const joined = args.filter((a): a is string => typeof a === 'string').join(' ');
    if (
      joined.includes('Created TensorFlow Lite') ||
      joined.includes('XNNPACK delegate') ||
      /^\s*(INFO:|I\d{4}\s)/.test(joined)
    ) {
      console.debug(...args);
      return;
    }
    origError(...args);
  };
}

export class LiveNeckTracker {
  private faceLandmarker: FaceLandmarker | null = null;
  private poseLandmarker: PoseLandmarker | null = null;
  private vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>> | null = null;
  private status: TrackerStatus = 'idle';
  private shoulderStatus: TrackerStatus = 'idle';
  private initPromise: Promise<boolean> | null = null;
  private shoulderInitPromise: Promise<boolean> | null = null;
  private lastTimestamp = -1;
  private lastShoulderTimestamp = -Infinity;
  private lastValidShoulderTimestamp = -Infinity;
  private lastFaceTimestamp = -Infinity;
  private lastFaceLandmarks: Landmark3D[] | null = null;
  private lastShoulderMs: number | null = null;
  private lastTimings: { faceMs: number | null; shoulderMs: number | null; shoulderAgeMs: number | null } = { faceMs: null, shoulderMs: null, shoulderAgeMs: null };
  private shoulderLandmarks: Landmark3D[] | null = null;
  private disposed = false;

  getStatus(): TrackerStatus {
    return this.status;
  }

  getShoulderStatus(): TrackerStatus {
    return this.shoulderStatus;
  }

  getLastTimings(): { faceMs: number | null; shoulderMs: number | null; shoulderAgeMs: number | null } {
    return this.lastTimings;
  }

  async init(): Promise<boolean> {
    if (this.disposed) return false;
    if (this.status === 'ready') return true;
    if (this.status === 'fallback') return false;
    if (this.initPromise) return this.initPromise;

    installTfliteLogFilter();
    this.status = 'loading';
    this.initPromise = (async () => {
      try {
        const vision = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
        const faceLandmarker = await createFirstWorking(FACE_MODEL_URLS, (modelAssetPath, delegate) =>
          FaceLandmarker.createFromOptions(vision, {
            baseOptions: { modelAssetPath, delegate },
            runningMode: 'VIDEO',
            numFaces: 1,
          })
        );

        if (this.disposed) {
          faceLandmarker.close();
          return false;
        }
        this.faceLandmarker = faceLandmarker;
        this.vision = vision;
        this.status = 'ready';
        void this.initShoulders();
        return true;
      } catch {
        this.status = 'fallback';
        return false;
      }
    })();

    return this.initPromise;
  }

  async initShoulders(): Promise<boolean> {
    if (this.disposed || !this.vision) return false;
    if (this.shoulderStatus === 'ready') return true;
    if (this.shoulderStatus === 'fallback') return false;
    if (this.shoulderInitPromise) return this.shoulderInitPromise;
    this.shoulderStatus = 'loading';
    const vision = this.vision;
    this.shoulderInitPromise = (async () => {
      try {
        const landmarker = await createFirstWorking(POSE_MODEL_URLS, (modelAssetPath, delegate) =>
          PoseLandmarker.createFromOptions(vision, {
            baseOptions: { modelAssetPath, delegate },
            runningMode: 'VIDEO',
            numPoses: 1,
          })
        );
        if (this.disposed) { landmarker.close(); return false; }
        this.poseLandmarker = landmarker;
        this.shoulderStatus = 'ready';
        return true;
      } catch {
        this.shoulderStatus = 'fallback';
        return false;
      }
    })();
    return this.shoulderInitPromise;
  }

  resetTrackingCache(): void {
    this.shoulderLandmarks = null;
    this.lastShoulderTimestamp = -Infinity;
    this.lastValidShoulderTimestamp = -Infinity;
    this.lastFaceTimestamp = -Infinity;
    this.lastFaceLandmarks = null;
    this.lastShoulderMs = null;
  }

  /**
   * Runs both models on a still photo. The scheduler never runs them on the same
   * frame, so the second call (2 ms later) is the pose-only tick that adds shoulders.
   */
  detectStill(
    source: HTMLCanvasElement,
    neckThicknessRatio = 1.0
  ): { pose: NeckPose; faceLandmarks: Landmark3D[] } | null {
    this.resetTrackingCache();
    const t = Math.max(this.lastTimestamp + 1, performance.now());
    const first = this.detectFrame(source, t, false, neckThicknessRatio);
    if (!first) return null;
    return this.detectFrame(source, t + 2, false, neckThicknessRatio) ?? first;
  }

  /**
   * Detects 468 3D face/jaw landmarks with zero CPU pixel readback overhead.
   */
  detectVideoFrame(
    video: HTMLVideoElement,
    timestampMs: number,
    mirrored: boolean,
    neckThicknessRatio = 1.0
  ): { pose: NeckPose; faceLandmarks: Landmark3D[] } | null {
    if (video.readyState < 2 || video.videoWidth === 0) return null;
    return this.detectFrame(video, timestampMs, mirrored, neckThicknessRatio);
  }

  detectFrame(
    source: HTMLVideoElement | HTMLCanvasElement,
    timestampMs: number,
    mirrored: boolean,
    neckThicknessRatio = 1.0
  ): { pose: NeckPose; faceLandmarks: Landmark3D[] } | null {
    this.lastTimings = { faceMs: null, shoulderMs: null, shoulderAgeMs: null };
    if (this.status !== 'ready' || !this.faceLandmarker) return null;
    const width = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
    const height = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
    if (!width || !height) return null;

    // MediaPipe requires strictly increasing timestamps
    const safeTs = timestampMs <= this.lastTimestamp ? this.lastTimestamp + 1 : timestampMs;
    this.lastTimestamp = safeTs;

    const plan = planFrame({
      ts: safeTs,
      poseAvailable: !!this.poseLandmarker,
      lastPoseTs: this.lastShoulderTimestamp,
      lastFaceTs: this.lastFaceTimestamp,
      hasFace: !!this.lastFaceLandmarks,
      lastPoseMs: this.lastShoulderMs,
    });

    let faceLm: Landmark3D[] | undefined;
    if (plan.runFace) {
      const faceStarted = performance.now();
      const faceResult = this.faceLandmarker.detectForVideo(source, safeTs);
      this.lastTimings.faceMs = performance.now() - faceStarted;
      faceLm = faceResult.faceLandmarks?.[0] as Landmark3D[] | undefined;
      if (!faceLm) {
        this.lastFaceLandmarks = null;
        return null;
      }
      this.lastFaceLandmarks = faceLm;
      this.lastFaceTimestamp = safeTs;
    } else {
      faceLm = this.lastFaceLandmarks ?? undefined;
      if (!faceLm) return null;
    }

    if (plan.runPose && this.poseLandmarker) {
      const started = performance.now();
      try {
        const landmarks = this.poseLandmarker.detectForVideo(source, safeTs).landmarks[0];
        this.lastShoulderTimestamp = safeTs;
        const left = landmarks?.[11];
        const right = landmarks?.[12];
        if (left && right && (left.visibility ?? 1) >= 0.5 && (right.visibility ?? 1) >= 0.5 &&
            [left.x, left.y, left.z, right.x, right.y, right.z].every(Number.isFinite) &&
            [left, right].every((point) => point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1)) {
          this.shoulderLandmarks = landmarks;
          this.lastValidShoulderTimestamp = safeTs;
        }
      } catch {
        this.shoulderLandmarks = null;
        this.poseLandmarker.close();
        this.poseLandmarker = null;
        this.shoulderStatus = 'fallback';
      } finally {
        this.lastShoulderMs = performance.now() - started;
        this.lastTimings.shoulderMs = this.lastShoulderMs;
      }
    }

    const hasShoulders = !!this.shoulderLandmarks && safeTs - this.lastValidShoulderTimestamp <= shoulderMaxAgeMs(this.lastShoulderMs);
    if (hasShoulders) this.lastTimings.shoulderAgeMs = safeTs - this.lastValidShoulderTimestamp;
    const aspectRatio = width / height;
    const pose = solveNeckGeometry({
      faceLandmarks: faceLm,
      poseLandmarks: hasShoulders ? this.shoulderLandmarks : null,
      neckThicknessRatio,
      aspectRatio,
      mirrored,
    });

    if (!pose) return null;
    return { pose, faceLandmarks: faceLm };
  }

  dispose(): void {
    this.disposed = true;
    this.faceLandmarker?.close();
    this.poseLandmarker?.close();
    this.faceLandmarker = null;
    this.poseLandmarker = null;
    this.vision = null;
    this.resetTrackingCache();
  }
}
