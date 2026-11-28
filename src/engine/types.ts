export interface NeckPose {
  /** Normalized horizontal center of collarbone anchor (0..1) */
  x: number;
  /** Normalized vertical center of collarbone anchor (0..1) */
  y: number;
  /** Automatically measured normalized neck/collar width relative to stage width */
  width: number;
  /** Head + body roll in radians */
  roll: number;
  /** Coupled body + head yaw in radians (-0.75..0.75) */
  yaw: number;
  /** Head + chest pitch in radians (-0.45..0.45) */
  pitch: number;
  /** Calculated camera-to-neck distance in centimeters */
  distanceCm: number;
  /** Calculated real-world neck width in centimeters */
  neckWidthCm: number;
  /** Tracking confidence (0..1) */
  confidence: number;
  /** Active tracking source */
  source?: 'mediapipe' | 'mediapipe-shoulders' | 'contour' | 'calibrated';
}

export interface LightState {
  /** Horizontal key light angle in degrees (-80 left .. +80 right) */
  azimuthDeg: number;
  /** Vertical key light angle in degrees (10 low .. 80 top) */
  elevationDeg: number;
  /** Overall light brilliance multiplier (0.5..1.8) */
  intensity: number;
  /** Estimated scene ambient tint RGB (0..1) */
  ambientColor: [number, number, number];
  /** Whether light is continuously estimated from the camera/portrait frame */
  autoFromCamera: boolean;
}

export interface FitSettings {
  /** Fine-tune necklace size multiplier on top of automatic neck-width fit (0.65..1.5) */
  scale: number;
  /** Vertical offset in normalized stage coordinates (-0.12..0.12) */
  offsetY: number;
  /** Horizontal offset in normalized stage coordinates (-0.12..0.12) */
  offsetX: number;
  /** 2.5D cylindrical neck curve depth (0..1.4) */
  neckDepth: number;
  drapeScale: number;
  backFade: number;
  /** Specular reflection & diamond glint boost (0.4..1.8) */
  shineBoost: number;
  /** Cast skin contact shadow opacity (0..1) */
  shadowStrength: number;
  /** Show tangent normal & relief map overlay for engine inspection */
  showNormalPreview: boolean;
  /** Before/after split position (0..1, null = disabled) */
  compareSplit: number | null;
}

export interface ProcessedMaterial {
  width: number;
  height: number;
  /** Tightly cropped RGBA albedo with clean flood-fill alpha */
  albedoData: Uint8ClampedArray;
  /** Packed PBR map: R=NormalX, G=NormalY, B=ReliefHeight, A=Specular/GemMask */
  materialData: Uint8ClampedArray;
  backChainMask: Uint8Array;
  attachments: import('./necklaceFit').ChainAttachments;
  /** How much of the top edge is clasp/back-of-neck region (0..0.3) */
  claspFadeRatio: number;
}

export interface EngineMetrics {
  fps: number;
  frameTimeMs: number;
  backend: 'webgl2' | 'canvas2d';
  distanceCm: number;
  neckWidthCm: number;
  trackingActive: boolean;
  trackingSource?: NeckPose['source'];
}

export interface NecklacePreset {
  id: string;
  name: string;
  subtitle: string;
  metal: string;
  imageUrl: string;
  defaultScale: number;
  defaultOffsetY: number;
}

export interface ModelPreset {
  id: string;
  name: string;
  lightingNote: string;
  imageUrl: string;
  initialPose: NeckPose;
}
