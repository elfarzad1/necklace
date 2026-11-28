import type { analyzeTrackingReport } from '../engine/trackingAnalysis';

type Analysis = ReturnType<typeof analyzeTrackingReport>;
type Props = { analysis: Analysis | null; status: string; running: boolean; onImport: (file: File | undefined) => void; onDownload: () => void };

const format = (value: number | null, unit = '') => value === null ? '—' : `${value.toFixed(1)}${unit}`;
const formatScore = (value: number | null) => value === null ? '—' : value.toFixed(3);
const labels = { tracking: 'رهگیری', shoulders: 'استفاده از دادهٔ شانه', center: 'مکان', width: 'عرض', stillJitter: 'لرزش سکون', speed: 'سرعت' };
const units = { tracking: '٪', shoulders: '٪', center: '٪', width: '٪', stillJitter: '٪', speed: ' FPS' };
const states = { pass: 'رسیده', fail: 'نرسیده', insufficient: 'داده ناکافی' };

export function TrackingAnalysisPanel({ analysis, status, running, onImport, onDownload }: Props) {
  return <section className="bg-white rounded-xl border border-[#e6e2da] p-5 space-y-4">
    <h2 className="font-semibold">تحلیل مرحله‌ای و بازبینی گزارش</h2>
    <p className="text-xs leading-6 text-[#57534e]">گزارش قبلی را انتخاب کنید یا بعد از اجرای آزمون، تحلیل را همراه داده‌ها ذخیره کنید.</p>
    <div className="flex gap-2 flex-wrap items-center">
      <label className="border rounded-lg px-3 py-2 text-xs cursor-pointer">انتخاب گزارش JSON<input type="file" accept=".json,application/json" disabled={running} className="sr-only" onChange={(event) => { onImport(event.target.files?.[0]); event.target.value = ''; }} /></label>
      <button type="button" disabled={!analysis} onClick={onDownload} className="border rounded-lg px-3 py-2 text-xs disabled:opacity-50">دریافت تحلیل JSON</button>
    </div>
    {status && <p role="status" className="text-xs break-all">{status}</p>}
    {analysis && <>
      <p className="text-xs">دور {analysis.latestCycle} · {analysis.complete ? 'کامل' : 'ناتمام'} · {analysis.data.validSamples} نمونه معتبر · {analysis.clock === 'realtime' ? 'زمان واقعی' : 'نسخه قدیمی مبتنی بر فریم'}</p>
      <h3 className="font-semibold text-sm">هدف‌های اولیهٔ آزمون مصنوعی</h3>
      {Object.entries(analysis.gates).map(([key, item]) => {
        const name = key as keyof typeof labels;
        return <div key={key} className="flex justify-between gap-3 text-xs border-b border-[#eee] pb-2"><span>{labels[name]} · {states[item.state]}</span><span dir="ltr">{format(item.value, units[name])} / {format(item.target, units[name])}</span></div>;
      })}
      <h3 className="font-semibold text-sm">نتیجهٔ هر حرکت در دور آخر</h3>
      {analysis.scenarios.map((scenario) => <div key={scenario.id} className="text-xs border-b border-[#eee] pb-2 leading-6">
        <div className="flex justify-between gap-3"><span>{scenario.label}</span><span dir="ltr">{scenario.sampledFrames} / {scenario.expectedFrames}</span></div>
        <div>مکان: {format(scenario.summary.centerErrorP95Percent, '٪')} · عرض: {format(scenario.summary.scaleErrorP95Percent, '٪')} · زاویه: {format(scenario.summary.rollErrorP95Deg, '°')} · FPS: {format(scenario.summary.processedFps)}</div>
        <div>تشخیص: {format(scenario.summary.detectionRate, '٪')} · استفاده از شانه: {format(scenario.summary.shoulderTrackingRate, '٪')}</div>
        {scenario.skippedFrames !== null && <div>فریم زمان‌بندی‌شدهٔ پردازش‌نشده: {scenario.skippedFrames}</div>}
      </div>)}
      <h3 className="font-semibold text-sm">زمان‌ها و تازگی شانه</h3>
      {([
        ['مدل چهره', analysis.timings.faceMs], ['مدل شانه', analysis.timings.shoulderMs],
        ['عمر آخرین دادهٔ شانه', analysis.timings.shoulderAgeMs], ['ساخت تصویر', analysis.timings.sourcePreparationMs],
        ['ارسال رندر', analysis.timings.renderSubmissionMs],
      ] as const).map(([label, item]) => <div key={label} className="flex justify-between gap-3 text-xs"><span>{label} · {item.count} نمونه</span><span dir="ltr">p50 {format(item.p50)} / p95 {format(item.p95)} ms</span></div>)}
      <h3 className="font-semibold text-sm">اثر نرم‌کننده و اندازه‌گیری گردن</h3>
      <p className="text-xs leading-6">لرزش خام / خروجی: <span dir="ltr">{format(analysis.rawSummary.stillJitterP95Percent, '٪')} / {format(analysis.summary.stillJitterP95Percent, '٪')}</span> · تأخیر تخمینی خام / خروجی: <span dir="ltr">{format(analysis.rawSummary.fastMotionLagMs, 'ms')} / {format(analysis.summary.fastMotionLagMs, 'ms')}</span></p>
      <p className="text-xs leading-6">اندازه‌گیری موفق / تلاش برای مرز گردن: <span dir="ltr">{analysis.contour.successful ?? '—'} / {analysis.contour.attempts ?? '—'}</span> · ضریب عرض میانه: <span dir="ltr">{format(analysis.contour.widthRatio.p50)}</span></p>
      <h3 className="font-semibold text-sm">ارزیابی کالیبراسیون در هر دور</h3>
      {analysis.cycles.map((cycle) => {
        const decision = cycle.reassessment;
        const failures = decision && 'scenarioScores' in decision ? decision.scenarioScores?.filter((item) => !item.passed) ?? [] : [];
        return <div key={cycle.cycle} className="text-xs leading-6 border-b border-[#eee] pb-2">
          <div>دور {cycle.cycle}: {cycle.recordedDecision?.accepted ? 'اصلاح در گزارش پذیرفته شد' : cycle.recordedDecision ? 'اصلاح در گزارش رد شد' : 'دور ناتمام'}</div>
          {decision && <div>ارزیابی مجدد با قواعد فعلی: {decision.accepted ? 'پذیرش پیشنهادی' : 'رد پیشنهادی'}</div>}
          {decision && <div>امتیاز اعتبارسنجی، فعلی / پیشنهادی: <span dir="ltr">{formatScore(decision.before)} / {formatScore(decision.after)}</span></div>}
          {decision && 'trainBefore' in decision && <div>امتیاز آموزش، فعلی / پیشنهادی: <span dir="ltr">{formatScore(decision.trainBefore ?? null)} / {formatScore(decision.trainAfter ?? null)}</span></div>}
          {decision && 'candidate' in decision && decision.candidate && <div>پیشنهاد جابه‌جایی و ضریب عرض: <span dir="ltr">{decision.candidate.offsetX.toFixed(3)} / {decision.candidate.offsetY.toFixed(3)} / {decision.candidate.widthScale.toFixed(3)}</span></div>}
          {failures.map((item) => <div key={item.scenario}>پسرفت {analysis.scenarios.find((scenario) => scenario.id === item.scenario)?.label ?? item.scenario}: <span dir="ltr">{formatScore(item.before)} → {formatScore(item.after)}</span></div>)}
        </div>;
      })}
      <h3 className="font-semibold text-sm">یافته‌ها و محدودیت‌ها</h3>
      <ul className="list-disc pr-5 text-xs leading-6">{analysis.findings.map((finding) => <li key={finding}>{finding}</li>)}</ul>
      <p className="text-xs leading-6 text-[#57534e]">هدف‌ها پیشنهادی‌اند و این تحلیل صحت سه‌بعدی یا اندازهٔ واقعی را تأیید نمی‌کند. زمان رندر فقط زمان ارسال فرمان است. بررسی مجدد کالیبراسیون با قواعد نسخهٔ فعلی انجام می‌شود.</p>
    </>}
  </section>;
}
