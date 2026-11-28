import { Camera, VideoOff } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { EngineControls } from './components/EngineControls';
import { NecklaceSelector } from './components/NecklaceSelector';
import { TryOnStage } from './components/TryOnStage';
import { MODEL_PRESETS, NECKLACE_PRESETS } from './data/presets';
import { loadNecklaceMaterial } from './engine/materialProcessor';
import type {
  EngineMetrics,
  FitSettings,
  LightState,
  ModelPreset,
  NecklacePreset,
  ProcessedMaterial,
} from './engine/types';

const DEFAULT_LIGHT: LightState = {
  azimuthDeg: -32,
  elevationDeg: 46,
  intensity: 1.05,
  ambientColor: [1.0, 0.97, 0.93],
  autoFromCamera: true,
};

const DEFAULT_FIT: FitSettings = {
  scale: NECKLACE_PRESETS[0].defaultScale,
  offsetY: NECKLACE_PRESETS[0].defaultOffsetY,
  offsetX: 0.0,
  neckDepth: 0.85,
  drapeScale: 1.4,
  backFade: 0,
  shineBoost: 1.15,
  shadowStrength: 0.7,
  showNormalPreview: false,
  compareSplit: null,
};

export default function App() {
  const [presets, setPresets] = useState<NecklacePreset[]>(NECKLACE_PRESETS);
  const [activeNecklaceId, setActiveNecklaceId] = useState<string>(NECKLACE_PRESETS[0].id);
  const [activeModelId, setActiveModelId] = useState<string>(MODEL_PRESETS[0].id);
  const [sourceMode, setSourceMode] = useState<'model' | 'camera' | 'video'>('model');
  const [demoMotion, setDemoMotion] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [material, setMaterial] = useState<ProcessedMaterial | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(true);
  const [materialError, setMaterialError] = useState<string | null>(null);

  const [light, setLight] = useState<LightState>(DEFAULT_LIGHT);
  const [fit, setFit] = useState<FitSettings>(DEFAULT_FIT);
  const [metrics, setMetrics] = useState<EngineMetrics>({
    fps: 0,
    frameTimeMs: 0,
    backend: 'webgl2',
    distanceCm: MODEL_PRESETS[0].initialPose.distanceCm,
    neckWidthCm: MODEL_PRESETS[0].initialPose.neckWidthCm,
    trackingActive: false,
  });

  const activePreset = presets.find((p) => p.id === activeNecklaceId) ?? presets[0];

  // Auto-start live camera try-on on real devices that have a webcam
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1' || params.get('demo') === '1') return;

    if (!navigator.mediaDevices?.enumerateDevices) return;
    navigator.mediaDevices
      .enumerateDevices()
      .then((devices) => {
        const hasCamera = devices.some((d) => d.kind === 'videoinput');
        if (hasCamera) {
          setSourceMode('camera');
        }
      })
      .catch(() => {});
  }, []);

  // Process active 2D necklace photo into Cutout + Sobel Normal/Relief/Spec Material
  useEffect(() => {
    let cancelled = false;
    setIsProcessing(true);
    setMaterialError(null);
    setMaterial(null);

    loadNecklaceMaterial(activePreset.imageUrl)
      .then((mat) => {
        if (!cancelled) {
          setMaterial(mat);
          setIsProcessing(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMaterialError('بارگذاری یا پردازش تصویر گردنبند انجام نشد.');
          setIsProcessing(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activePreset.imageUrl]);

  const handleSelectNecklace = useCallback((preset: NecklacePreset) => {
    setActiveNecklaceId(preset.id);
    setFit((prev) => ({
      ...prev,
      scale: preset.defaultScale,
      offsetY: preset.defaultOffsetY,
      offsetX: 0,
    }));
  }, []);

  const handleUploadNecklaceFile = useCallback((file: File) => {
    const objectUrl = URL.createObjectURL(file);
    const cleanName = file.name.replace(/\.[^/.]+$/, '').slice(0, 26) || 'گردنبند سفارشی';
    const customPreset: NecklacePreset = {
      id: `custom-${Date.now()}`,
      name: cleanName,
      subtitle: 'تصویر دوبعدی آپلود شده توسط کاربر',
      metal: 'عکس سفارشی',
      imageUrl: objectUrl,
      defaultScale: 1.0,
      defaultOffsetY: 0,
    };

    setPresets((prev) => [customPreset, ...prev.slice(0, 5)]);
    setActiveNecklaceId(customPreset.id);
    setFit((prev) => ({ ...prev, scale: 1.0, offsetX: 0, offsetY: 0 }));
  }, []);

  const handleToggleCamera = useCallback(() => {
    setCameraError(null);
    setSourceMode((prev) => (prev === 'camera' ? 'model' : 'camera'));
  }, []);

  const handleSelectModel = useCallback((model: ModelPreset) => {
    setActiveModelId(model.id);
    setFit((prev) => ({ ...prev, offsetX: 0 }));
  }, []);

  const handleNudgeOffset = useCallback((dx: number, dy: number) => {
    setFit((prev) => ({
      ...prev,
      offsetX: Math.max(-0.2, Math.min(0.2, prev.offsetX + dx)),
      offsetY: Math.max(-0.2, Math.min(0.2, prev.offsetY + dy)),
    }));
  }, []);

  const handleResetFit = useCallback(() => {
    setFit({
      ...DEFAULT_FIT,
      scale: activePreset.defaultScale,
      offsetY: activePreset.defaultOffsetY,
    });
  }, [activePreset]);

  return (
    <div className="min-h-screen flex flex-col bg-[#F9F8F6] text-[#18181B]">
      {/* Strict 3-Zone Top Navigation Bar */}
      <header className="border-b border-[#E6E2DA] bg-[#F9F8F6]">
        <div className="max-w-[1280px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#studio"
            className="text-xl font-bold tracking-tight text-[#18181B] whitespace-nowrap shrink-0"
          >
            زرین‌نما
          </a>

          <nav
            aria-label="ناوبری اصلی"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-[#57534E]"
          >
            <a
              href="#studio"
              className="hover:text-[#18181B] transition-colors whitespace-nowrap shrink-0"
            >
              استودیو پرو
            </a>
            <a
              href="#collection"
              className="hover:text-[#18181B] transition-colors whitespace-nowrap shrink-0"
            >
              مجموعه گردنبند
            </a>
            <a
              href="#lighting"
              className="hover:text-[#18181B] transition-colors whitespace-nowrap shrink-0"
            >
              تنظیم نور و عمق
            </a>
            <a
              href="#engine"
              className="hover:text-[#18181B] transition-colors whitespace-nowrap shrink-0"
            >
              معماری موتور
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <a href="?lab=1" className="ml-3 text-xs font-medium underline whitespace-nowrap">آزمایشگاه رهگیری</a>
            <button
              type="button"
              onClick={handleToggleCamera}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-[#18181B] text-[#F9F8F6] hover:bg-[#2E2E33] transition-colors whitespace-nowrap shrink-0"
            >
              {sourceMode === 'camera' ? (
                <>
                  <VideoOff className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>توقف دوربین</span>
                </>
              ) : (
                <>
                  <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>شروع دوربین زنده</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main Studio Workspace */}
      <main id="studio" className="flex-1 max-w-[1280px] w-full mx-auto px-6 py-5 space-y-12">
        <div className="space-y-5">
          {/* Studio Heading & Unboxed Engine + Geometry Metrics */}
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-4 border-b border-[#E6E2DA]">
            <div className="space-y-1.5 max-w-2xl">
              <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-[#18181B] [text-wrap:balance]">
                پرو زنده گردنبند با ردیابی بدن و نورپردازی ۲.۵ بعدی
              </h1>
              <p className="text-sm text-[#57534E]">
                پیش‌نمایش گردنبند از عکس دوبعدی با رهگیری چهره و نورپردازی تقریبی در مرورگر.
              </p>
            </div>

            <div
              className="flex flex-wrap items-center gap-2.5 text-xs text-[#57534E] font-mono tabular-nums whitespace-nowrap shrink-0"
              dir="ltr"
              data-testid="engine-metrics"
            >
              <span className="font-medium text-[#18181B]">{metrics.fps || '—'} FPS</span>
              <span aria-hidden="true">·</span>
              <span>{metrics.frameTimeMs} ms</span>
              <span aria-hidden="true">·</span>
              <span>Neck ≈ {metrics.neckWidthCm} cm</span>
              <span aria-hidden="true">·</span>
              <span>Dist ≈ {metrics.distanceCm} cm</span>
              <span aria-hidden="true">·</span>
              <span>{metrics.backend === 'webgl2' ? 'WebGL2' : 'Canvas2D'}</span>
              {(sourceMode === 'camera' || sourceMode === 'video') && (
                <span>{metrics.trackingSource === 'mediapipe-shoulders' ? 'Shoulders' : metrics.trackingSource ? 'Fallback' : 'Waiting'}</span>
              )}
            </div>
          </div>

          {materialError && (
            <div
              role="alert"
              className="p-3.5 rounded-xl border border-[#D4A3A3] bg-[#FDF2F2] text-xs text-[#7F1D1D]"
            >
              {materialError}
            </div>
          )}

          {/* Balanced Two-Column Studio Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-6">
              <TryOnStage
                material={material}
                models={MODEL_PRESETS}
                activeModelId={activeModelId}
                sourceMode={sourceMode}
                light={light}
                fit={fit}
                demoMotion={demoMotion}
                onSelectModel={handleSelectModel}
                onSwitchSource={(mode) => {
                  if (mode !== 'model') setCameraError(null);
                  setSourceMode(mode);
                }}
                onToggleDemoMotion={() => setDemoMotion((v) => !v)}
                onAutoLightUpdate={setLight}
                onNudgeOffset={handleNudgeOffset}
                onChangeCompareSplit={(split) =>
                  setFit((prev) => ({ ...prev, compareSplit: split }))
                }
                onMetricsUpdate={setMetrics}
                onCameraError={setCameraError}
                cameraError={cameraError}
              />
            </div>

            <aside className="lg:col-span-6 bg-white border border-[#E6E2DA] rounded-2xl p-6 space-y-6">
              <div className="pb-4 border-b border-[#E6E2DA] flex items-baseline justify-between gap-4">
                <div>
                  <div className="text-xs text-[#78623A] font-medium">قطعه انتخابی</div>
                  <div className="text-lg font-semibold text-[#18181B] mt-0.5">
                    {activePreset.name}
                  </div>
                </div>
                <span className="font-serif text-lg font-semibold text-[#8C6D3F] whitespace-nowrap shrink-0">
                  2.5D Shader
                </span>
              </div>

              <NecklaceSelector
                presets={presets}
                activeId={activeNecklaceId}
                isProcessing={isProcessing}
                onSelect={handleSelectNecklace}
                onUploadFile={handleUploadNecklaceFile}
              />

              <EngineControls
                light={light}
                fit={fit}
                onChangeLight={(next) => setLight((prev) => ({ ...prev, ...next }))}
                onChangeFit={(next) => setFit((prev) => ({ ...prev, ...next }))}
                onResetFit={handleResetFit}
              />
            </aside>
          </div>
        </div>

        {/* Clean 3-Step Architecture Explanation */}
        <section id="engine" aria-labelledby="engine-heading" className="pt-10 border-t border-[#E6E2DA] space-y-6">
          <div className="max-w-2xl space-y-1.5">
            <h2 id="engine-heading" className="text-xl font-bold text-[#18181B]">
              موتور پیش‌نمایش چگونه کار می‌کند؟
            </h2>
            <p className="text-sm text-[#57534E]">
              رهگیری چهره و رندر سبک دوبعدی عمق‌دار برای ساخت یک پیش‌نمایش تقریبی ترکیب می‌شوند.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="bg-white border border-[#E6E2DA] rounded-xl p-5 space-y-2">
              <div className="text-xs font-medium text-[#8C6D3F]">۰۱. تخمین عرض گردن و فاصله</div>
              <h3 className="text-base font-semibold text-[#18181B]">تنظیم خودکار مقیاس و عمق</h3>
              <p className="text-xs leading-relaxed text-[#57534E]">
                موقعیت و مقیاس تقریبی از هندسه چهره و تصویر تخمین زده می‌شوند؛ این اعداد اندازه‌گیری کالیبره‌شده نیستند.
              </p>
            </div>

            <div className="bg-white border border-[#E6E2DA] rounded-xl p-5 space-y-2">
              <div className="text-xs font-medium text-[#8C6D3F]">۰۲. چرخش تقریبی با سر</div>
              <h3 className="text-base font-semibold text-[#18181B]">انحنای استوانه‌ای دور گردن</h3>
              <p className="text-xs leading-relaxed text-[#57534E]">
                زاویه تخمینی سر به مش سبک اعمال می‌شود تا انحنای گردنبند و محو شدن بخش پشتی شبیه‌سازی شود.
              </p>
            </div>

            <div className="bg-white border border-[#E6E2DA] rounded-xl p-5 space-y-2">
              <div className="text-xs font-medium text-[#8C6D3F]">۰۳. نورپردازی زنده و سایه تماس</div>
              <h3 className="text-base font-semibold text-[#18181B]">شبیه‌سازی نور محیط</h3>
              <p className="text-xs leading-relaxed text-[#57534E]">
                از عکس دوبعدی گردنبند نقشه نرمال و برجستگی ساخته می‌شود تا شیدر وب‌جی‌ال بازتاب طلا، درخشش نگین و سایه نرم روی پوست را هم‌زمان بسازد.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#E6E2DA] py-6 px-6 text-xs text-[#6B655E]">
        <div className="max-w-[1280px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
          <span>موتور پرو مجازی جواهرات زرین‌نما</span>
          <span>پردازش سریع ۲.۵ بعدی روی مرورگر بدون نیاز به مدل سه‌بعدی</span>
        </div>
      </footer>
    </div>
  );
}
