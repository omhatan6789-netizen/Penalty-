import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, Eye, EyeOff, Film, Trash2 } from 'lucide-react';
import { RealTelegramGif } from './RealTelegramGif';
import {
  PenaltyMediaScenario,
  getScenariosForVariant,
} from '../shared/penaltyMediaCatalog';
import { GameVariant } from '../types/telegramBot';

interface PenaltyMediaGalleryProps {
  variant: GameVariant;
  boundKeys: Record<string, boolean>;
  hasServerMediaPack: boolean;
  onToggleBindKey: (scenario: PenaltyMediaScenario) => void;
}

type GalleryFilter = 'all' | 'red-kick' | 'blue-kick' | 'special';

function buildPitchGifUrl(scenario: PenaltyMediaScenario): string {
  const { visual, variant } = scenario;
  const params = new URLSearchParams({
    mode: visual.mode,
    variant,
    kickingTeam: visual.kickingTeam,
    shotDir: visual.shotDir ?? 'center',
    diveDir: visual.diveDir ?? 'center',
  });
  return `/api/pitch-gif?${params.toString()}`;
}

export const PenaltyMediaGallery: React.FC<PenaltyMediaGalleryProps> = ({
  variant,
  boundKeys,
  hasServerMediaPack,
  onToggleBindKey,
}) => {
  const scenarios = useMemo(() => getScenariosForVariant(variant), [variant]);
  const [filter, setFilter] = useState<GalleryFilter>('all');
  const [expandAll, setExpandAll] = useState(false);
  const [openPreviewKeys, setOpenPreviewKeys] = useState<Record<string, boolean>>(() =>
    scenarios[0] ? { [scenarios[0].key]: true } : {}
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const filtered = useMemo(() => {
    if (filter === 'all') return scenarios;
    if (filter === 'special') {
      return scenarios.filter((s) => s.category !== 'kick');
    }
    if (filter === 'red-kick') {
      return scenarios.filter(
        (s) => s.category === 'kick' && s.visual.kickingTeam === 'red'
      );
    }
    return scenarios.filter(
      (s) => s.category === 'kick' && s.visual.kickingTeam === 'blue'
    );
  }, [scenarios, filter]);

  const boundCount = useMemo(
    () => scenarios.filter((s) => boundKeys[s.key]).length,
    [scenarios, boundKeys]
  );

  return (
    <div className="mt-2 rounded-xl border border-slate-700/80 bg-[#0E1621] overflow-hidden">
      <div className="p-3 border-b border-slate-800 space-y-2.5 bg-[#131E2A]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Film className="w-4 h-4 text-sky-400 shrink-0" />
            <span className="font-display font-bold text-xs sm:text-sm text-white">
              {variant === 'advanced'
                ? `توقعات البلنتيات المتطورة (${scenarios.length} مشهد)`
                : `توقعات البلنتيات العادية (${scenarios.length} مشهد)`}
            </span>
          </div>
          <span className="text-[11px] font-mono-num text-emerald-300 bg-emerald-950/60 border border-emerald-800/60 px-2 py-0.5 rounded-md">
            المضاف يدوياً: {boundCount} / {scenarios.length}
          </span>
        </div>

        <p className="text-[11px] text-slate-300 leading-relaxed">
          أرسل أي مقطع صامت في قروب تيليجرام، ثم اعمل <strong className="text-sky-300">ريبلاي (رد)</strong> عليه واكتب الجملة التي تحته بالضبط لإضافته فورياً بدون أي تأخير.
        </p>

        {hasServerMediaPack && (
          <a
            href={`/api/download-media-pack?variant=${variant}`}
            download={
              variant === 'advanced'
                ? 'penalty-advanced-gifs.zip'
                : 'penalty-classic-gifs.zip'
            }
            className="w-full min-h-[38px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>
              {variant === 'advanced'
                ? 'تحميل كل قيفات المتطورة GIF (56 قيف ZIP)'
                : 'تحميل كل قيفات البلنتيات GIF (24 قيف ZIP)'}
            </span>
          </a>
        )}

        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'all', label: `الكل (${scenarios.length})` },
                { id: 'red-kick', label: 'الأحمر يسدد 🔴' },
                { id: 'blue-kick', label: 'الأزرق يسدد 🔵' },
                { id: 'special', label: 'استعداد / ضياع / فوز' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                  filter === tab.id
                    ? 'bg-[#2B5278] text-white'
                    : 'bg-[#1A2634] text-slate-300 hover:bg-[#233242]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setExpandAll((prev) => !prev)}
            className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-sky-950/70 hover:bg-sky-900/70 border border-sky-800/60 text-sky-200 cursor-pointer"
          >
            {expandAll ? 'إخفاء المعاينة الجماعية' : `عرض كل القيفات (${filtered.length})`}
          </button>
        </div>
      </div>

      <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-800/80">
        {filtered.map((scenario, idx) => {
          const isOpen = expandAll || Boolean(openPreviewKeys[scenario.key]);
          const isBound = Boolean(boundKeys[scenario.key]);
          const gifUrl = buildPitchGifUrl(scenario);

          return (
            <div key={scenario.key} className="p-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-[11px] font-mono-num text-slate-400">
                    {idx + 1} / {filtered.length}
                  </span>
                  {isBound && (
                    <span className="text-[10px] font-bold text-emerald-400">
                      ✅ مربوط
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setOpenPreviewKeys((prev) => ({
                        ...prev,
                        [scenario.key]: !prev[scenario.key],
                      }))
                    }
                    className="px-2 py-1 rounded-md bg-[#1A2634] hover:bg-[#233242] text-sky-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    {isOpen ? (
                      <>
                        <EyeOff className="w-3 h-3" />
                        <span>إخفاء</span>
                      </>
                    ) : (
                      <>
                        <Eye className="w-3 h-3" />
                        <span>معاينة</span>
                      </>
                    )}
                  </button>

                  {hasServerMediaPack && (
                    <a
                      href={gifUrl}
                      download={`${scenario.label}.gif`}
                      className="px-2 py-1 rounded-md bg-[#233242] hover:bg-[#2B5278] text-emerald-300 text-[11px] font-semibold flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" />
                      <span>GIF</span>
                    </a>
                  )}

                  <button
                    type="button"
                    onClick={() => onToggleBindKey(scenario)}
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 cursor-pointer ${
                      isBound
                        ? 'bg-rose-950/70 hover:bg-rose-900/70 text-rose-200'
                        : 'bg-sky-900/60 hover:bg-sky-800/70 text-sky-100'
                    }`}
                  >
                    {isBound ? (
                      <>
                        <Trash2 className="w-3 h-3" />
                        <span>إزالة</span>
                      </>
                    ) : (
                      <span>تفعيل هنا</span>
                    )}
                  </button>
                </div>
              </div>

              {isOpen && (
                <div className="rounded-lg overflow-hidden">
                  <RealTelegramGif visual={scenario.visual} />
                </div>
              )}

              <div className="bg-[#17212B] border border-slate-800 rounded-lg px-2.5 py-2 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-amber-200 select-all leading-snug">
                    {scenario.label}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(scenario.label);
                        setCopiedKey(scenario.key);
                        window.setTimeout(() => setCopiedKey(null), 1500);
                      } catch {
                        // Ignore clipboard errors
                      }
                    }}
                    className="px-2 py-1 rounded bg-[#233242] hover:bg-[#2B5278] text-sky-200 text-[11px] font-medium flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    {copiedKey === scenario.key ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-400" />
                        <span>نُسخ</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>نسخ</span>
                      </>
                    )}
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                      scenario.visual.mode === 'saved'
                        ? 'bg-amber-950/70 text-amber-300 border border-amber-800/60'
                        : scenario.visual.mode === 'goal'
                        ? 'bg-emerald-950/70 text-emerald-300 border border-emerald-800/60'
                        : scenario.visual.mode === 'missed'
                        ? 'bg-rose-950/70 text-rose-300 border border-rose-800/60'
                        : 'bg-sky-950/70 text-sky-300 border border-sky-800/60'
                    }`}
                  >
                    🎯 التوقع: {scenario.outcomeHint}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
