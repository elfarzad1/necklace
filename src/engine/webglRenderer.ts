import { buildNeckDrapeMesh } from './neckMesh';
import { applyBackChainMask } from './backChainMask';
import { necklaceAnchorOffset, necklaceWidthForNeck, type ChainAttachments } from './necklaceFit';
import type { FitSettings, LightState, NeckPose, ProcessedMaterial } from './types';

const BG_VERT = `#version 300 es
precision highp float;
in vec2 aPos;
out vec2 vUv;
uniform vec2 uScale;
uniform float uMirror;

void main() {
  vec2 centered = (aPos - 0.5) * uScale + 0.5;
  vUv = vec2(mix(centered.x, 1.0 - centered.x, uMirror), 1.0 - centered.y);
  gl_Position = vec4(aPos * 2.0 - 1.0, 0.0, 1.0);
}
`;

const BG_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uBgTex;

void main() {
  if (vUv.x < 0.0 || vUv.x > 1.0 || vUv.y < 0.0 || vUv.y > 1.0) {
    outColor = vec4(0.08, 0.08, 0.09, 1.0);
    return;
  }
  outColor = texture(uBgTex, vUv);
}
`;

const NECK_VERT = `#version 300 es
precision highp float;
in vec2 aUv;

out vec2 vUv;
out vec2 vScreenUv;
out float vFrontVis;
out vec3 vSurfNormal;
out vec3 vViewPos;

uniform vec2 uAnchor;       // normalized (0..1, 0..1) from top-left
uniform float uWidth;       // normalized collar width
uniform float uMatAspect;   // necklace width / height
uniform float uStageAspect; // canvas width / height
uniform float uRoll;
uniform float uYaw;
uniform float uPitch;
uniform float uNeckDepth;
uniform float uDistanceFactor;
uniform float uAttachmentHeight;
uniform float uDrapeScale;
uniform vec2 uShadowOffset; // non-zero during contact shadow pass

void main() {
  vUv = aUv;

  float depthFactor = clamp(uNeckDepth, 0.0, 1.4);
  float maxTheta = 1.38 * max(0.15, depthFactor);
  float theta = (aUv.x - 0.5) * 2.0 * maxTheta;

  float chestFlatten = 1.0 - 0.42 * aUv.y;
  float radius = uWidth * 0.56;

  float curvedX = sin(theta) * (radius / max(0.15, sin(maxTheta))) * (0.85 + 0.15 * aUv.y);
  float flatX = (aUv.x - 0.5) * uWidth;
  float blend = min(1.0, depthFactor * 0.55);
  float lx = mix(flatX, curvedX, blend);
  float drop = max(0.0, aUv.y - uAttachmentHeight);
  lx *= 1.0 + (uDrapeScale - 1.0) * smoothstep(0.0, 0.12, drop);

  float boxHeight = (uWidth / max(0.3, uMatAspect)) * uStageAspect;
  float ly = (aUv.y - 0.38 + drop * (uDrapeScale - 1.0)) * boxHeight;

  // Spine-pivot orbital depth so pendant swings naturally around the neck when turning
  float orbitR = radius * (0.48 - 0.16 * aUv.y) * min(1.25, depthFactor);
  float lzPivot = orbitR + (cos(theta) - 1.0) * radius * chestFlatten * min(1.3, depthFactor);
  lzPivot += sin(aUv.y * 3.14159265) * radius * 0.14 * min(1.3, depthFactor);

  // Rotate around neck spine Y-axis by yaw
  float cy = cos(uYaw);
  float sy = sin(uYaw);
  float rx = lx * cy + lzPivot * sy;
  float rz = -lx * sy + lzPivot * cy - orbitR;

  float persp = 1.0 / (1.0 - rz * 0.65 * clamp(uDistanceFactor, 0.55, 1.9));
  float cr = cos(uRoll);
  float sr = sin(uRoll);

  float px = rx * persp;
  float py = (ly + rz * sin(uPitch) * 0.5) * persp;

  float sx = uAnchor.x + (px * cr - py * sr / uStageAspect) + uShadowOffset.x * (0.3 + 0.7 * aUv.y);
  float syScreen = uAnchor.y + (px * sr * uStageAspect + py * cr) + uShadowOffset.y * (0.3 + 0.7 * aUv.y);

  vScreenUv = vec2(sx, syScreen);

  // Smooth neck silhouette fade when chain wraps behind neck
  float surfAngle = theta * blend + uYaw;
  vFrontVis = clamp((cos(surfAngle) + 0.18) / 0.38, 0.0, 1.0);

  // Macro surface normal from cylinder curvature + yaw
  vSurfNormal = normalize(vec3(sin(surfAngle), 0.12 * (aUv.y - 0.5), cos(surfAngle)));
  vViewPos = vec3(rx, ly, rz);

  // Convert top-left normalized (0..1) -> WebGL clip space (-1..1)
  gl_Position = vec4(sx * 2.0 - 1.0, 1.0 - syScreen * 2.0, 0.0, 1.0);
}
`;

const NECK_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
in vec2 vScreenUv;
in float vFrontVis;
in vec3 vSurfNormal;
in vec3 vViewPos;

out vec4 outColor;

uniform sampler2D uAlbedoTex;
uniform sampler2D uMaterialTex;
uniform sampler2D uBackChainMask;
uniform vec2 uNeckAnchor;
uniform float uNeckWidth;
uniform float uStageAspect;
uniform float uRoll;
uniform vec3 uLightDir;
uniform float uLightIntensity;
uniform vec3 uAmbientColor;
uniform float uShineBoost;
uniform float uShadowMode;       // 0 = PBR jewelry, 1 = cast skin contact shadow
uniform float uShadowStrength;
uniform float uBackFade;
uniform float uShowNormalPreview;
uniform float uCompareSplit;     // < 0 disabled, 0..1 screen X split

// Procedural Studio HDRI Environment Reflection (softbox dome + key + cool rim)
vec3 sampleStudioEnv(vec3 R) {
  float sky = clamp(R.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 baseEnv = mix(vec3(0.24, 0.21, 0.19), vec3(0.78, 0.77, 0.75), pow(sky, 1.2));

  // Overhead studio softbox highlight
  float softbox = smoothstep(0.62, 0.92, dot(R, normalize(vec3(0.0, 0.75, 0.66))));
  baseEnv += vec3(1.15, 1.12, 1.05) * softbox;

  // Crisp studio side strip reflections for metallic jewelry contrast
  float stripL = smoothstep(0.75, 0.96, dot(R, normalize(vec3(-0.82, 0.25, 0.51))));
  float stripR = smoothstep(0.75, 0.96, dot(R, normalize(vec3(0.82, 0.2, 0.53))));
  baseEnv += vec3(0.95, 0.90, 0.80) * stripL * 0.75;
  baseEnv += vec3(0.80, 0.88, 1.0) * stripR * 0.55;
  return baseEnv;
}

void main() {
  vec4 albedo = texture(uAlbedoTex, vUv);
  if (albedo.a < 0.02) discard;

  vec2 neckDelta = vScreenUv - uNeckAnchor;
  float neckX = neckDelta.x * cos(uRoll) + neckDelta.y / uStageAspect * sin(uRoll);
  float neckHalfWidth = uNeckWidth * 0.5;
  float feather = max(0.001, uNeckWidth * 0.03);
  float insideNeck = 1.0 - smoothstep(neckHalfWidth - feather, neckHalfWidth + feather, abs(neckX));
  float topClaspFade = 1.0 - texture(uBackChainMask, vUv).r * insideNeck;
  if (uBackFade > 0.0) {
    topClaspFade *= smoothstep(uBackFade, uBackFade + 0.06, vUv.y + abs(vUv.x - 0.5) * 0.35);
  }
  float edgeFade = vFrontVis * topClaspFade;
  if (edgeFade < 0.01) discard;

  vec4 mat = texture(uMaterialTex, vUv);
  float height = mat.b;
  float specMask = mat.a;

  // Pass 1: Soft skin contact shadow
  if (uShadowMode > 0.5) {
    float shadowAlpha = albedo.a * edgeFade * (0.35 + 0.65 * height) * uShadowStrength * 0.48;
    outColor = vec4(0.14, 0.08, 0.06, shadowAlpha);
    return;
  }

  // Tangent-space normal unpacked from R,G
  vec2 nXY = mat.rg * 2.0 - 1.0;
  float nz = sqrt(max(0.05, 1.0 - dot(nXY, nXY)));
  vec3 localN = normalize(vec3(nXY, nz));

  // Combine macro neck-cylinder normal with micro Sobel bevel normal
  vec3 N = normalize(vec3(
    vSurfNormal.x * 0.45 + localN.x * 0.85,
    vSurfNormal.y * 0.35 - localN.y * 0.85,
    max(0.15, vSurfNormal.z * 0.55 + localN.z * 0.75)
  ));

  if (uShowNormalPreview > 0.5) {
    vec3 vis = mix(N * 0.5 + 0.5, vec3(height, specMask, 0.85), 0.18);
    outColor = vec4(vis, albedo.a * edgeFade);
    return;
  }

  // Before/After diagnostic split: left side shows raw unlit 2D sticker
  if (uCompareSplit >= 0.0 && vScreenUv.x < uCompareSplit) {
    outColor = vec4(albedo.rgb, albedo.a * edgeFade);
    return;
  }

  vec3 V = normalize(vec3(0.0, 0.0, 1.0));
  vec3 L = normalize(uLightDir);
  vec3 H = normalize(L + V);
  vec3 R = reflect(-V, N);

  // Wrap diffuse lighting so precious metals retain warm shadow bounce
  float ndotl = dot(N, L);
  float wrapDiff = clamp((ndotl + 0.45) / 1.45, 0.0, 1.0);

  // Studio environment reflection weighted by bevel height & metallic specMask
  vec3 envRefl = sampleStudioEnv(R);
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);

  // Dual-lobe specular: satin metallic sheen + razor-sharp diamond/gemstone glints
  float ndoth = max(dot(N, H), 0.0);
  float metalSpec = pow(ndoth, 34.0) * (0.45 + 0.55 * specMask);
  float gemGlint = pow(ndoth, 135.0) * pow(specMask, 1.4) * 1.45;

  // Tinted metallic reflection + crisp white diamond glint
  vec3 tintedMetal = albedo.rgb * (0.45 + 0.78 * wrapDiff * uLightIntensity) * uAmbientColor;
  vec3 reflectionColor = mix(albedo.rgb, vec3(1.0), 0.38) * envRefl * (0.22 + 0.36 * fresnel) * uShineBoost;
  vec3 specColor = (mix(albedo.rgb, vec3(1.0), 0.55) * metalSpec + vec3(1.0, 0.99, 0.96) * gemGlint)
                   * uLightIntensity * uShineBoost;

  // Subtle ambient occlusion in deepest recessed crevices
  float ao = 0.76 + 0.24 * height;

  vec3 finalRgb = clamp((tintedMetal + reflectionColor + specColor) * ao, 0.0, 1.0);
  outColor = vec4(finalRgb, albedo.a * edgeFade);
}
`;

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Failed to create shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader compile error: ${info}`);
  }
  return shader;
}

function createProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  if (!prog) throw new Error('Failed to create WebGL program');
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error(`Program link error: ${info}`);
  }
  return prog;
}

type UniformMap = Record<string, WebGLUniformLocation>;

function collectUniforms(gl: WebGL2RenderingContext, prog: WebGLProgram): UniformMap {
  const map: UniformMap = {};
  const count = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(prog, i);
    if (!info) continue;
    const loc = gl.getUniformLocation(prog, info.name);
    if (loc) map[info.name] = loc;
  }
  return map;
}

export class NecklaceTryOnEngine {
  private gl: WebGL2RenderingContext | null = null;
  private ctx2d: CanvasRenderingContext2D | null = null;
  private backend: 'webgl2' | 'canvas2d' = 'webgl2';

  private bgProg: WebGLProgram | null = null;
  private neckProg: WebGLProgram | null = null;
  private bgVao: WebGLVertexArrayObject | null = null;
  private neckVao: WebGLVertexArrayObject | null = null;
  private indexCount = 0;
  private neckU: UniformMap = {};
  private bgU: UniformMap = {};

  // Background upload cache: stills are uploaded once, video frames use texSubImage2D.
  private bgUploadedSource: unknown = null;
  private bgUploadedWidth = 0;
  private bgUploadedHeight = 0;

  private bgTex: WebGLTexture | null = null;
  private albedoTex: WebGLTexture | null = null;
  private materialTex: WebGLTexture | null = null;
  private backChainTex: WebGLTexture | null = null;

  private matAspect = 1.0;
  private attachments: ChainAttachments = { left: 0, right: 1, height: 0.3 };
  private fallbackAlbedoCanvas: HTMLCanvasElement | null = null;
  private fallbackMaterial: ProcessedMaterial | null = null;
  private fallbackMaskKey = '';

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      // MSAA on a full-screen canvas is costly on phones; the necklace edge is already
      // smoothed by alpha-textured bilinear sampling.
      antialias: !(typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches),
      premultipliedAlpha: false,
      powerPreference: 'high-performance',
    });

    if (gl) {
      try {
        this.initWebGL(gl);
        this.gl = gl;
        this.backend = 'webgl2';
        return;
      } catch {
        // Fall through cleanly to Canvas2D fallback
      }
    }

    this.ctx2d = canvas.getContext('2d');
    this.backend = 'canvas2d';
  }

  getBackend(): 'webgl2' | 'canvas2d' {
    return this.backend;
  }

  private initWebGL(gl: WebGL2RenderingContext): void {
    this.bgProg = createProgram(gl, BG_VERT, BG_FRAG);
    this.neckProg = createProgram(gl, NECK_VERT, NECK_FRAG);
    this.neckU = collectUniforms(gl, this.neckProg);
    this.bgU = collectUniforms(gl, this.bgProg);

    // Fullscreen quad for background portrait/camera
    const bgVao = gl.createVertexArray();
    const bgBuf = gl.createBuffer();
    gl.bindVertexArray(bgVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, bgBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]),
      gl.STATIC_DRAW
    );
    const bgPosLoc = gl.getAttribLocation(this.bgProg, 'aPos');
    gl.enableVertexAttribArray(bgPosLoc);
    gl.vertexAttribPointer(bgPosLoc, 2, gl.FLOAT, false, 0, 0);
    this.bgVao = bgVao;

    // 2.5D curved neck mesh (24x18 quads)
    const mesh = buildNeckDrapeMesh(24, 18);
    this.indexCount = mesh.indices.length;

    const neckVao = gl.createVertexArray();
    const uvBuf = gl.createBuffer();
    const idxBuf = gl.createBuffer();
    gl.bindVertexArray(neckVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.uvs, gl.STATIC_DRAW);
    const uvLoc = gl.getAttribLocation(this.neckProg, 'aUv');
    gl.enableVertexAttribArray(uvLoc);
    gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    this.neckVao = neckVao;

    gl.bindVertexArray(null);

    this.bgTex = this.createLinearTexture(gl);
    this.albedoTex = this.createLinearTexture(gl, true);
    this.materialTex = this.createLinearTexture(gl, true);
    this.backChainTex = this.createLinearTexture(gl, true);
  }

  private createLinearTexture(gl: WebGL2RenderingContext, mipmapped = false): WebGLTexture {
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_MIN_FILTER,
      mipmapped ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return tex;
  }

  uploadNecklaceMaterial(mat: ProcessedMaterial): void {
    this.matAspect = mat.width / Math.max(1, mat.height);
    this.attachments = mat.attachments;
    if (this.gl && this.albedoTex && this.materialTex && this.backChainTex) {
      const gl = this.gl;
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

      gl.bindTexture(gl.TEXTURE_2D, this.albedoTex);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        mat.width,
        mat.height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        mat.albedoData
      );

      gl.bindTexture(gl.TEXTURE_2D, this.materialTex);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        mat.width,
        mat.height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        mat.materialData
      );
      gl.bindTexture(gl.TEXTURE_2D, this.backChainTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, mat.width, mat.height, 0, gl.RED, gl.UNSIGNED_BYTE, mat.backChainMask);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.bindTexture(gl.TEXTURE_2D, this.albedoTex);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.bindTexture(gl.TEXTURE_2D, this.materialTex);
      gl.generateMipmap(gl.TEXTURE_2D);
    } else {
      const c = document.createElement('canvas');
      c.width = mat.width;
      c.height = mat.height;
      const ctx = c.getContext('2d');
      if (ctx) {
        const imgData = new ImageData(new Uint8ClampedArray(mat.albedoData), mat.width, mat.height);
        ctx.putImageData(imgData, 0, 0);
      }
      this.fallbackAlbedoCanvas = c;
      this.fallbackMaterial = mat;
      this.fallbackMaskKey = '';
    }
  }

  render(
    source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | null,
    srcWidth: number,
    srcHeight: number,
    mirrorSource: boolean,
    pose: NeckPose,
    light: LightState,
    fit: FitSettings,
    hasMaterial: boolean,
    /** True only for sources whose pixels never change (imported stills); skips re-upload. */
    staticSource = false
  ): void {
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    if (cw === 0 || ch === 0) return;

    const stageAspect = cw / ch;
    const srcAspect = srcWidth > 0 && srcHeight > 0 ? srcWidth / srcHeight : stageAspect;

    // Cover-fit scale for background source
    let scaleX = 1;
    let scaleY = 1;
    if (srcAspect > stageAspect) {
      scaleX = stageAspect / srcAspect;
    } else {
      scaleY = srcAspect / stageAspect;
    }

    if (!this.gl) {
      this.renderCanvas2DFallback(source, mirrorSource, pose, fit, scaleX, scaleY, hasMaterial);
      return;
    }

    const gl = this.gl;
    gl.viewport(0, 0, cw, ch);
    gl.clearColor(0.08, 0.08, 0.09, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // 1. Draw background frame
    if (source && srcWidth > 0 && srcHeight > 0 && this.bgProg && this.bgVao && this.bgTex) {
      gl.disable(gl.BLEND);
      gl.useProgram(this.bgProg);
      gl.bindVertexArray(this.bgVao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
      const sizeChanged = this.bgUploadedWidth !== srcWidth || this.bgUploadedHeight !== srcHeight;
      if (sizeChanged || this.bgUploadedSource !== source) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        this.bgUploadedSource = source;
        this.bgUploadedWidth = srcWidth;
        this.bgUploadedHeight = srcHeight;
      } else if (!staticSource) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
      }
      gl.uniform1i(this.bgU.uBgTex, 0);
      gl.uniform2f(this.bgU.uScale, scaleX, scaleY);
      gl.uniform1f(this.bgU.uMirror, mirrorSource ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    if (!hasMaterial || !this.neckProg || !this.neckVao) return;

    // Compute 3D key light vector from azimuth & elevation
    const az = (light.azimuthDeg * Math.PI) / 180;
    const el = (light.elevationDeg * Math.PI) / 180;
    const lx = Math.sin(az) * Math.cos(el);
    const ly = Math.sin(el);
    const lz = Math.cos(az) * Math.cos(el);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.neckProg);
    gl.bindVertexArray(this.neckVao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.albedoTex);
    gl.uniform1i(this.neckU.uAlbedoTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.materialTex);
    gl.uniform1i(this.neckU.uMaterialTex, 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.backChainTex);
    gl.uniform1i(this.neckU.uBackChainMask, 2);

    const distFactor = Math.max(0.55, Math.min(1.9, 55 / Math.max(20, pose.distanceCm || 55)));
    const collarWidth = necklaceWidthForNeck(pose.width, this.attachments, fit.neckDepth, this.matAspect, distFactor, pose.yaw) * fit.scale;
    const anchorOffset = necklaceAnchorOffset(pose.width, collarWidth, this.attachments, fit.neckDepth, this.matAspect, stageAspect, distFactor, pose.yaw, pose.pitch, pose.roll);
    const anchorX = pose.x + fit.offsetX + anchorOffset.x;
    const anchorY = pose.y + fit.offsetY + anchorOffset.y;

    gl.uniform2f(this.neckU.uAnchor, anchorX, anchorY);
    gl.uniform2f(this.neckU.uNeckAnchor, pose.x, pose.y);
    gl.uniform1f(this.neckU.uNeckWidth, pose.width / 1.48 * Math.cos(pose.yaw));
    gl.uniform1f(this.neckU.uWidth, collarWidth);
    gl.uniform1f(this.neckU.uMatAspect, this.matAspect);
    gl.uniform1f(this.neckU.uStageAspect, stageAspect);
    gl.uniform1f(this.neckU.uRoll, pose.roll);
    gl.uniform1f(this.neckU.uYaw, pose.yaw);
    gl.uniform1f(this.neckU.uPitch, pose.pitch);
    gl.uniform1f(this.neckU.uNeckDepth, fit.neckDepth);
    gl.uniform1f(this.neckU.uDistanceFactor, distFactor);
    gl.uniform1f(this.neckU.uAttachmentHeight, this.attachments.height);
    gl.uniform1f(this.neckU.uDrapeScale, fit.drapeScale);
    gl.uniform3f(this.neckU.uLightDir, lx, ly, lz);
    gl.uniform1f(this.neckU.uLightIntensity, light.intensity);
    gl.uniform3f(
      this.neckU.uAmbientColor,
      light.ambientColor[0],
      light.ambientColor[1],
      light.ambientColor[2]
    );
    gl.uniform1f(this.neckU.uShineBoost, fit.shineBoost);
    gl.uniform1f(this.neckU.uShadowStrength, fit.shadowStrength);
    gl.uniform1f(this.neckU.uBackFade, fit.backFade);
    gl.uniform1f(
      this.neckU.uShowNormalPreview,
      fit.showNormalPreview ? 1 : 0
    );
    gl.uniform1f(
      this.neckU.uCompareSplit,
      fit.compareSplit === null ? -1 : fit.compareSplit
    );

    // Pass 1: Cast contact shadow on skin (offset opposite the key light)
    if (fit.shadowStrength > 0.02 && !fit.showNormalPreview) {
      gl.uniform1f(this.neckU.uShadowMode, 1);
      gl.uniform2f(
        this.neckU.uShadowOffset,
        -lx * 0.011,
        Math.max(0.004, ly * 0.014)
      );
      gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_SHORT, 0);
    }

    // Pass 2: 2.5D PBR Relit Jewelry
    gl.uniform1f(this.neckU.uShadowMode, 0);
    gl.uniform2f(this.neckU.uShadowOffset, 0, 0);
    gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_SHORT, 0);

    gl.bindVertexArray(null);
  }

  private renderCanvas2DFallback(
    source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | null,
    mirrorSource: boolean,
    pose: NeckPose,
    fit: FitSettings,
    scaleX: number,
    scaleY: number,
    hasMaterial: boolean
  ): void {
    const ctx = this.ctx2d;
    if (!ctx) return;
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    ctx.clearRect(0, 0, cw, ch);

    if (source) {
      ctx.save();
      if (mirrorSource) {
        ctx.translate(cw, 0);
        ctx.scale(-1, 1);
      }
      const dw = cw / scaleX;
      const dh = ch / scaleY;
      ctx.drawImage(source, (cw - dw) * 0.5, (ch - dh) * 0.5, dw, dh);
      ctx.restore();
    }

    if (hasMaterial && this.fallbackAlbedoCanvas) {
      const distFactor = Math.max(0.55, Math.min(1.9, 55 / Math.max(20, pose.distanceCm || 55)));
      const fittedWidth = necklaceWidthForNeck(pose.width, this.attachments, fit.neckDepth, this.matAspect, distFactor, pose.yaw) * fit.scale;
      const anchorOffset = necklaceAnchorOffset(pose.width, fittedWidth, this.attachments, fit.neckDepth, this.matAspect, cw / ch, distFactor, pose.yaw, pose.pitch, pose.roll);
      if (this.fallbackMaterial) {
        const normalizedOffset = (fit.offsetX * Math.cos(pose.roll) + fit.offsetY / (cw / ch) * Math.sin(pose.roll)) / Math.max(0.001, fittedWidth);
        const center = 0.5 - normalizedOffset;
        const halfWidth = pose.width * Math.cos(pose.yaw) / (2 * 1.48 * Math.max(0.001, fittedWidth));
        const maskKey = `${center.toFixed(3)}:${halfWidth.toFixed(3)}`;
        if (maskKey !== this.fallbackMaskKey) {
          const mat = this.fallbackMaterial;
          const masked = applyBackChainMask(mat.albedoData, mat.backChainMask, mat.width, mat.height, center, halfWidth);
          this.fallbackAlbedoCanvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(masked), mat.width, mat.height), 0, 0);
          this.fallbackMaskKey = maskKey;
        }
      }
      const w = cw * fittedWidth;
      const h = w / Math.max(0.3, this.matAspect);
      const ax = (pose.x + fit.offsetX + anchorOffset.x) * cw;
      const ay = (pose.y + fit.offsetY + anchorOffset.y) * ch;
      ctx.save();
      ctx.translate(ax, ay);
      ctx.rotate(pose.roll);
      if (fit.backFade > 0) {
        const fadeEdge = Math.max(0, fit.backFade - 0.175);
        ctx.beginPath();
        ctx.moveTo(-w * 0.5, h * (fadeEdge - 0.38));
        ctx.lineTo(0, h * (fit.backFade - 0.38));
        ctx.lineTo(w * 0.5, h * (fadeEdge - 0.38));
        ctx.lineTo(w, h * 2);
        ctx.lineTo(-w, h * 2);
        ctx.closePath();
        ctx.clip();
      }
      ctx.shadowColor = `rgba(36, 20, 14, ${0.35 * fit.shadowStrength})`;
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 5;
      const strips = 48;
      for (let strip = 0; strip < strips; strip++) {
        const start = strip / strips;
        const end = (strip + 1) / strips;
        const middle = (start + end) * 0.5;
        const drop = Math.max(0, middle - this.attachments.height);
        const progress = Math.max(0, Math.min(1, drop / 0.12));
        const smooth = progress * progress * (3 - 2 * progress);
        const stretch = 1 + (fit.drapeScale - 1) * smooth;
        const top = start - 0.38 + Math.max(0, start - this.attachments.height) * (fit.drapeScale - 1);
        const bottom = end - 0.38 + Math.max(0, end - this.attachments.height) * (fit.drapeScale - 1);
        ctx.drawImage(this.fallbackAlbedoCanvas, 0, start * this.fallbackAlbedoCanvas.height, this.fallbackAlbedoCanvas.width, (end - start) * this.fallbackAlbedoCanvas.height, -w * stretch * 0.5, top * h, w * stretch, (bottom - top) * h + 0.5);
      }
      ctx.restore();
    }
  }

  dispose(): void {
    if (this.gl) {
      const gl = this.gl;
      if (this.bgTex) gl.deleteTexture(this.bgTex);
      if (this.albedoTex) gl.deleteTexture(this.albedoTex);
      if (this.materialTex) gl.deleteTexture(this.materialTex);
      if (this.backChainTex) gl.deleteTexture(this.backChainTex);
      if (this.bgProg) gl.deleteProgram(this.bgProg);
      if (this.neckProg) gl.deleteProgram(this.neckProg);
      if (this.bgVao) gl.deleteVertexArray(this.bgVao);
      if (this.neckVao) gl.deleteVertexArray(this.neckVao);
    }
  }
}
