import { Upload } from 'lucide-react';
import type { ChangeEvent } from 'react';
import type { NecklacePreset } from '../engine/types';

interface NecklaceSelectorProps {
  presets: NecklacePreset[];
  activeId: string;
  isProcessing: boolean;
  onSelect: (preset: NecklacePreset) => void;
  onUploadFile: (file: File) => void;
}

export function NecklaceSelector({
  presets,
  activeId,
  isProcessing,
  onSelect,
  onUploadFile,
}: NecklaceSelectorProps) {
  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadFile(file);
      e.target.value = '';
    }
  };

  return (
    <section id="collection" aria-labelledby="collection-heading" className="space-y-4">
      <div className="flex items-baseline justify-between gap-4">
        <div>
          <h2 id="collection-heading" className="text-base font-semibold text-[#18181B]">
            انتخاب یا آپلود عکس گردنبند
          </h2>
          <p className="text-xs text-[#57534E] mt-0.5">
            برای نتیجه بهتر از عکس روبه‌رو با پس‌زمینه ساده یا تصویر PNG شفاف استفاده کنید.
          </p>
        </div>

        <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#18181B] bg-[#F1EFEA] hover:bg-[#E7E4DC] border border-[#DFDBD2] rounded-lg cursor-pointer transition-colors whitespace-nowrap shrink-0">
          <Upload className="w-3.5 h-3.5" aria-hidden="true" />
          <span>آپلود عکس</span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={handleFileChange}
            className="sr-only"
            aria-label="آپلود عکس گردنبند دوبعدی"
          />
        </label>
      </div>

      <div className="grid grid-cols-3 gap-3">
        {presets.map((item) => {
          const isActive = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item)}
              aria-pressed={isActive}
              className={`group text-right rounded-xl border transition-all overflow-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8C6D3F] ${
                isActive
                  ? 'border-[#8C6D3F] bg-white shadow-sm'
                  : 'border-[#E6E2DA] bg-white/70 hover:border-[#C9C3B8] hover:bg-white'
              }`}
            >
              <div className="aspect-square w-full bg-white p-2 overflow-hidden border-b border-[#F0EDE6]">
                <img
                  src={item.imageUrl}
                  alt={item.name}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain transition-transform duration-200 group-hover:scale-[1.03]"
                />
              </div>
              <div className="p-2.5 space-y-0.5">
                <div className="text-xs font-semibold text-[#18181B] truncate">
                  {item.name}
                </div>
                <div className="text-[11px] text-[#6B655E] truncate">{item.metal}</div>
              </div>
            </button>
          );
        })}
      </div>

      {isProcessing && (
        <p className="text-xs text-[#78623A]" role="status">
          در حال استخراج نقشه عمق و نرمال از تصویر دوبعدی...
        </p>
      )}
    </section>
  );
}
