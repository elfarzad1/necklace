import { Eye, RotateCcw, SplitSquareHorizontal, Sun } from 'lucide-react';
import type { FitSettings, LightState } from '../engine/types';

interface EngineControlsProps {
  light: LightState;
  fit: FitSettings;
  onChangeLight: (next: Partial<LightState>) => void;
  onChangeFit: (next: Partial<FitSettings>) => void;
  onResetFit: () => void;
}

export function EngineControls({
  light,
  fit,
  onChangeLight,
  onChangeFit,
  onResetFit,
}: EngineControlsProps) {
  return (
    <section id="lighting" aria-labelledby="controls-heading" className="space-y-6 pt-5 border-t border-[#E6E2DA]">
      {/* Lighting & 2.5D Depth Controls */}
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sun className="w-4 h-4 text-[#8C6D3F]" aria-hidden="true" />
            <h2 id="controls-heading" className="text-sm font-semibold text-[#18181B]">
              نورپردازی و عمق سه‌بعدی
            </h2>
          </div>

          <button
            type="button"
            onClick={() => onChangeLight({ autoFromCamera: !light.autoFromCamera })}
            aria-pressed={light.autoFromCamera}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              light.autoFromCamera
                ? 'bg-[#18181B] text-[#F9F8F6] border-[#18181B]'
                : 'bg-white text-[#3F3F46] border-[#DFDBD2] hover:bg-[#F1EFEA]'
            }`}
          >
            {light.autoFromCamera ? 'نور خودکار محیط' : 'نور دستی'}
          </button>
        </div>

        <div className="space-y-3.5">
          <div>
            <div className="flex items-center justify-between text-xs mb-1.5">
              <label htmlFor="light-azimuth" className="text-[#44403C] font-medium">
                زاویه تابش نور
              </label>
              <span className="font-mono tabular-nums text-[#57534E]" dir="ltr">
                {Math.round(light.azimuthDeg)}°
              </span>
            </div>
            <input
              id="light-azimuth"
              type="range"
              min={-75}
              max={75}
              step={1}
              value={Math.round(light.azimuthDeg)}
              onChange={(e) =>
                onChangeLight({
                  azimuthDeg: Number(e.target.value),
                  autoFromCamera: false,
                })
              }
              className="studio-slider w-full"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <label htmlFor="shine-boost" className="text-[#44403C] font-medium">
                  درخشش فلز و نگین
                </label>
                <span className="font-mono tabular-nums text-[#57534E]" dir="ltr">
                  {fit.shineBoost.toFixed(2)}×
                </span>
              </div>
              <input
                id="shine-boost"
                type="range"
                min={0.4}
                max={1.8}
                step={0.05}
                value={fit.shineBoost}
                onChange={(e) => onChangeFit({ shineBoost: Number(e.target.value) })}
                className="studio-slider w-full"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <label htmlFor="shadow-strength" className="text-[#44403C] font-medium">
                  سایه تماس روی پوست
                </label>
                <span className="font-mono tabular-nums text-[#57534E]" dir="ltr">
                  {Math.round(fit.shadowStrength * 100)}%
                </span>
              </div>
              <input
                id="shadow-strength"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={fit.shadowStrength}
                onChange={(e) => onChangeFit({ shadowStrength: Number(e.target.value) })}
                className="studio-slider w-full"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-1.5">
              <label htmlFor="neck-depth" className="text-[#44403C] font-medium">
                انحنای دور گردن (۲.۵ بعدی)
              </label>
              <span className="font-mono tabular-nums text-[#57534E]" dir="ltr">
                {Math.round(fit.neckDepth * 100)}%
              </span>
            </div>
            <input
              id="neck-depth"
              type="range"
              min={0}
              max={1.35}
              step={0.05}
              value={fit.neckDepth}
              onChange={(e) => onChangeFit({ neckDepth: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>
        </div>
      </div>

      {/* Fit & Scale Controls */}
      <div className="space-y-3.5 pt-5 border-t border-[#E6E2DA]">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-[#18181B]">تنظیم جایگاه روی گردن</h3>
          <button
            type="button"
            onClick={onResetFit}
            className="inline-flex items-center gap-1.5 text-xs text-[#57534E] hover:text-[#18181B] transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>بازنشانی</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <div className="flex items-center justify-between text-xs mb-1.5">
              <label htmlFor="fit-scale" className="text-[#44403C] font-medium">
                اندازه گردنبند
              </label>
              <span className="font-mono tabular-nums text-[#57534E]" dir="ltr">
                {Math.round(fit.scale * 100)}%
              </span>
            </div>
            <input
              id="fit-scale"
              type="range"
              min={0.65}
              max={1.45}
              step={0.02}
              value={fit.scale}
              onChange={(e) => onChangeFit({ scale: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-1.5">
              <label htmlFor="fit-offset-y" className="text-[#44403C] font-medium">
                ارتفاع روی سینه
              </label>
              <span className="font-mono tabular-nums text-[#57534E]" dir="ltr">
                {fit.offsetY >= 0 ? '+' : ''}
                {Math.round(fit.offsetY * 100)}
              </span>
            </div>
            <input
              id="fit-offset-y"
              type="range"
              min={-0.1}
              max={0.12}
              step={0.005}
              value={fit.offsetY}
              onChange={(e) => onChangeFit({ offsetY: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>
        </div>
        <div>
          <div className="flex items-center justify-between text-xs mb-1.5">
            <label htmlFor="drape-scale" className="text-[#44403C] font-medium">طول و اندازه بخش آویز</label>
            <span dir="ltr" className="font-mono tabular-nums text-[#57534E]">{Math.round(fit.drapeScale * 100)}%</span>
          </div>
          <input id="drape-scale" type="range" min={0.8} max={2} step={0.05} value={fit.drapeScale} onChange={(event) => onChangeFit({ drapeScale: Number(event.target.value) })} className="studio-slider w-full" />
        </div>
        <div>
          <div className="flex items-center justify-between text-xs mb-1.5">
            <label htmlFor="back-fade" className="text-[#44403C] font-medium">محو بخش پشت زنجیر</label>
            <span dir="ltr" className="font-mono tabular-nums text-[#57534E]">{Math.round(fit.backFade * 100)}%</span>
          </div>
          <input id="back-fade" type="range" min={0} max={0.4} step={0.01} value={fit.backFade} onChange={(event) => onChangeFit({ backFade: Number(event.target.value) })} className="studio-slider w-full" />
        </div>
      </div>

      {/* Inspection Toggles */}
      <div className="flex flex-wrap items-center gap-2.5 pt-4 border-t border-[#E6E2DA]">
        <button
          type="button"
          onClick={() => onChangeFit({ showNormalPreview: !fit.showNormalPreview })}
          aria-pressed={fit.showNormalPreview}
          className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
            fit.showNormalPreview
              ? 'bg-[#18181B] text-[#F9F8F6] border-[#18181B]'
              : 'bg-white text-[#3F3F46] border-[#DFDBD2] hover:bg-[#F1EFEA]'
          }`}
        >
          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
          <span>نقشه عمق و نرمال</span>
        </button>

        <button
          type="button"
          onClick={() =>
            onChangeFit({ compareSplit: fit.compareSplit === null ? 0.5 : null })
          }
          aria-pressed={fit.compareSplit !== null}
          className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
            fit.compareSplit !== null
              ? 'bg-[#18181B] text-[#F9F8F6] border-[#18181B]'
              : 'bg-white text-[#3F3F46] border-[#DFDBD2] hover:bg-[#F1EFEA]'
          }`}
        >
          <SplitSquareHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
          <span>مقایسه ۲بعدی و ۲.۵بعدی</span>
        </button>
      </div>
    </section>
  );
}
