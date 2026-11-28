// One-time setup: makes MediaPipe fully self-hosted (same-origin, cacheable, offline-capable).
//   npm install && npm run setup:mediapipe
// - copies the WASM runtime (including the .wasm binaries) from node_modules into public/mediapipe/wasm
// - downloads the face + pose-lite models into public/models
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const wasmSrc = resolve(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const wasmDst = resolve(root, 'public/mediapipe/wasm');
const modelDst = resolve(root, 'public/models');

if (!existsSync(wasmSrc)) {
  console.error('Run `npm install` first (node_modules/@mediapipe/tasks-vision not found).');
  process.exit(1);
}
mkdirSync(wasmDst, { recursive: true });
cpSync(wasmSrc, wasmDst, { recursive: true, force: true });
console.log('WASM runtime copied ->', wasmDst);

mkdirSync(modelDst, { recursive: true });
const models = {
  'face_landmarker.task':
    'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  'pose_landmarker_lite.task':
    'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
};
for (const [name, url] of Object.entries(models)) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  writeFileSync(resolve(modelDst, name), Buffer.from(await res.arrayBuffer()));
  console.log('Model saved ->', `public/models/${name}`);
}
