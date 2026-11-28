import { useEffect, useRef, useState } from 'react';
import { MODEL_PRESETS, NECKLACE_PRESETS } from '../data/presets';
import { loadNecklaceMaterial } from '../engine/materialProcessor';
import { LiveNeckTracker } from '../engine/mediapipeTracker';
import { measureNeckContour, NeckThicknessCalibrator } from '../engine/neckCalibration';
import { NeckPoseSmoother } from '../engine/neckTracker';
import { drawSyntheticFrame } from '../engine/syntheticScene';
import { analyzeTrackingReport } from '../engine/trackingAnalysis';
import { calibratePose, DEFAULT_CALIBRATION, optimizeCalibration, type BenchmarkCalibration } from '../engine/benchmarkOptimizer';
import {
  BENCHMARK_FPS, BENCHMARK_HEIGHT, BENCHMARK_SCENARIOS, BENCHMARK_WIDTH,
  benchmarkTransform, realtimeBenchmarkFrame, summarizeBenchmark, transformReference, type BenchmarkSample,
} from '../engine/trackingBenchmark';
import type { FitSettings, LightState, NeckPose } from '../engine/types';
import { NecklaceTryOnEngine } from '../engine/webglRenderer';
import { TrackingAnalysisPanel } from './TrackingAnalysisPanel';

const LIGHT: LightState = { azimuthDeg: -32, elevationDeg: 46, intensity: 1.05, ambientColor: [1, 0.97, 0.93], autoFromCamera: false };
const FIT: FitSettings = { scale: 1, offsetX: 0, offsetY: 0, neckDepth: 0.85, drapeScale: 1.4, backFade: 0, shineBoost: 1.15, shadowStrength: 0.7, showNormalPreview: false, compareSplit: null };
const BASELINE_KEY = 'zarin-tracking-benchmark-v5-realtime';
type Summary = ReturnType<typeof summarizeBenchmark>;
type Analysis = ReturnType<typeof analyzeTrackingReport>;
type CycleResult = { cycle: number; calibration: BenchmarkCalibration; summary: Summary; optimization: ReturnType<typeof optimizeCalibration> };
type Snapshot = { scenario: string; frame: number; targetFrame: number; cycle: number; image: string };
type Report = { version: number; runId: string; status: 'running' | 'completed' | 'stopped'; createdAt: string; userAgent: string; backend: string; shoulderModel: string; randomSeed: number; reference: Pick<NeckPose, 'x' | 'y' | 'width' | 'roll'>; summary: Summary; scenarios: Record<string, Summary>; cycles: CycleResult[]; samples: (BenchmarkSample & { cycle: number })[]; snapshots: Snapshot[]; analysis: Analysis };

async function saveReport(report: Report): Promise<string> {
  const response = await fetch('/__tracking-report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ runId: report.runId, report }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const result = await response.json() as { path?: unknown };
  if (typeof result.path !== 'string' || !result.path.startsWith('reports/tracking/')) throw new Error('Invalid response');
  return result.path;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('تصویر مدل بارگذاری نشد.'));
    image.src = url;
  });
}

function nextFrame(): Promise<number> {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

const format = (value: number | null, unit: string) => value === null ? '—' : `${value.toFixed(1)} ${unit}`;

export function TrackingLab() {
  const displayRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const runningRef = useRef(false);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState('آماده برای اجرای آزمون');
  const [reference, setReference] = useState({ x: MODEL_PRESETS[0].initialPose.x, y: MODEL_PRESETS[0].initialPose.y, width: MODEL_PRESETS[0].initialPose.width, roll: 0 });
  const [randomSeed, setRandomSeed] = useState(() => crypto.getRandomValues(new Uint32Array(1))[0]);
  const [report, setReport] = useState<Report | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [analysisStatus, setAnalysisStatus] = useState('');
  const [previous, setPrevious] = useState<Summary | null>(null);
  const [saveStatus, setSaveStatus] = useState('');

  useEffect(() => () => { runningRef.current = false; }, []);

  async function run() {
    if (runningRef.current || !displayRef.current || !overlayRef.current) return;
    runningRef.current = true;
    setRunning(true);
    setReport(null);
    setAnalysis(null);
    setAnalysisStatus('');
    setPrevious(null);
    setSaveStatus('');
    setStatus('در حال بارگذاری مدل رهگیری و تصویر…');
    const tracker = new LiveNeckTracker();
    const engine = new NecklaceTryOnEngine(displayRef.current);
    let samples: BenchmarkSample[] = [];
    const allSamples: (BenchmarkSample & { cycle: number })[] = [];
    const cycles: CycleResult[] = [];
    const snapshots: Snapshot[] = [];
    try {
      const runId = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      const makeReport = (reportStatus: Report['status']): Report => {
        const result = {
        version: 3, runId, status: reportStatus, createdAt, userAgent: navigator.userAgent, backend: engine.getBackend(), shoulderModel: tracker.getShoulderStatus(), randomSeed, reference,
        summary: summarizeBenchmark(samples),
        scenarios: Object.fromEntries(BENCHMARK_SCENARIOS.map((scenario) => [scenario.id, summarizeBenchmark(samples.filter((sample) => sample.scenario === scenario.id))])),
        cycles: [...cycles], samples: [...allSamples], snapshots: [...snapshots],
        };
        return { ...result, analysis: analyzeTrackingReport(result) };
      };
      const persist = async (result: Report) => {
        setReport(result);
        setAnalysis(result.analysis);
        setAnalysisStatus('تحلیل اجرای جاری؛ در گزارش اصلی نیز ذخیره شده است.');
        try {
          const savedPath = await saveReport(result);
          setSaveStatus(`گزارش ذخیره شد: ${savedPath}`);
        } catch {
          setSaveStatus('ذخیره خودکار ناموفق بود. برنامه را از localhost با npm run dev یا npm run preview اجرا کنید؛ تا آن زمان گزارش را دانلود کنید.');
        }
      };
      const [image, material, ready] = await Promise.all([
        loadImage(MODEL_PRESETS[0].imageUrl), loadNecklaceMaterial(NECKLACE_PRESETS[0].imageUrl), tracker.init(),
      ]);
      if (!runningRef.current) return;
      if (!ready) throw new Error('مدل رهگیری بارگذاری نشد؛ اتصال به سرویس مدل MediaPipe را بررسی کنید.');
      setStatus('در حال بارگذاری رهگیر شانه…');
      await tracker.initShoulders();
      if (!runningRef.current) return;
      engine.uploadNecklaceMaterial(material);
      const source = document.createElement('canvas');
      source.width = BENCHMARK_WIDTH;
      source.height = BENCHMARK_HEIGHT;
      const context = source.getContext('2d');
      const overlay = overlayRef.current.getContext('2d');
      const sampler = document.createElement('canvas');
      sampler.width = 192;
      sampler.height = Math.round(sampler.width * BENCHMARK_HEIGHT / BENCHMARK_WIDTH);
      const samplerContext = sampler.getContext('2d', { willReadFrequently: true });
      if (!context || !overlay) throw new Error('ایجاد بوم آزمایش امکان‌پذیر نیست.');
      const smoother = new NeckPoseSmoother();
      const neckCalibration = new NeckThicknessCalibrator();
      let sampleTick = 0;
      const start = performance.now();
      let lastTime = start;
      let scheduledTime = start;
      let persistenceTimeMs = 0;
      let calibration = DEFAULT_CALIBRATION;
      let cancelled = false;
      for (let cycle = 1; cycle <= 3; cycle++) {
        samples = [];
        smoother.reset();
        neckCalibration.reset();
        sampleTick = 0;
      for (const scenario of BENCHMARK_SCENARIOS) {
        let scenarioStart: number | null = null;
        let previousFrame = -1;
        while (true) {
          let now = await nextFrame();
          while (now < scheduledTime) now = await nextFrame();
          if (!runningRef.current) { cancelled = true; break; }
          scheduledTime = Math.max(scheduledTime + 1000 / BENCHMARK_FPS, now);
          scenarioStart ??= now;
          const frame = realtimeBenchmarkFrame(now - scenarioStart, scenario.frames);
          if (frame === null) break;
          if (frame <= previousFrame) continue;
          const transform = benchmarkTransform(scenario.id, frame, randomSeed);
          const expected = transformReference(reference, transform);
          const preparationStart = performance.now();
          drawSyntheticFrame(context, image, image.width, image.height, source.width, source.height, transform);
          const sourcePreparationMs = performance.now() - preparationStart;
          const detectStart = performance.now();
          const result = tracker.detectFrame(source, now, false, neckCalibration.getRatio());
          const detectionMs = performance.now() - detectStart;
          let measuredNeckWidth: number | null = null;
          sampleTick++;
          const neckMeasurementAttempted = !!result && !!samplerContext && sampleTick % 10 === 0;
          if (result && samplerContext && neckMeasurementAttempted) {
            samplerContext.drawImage(source, 0, 0, sampler.width, sampler.height);
            const pixels = samplerContext.getImageData(0, 0, sampler.width, sampler.height).data;
            const measurement = measureNeckContour(pixels, sampler.width, sampler.height, result.pose);
            measuredNeckWidth = measurement?.width ?? null;
            neckCalibration.update(measurement, result.pose.width);
          }
          const pose = result ? smoother.smooth(calibratePose(result.pose, calibration), Math.max(0.001, (now - lastTime) / 1000)) : null;
          lastTime = now;
          const renderStart = performance.now();
          engine.render(source, source.width, source.height, false, pose ?? MODEL_PRESETS[0].initialPose, LIGHT, FIT, !!pose);
          const renderMs = performance.now() - renderStart;
          const snapshotTargets = scenario.id === 'shoulderYaw' ? [30, 70] : ['still', 'shoulders', 'random'].includes(scenario.id) ? [30] : [];
          for (const targetFrame of snapshotTargets.filter((target) => previousFrame < target && frame >= target)) {
            try {
              const image = displayRef.current?.toDataURL('image/jpeg', 0.75);
              if (image?.startsWith('data:image/jpeg;base64,')) {
                const previousIndex = snapshots.findIndex((snapshot) => snapshot.scenario === scenario.id && snapshot.targetFrame === targetFrame);
                const snapshot = { scenario: scenario.id, frame, targetFrame, cycle, image };
                if (previousIndex < 0) snapshots.push(snapshot);
                else snapshots[previousIndex] = snapshot;
              }
            } catch {}
          }
          overlay.clearRect(0, 0, source.width, source.height);
          overlay.fillStyle = '#2ecc71';
          overlay.beginPath();
          overlay.arc(expected.x * source.width, expected.y * source.height, 6, 0, Math.PI * 2);
          overlay.fill();
          if (pose) {
            overlay.fillStyle = '#ff4a4a';
            overlay.beginPath();
            overlay.arc(pose.x * source.width, pose.y * source.height, 5, 0, Math.PI * 2);
            overlay.fill();
          }
          const trackerTiming = tracker.getLastTimings();
          const sample = { scenario: scenario.id, frame, elapsedMs: now - start - persistenceTimeMs, detectionMs, renderMs, sourcePreparationMs, reference: expected, raw: result?.pose ?? null, filtered: pose, neckThicknessRatio: neckCalibration.getRatio(), measuredNeckWidth, neckMeasurementAttempted, commandedShoulderYaw: transform.shoulderYaw ?? 0, faceInferenceMs: trackerTiming.faceMs, shoulderInferenceMs: trackerTiming.shoulderMs, shoulderAgeMs: trackerTiming.shoulderAgeMs };
          samples.push(sample);
          allSamples.push({ ...sample, cycle });
          previousFrame = frame;
          if (samples.length % 10 === 0) setStatus(`دور ${cycle} از ۳ · ${scenario.label} · زمان ${Math.min(100, Math.round((frame + 1) / scenario.frames * 100))}٪`);
        }
        if (cancelled) break;
        if (scenario.id !== BENCHMARK_SCENARIOS[BENCHMARK_SCENARIOS.length - 1].id && samples.length) {
          const persistenceStart = performance.now();
          await persist(makeReport('running'));
          persistenceTimeMs += performance.now() - persistenceStart;
        }
      }
        if (cancelled) {
          break;
        }
        const optimization = optimizeCalibration(samples, calibration);
        cycles.push({ cycle, calibration: { ...calibration }, summary: summarizeBenchmark(samples), optimization });
        const persistenceStart = performance.now();
        await persist(makeReport('running'));
        persistenceTimeMs += performance.now() - persistenceStart;
        if (!runningRef.current) { cancelled = true; break; }
        calibration = optimization.calibration;
        if (optimization.reason === 'insufficient-detections' || (cycle > 1 && !optimization.accepted)) break;
      }
      if (!allSamples.length) return;
      const result = makeReport(cancelled ? 'stopped' : 'completed');
      try {
        const saved = localStorage.getItem(BASELINE_KEY);
        if (saved) {
          const baseline = JSON.parse(saved) as Pick<Report, 'reference' | 'summary' | 'userAgent' | 'backend' | 'randomSeed'>;
          if (JSON.stringify(baseline.reference) === JSON.stringify(reference) && baseline.userAgent === result.userAgent && baseline.backend === result.backend && baseline.randomSeed === randomSeed) setPrevious(baseline.summary);
        }
        if (!cancelled) localStorage.setItem(BASELINE_KEY, JSON.stringify({ reference, summary: result.summary, userAgent: result.userAgent, backend: result.backend, randomSeed }));
      } catch {}
      await persist(result);
      setStatus(cancelled ? 'آزمون متوقف شد؛ داده‌های ثبت‌شده نگه داشته شدند.' : cycles[cycles.length - 1]?.optimization.reason === 'insufficient-detections' ? 'رهگیری کافی نبود؛ هیچ اصلاحی اعمال نشد.' : 'آزمون کامل شد.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'اجرای آزمون ناموفق بود.');
    } finally {
      tracker.dispose();
      engine.dispose();
      runningRef.current = false;
      setRunning(false);
    }
  }

  function download() {
    if (!report) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'tracking-benchmark.json';
    link.click();
    URL.revokeObjectURL(url);
  }

  async function importReport(file: File | undefined) {
    if (!file) return;
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error('حجم فایل بیشتر از ۱۰ مگابایت است.');
      const result = analyzeTrackingReport(JSON.parse(await file.text()));
      setAnalysis(result);
      setAnalysisStatus(`تحلیل مجدد ${file.name}؛ فایل اصلی تغییر نکرده است.`);
    } catch (error) {
      setAnalysis(null);
      setAnalysisStatus(error instanceof Error ? error.message : 'تحلیل فایل ناموفق بود.');
    }
  }

  function downloadAnalysis() {
    if (!analysis) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(analysis, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `tracking-analysis-${analysis.runId ?? 'report'}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const metrics: { label: string; key: keyof Summary; unit: string }[] = [
    { label: 'فریم‌های دارای چهره', key: 'detectionRate', unit: '٪' },
    { label: 'فریم‌های دارای شانه', key: 'shoulderTrackingRate', unit: '٪' },
    { label: 'خطای مرکز، صدک ۹۵', key: 'centerErrorP95Percent', unit: '٪ عرض مرجع' },
    { label: 'خطای زاویه، صدک ۹۵', key: 'rollErrorP95Deg', unit: '°' },
    { label: 'خطای عرض، صدک ۹۵', key: 'scaleErrorP95Percent', unit: '٪' },
    { label: 'لرزش سکون، صدک ۹۵', key: 'stillJitterP95Percent', unit: '٪ عرض مرجع' },
    { label: 'تأخیر نسبی حرکت سریع', key: 'fastMotionLagMs', unit: 'ms' },
    { label: 'زمان رهگیری، صدک ۹۵', key: 'detectionP95Ms', unit: 'ms' },
    { label: 'زمان مدل چهره، صدک ۹۵', key: 'faceInferenceP95Ms', unit: 'ms' },
    { label: 'زمان مدل شانه، صدک ۹۵', key: 'shoulderInferenceP95Ms', unit: 'ms' },
    { label: 'زمان ساخت تصویر آزمون، صدک ۹۵', key: 'sourcePreparationP95Ms', unit: 'ms' },
    { label: 'زمان ارسال رندر، صدک ۹۵', key: 'renderP95Ms', unit: 'ms' },
    { label: 'نرخ پردازش آزمون', key: 'processedFps', unit: 'FPS' },
  ];

  return (
    <main dir="rtl" className="min-h-screen bg-[#f9f8f6] text-[#18181b] p-5 md:p-10">
      <div className="max-w-6xl mx-auto space-y-6">
        <a href="/" className="text-sm underline">بازگشت به استودیو</a>
        <h1 className="text-2xl font-bold">آزمایشگاه رهگیری گردنبند</h1>
        <p className="text-sm leading-7 text-[#57534e]">حرکت‌های تکرارپذیر دوبعدی سر و شانه و تغییر فاصله اجرا می‌شوند. بین دورها، تنظیم مکان و اندازه فقط در صورت بهبود روی سناریوهای جداگانه پذیرفته می‌شود. نقطه سبز مرجع تقریبی و قرمز خروجی است.</p>
        <div className="grid lg:grid-cols-2 gap-6 items-start">
          <div className="relative w-full max-w-[480px] mx-auto bg-[#ddd] rounded-xl overflow-hidden">
            <canvas ref={displayRef} width={BENCHMARK_WIDTH} height={BENCHMARK_HEIGHT} className="w-full block" />
            <canvas ref={overlayRef} width={BENCHMARK_WIDTH} height={BENCHMARK_HEIGHT} className="absolute inset-0 w-full h-full pointer-events-none" />
          </div>
          <div className="space-y-5">
            <div className="bg-white rounded-xl border border-[#e6e2da] p-5 space-y-4">
              <h2 className="font-semibold">مرجع تقریبی اولیه</h2>
              <p className="text-xs leading-6 text-[#57534e]">مقادیر از مدل نمونه گرفته شده‌اند و اندازه‌گیری واقعی نیستند. برای مقایسه آزمون‌ها ثابت نگه دارید.</p>
              <div className="grid grid-cols-3 gap-2" dir="ltr">
                {(['x', 'y', 'width'] as const).map((key) => <label key={key} className="text-xs">{key}<input type="number" min="0.01" max="0.99" step="0.01" value={reference[key]} disabled={running} onChange={(event) => setReference((old) => ({ ...old, [key]: Math.max(0.01, Math.min(0.99, Number(event.target.value) || 0.01)) }))} className="w-full border rounded p-2 mt-1" /></label>)}
              </div>
              <div className="flex items-center gap-2" dir="ltr">
                <label htmlFor="motion-seed" className="text-xs">Seed</label>
                <input id="motion-seed" type="number" min="0" max="4294967295" value={randomSeed} disabled={running} onChange={(event) => setRandomSeed(Number(event.target.value) >>> 0)} className="w-36 border rounded p-2 text-xs" />
                <button type="button" disabled={running} onClick={() => setRandomSeed(crypto.getRandomValues(new Uint32Array(1))[0])} className="border rounded-lg px-3 py-2 text-xs disabled:opacity-50">حرکت تازه</button>
              </div>
              <div className="flex gap-2 flex-wrap">
                <button type="button" onClick={run} disabled={running} className="bg-[#18181b] text-white rounded-lg px-4 py-2 disabled:opacity-50">اجرای چرخه خودکار</button>
                <button type="button" onClick={() => { runningRef.current = false; setStatus('آزمون متوقف شد.'); }} disabled={!running} className="border rounded-lg px-4 py-2 disabled:opacity-50">توقف</button>
                <button type="button" onClick={download} disabled={!report} className="border rounded-lg px-4 py-2 disabled:opacity-50">دریافت گزارش JSON</button>
              </div>
              <p role="status" className="text-sm">{status}</p>
              {saveStatus && <p role="status" className="text-xs break-all">{saveStatus}</p>}
            </div>
            {report && <div className="bg-white rounded-xl border border-[#e6e2da] p-5 space-y-3">
              <h2 className="font-semibold">نتایج {report.summary.frames} فریم · {report.backend}</h2>
              {report.snapshots.length > 0 && <p className="text-xs">{report.snapshots.length} تصویر نمونه در گزارش ذخیره شد.</p>}
              {report.shoulderModel !== 'ready' && <p className="text-xs text-red-700">مدل شانه بارگذاری نشد؛ نتایج با حالت جایگزین چهره ثبت شده‌اند.</p>}
              {report.cycles.map((cycle) => <p key={cycle.cycle} className="text-xs">دور {cycle.cycle}: خطای مرکز {format(cycle.summary.centerErrorP95Percent, '٪')} · {cycle.optimization.accepted ? (cycle.cycle < report.cycles.length ? 'اصلاح در دور بعد اعمال شد' : 'اصلاح پیشنهادی نیازمند دور بعد است') : 'اصلاح تازه پذیرفته نشد'}</p>)}
              {metrics.map(({ label, key, unit }) => <div key={key} className="flex justify-between gap-3 text-sm border-b border-[#eee] pb-2"><span>{label}</span><span dir="ltr" className="tabular-nums">{format(report.summary[key], unit)}{previous && typeof previous[key] === 'number' ? ` (قبل: ${format(previous[key], unit)})` : ''}</span></div>)}
              <h3 className="font-semibold pt-2">خطای مرکز / زاویه / رهگیری شانه در هر حرکت</h3>
              {BENCHMARK_SCENARIOS.map((scenario) => <div key={scenario.id} className="flex justify-between gap-3 text-sm border-b border-[#eee] pb-2"><span>{scenario.label}</span><span dir="ltr" className="tabular-nums">{format(report.scenarios[scenario.id].centerErrorP95Percent, '٪')} / {format(report.scenarios[scenario.id].rollErrorP95Deg, '°')} / {format(report.scenarios[scenario.id].shoulderTrackingRate, '٪')}</span></div>)}
              <p className="text-xs">بازهٔ زاویهٔ فرمان / خروجی مدل شانه در چرخش تقریبی: <span dir="ltr">{format(report.scenarios.shoulderYaw.commandedYawRangeDeg, '°')} / {format(report.scenarios.shoulderYaw.detectedYawRangeDeg, '°')}</span></p>
              <p className="text-xs leading-6 text-[#57534e]">خطا فقط در فریم‌های شناسایی‌شده محاسبه می‌شود. تأخیر از اختلاف فاز مسیر مصنوعی تخمین زده می‌شود، نه تأخیر دوربین. نرخ آزمون حداکثر ۳۰ فریم است؛ زمان رندر شامل پایان اجرای GPU نیست.</p>
            </div>}
            <TrackingAnalysisPanel analysis={analysis} status={analysisStatus} running={running} onImport={(file) => { void importReport(file); }} onDownload={downloadAnalysis} />
          </div>
        </div>
        <p className="text-sm leading-7 text-[#57534e]">حرکت مستقل سر و شانه و چرخش حول محور عمودی با تغییر شکل دوبعدی تصویر شبیه‌سازی می‌شوند و آزمون عمق واقعی یا صحت زاویهٔ سه‌بعدی نیستند. حرکات ترکیبی برای هر اجرا تصادفی و با عدد ثبت‌شده در گزارش تکرارپذیرند. اصلاح فقط داخل آزمایشگاه اعمال می‌شود؛ مرجع محل و عرض اندازه‌گیری انسانی نیست.</p>
      </div>
    </main>
  );
}
