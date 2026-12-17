import React, { useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { PitchVisualState } from '../types/telegramBot';
import { TelegramPitchCanvas } from './TelegramPitchCanvas';

interface RealTelegramGifProps {
  visual: PitchVisualState;
}

export function buildRealPitchGifUrl(visual: PitchVisualState): string {
  const params = new URLSearchParams({
    v: '3',
    mode: visual.mode,
    variant: visual.variant ?? 'classic',
    kickingTeam: visual.kickingTeam,
    defendingTeam: visual.defendingTeam,
    shotDir: visual.shotDir ?? 'center',
    diveDir: visual.diveDir ?? 'center',
  });
  if (visual.winningTeam) {
    params.set('winningTeam', visual.winningTeam);
  }
  if (visual.mode === 'victory' && visual.champions && visual.champions.length > 0) {
    params.set('champions', JSON.stringify(visual.champions));
  }
  return `/api/pitch-gif?${params.toString()}`;
}

export const RealTelegramGif: React.FC<RealTelegramGifProps> = ({ visual }) => {
  const gifUrl = useMemo(() => buildRealPitchGifUrl(visual), [visual]);
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading');

  useEffect(() => {
    setStatus('loading');
  }, [gifUrl]);

  if (status === 'error') {
    return <TelegramPitchCanvas visual={visual} />;
  }

  return (
    <div className="relative w-full aspect-[640/392] rounded-xl overflow-hidden bg-[#0E1621] border border-slate-700/80 shadow-inner">
      {status === 'loading' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-300 bg-[#0E1621]/95 z-10">
          <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
          <span className="text-[11px] font-medium">جاري عرض القيف الحقيقي (GIF89a)...</span>
        </div>
      )}
      <img
        src={gifUrl}
        alt={`Penalty ${visual.mode} GIF`}
        onLoad={() => setStatus('loaded')}
        onError={() => setStatus('error')}
        className={`w-full h-full object-cover block transition-opacity duration-150 ${
          status === 'loaded' ? 'opacity-100' : 'opacity-0'
        }`}
      />
    </div>
  );
};
