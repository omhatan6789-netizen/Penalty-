import React from 'react';
import { Bot, Shield, Sparkles, Target, UserPlus, Users } from 'lucide-react';
import { BotPhase, BotPlayer, GameVariant, TeamId } from '../types/telegramBot';

export type ControlMode = 'manual-both' | 'bot-play-red' | 'bot-play-blue';

interface BotSidePanelProps {
  phase: BotPhase;
  gameVariant: GameVariant;
  players: BotPlayer[];
  activeSender: string;
  onChangeActiveSender: (name: string) => void;
  controlMode: ControlMode;
  onChangeControlMode: (mode: ControlMode) => void;
  redScore: number;
  blueScore: number;
  roundNumber: number;
  totalRounds: 3 | 5;
  onChangeTotalRounds: (r: 3 | 5) => void;
  kickingTeam: TeamId;
  activeShooterName: string | null;
  activeKeeperName: string | null;
  adminName: string | null;
  fazaaLeft: { red: number; blue: number };
  canUseFazaa: boolean;
  timeLeft: number;
  timerRoleLabel: string | null;
  onQuickAddTwoPlayers: () => void;
  onQuickAddSixPlayers: () => void;
  onSendCommand: (cmd: string) => void;
}

const PRESET_SENDERS = ['الأدمن', 'نواف', 'layan', 'ᥫ᭡', 'Samar', 'Faisal', 'K', 'Theo'];

export const BotSidePanel: React.FC<BotSidePanelProps> = ({
  phase,
  gameVariant,
  players,
  activeSender,
  onChangeActiveSender,
  controlMode,
  onChangeControlMode,
  redScore,
  blueScore,
  roundNumber,
  totalRounds,
  onChangeTotalRounds,
  kickingTeam,
  activeShooterName,
  activeKeeperName,
  adminName,
  fazaaLeft,
  canUseFazaa,
  timeLeft,
  timerRoleLabel,
  onQuickAddTwoPlayers,
  onQuickAddSixPlayers,
  onSendCommand,
}) => {
  const redShooters = players.filter(
    (p) => p.team === 'red' && (p.role === 'shooter' || p.role === 'both')
  );
  const redKeepers = players.filter(
    (p) => p.team === 'red' && (p.role === 'goalkeeper' || p.role === 'both')
  );
  const blueShooters = players.filter(
    (p) => p.team === 'blue' && (p.role === 'shooter' || p.role === 'both')
  );
  const blueKeepers = players.filter(
    (p) => p.team === 'blue' && (p.role === 'goalkeeper' || p.role === 'both')
  );

  return (
    <aside className="bg-[#17212B] border-l border-slate-800 flex flex-col h-full overflow-y-auto">
      {/* Sidebar Header */}
      <div className="p-4 border-b border-slate-800">
        <div className="flex items-center justify-between gap-2 mb-1">
          <h2 className="font-display font-bold text-base text-white">لوحة تحكم القروب</h2>
          <span className="font-mono-num text-xs text-sky-400">{players.length} لاعب</span>
        </div>
        <p className="text-xs text-slate-400">
          الطور الحالي:{' '}
          <strong className="text-amber-300">
            {gameVariant === 'advanced' ? 'البلنتيات المتطورة (5 زوايا)' : 'بلنتيات عادية (3 زوايا)'}
          </strong>
        </p>
        {adminName && (
          <p className="text-[11px] text-slate-400 mt-1">
            أدمن المباراة: <strong className="text-sky-300">{adminName}</strong>
          </p>
        )}
      </div>

      {/* Live Scoreboard Mini Widget */}
      <div className="p-4 border-b border-slate-800 bg-[#0E1621]/60">
        <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
          <span>
            {phase === 'SHOOTOUT_PICK' ||
            phase === 'SUSPENSE_WAIT' ||
            phase === 'ROUND_RESULT' ||
            phase === 'MATCH_OVER'
              ? `الجولة ${roundNumber} / ${totalRounds}`
              : 'قبل بدء الركلات'}
          </span>
          <span>{kickingTeam === 'red' ? 'دور الأحمر 🔴' : 'دور الأزرق 🔵'}</span>
        </div>
        <div className="grid grid-cols-3 items-center text-center bg-[#17212B] rounded-lg p-2.5 border border-slate-800">
          <div>
            <p className="text-xs font-bold text-red-400">الأحمر</p>
            <p className="font-mono-num text-xl font-extrabold text-white">{redScore}</p>
          </div>
          <span className="text-slate-500 font-bold text-sm">VS</span>
          <div>
            <p className="text-xs font-bold text-blue-400">الأزرق</p>
            <p className="font-mono-num text-xl font-extrabold text-white">{blueScore}</p>
          </div>
        </div>
        {phase === 'SHOOTOUT_PICK' && timerRoleLabel && (
          <div className="mt-2 flex items-center justify-between text-[11px] px-2 py-1 rounded bg-[#17212B] border border-slate-800">
            <span className="text-slate-300">{timerRoleLabel}</span>
            <span
              className={`font-mono-num font-bold ${
                timeLeft <= 5 ? 'text-rose-400 animate-pulse' : 'text-amber-300'
              }`}
            >
              {timeLeft}ث
            </span>
          </div>
        )}
        {gameVariant === 'advanced' && (
          <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
            <span>فزعة 🔴: <strong className="text-white font-mono-num">{fazaaLeft.red}/2</strong></span>
            <span>فزعة 🔵: <strong className="text-white font-mono-num">{fazaaLeft.blue}/2</strong></span>
          </div>
        )}
      </div>

      {/* Active Sender Switcher */}
      <div className="p-4 border-b border-slate-800 space-y-2">
        <label className="block text-xs font-semibold text-slate-300">تتحدث الآن باسم:</label>
        <input
          type="text"
          value={activeSender}
          onChange={(e) => onChangeActiveSender(e.target.value)}
          placeholder="اسمك في القروب..."
          className="w-full min-h-[36px] px-3 py-1.5 rounded-lg bg-[#0E1621] border border-slate-700 text-xs text-white focus:outline-none focus:border-sky-500"
        />
        <div className="flex flex-wrap gap-1.5">
          {PRESET_SENDERS.map((name) => (
            <button
              key={name}
              type="button"
              onClick={() => onChangeActiveSender(name)}
              className={`px-2 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                activeSender === name
                  ? 'bg-sky-600 text-white'
                  : 'bg-[#0E1621] text-slate-300 hover:bg-slate-800'
              }`}
            >
              {name}
            </button>
          ))}
        </div>
      </div>

      {/* Control Mode Selector */}
      <div className="p-4 border-b border-slate-800 space-y-2.5">
        <p className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
          <Bot className="w-3.5 h-3.5 text-amber-400" />
          <span>طريقة تجربة المسدد والحارس</span>
        </p>

        <div className="space-y-1.5 text-xs">
          <button
            type="button"
            onClick={() => onChangeControlMode('bot-play-red')}
            className={`w-full p-2 rounded-lg border text-right transition-colors cursor-pointer ${
              controlMode === 'bot-play-red'
                ? 'bg-red-950/50 border-red-500/60 text-white'
                : 'bg-[#0E1621] border-slate-700 text-slate-300 hover:border-slate-600'
            }`}
          >
            <p className="font-semibold">أنت 🔴 الأحمر (ضد البوت)</p>
            <p className="text-[11px] text-slate-400">تشوت مع الأحمر وتحرس ضد الأزرق</p>
          </button>

          <button
            type="button"
            onClick={() => onChangeControlMode('bot-play-blue')}
            className={`w-full p-2 rounded-lg border text-right transition-colors cursor-pointer ${
              controlMode === 'bot-play-blue'
                ? 'bg-blue-950/50 border-blue-500/60 text-white'
                : 'bg-[#0E1621] border-slate-700 text-slate-300 hover:border-slate-600'
            }`}
          >
            <p className="font-semibold">أنت 🔵 الأزرق (ضد البوت)</p>
            <p className="text-[11px] text-slate-400">تحرس ضد الأحمر وتشوت مع الأزرق</p>
          </button>

          <button
            type="button"
            onClick={() => onChangeControlMode('manual-both')}
            className={`w-full p-2 rounded-lg border text-right transition-colors cursor-pointer ${
              controlMode === 'manual-both'
                ? 'bg-emerald-950/50 border-emerald-500/60 text-white'
                : 'bg-[#0E1621] border-slate-700 text-slate-300 hover:border-slate-600'
            }`}
          >
            <p className="font-semibold">تحكم يدوي بالاثنين (أصدقاء)</p>
            <p className="text-[11px] text-slate-400">الضغطة 1 للمسدد والضغطة 2 للحارس</p>
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 text-xs pt-1">
          <span className="text-slate-400">عدد الجولات:</span>
          <div className="flex items-center gap-1">
            {([3, 5] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => onChangeTotalRounds(r)}
                className={`px-2.5 py-1 rounded font-mono-num font-bold cursor-pointer ${
                  totalRounds === r
                    ? 'bg-sky-600 text-white'
                    : 'bg-[#0E1621] text-slate-400 hover:text-white'
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Quick Test Helpers */}
      <div className="p-4 border-b border-slate-800 space-y-2">
        <p className="text-xs font-semibold text-slate-400">أوامر سريعة للتجربة</p>
        <div className="grid grid-cols-2 gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => onSendCommand('بلنتيات')}
            className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-[#2B5278] hover:bg-sky-700 text-white font-medium cursor-pointer"
          >
            بلنتيات (3)
          </button>
          <button
            type="button"
            onClick={() => onSendCommand('بلنتيات متطورة')}
            className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-slate-950 font-bold flex items-center justify-center gap-1 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>متطورة (5)</span>
          </button>
          <button
            type="button"
            onClick={onQuickAddTwoPlayers}
            className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-300 font-medium flex items-center justify-center gap-1 cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>دخول 2 لاعبين</span>
          </button>
          <button
            type="button"
            onClick={onQuickAddSixPlayers}
            className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium flex items-center justify-center gap-1 cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>دخول 6 لاعبين</span>
          </button>
          <button
            type="button"
            onClick={() => onSendCommand('.وزع')}
            className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium cursor-pointer"
          >
            .وزع
          </button>
          <button
            type="button"
            onClick={() => onSendCommand('.ابدا')}
            className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-medium cursor-pointer"
          >
            .ابدا
          </button>
          {gameVariant === 'advanced' && (
            <button
              type="button"
              disabled={!canUseFazaa}
              onClick={() => onSendCommand('.فزعة')}
              className={`min-h-[34px] px-2.5 py-1.5 rounded-lg font-medium transition-colors ${
                canUseFazaa
                  ? 'bg-cyan-700 hover:bg-cyan-600 text-white cursor-pointer'
                  : 'bg-slate-800/60 text-slate-500 cursor-not-allowed'
              }`}
            >
              .فزعة
            </button>
          )}
          <button
            type="button"
            disabled={phase === 'IDLE'}
            onClick={() => onSendCommand('.انهاء')}
            className={`min-h-[34px] px-2.5 py-1.5 rounded-lg font-medium transition-colors ${
              gameVariant === 'advanced' ? '' : 'col-span-2'
            } ${
              phase === 'IDLE'
                ? 'bg-slate-800/60 text-slate-500 cursor-not-allowed'
                : 'bg-rose-800/80 hover:bg-rose-700 text-white cursor-pointer'
            }`}
          >
            .انهاء
          </button>
          <button
            type="button"
            onClick={() => onSendCommand('قيفات البلنتيات')}
            className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-[#233242] hover:bg-[#2B5278] text-sky-200 font-medium cursor-pointer"
          >
            قيفات البلنتيات
          </button>
          <button
            type="button"
            onClick={() => onSendCommand('قيفات البلنتيات المتطورة')}
            className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-[#233242] hover:bg-[#2B5278] text-amber-200 font-medium cursor-pointer"
          >
            قيفات المتطورة
          </button>
          <button
            type="button"
            onClick={() => onSendCommand('اضافة قيفات بلنتيات')}
            className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-emerald-950/60 hover:bg-emerald-900/70 border border-emerald-700/50 text-emerald-200 font-medium cursor-pointer"
          >
            اضافة قيفات بلنتيات
          </button>
          <button
            type="button"
            onClick={() => onSendCommand('اضافة قيفات بلنتيات متطورة')}
            className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-amber-950/60 hover:bg-amber-900/70 border border-amber-700/50 text-amber-200 font-medium cursor-pointer"
          >
            اضافة قيفات متطورة
          </button>
          <button
            type="button"
            onClick={() => onSendCommand('حذف قيفات بلنتيات')}
            className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-rose-950/50 hover:bg-rose-900/60 border border-rose-800/50 text-rose-200 font-medium cursor-pointer"
          >
            حذف قيفات بلنتيات
          </button>
          <button
            type="button"
            onClick={() => onSendCommand('حذف قيفات متطورة')}
            className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-rose-950/50 hover:bg-rose-900/60 border border-rose-800/50 text-rose-200 font-medium cursor-pointer"
          >
            حذف قيفات متطورة
          </button>
        </div>
      </div>

      {/* Rosters View */}
      <div className="p-4 space-y-4 flex-1">
        <div>
          <p className="text-xs font-semibold text-slate-400 mb-2 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5" />
            <span>قائمة المسجلين ({players.length})</span>
          </p>
          {players.length === 0 ? (
            <p className="text-xs text-slate-500">
              لا يوجد لاعبون بعد. اكتب «بلنتيات» أو «بلنتيات متطورة» ثم «دخول».
            </p>
          ) : (
            <div className="space-y-1 text-xs">
              {players.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between bg-[#0E1621] rounded px-2.5 py-1.5 text-slate-200"
                >
                  <span>
                    <span className="font-mono-num text-slate-500 ml-1.5">{p.lobbyIndex}.</span>
                    {p.name}
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {p.team === 'red' ? '🔴' : p.team === 'blue' ? '🔵' : '—'}{' '}
                    {p.role === 'both'
                      ? '🛡️🎯 حارس ومسدد'
                      : p.role === 'goalkeeper'
                      ? '🛡️ حارس'
                      : p.role === 'shooter'
                      ? '🎯 مسدد'
                      : ''}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {(redShooters.length > 0 ||
          redKeepers.length > 0 ||
          blueShooters.length > 0 ||
          blueKeepers.length > 0) && (
          <div className="space-y-3 pt-2 border-t border-slate-800 text-xs">
            <div>
              <p className="font-bold text-red-400 mb-1">🔴 الفريق الأحمر</p>
              <p className="text-slate-300 flex items-center gap-1">
                <Target className="w-3 h-3 text-emerald-400 shrink-0" />
                <span>المسددين: {redShooters.map((p) => p.name).join('، ') || '—'}</span>
              </p>
              <p className="text-slate-300 flex items-center gap-1 mt-0.5">
                <Shield className="w-3 h-3 text-amber-400 shrink-0" />
                <span>الحراس: {redKeepers.map((p) => p.name).join('، ') || '—'}</span>
              </p>
            </div>

            <div>
              <p className="font-bold text-blue-400 mb-1">🔵 الفريق الأزرق</p>
              <p className="text-slate-300 flex items-center gap-1">
                <Target className="w-3 h-3 text-emerald-400 shrink-0" />
                <span>المسددين: {blueShooters.map((p) => p.name).join('، ') || '—'}</span>
              </p>
              <p className="text-slate-300 flex items-center gap-1 mt-0.5">
                <Shield className="w-3 h-3 text-amber-400 shrink-0" />
                <span>الحراس: {blueKeepers.map((p) => p.name).join('، ') || '—'}</span>
              </p>
            </div>

            {activeShooterName && activeKeeperName && (
              <div className="rounded-lg bg-[#0E1621] border border-slate-700 p-2.5 text-[11px] text-slate-300">
                <p>
                  المسدد الحالي: <strong className="text-white">{activeShooterName}</strong>
                </p>
                <p className="mt-0.5">
                  الحارس الحالي: <strong className="text-white">{activeKeeperName}</strong>
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
