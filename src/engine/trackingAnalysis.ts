import { DEFAULT_CALIBRATION, optimizeCalibration, type BenchmarkCalibration } from './benchmarkOptimizer';
import { BENCHMARK_SCENARIOS, percentile, summarizeBenchmark, type BenchmarkSample } from './trackingBenchmark';

type StoredSample = BenchmarkSample & { cycle: number };
type StoredCycle = { cycle: number; calibration?: BenchmarkCalibration; optimization?: { accepted?: boolean; reason?: string } };
type QualityState = 'pass' | 'fail' | 'insufficient';

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const pose = (value: unknown) => object(value) && finite(value.x) && finite(value.y) && finite(value.width) && value.width > 0 && finite(value.roll);

function validSample(value: unknown): value is StoredSample {
  const scenario = object(value) ? BENCHMARK_SCENARIOS.find((item) => item.id === value.scenario) : undefined;
  if (!object(value) || !finite(value.cycle) || !Number.isInteger(value.cycle) || value.cycle < 1 ||
      !scenario || !finite(value.frame) || !Number.isInteger(value.frame) || value.frame < 0 || value.frame >= scenario.frames ||
      !finite(value.elapsedMs) || value.elapsedMs < 0 || !finite(value.detectionMs) || value.detectionMs < 0 ||
      !finite(value.renderMs) || value.renderMs < 0 || !pose(value.reference)) return false;
  return (value.raw === null || pose(value.raw)) && (value.filtered === null || pose(value.filtered));
}

function calibration(value: unknown): BenchmarkCalibration {
  if (!object(value) || !finite(value.offsetX) || !finite(value.offsetY) || !finite(value.widthScale) || value.widthScale <= 0) return DEFAULT_CALIBRATION;
  return { offsetX: value.offsetX, offsetY: value.offsetY, widthScale: value.widthScale };
}

function distribution(values: number[]) {
  const valid = values.filter(finite);
  return { count: valid.length, p50: percentile(valid, 0.5), p95: percentile(valid, 0.95), max: valid.length ? Math.max(...valid) : null };
}

function gate(value: number | null, target: number, direction: 'atLeast' | 'atMost', enough: boolean) {
  const state: QualityState = !enough || value === null ? 'insufficient' : (direction === 'atLeast' ? value >= target : value <= target) ? 'pass' : 'fail';
  return { value, target, direction, state };
}

export function analyzeTrackingReport(input: unknown) {
  if (!object(input) || !Array.isArray(input.samples) || !Array.isArray(input.cycles)) throw new Error('فایل گزارش رهگیری معتبر نیست.');
  const samples = input.samples.filter(validSample).map((sample) => ({
    ...sample,
    sourcePreparationMs: finite(sample.sourcePreparationMs) ? sample.sourcePreparationMs : undefined,
    faceInferenceMs: finite(sample.faceInferenceMs) ? sample.faceInferenceMs : null,
    shoulderInferenceMs: finite(sample.shoulderInferenceMs) ? sample.shoulderInferenceMs : null,
    shoulderAgeMs: finite(sample.shoulderAgeMs) ? sample.shoulderAgeMs : null,
  }));
  const invalidSamples = input.samples.length - samples.length;
  if (!samples.length) throw new Error('گزارش فریم قابل تحلیل ندارد.');
  const sequence = new Map<string, { frame: number; elapsedMs: number }>();
  let sequenceErrors = 0;
  for (const sample of samples) {
    const key = `${sample.cycle}:${sample.scenario}`;
    const previous = sequence.get(key);
    if (previous && (sample.frame <= previous.frame || sample.elapsedMs <= previous.elapsedMs)) sequenceErrors++;
    sequence.set(key, sample);
  }
  const storedCycles = input.cycles.filter(object) as StoredCycle[];
  const cycleNumbers = [...new Set(samples.map((sample) => sample.cycle))].sort((a, b) => a - b);
  const latestCycle = cycleNumbers[cycleNumbers.length - 1];
  const lastSamples = samples.filter((sample) => sample.cycle === latestCycle);
  const complete = storedCycles.some((cycle) => cycle.cycle === latestCycle);
  const realtime = finite(input.version) && input.version >= 3;
  const scenarioResults = BENCHMARK_SCENARIOS.map((scenario) => {
    const group = lastSamples.filter((sample) => sample.scenario === scenario.id);
    const summary = summarizeBenchmark(group);
    const uniqueFrames = new Set(group.map((sample) => sample.frame).filter((frame) => frame < scenario.frames)).size;
    return {
      id: scenario.id, label: scenario.label, expectedFrames: scenario.frames, sampledFrames: group.length,
      skippedFrames: realtime && complete && !invalidSamples && !sequenceErrors ? Math.max(0, scenario.frames - uniqueFrames) : null,
      summary,
    };
  });
  const summary = summarizeBenchmark(lastSamples);
  const rawSummary = summarizeBenchmark(lastSamples.map((sample) => ({ ...sample, filtered: sample.raw })));
  const contourAttempts = lastSamples.filter((sample) => sample.neckMeasurementAttempted === true);
  const coverageComplete = scenarioResults.every((scenario) => scenario.sampledFrames >= Math.max(12, Math.ceil(scenario.expectedFrames * 0.2)));
  const enough = complete && coverageComplete && invalidSamples === 0 && sequenceErrors === 0;
  const stillCount = lastSamples.filter((sample) => sample.scenario === 'still' && sample.filtered).length;
  const gates = {
    tracking: gate(summary.detectionRate, 95, 'atLeast', enough),
    shoulders: gate(summary.shoulderTrackingRate, 95, 'atLeast', enough),
    center: gate(summary.centerErrorP95Percent, 5, 'atMost', enough),
    width: gate(summary.scaleErrorP95Percent, 5, 'atMost', enough),
    stillJitter: gate(summary.stillJitterP95Percent, 1, 'atMost', enough && stillCount >= 12),
    speed: gate(summary.processedFps, 24, 'atLeast', enough),
  };
  const timings = {
    detectionMs: distribution(lastSamples.map((sample) => sample.detectionMs)),
    faceMs: distribution(lastSamples.flatMap((sample) => sample.faceInferenceMs == null ? [] : [sample.faceInferenceMs])),
    shoulderMs: distribution(lastSamples.flatMap((sample) => sample.shoulderInferenceMs == null ? [] : [sample.shoulderInferenceMs])),
    shoulderAgeMs: distribution(lastSamples.flatMap((sample) => sample.shoulderAgeMs == null ? [] : [sample.shoulderAgeMs])),
    sourcePreparationMs: distribution(lastSamples.flatMap((sample) => sample.sourcePreparationMs == null ? [] : [sample.sourcePreparationMs])),
    renderSubmissionMs: distribution(lastSamples.map((sample) => sample.renderMs)),
  };
  const cycleAnalyses = cycleNumbers.map((number) => {
    const group = samples.filter((sample) => sample.cycle === number);
    const stored = storedCycles.find((cycle) => cycle.cycle === number);
    return {
      cycle: number, complete: !!stored, samples: group.length, summary: summarizeBenchmark(group),
      recordedDecision: stored?.optimization ?? null,
      reassessment: stored ? optimizeCalibration(group, calibration(stored.calibration)) : null,
    };
  });
  const findings: string[] = [];
  if (!complete) findings.push('دور آخر ناتمام است؛ وضعیت کیفیت و افت فریم قابل تأیید نیست.');
  if (!coverageComplete) findings.push('حداقل نمونهٔ لازم برای همهٔ سناریوها موجود نیست؛ کیفیت کلی قابل تأیید نیست.');
  if (invalidSamples) findings.push(`${invalidSamples} نمونه نامعتبر کنار گذاشته شد؛ نتیجه نیازمند بررسی فایل است.`);
  if (sequenceErrors) findings.push(`${sequenceErrors} نمونه ترتیب زمانی یا فریم نامعتبر دارد؛ نتیجه نیازمند بررسی فایل است.`);
  if (!realtime) findings.push('این گزارش قدیمی حرکت را بر اساس شماره فریم ساخته است؛ سرعت حرکت در افت فریم کاهش یافته و افت فریم واقعی محاسبه‌پذیر نیست.');
  if (gates.speed.state === 'fail') findings.push('نرخ پردازش از هدف اولیه ۲۴ فریم بر ثانیه کمتر است.');
  if (gates.center.state === 'fail' || gates.width.state === 'fail') findings.push('خطای مکان یا عرض نسبت به مرجع تقریبی از هدف اولیه بیشتر است.');
  if (gates.stillJitter.state === 'fail') findings.push('لرزش سکون از هدف اولیه بیشتر است.');
  const lastDecision = cycleAnalyses[cycleAnalyses.length - 1]?.reassessment;
  if (lastDecision && 'scenarioScores' in lastDecision && lastDecision.scenarioScores?.some((item) => !item.passed)) findings.push('پیشنهاد کالیبراسیون در حداقل یک سناریوی اعتبارسنجی پسرفت دارد.');
  const lastRecorded = cycleAnalyses[cycleAnalyses.length - 1]?.recordedDecision;
  if (lastDecision?.accepted && lastRecorded && !lastRecorded.accepted) findings.push('ارزیابی مجدد گام محدود را می‌پذیرد؛ این برآورد روی داده ذخیره‌شده است و به معنی اجرای واقعی اصلاح نیست.');
  findings.push('مرجع مکان و عرض تقریبی است و چرخش مصنوعی تصویر صحت زاویه سه‌بعدی را ثابت نمی‌کند.');
  return {
    analysisVersion: 1, sourceVersion: finite(input.version) ? input.version : null,
    runId: typeof input.runId === 'string' ? input.runId : null, status: input.status ?? null,
    latestCycle, complete, clock: realtime ? 'realtime' : 'frame-index',
    data: { inputSamples: input.samples.length, validSamples: samples.length, invalidSamples, sequenceErrors, cycles: cycleNumbers.length, coverageComplete },
    targets: { kind: 'provisional-synthetic', description: 'اهداف اولیه برای آزمون مصنوعی؛ تأیید کیفیت واقعی نیست.' },
    gates, summary, rawSummary, timings,
    contour: {
      attempts: lastSamples.some((sample) => typeof sample.neckMeasurementAttempted === 'boolean') ? contourAttempts.length : null,
      successful: lastSamples.some((sample) => typeof sample.neckMeasurementAttempted === 'boolean') ? contourAttempts.filter((sample) => finite(sample.measuredNeckWidth)).length : null,
      widthRatio: distribution(lastSamples.flatMap((sample) => finite(sample.neckThicknessRatio) ? [sample.neckThicknessRatio] : [])),
    },
    scenarios: scenarioResults, cycles: cycleAnalyses, findings,
    limitations: ['مرجع گردن تقریبی است.', 'چرخش عکس دوبعدی مرجع زاویه سه‌بعدی نیست.', 'زمان رندر فقط زمان ارسال است و پایان GPU را نشان نمی‌دهد.', 'تصمیم کالیبراسیون فقط در آزمایشگاه اعمال می‌شود.', 'صدک زمان مدل شانه فقط فریم‌های اجرای همان مدل را شامل می‌شود.'],
  };
}
