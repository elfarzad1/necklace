import { Camera, Download, ImagePlus, Play, Square, User } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type PointerEvent } from 'react';
import { estimateLightFromPixels, smoothLightState } from '../engine/lightEstimator';
import { importPortrait, type PortraitSource } from '../engine/imageImport';
import { LiveNeckTracker } from '../engine/mediapipeTracker';
import { measureNeckContour, NeckThicknessCalibrator } from '../engine/neckCalibration';
import { mapSourcePoseToStage } from '../engine/neckMesh';
import {
  computeDemoMotionPose,
  detectNeckPoseFromPixels,
  NeckPoseSmoother,
} from '../engine/neckTracker';
import type {
  EngineMetrics,
  FitSettings,
  LightState,
  ModelPreset,
  NeckPose,
  ProcessedMaterial,
} from '../engine/types';
import { NecklaceTryOnEngine } from '../engine/webglRenderer';

interface TryOnStageProps {
  material: ProcessedMaterial | null;
  models: ModelPreset[];
  activeModelId: string;
  sourceMode: 'model' | 'camera' | 'video';
  light: LightState;
  fit: FitSettings;
  demoMotion: boolean;
  onSelectModel: (model: ModelPreset) => void;
  onSwitchSource: (mode: 'model' | 'camera' | 'video') => void;
  onToggleDemoMotion: () => void;
  onAutoLightUpdate: (next: LightState) => void;
  onNudgeOffset: (dx: number, dy: number) => void;
  onChangeCompareSplit: (split: number) => void;
  onMetricsUpdate: (metrics: EngineMetrics) => void;
  onCameraError: (message: string | null) => void;
  cameraError: string | null;
}

export function TryOnStage({
  material,
  models,
  activeModelId,
  sourceMode,
  light,
  fit,
  demoMotion,
  onSelectModel,
  onSwitchSource,
  onToggleDemoMotion,
  onAutoLightUpdate,
  onNudgeOffset,
  onChangeCompareSplit,
  onMetricsUpdate,
  onCameraError,
  cameraError,
}: TryOnStageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const engineRef = useRef<NecklaceTryOnEngine | null>(null);
  const trackerRef = useRef<LiveNeckTracker | null>(null);

  const portraitImgRef = useRef<PortraitSource | null>(null);
  const [portraitReadyTick, setPortraitReadyTick] = useState(0);
  const [canvasSizeTick, setCanvasSizeTick] = useState(0);
  const [customPortraitUrl, setCustomPortraitUrl] = useState<string | null>(null);
  const [customVideoUrl, setCustomVideoUrl] = useState<string | null>(null);
  const [isCustomPortrait, setIsCustomPortrait] = useState(false);

  const stateRef = useRef({
    sourceMode,
    light,
    fit,
    demoMotion,
    hasMaterial: false,
    basePose: models[0].initialPose,
  });

  stateRef.current.sourceMode = sourceMode;
  stateRef.current.light = light;
  stateRef.current.fit = fit;
  stateRef.current.demoMotion = demoMotion;
  stateRef.current.hasMaterial = material !== null;

  const callbacksRef = useRef({
    onAutoLightUpdate,
    onMetricsUpdate,
    onCameraError,
    onSwitchSource,
  });
  callbacksRef.current = {
    onAutoLightUpdate,
    onMetricsUpdate,
    onCameraError,
    onSwitchSource,
  };

  const smootherRef = useRef(new NeckPoseSmoother());
  const neckCalibrationRef = useRef(new NeckThicknessCalibrator());

  const samplerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const samplerCtxRef = useRef<CanvasRenderingContext2D | null>(null);

  const dragRef = useRef<{
    active: boolean;
    mode: 'necklace' | 'split';
    lastX: number;
    lastY: number;
  }>({ active: false, mode: 'necklace', lastX: 0, lastY: 0 });

  useEffect(() => {
    if (isCustomPortrait || sourceMode !== 'model') return;
    const found = models.find((m) => m.id === activeModelId);
    if (found) {
      stateRef.current.basePose = { ...found.initialPose };
      smootherRef.current.reset();
    }
  }, [activeModelId, models, isCustomPortrait, sourceMode]);

  // Mount WebGL2 Engine + Live MediaPipe Face/Body Tracker once
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const engine = new NecklaceTryOnEngine(canvas);
    engineRef.current = engine;

    const tracker = new LiveNeckTracker();
    trackerRef.current = tracker;
    // Preload FaceLandmarker immediately so live camera snaps without delay
    tracker.init().catch(() => {});

    const sampler = document.createElement('canvas');
    sampler.width = 192;
    sampler.height = 144;
    samplerCanvasRef.current = sampler;
    samplerCtxRef.current = sampler.getContext('2d', { willReadFrequently: true });

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(320, Math.round(rect.width * dpr));
      canvas.height = Math.max(320, Math.round(rect.height * dpr));
      setCanvasSizeTick((t) => t + 1);
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    callbacksRef.current.onMetricsUpdate({
      fps: 0,
      frameTimeMs: 0,
      backend: engine.getBackend(),
      distanceCm: stateRef.current.basePose.distanceCm,
      neckWidthCm: stateRef.current.basePose.neckWidthCm,
      trackingActive: false,
    });

    return () => {
      ro.disconnect();
      tracker.dispose();
      engine.dispose();
      trackerRef.current = null;
      engineRef.current = null;
    };
  }, []);

  // Upload material textures to GPU
  useEffect(() => {
    if (material && engineRef.current) {
      engineRef.current.uploadNecklaceMaterial(material);
      stateRef.current.hasMaterial = true;
    }
  }, [material]);

  // Load studio model or custom portrait image
  useEffect(() => {
    if (sourceMode !== 'model') return;
    const model = models.find((m) => m.id === activeModelId);
    const url = isCustomPortrait && customPortraitUrl ? customPortraitUrl : model?.imageUrl;
    if (!url) return;

    let cancelled = false;
    importPortrait(url)
      .then((portrait) => {
        if (cancelled) return;
        portraitImgRef.current = portrait;

        const sCtx = samplerCtxRef.current;
        const sCanvas = samplerCanvasRef.current;
        if (sCtx && sCanvas) {
          sCanvas.height = Math.max(48, Math.round((sCanvas.width * portrait.height) / portrait.width));
          sCtx.drawImage(portrait.source, 0, 0, sCanvas.width, sCanvas.height);
          const pixels = sCtx.getImageData(0, 0, sCanvas.width, sCanvas.height).data;

          if (isCustomPortrait) {
            // Instant coarse placement from the skin-contour tracker...
            stateRef.current.basePose = detectNeckPoseFromPixels(
              pixels,
              sCanvas.width,
              sCanvas.height,
              stateRef.current.basePose
            );
            smootherRef.current.reset();
          }

          if (stateRef.current.light.autoFromCamera) {
            const est = estimateLightFromPixels(pixels, sCanvas.width, sCanvas.height);
            callbacksRef.current.onAutoLightUpdate({
              ...stateRef.current.light,
              ...est,
            });
          }
        }

        setPortraitReadyTick((t) => t + 1);

        if (isCustomPortrait) {
          // ...then upgrade to MediaPipe face + shoulder landmarks once the models are ready.
          const tracker = trackerRef.current;
          tracker
            ?.init()
            .then((ready) => {
              if (!ready || cancelled) return;
              const res = tracker.detectStill(portrait.source);
              if (!res || cancelled) return;
              stateRef.current.basePose = res.pose;
              smootherRef.current.reset();
              setPortraitReadyTick((t) => t + 1);
            })
            .catch(() => {});
        }
      })
      .catch(() => {
        if (!cancelled) callbacksRef.current.onCameraError('بارگذاری تصویر ناموفق بود؛ فایل دیگری را امتحان کنید.');
      });

    return () => {
      cancelled = true;
    };
  }, [activeModelId, models, sourceMode, isCustomPortrait, customPortraitUrl]);

  // Manage live webcam OR uploaded video playback + MediaPipe tracker init
  useEffect(() => {
    const video = videoRef.current;
    trackerRef.current?.resetTrackingCache();
    neckCalibrationRef.current.reset();
    if (sourceMode !== 'camera' && sourceMode !== 'video') {
      if (video?.srcObject) {
        const stream = video.srcObject as MediaStream;
        stream.getTracks().forEach((tr) => tr.stop());
        video.srcObject = null;
      }
      if (video && video.src) {
        video.pause();
        video.removeAttribute('src');
      }
      return;
    }

    // Warm up MediaPipe Face + Body Pose models in background
    trackerRef.current?.init().catch(() => {});

    if (sourceMode === 'video' && customVideoUrl && video) {
      video.srcObject = null;
      video.src = customVideoUrl;
      video.loop = true;
      video.muted = true;
      video.play().catch(() => {});
      smootherRef.current.reset();
      return;
    }

    let cancelled = false;
    callbacksRef.current.onCameraError(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      callbacksRef.current.onCameraError('مرورگر از دسترسی به دوربین پشتیبانی نمی‌کند؛ حالت استودیو فعال شد.');
      callbacksRef.current.onSwitchSource('model');
      return;
    }

    navigator.mediaDevices
      .getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((tr) => tr.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.src = '';
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
          smootherRef.current.reset();
        }
      })
      .catch(() => {
        if (!cancelled) {
          callbacksRef.current.onCameraError(
            'دوربین متصل یافت نشد یا دسترسی رد شد — می‌توانید از مدل استودیو یا آپلود ویدیو استفاده کنید.'
          );
          callbacksRef.current.onSwitchSource('model');
        }
      });

    return () => {
      cancelled = true;
      if (videoRef.current?.srcObject) {
        const stream = videoRef.current.srcObject as MediaStream;
        stream.getTracks().forEach((tr) => tr.stop());
        videoRef.current.srcObject = null;
      }
    };
  }, [sourceMode, customVideoUrl]);

  // 60 FPS Render & Live Body/Neck Tracking Loop
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;

    const renderSingleFrame = (pose: NeckPose, lightNow: LightState) => {
      const { fit: fitNow, hasMaterial, sourceMode: modeNow } = stateRef.current;
      const canvas = canvasRef.current;
      if (!canvas) return;

      if (
        (modeNow === 'camera' || modeNow === 'video') &&
        videoRef.current &&
        videoRef.current.readyState >= 2
      ) {
        const mirror = modeNow === 'camera';
        const stagePose = mapSourcePoseToStage(
          pose,
          videoRef.current.videoWidth,
          videoRef.current.videoHeight,
          canvas.width,
          canvas.height
        );
        engine.render(
          videoRef.current,
          videoRef.current.videoWidth,
          videoRef.current.videoHeight,
          mirror,
          stagePose,
          lightNow,
          fitNow,
          hasMaterial
        );
      } else if (portraitImgRef.current && portraitImgRef.current.width > 0) {
        const stagePose = mapSourcePoseToStage(
          pose,
          portraitImgRef.current.width,
          portraitImgRef.current.height,
          canvas.width,
          canvas.height
        );
        engine.render(
          portraitImgRef.current.source,
          portraitImgRef.current.width,
          portraitImgRef.current.height,
          false,
          stagePose,
          lightNow,
          fitNow,
          hasMaterial,
          true
        );
      }
    };

    const needsLoop = sourceMode === 'camera' || sourceMode === 'video' || demoMotion;
    if (!needsLoop) {
      const t0 = performance.now();
      renderSingleFrame(stateRef.current.basePose, stateRef.current.light);
      const dtMs = Math.max(0.1, performance.now() - t0);
      callbacksRef.current.onMetricsUpdate({
        fps: 0,
        frameTimeMs: Number(dtMs.toFixed(1)),
        backend: engine.getBackend(),
        distanceCm: stateRef.current.basePose.distanceCm,
        neckWidthCm: stateRef.current.basePose.neckWidthCm,
        trackingActive: false,
      });
      return;
    }

    let rafId = 0;
    let lastTime = performance.now();
    let frameCount = 0;
    let accumTime = 0;
    let accumRenderMs = 0;
    let liveLight = stateRef.current.light;
    let lastReportedLightTime = 0;
    let lastVideoTime = -1;
    let sampleTick = 0;
    let lastTrackingTime = -Infinity;

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;
      const tStart = performance.now();

      let targetPose = stateRef.current.basePose;
      const activeVideoMode =
        stateRef.current.sourceMode === 'camera' || stateRef.current.sourceMode === 'video';

      if (activeVideoMode) {
        const video = videoRef.current;
        const sCtx = samplerCtxRef.current;
        const sCanvas = samplerCanvasRef.current;
        const mirror = stateRef.current.sourceMode === 'camera';

        if (video && video.readyState >= 2) {
          const isNewVideoFrame = video.currentTime !== lastVideoTime;
          if (isNewVideoFrame) {
            lastVideoTime = video.currentTime;
            sampleTick++;

            const mpReady = trackerRef.current?.getStatus() === 'ready';
            let trackedPose: NeckPose | null = null;

            if (mpReady) {
              const res = trackerRef.current!.detectVideoFrame(
                video,
                now,
                mirror,
                neckCalibrationRef.current.getRatio()
              );
              if (res) {
                trackedPose = res.pose;
              }
            }

            // Periodic 6Hz tiny 96x72 readback for ambient light + personal neck-thickness calibration
            // (or fallback contour tracking if MediaPipe is still loading/offline)
            const needPixelRead = (!mpReady && sampleTick % 2 === 0) || sampleTick % 10 === 0;
            if (needPixelRead && sCtx && sCanvas) {
              const sampleHeight = Math.max(48, Math.round(sCanvas.width * video.videoHeight / video.videoWidth));
              if (sCanvas.height !== sampleHeight) sCanvas.height = sampleHeight;
              sCtx.save();
              if (mirror) {
                sCtx.translate(sCanvas.width, 0);
                sCtx.scale(-1, 1);
              }
              sCtx.drawImage(video, 0, 0, sCanvas.width, sCanvas.height);
              sCtx.restore();

              const pixels = sCtx.getImageData(0, 0, sCanvas.width, sCanvas.height).data;

              if (trackedPose) {
                neckCalibrationRef.current.update(
                  measureNeckContour(pixels, sCanvas.width, sCanvas.height, trackedPose),
                  trackedPose.width
                );
              } else if (!mpReady) {
                trackedPose = detectNeckPoseFromPixels(
                  pixels,
                  sCanvas.width,
                  sCanvas.height,
                  stateRef.current.basePose
                );
              }

              if (stateRef.current.light.autoFromCamera) {
                const refPose = trackedPose ?? stateRef.current.basePose;
                const est = estimateLightFromPixels(pixels, sCanvas.width, sCanvas.height, {
                  cx: refPose.x,
                  cy: Math.max(0.22, refPose.y - 0.14),
                  radius: 0.3,
                });
                liveLight = smoothLightState(liveLight, est, 0.18);
                if (now - lastReportedLightTime > 260) {
                  lastReportedLightTime = now;
                  callbacksRef.current.onAutoLightUpdate(liveLight);
                }
              }
            }

            if (trackedPose) {
              stateRef.current.basePose = trackedPose;
              lastTrackingTime = now;
            }
          }

          if (!stateRef.current.light.autoFromCamera) {
            liveLight = stateRef.current.light;
          }
          targetPose = smootherRef.current.smooth(stateRef.current.basePose, dt);
        }
      } else if (stateRef.current.demoMotion) {
        targetPose = computeDemoMotionPose(stateRef.current.basePose, now / 1000);
        liveLight = stateRef.current.light;
      }

      const animatedPose = targetPose;

      renderSingleFrame(
        animatedPose,
        stateRef.current.light.autoFromCamera ? liveLight : stateRef.current.light
      );

      const frameMs = performance.now() - tStart;
      frameCount++;
      accumTime += dt;
      accumRenderMs += frameMs;

      if (accumTime >= 0.4) {
        const fps = Math.min(60, Math.round(frameCount / accumTime));
        const avgMs = accumRenderMs / frameCount;
        callbacksRef.current.onMetricsUpdate({
          fps,
          frameTimeMs: Number(avgMs.toFixed(1)),
          backend: engine.getBackend(),
          distanceCm: animatedPose.distanceCm,
          neckWidthCm: animatedPose.neckWidthCm,
          trackingActive: activeVideoMode ? now - lastTrackingTime < 500 : stateRef.current.demoMotion,
          trackingSource: activeVideoMode && now - lastTrackingTime < 500 ? animatedPose.source : undefined,
        });
        frameCount = 0;
        accumTime = 0;
        accumRenderMs = 0;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [sourceMode, demoMotion, sourceMode === 'model' && !demoMotion ? light : null,
    sourceMode === 'model' && !demoMotion ? fit : null,
    sourceMode === 'model' && !demoMotion ? material : null,
    sourceMode === 'model' && !demoMotion ? portraitReadyTick : 0,
    sourceMode === 'model' && !demoMotion ? canvasSizeTick : 0]);

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width;

    if (fit.compareSplit !== null && Math.abs(relX - fit.compareSplit) < 0.06) {
      dragRef.current = { active: true, mode: 'split', lastX: e.clientX, lastY: e.clientY };
    } else {
      dragRef.current = { active: true, mode: 'necklace', lastX: e.clientX, lastY: e.clientY };
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();

    if (dragRef.current.mode === 'split') {
      const nextSplit = Math.max(0.08, Math.min(0.92, (e.clientX - rect.left) / rect.width));
      onChangeCompareSplit(nextSplit);
    } else {
      const dx = (e.clientX - dragRef.current.lastX) / rect.width;
      const dy = (e.clientY - dragRef.current.lastY) / rect.height;
      dragRef.current.lastX = e.clientX;
      dragRef.current.lastY = e.clientY;
      onNudgeOffset(dx, dy);
    }
  };

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    dragRef.current.active = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleMediaUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    if (file.type.startsWith('video/')) {
      setCustomVideoUrl(url);
      setIsCustomPortrait(false);
      onSwitchSource('video');
    } else {
      setCustomPortraitUrl(url);
      setIsCustomPortrait(true);
      onSwitchSource('model');
    }
    e.target.value = '';
  };

  const handleDownloadSnapshot = () => {
    const canvas = canvasRef.current;
    const engine = engineRef.current;
    if (!canvas || !engine) return;

    if (
      (sourceMode === 'camera' || sourceMode === 'video') &&
      videoRef.current &&
      videoRef.current.readyState >= 2
    ) {
      const stagePose = mapSourcePoseToStage(
        stateRef.current.basePose,
        videoRef.current.videoWidth,
        videoRef.current.videoHeight,
        canvas.width,
        canvas.height
      );
      engine.render(
        videoRef.current,
        videoRef.current.videoWidth,
        videoRef.current.videoHeight,
        sourceMode === 'camera',
        stagePose,
        light,
        fit,
        stateRef.current.hasMaterial
      );
    } else if (portraitImgRef.current) {
      const stagePose = mapSourcePoseToStage(
        stateRef.current.basePose,
        portraitImgRef.current.width,
        portraitImgRef.current.height,
        canvas.width,
        canvas.height
      );
      engine.render(
        portraitImgRef.current.source,
        portraitImgRef.current.width,
        portraitImgRef.current.height,
        false,
        stagePose,
        light,
        fit,
        stateRef.current.hasMaterial,
        true
      );
    }

    const link = document.createElement('a');
    link.download = `zarin-tryon-${Date.now()}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  const isWideLiveStage = sourceMode === 'camera' || sourceMode === 'video';

  return (
    <div className="space-y-3">
      {/* Main 2.5D Try-On Viewport */}
      <div className="bg-[#EFECE6] border border-[#E6E2DA] rounded-2xl p-4 sm:p-5 flex items-center justify-center">
        <div
          ref={containerRef}
          data-testid="tryon-stage"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className={`relative w-full rounded-xl overflow-hidden bg-[#141416] shadow-sm select-none touch-none cursor-grab active:cursor-grabbing ${
            isWideLiveStage ? 'max-w-[560px] aspect-[4/3]' : 'max-w-[420px] aspect-[3/4]'
          }`}
        >
          <video ref={videoRef} playsInline muted className="hidden" />
          <canvas
            ref={canvasRef}
            data-testid="tryon-canvas"
            className="block w-full h-full"
          />

          {/* Before / After Comparison Split Line */}
          {fit.compareSplit !== null && (
            <div
              className="pointer-events-none absolute inset-y-0 w-px bg-white/90 shadow-sm"
              style={{ left: `${fit.compareSplit * 100}%` }}
            >
              <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-[#18181B] border-2 border-white flex items-center justify-center text-[10px] text-white font-mono">
                ↔
              </div>
              <div className="absolute top-3 right-2 px-2 py-0.5 rounded bg-[#18181B] text-white text-[11px] whitespace-nowrap">
                دوبعدی خام
              </div>
              <div className="absolute top-3 left-2 px-2 py-0.5 rounded bg-[#8C6D3F] text-white text-[11px] whitespace-nowrap">
                موتور ۲.۵ بعدی
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Non-blocking camera availability notice when fallback to Studio Model occurred */}
      {cameraError && (
        <div className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-lg bg-[#F1EFEA] border border-[#DFDBD2] text-xs text-[#44403C]">
          <span>{cameraError}</span>
          <button
            type="button"
            onClick={() => onSwitchSource('camera')}
            className="inline-flex items-center gap-1.5 font-medium text-[#18181B] hover:text-[#8C6D3F] whitespace-nowrap shrink-0"
          >
            <Camera className="w-3.5 h-3.5" aria-hidden="true" />
            <span>تلاش مجدد دوربین</span>
          </button>
        </div>
      )}

      {/* Stage Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="flex flex-wrap items-center gap-2">
          {models.map((m) => {
            const active = sourceMode === 'model' && !isCustomPortrait && m.id === activeModelId;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setIsCustomPortrait(false);
                  onSwitchSource('model');
                  onSelectModel(m);
                }}
                aria-pressed={active}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#18181B] text-[#F9F8F6] border-[#18181B]'
                    : 'bg-white text-[#3F3F46] border-[#DFDBD2] hover:bg-[#F1EFEA]'
                }`}
              >
                <User className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{m.name.replace('مدل استودیو · ', '')}</span>
              </button>
            );
          })}

          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#DFDBD2] bg-white text-[#3F3F46] hover:bg-[#F1EFEA] cursor-pointer transition-colors whitespace-nowrap shrink-0">
            <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>عکس یا ویدیو دلخواه</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,video/mp4,video/webm"
              onChange={handleMediaUpload}
              className="sr-only"
              aria-label="آپلود عکس پرتره یا ویدیو برای پرو زنده"
            />
          </label>
        </div>

        <div className="flex items-center gap-2">
          {sourceMode === 'model' && (
            <button
              type="button"
              onClick={onToggleDemoMotion}
              aria-pressed={demoMotion}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                demoMotion
                  ? 'bg-[#8C6D3F] text-white border-[#8C6D3F]'
                  : 'bg-white text-[#3F3F46] border-[#DFDBD2] hover:bg-[#F1EFEA]'
              }`}
            >
              {demoMotion ? (
                <Square className="w-3 h-3" aria-hidden="true" />
              ) : (
                <Play className="w-3 h-3" aria-hidden="true" />
              )}
              <span>{demoMotion ? 'توقف حرکت بدن' : 'تست چرخش بدن'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleDownloadSnapshot}
            aria-label="ذخیره تصویر خروجی"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#DFDBD2] bg-white text-[#3F3F46] hover:bg-[#F1EFEA] transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>خروجی عکس</span>
          </button>
        </div>
      </div>

      <p className="text-[11px] text-[#6B655E]">
        جای‌گذاری بر اساس چهره تخمین زده می‌شود؛ اندازه و فاصله تقریبی‌اند و برای تعیین سایز واقعی مناسب نیستند.
      </p>
    </div>
  );
}
