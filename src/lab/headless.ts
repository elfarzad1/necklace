import { MODEL_PRESETS, NECKLACE_PRESETS } from '../data/presets';
import { loadNecklaceMaterial } from '../engine/materialProcessor';
import { runLab, type TrackerLike } from '../engine/labRunner';
import type { BenchmarkSample, ScenarioId } from '../engine/trackingBenchmark';
import { NecklaceTryOnEngine } from '../engine/webglRenderer';
import { OracleTracker, type OracleOptions } from './oracleTracker';

export interface HeadlessRunOptions {
  tracker: 'mediapipe' | 'oracle';
  oracle?: OracleOptions;
  mode?: 'deterministic' | 'realtime';
  seed?: number;
  scenarios?: ScenarioId[];
  /** Render the real WebGL necklace on selected frames and return screenshots. */
  render?: boolean;
}

export interface HeadlessResult {
  meta: Record<string, string | number | boolean | null>;
  samples: BenchmarkSample[];
  snapshots: { scenario: string; frame: number; image: string }[];
}

const SNAPSHOT_FRAMES: Record<string, number[]> = { still: [30], shoulders: [30], shoulderYaw: [30, 70], random: [30] };

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`image failed: ${url}`));
    image.src = url;
  });
}

async function run(options: HeadlessRunOptions): Promise<HeadlessResult> {
  const preset = MODEL_PRESETS[0];
  const reference = { x: preset.initialPose.x, y: preset.initialPose.y, width: preset.initialPose.width, roll: 0 };
  const image = await loadImage(preset.imageUrl);

  let tracker: TrackerLike;
  if (options.tracker === 'oracle') {
    tracker = new OracleTracker(options.oracle);
  } else {
    const { LiveNeckTracker } = await import('../engine/mediapipeTracker');
    const live = new LiveNeckTracker();
    if (!(await live.init())) throw new Error('MediaPipe face model failed to load (check public/mediapipe/wasm and public/models)');
    await live.initShoulders();
    tracker = live as unknown as TrackerLike;
  }

  let engine: NecklaceTryOnEngine | null = null;
  let display: HTMLCanvasElement | null = null;
  const snapshots: HeadlessResult['snapshots'] = [];
  if (options.render) {
    display = document.createElement('canvas');
    display.width = 480;
    display.height = 640;
    document.body.appendChild(display);
    engine = new NecklaceTryOnEngine(display);
    engine.uploadNecklaceMaterial(await loadNecklaceMaterial(NECKLACE_PRESETS[0].imageUrl));
  }

  const light = { azimuthDeg: -32, elevationDeg: 46, intensity: 1.05, ambientColor: [1, 0.97, 0.93] as [number, number, number], autoFromCamera: false };
  const fit = { scale: 1, offsetX: 0, offsetY: 0, neckDepth: 0.85, drapeScale: 1.4, backFade: 0, shineBoost: 1.15, shadowStrength: 0.7, showNormalPreview: false, compareSplit: null };

  const samples = await runLab({
    tracker, image, imageWidth: image.width, imageHeight: image.height, reference,
    seed: options.seed, scenarios: options.scenarios, mode: options.mode,
    onProgress: (text) => console.log(`LAB ${text}`),
    onFrame: ({ scenario, frame, source, pose }) => {
      if (!engine || !display || !pose || !SNAPSHOT_FRAMES[scenario]?.includes(frame)) return;
      engine.render(source, source.width, source.height, false, pose, light, fit, true);
      snapshots.push({ scenario, frame, image: display.toDataURL('image/jpeg', 0.85) });
    },
  });

  return {
    meta: {
      tracker: options.tracker, mode: options.mode ?? 'deterministic', seed: options.seed ?? 1,
      backend: engine?.getBackend() ?? null, userAgent: navigator.userAgent, createdAt: new Date().toISOString(),
    },
    samples, snapshots,
  };
}

declare global { interface Window { __zarinLab: { run: typeof run } } }
window.__zarinLab = { run };
