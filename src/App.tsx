import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, Eye, Menu, Send, Share2, X } from 'lucide-react';
import { BotSidePanel, ControlMode } from './components/BotSidePanel';
import { PenaltyMediaGallery } from './components/PenaltyMediaGallery';
import { RealTelegramGif, buildRealPitchGifUrl } from './components/RealTelegramGif';
import {
  ADVANCED_MEDIA_SCENARIOS,
  CLASSIC_MEDIA_SCENARIOS,
  PenaltyMediaScenario,
  buildVisualScenarioKey,
  findScenarioByReplyText,
} from './shared/penaltyMediaCatalog';
import {
  ADVANCED_DIRS,
  BotPhase,
  BotPlayer,
  CLASSIC_DIRS,
  ChatMessage,
  DIR_ARABIC,
  Direction,
  GameVariant,
  InlineButton,
  KickHistoryItem,
  TeamId,
  VictoryChampion,
} from './types/telegramBot';
import {
  GameExportFile,
  buildGameZipBlob,
  checkServerZipAvailable,
} from './utils/exportZip';

const BOUND_MEDIA_STORAGE_KEY = 'penalty_bound_media_keys_v1';

const TWO_PLAYERS = ['نواف', 'Samar'];
const SIX_PLAYERS = ['layan', 'ᥫ᭡', 'Samar', 'Faisal', 'نواف', 'K'];
const SHOOTER_TIMEOUT_SEC = 20;
const KEEPER_TIMEOUT_SEC = 35;

function randomDir(variant: GameVariant): Direction {
  const pool = variant === 'advanced' ? ADVANCED_DIRS : CLASSIC_DIRS;
  return pool[Math.floor(Math.random() * pool.length)];
}

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function computeMatchWinner(
  nextRedScore: number,
  nextBlueScore: number,
  nextRedCount: number,
  nextBlueCount: number,
  round: number,
  kickingTeam: TeamId,
  totalRounds: 3 | 5
): TeamId | null {
  if (round <= totalRounds) {
    const redRemaining = totalRounds - nextRedCount;
    const blueRemaining = totalRounds - nextBlueCount;
    if (nextRedScore > nextBlueScore + blueRemaining) {
      return 'red';
    }
    if (nextBlueScore > nextRedScore + redRemaining) {
      return 'blue';
    }
    if (
      nextRedCount === totalRounds &&
      nextBlueCount === totalRounds &&
      nextRedScore !== nextBlueScore
    ) {
      return nextRedScore > nextBlueScore ? 'red' : 'blue';
    }
    return null;
  }
  if (kickingTeam === 'blue' && nextRedScore !== nextBlueScore) {
    return nextRedScore > nextBlueScore ? 'red' : 'blue';
  }
  return null;
}

function buildChampionsForTeam(allPlayers: BotPlayer[], winningTeam: TeamId): VictoryChampion[] {
  const teamPlayers = allPlayers.filter((p) => p.team === winningTeam);
  const usedNumbers = new Set<number>();
  return teamPlayers.map((p) => {
    let num = p.jerseyNumber ?? Math.floor(Math.random() * 98) + 1;
    while (usedNumbers.has(num)) {
      num = Math.floor(Math.random() * 98) + 1;
    }
    usedNumbers.add(num);
    return {
      name: p.name,
      role: p.role ?? (teamPlayers.length === 1 ? 'both' : 'shooter'),
      jerseyNumber: num,
    };
  });
}

function nowTime(): string {
  const d = new Date();
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

function makeMsg(
  senderType: 'bot' | 'user',
  senderName: string,
  text: string,
  extra?: Partial<ChatMessage>
): ChatMessage {
  return {
    id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    senderType,
    senderName,
    timestamp: nowTime(),
    text,
    ...extra,
  };
}

function formatRosterSummary(players: BotPlayer[], heading: string): string {
  const labelFor = (p: BotPlayer) => (p.role === 'both' ? `${p.name} (حارس ومسدد)` : p.name);
  const redShooters = players
    .filter((p) => p.team === 'red' && (p.role === 'shooter' || p.role === 'both'))
    .map(labelFor);
  const redKeepers = players
    .filter((p) => p.team === 'red' && (p.role === 'goalkeeper' || p.role === 'both'))
    .map(labelFor);
  const blueShooters = players
    .filter((p) => p.team === 'blue' && (p.role === 'shooter' || p.role === 'both'))
    .map(labelFor);
  const blueKeepers = players
    .filter((p) => p.team === 'blue' && (p.role === 'goalkeeper' || p.role === 'both'))
    .map(labelFor);

  return [
    heading,
    '',
    '🔴 الفريق الأحمر:',
    `🎯 المسددين: ${redShooters.join('، ') || 'لا يوجد'}`,
    `🛡️ الحراس: ${redKeepers.join('، ') || 'لا يوجد'}`,
    '',
    '🔵 الفريق الأزرق:',
    `🎯 المسددين: ${blueShooters.join('، ') || 'لا يوجد'}`,
    `🛡️ الحراس: ${blueKeepers.join('، ') || 'لا يوجد'}`,
    '',
    'الحكم/الأدمن يكتب .ابدا لبدء ركلات الترجيح! 🚀',
  ].join('\n');
}

export default function App() {
  const [phase, setPhase] = useState<BotPhase>('IDLE');
  const [gameVariant, setGameVariant] = useState<GameVariant>('classic');
  const [players, setPlayers] = useState<BotPlayer[]>([]);
  const [activeSender, setActiveSender] = useState('الأدمن');
  const [inputValue, setInputValue] = useState('');
  const [controlMode, setControlMode] = useState<ControlMode>('bot-play-red');
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [isPreparingZip, setIsPreparingZip] = useState(false);
  const [hasServerZip, setHasServerZip] = useState(false);
  const [zipBlob, setZipBlob] = useState<Blob | null>(null);
  const [zipBlobUrl, setZipBlobUrl] = useState<string | null>(null);
  const [exportFiles, setExportFiles] = useState<GameExportFile[]>([]);
  const [copiedFilePath, setCopiedFilePath] = useState<string | null>(null);
  const [shareHint, setShareHint] = useState<string | null>(null);
  const [downloadingZipId, setDownloadingZipId] = useState<string | null>(null);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Shootout state
  const [totalRounds, setTotalRounds] = useState<3 | 5>(5);
  const [roundNumber, setRoundNumber] = useState(1);
  const [kickingTeam, setKickingTeam] = useState<TeamId>('red');
  const [redShooterIdx, setRedShooterIdx] = useState(0);
  const [blueShooterIdx, setBlueShooterIdx] = useState(0);
  const [redKeeperIdx, setRedKeeperIdx] = useState(0);
  const [blueKeeperIdx, setBlueKeeperIdx] = useState(0);

  const [pendingShotDir, setPendingShotDir] = useState<Direction | null>(null);
  const [pendingDiveDir, setPendingDiveDir] = useState<Direction | null>(null);
  const [activeCardMsgId, setActiveCardMsgId] = useState<string | null>(null);
  const [kicks, setKicks] = useState<KickHistoryItem[]>([]);

  // Admin, Fazaa lifesaver (2 per match in advanced mode), and Turn Timers (20s/35s)
  const [adminName, setAdminName] = useState<string | null>(null);
  const [fazaaLeft, setFazaaLeft] = useState<{ red: number; blue: number }>({ red: 2, blue: 2 });
  const [fazaaUsedThisKick, setFazaaUsedThisKick] = useState(false);
  const [timeLeft, setTimeLeft] = useState(0);
  const [boundMediaKeys, setBoundMediaKeys] = useState<Record<string, boolean>>(() => {
    try {
      const saved = window.localStorage.getItem(BOUND_MEDIA_STORAGE_KEY);
      if (saved) return JSON.parse(saved) as Record<string, boolean>;
    } catch {
      // Ignore storage errors
    }
    return {};
  });
  const [previewOverrideMsgIds, setPreviewOverrideMsgIds] = useState<Record<string, boolean>>({});
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);

  const toggleBindMediaScenario = (scenario: PenaltyMediaScenario) => {
    setBoundMediaKeys((prev) => {
      const next = { ...prev };
      if (next[scenario.key]) {
        delete next[scenario.key];
      } else {
        next[scenario.key] = true;
      }
      try {
        window.localStorage.setItem(BOUND_MEDIA_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    makeMsg(
      'bot',
      'بوت البلنتيات ⚽',
      [
        'أهلاً بكم في قروب دوري البلنتيات! ⚽🥅',
        '',
        'الأطوار المتاحة (تعمل فوراً بدون تأخير — وتدعم ربط القيفات يدوياً):',
        '• بلنتيات — الطور العادي (3 خيارات: يمين، وسط، يسار)',
        '• بلنتيات متطورة — الطور المتطور (5 خيارات + .فزعة للحارس مرتين)',
        '',
        'إدارة القيفات في تيليجرام:',
        '• اضافة قيفات بلنتيات — إرسال وحفظ كل قيفات العادية (24) تلقائياً في قاعدة البيانات',
        '• اضافة قيفات بلنتيات متطورة — إرسال وحفظ كل قيفات المتطورة (56) تلقائياً في قاعدة البيانات',
        '• حذف قيفات بلنتيات / حذف قيفات متطورة / حذف قيفات بلنتيات والمتطورة — لحذف القيفات المحفوظة',
        '• قيفات البلنتيات / قيفات البلنتيات المتطورة — عرض الجمل للمعاينة أو الإضافة بالريبلاي',
        '',
        'أوامر اللعب:',
        '• دخول — تسجيل اسمك (أو .خروج للانسحاب)',
        '• .وزع — التوزيع العشوائي أو اليدوي',
        '• .ابدا — بدء الركلات ثم .كمل للركلة التالية',
        '• .انهاء — إنهاء المباراة يدوياً (للأدمن الذي بدأ اللعبة)',
      ].join('\n')
    ),
  ]);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const suspenseTimerRef = useRef<number | null>(null);
  const countdownIntervalRef = useRef<number | null>(null);
  const timeoutTriggeredRef = useRef<boolean>(false);
  const timeoutHandlerRef = useRef<() => void>(() => {});
  const streamAbortRef = useRef<{ cancelled: boolean } | null>(null);

  const clearSuspenseTimer = () => {
    if (suspenseTimerRef.current) {
      window.clearTimeout(suspenseTimerRef.current);
      suspenseTimerRef.current = null;
    }
  };

  const clearCountdownTimer = () => {
    if (countdownIntervalRef.current) {
      window.clearInterval(countdownIntervalRef.current);
      countdownIntervalRef.current = null;
    }
  };

  const clearAllTimers = () => {
    clearSuspenseTimer();
    clearCountdownTimer();
    timeoutTriggeredRef.current = false;
  };

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    return () => {
      clearSuspenseTimer();
      clearCountdownTimer();
      if (streamAbortRef.current) {
        streamAbortRef.current.cancelled = true;
        streamAbortRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (zipBlobUrl) {
        URL.revokeObjectURL(zipBlobUrl);
      }
    };
  }, [zipBlobUrl]);

  const prepareZipExport = async (forceRefresh = false) => {
    if (!forceRefresh && zipBlob && exportFiles.length > 0) return;
    setIsPreparingZip(true);
    setShareHint(null);
    try {
      const [serverAvailable, built] = await Promise.all([
        checkServerZipAvailable(),
        buildGameZipBlob(),
      ]);
      setHasServerZip(serverAvailable);
      setZipBlob(built.blob);
      setExportFiles(built.files);
      const nextUrl = URL.createObjectURL(built.blob);
      setZipBlobUrl(nextUrl);
    } finally {
      setIsPreparingZip(false);
    }
  };

  const triggerZipDownload = async (
    downloadId: string,
    serverUrl: string | null,
    filename: string,
    fallbackBlob?: Blob | null
  ) => {
    setDownloadingZipId(downloadId);
    setShareHint(null);
    try {
      let blobToSave: Blob | null = null;
      if (serverUrl && hasServerZip) {
        const res = await fetch(serverUrl, { cache: 'no-store' });
        if (res.ok) {
          blobToSave = await res.blob();
        }
      }
      if (!blobToSave && fallbackBlob) {
        blobToSave = fallbackBlob;
      }
      if (!blobToSave) {
        setShareHint('تعذر تجهيز الملف للتنزيل، حاول مرة أخرى.');
        return;
      }
      const objectUrl = URL.createObjectURL(blobToSave);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
    } catch {
      setShareHint('تعذر تنزيل الملف، استخدم زر «حفظ في الملفات» أو انسخ الملفات بالأسفل.');
    } finally {
      setDownloadingZipId(null);
    }
  };

  useEffect(() => {
    void prepareZipExport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const redShooters = useMemo(
    () => players.filter((p) => p.team === 'red' && (p.role === 'shooter' || p.role === 'both')),
    [players]
  );
  const redKeepers = useMemo(
    () => players.filter((p) => p.team === 'red' && (p.role === 'goalkeeper' || p.role === 'both')),
    [players]
  );
  const blueShooters = useMemo(
    () => players.filter((p) => p.team === 'blue' && (p.role === 'shooter' || p.role === 'both')),
    [players]
  );
  const blueKeepers = useMemo(
    () => players.filter((p) => p.team === 'blue' && (p.role === 'goalkeeper' || p.role === 'both')),
    [players]
  );

  const activeShooter = useMemo(() => {
    if (kickingTeam === 'red') {
      return redShooters[redShooterIdx % Math.max(1, redShooters.length)] ?? null;
    }
    return blueShooters[blueShooterIdx % Math.max(1, blueShooters.length)] ?? null;
  }, [kickingTeam, redShooters, blueShooters, redShooterIdx, blueShooterIdx]);

  const activeKeeper = useMemo(() => {
    if (kickingTeam === 'red') {
      return blueKeepers[blueKeeperIdx % Math.max(1, blueKeepers.length)] ?? null;
    }
    return redKeepers[redKeeperIdx % Math.max(1, redKeepers.length)] ?? null;
  }, [kickingTeam, redKeepers, blueKeepers, redKeeperIdx, blueKeeperIdx]);

  const redScore = useMemo(
    () => kicks.filter((k) => k.kickingTeam === 'red' && k.isGoal).length,
    [kicks]
  );
  const blueScore = useMemo(
    () => kicks.filter((k) => k.kickingTeam === 'blue' && k.isGoal).length,
    [kicks]
  );

  const appendMessages = (...newMsgs: ChatMessage[]) => {
    setMessages((prev) => [...prev, ...newMsgs]);
  };

  const buildKickCaption = (
    round: number,
    team: TeamId,
    shooter: BotPlayer,
    keeper: BotPlayer,
    shooterReady: boolean,
    keeperReady: boolean,
    rScore: number,
    bScore: number,
    rCount: number,
    bCount: number,
    variant: GameVariant
  ): string => {
    const defendingTeam: TeamId = team === 'red' ? 'blue' : 'red';
    const teamEmoji = team === 'red' ? '🔴' : '🔵';
    const defEmoji = defendingTeam === 'red' ? '🔴' : '🔵';
    const kickingTeamLabel = team === 'red' ? '🔴 الفريق الأحمر' : '🔵 الفريق الأزرق';
    const defendingTeamLabel = defendingTeam === 'red' ? '🔴 الفريق الأحمر' : '🔵 الفريق الأزرق';
    const turnLabel = team === 'red' ? 'الركلة الأولى' : 'الركلة الثانية';
    const modeTag = variant === 'advanced' ? ' (البلنتيات المتطورة 🔥)' : '';
    const roundTitle =
      round > totalRounds
        ? `🎮 *ركلات الترجيح الإضافية (${round - totalRounds}) — ${turnLabel} ${teamEmoji}*${modeTag}`
        : `🎮 *الجولة ${round} — ${turnLabel} ${teamEmoji}*${modeTag}`;

    const shooterStatus = shooterReady ? '(✅ جاهز)' : '(⏳ ينتظر الاختيار — 20ث)';
    const keeperStatus = keeperReady ? '(✅ جاهز)' : '(⏳ ينتظر الاختيار — 35ث)';

    const nextRCount = rCount + (team === 'red' ? 1 : 0);
    const nextBCount = bCount + (team === 'blue' ? 1 : 0);

    const goalWinner = computeMatchWinner(
      rScore + (team === 'red' ? 1 : 0),
      bScore + (team === 'blue' ? 1 : 0),
      nextRCount,
      nextBCount,
      round,
      team,
      totalRounds
    );
    const saveWinner = computeMatchWinner(
      rScore,
      bScore,
      nextRCount,
      nextBCount,
      round,
      team,
      totalRounds
    );

    const decisiveParts: string[] = [];
    if (goalWinner === team) {
      decisiveParts.push(
        `⚠️ *ركلة حاسمة للبطولة!* إذا سجلها "${shooter.name}"، يفوز *${kickingTeamLabel}* باللقب! 🏆`
      );
    }
    if (saveWinner === defendingTeam) {
      decisiveParts.push(
        `⚠️ *تصدي حاسم للبطولة!* إذا صدها الحارس "${keeper.name}"، يفوز *${defendingTeamLabel}* باللقب! 🏆`
      );
    }
    const decisiveBlock = decisiveParts.length > 0 ? `\n${decisiveParts.join('\n')}\n` : '';

    return [
      roundTitle,
      '',
      `🎯 المسدد: ${shooter.name} ${teamEmoji} ${shooterStatus}`,
      `🛡️ الحارس: ${keeper.name} ${defEmoji} ${keeperStatus}`,
      decisiveBlock,
      'اختر الزاوية من الأزرار بالأسفل:',
    ]
      .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
      .join('\n');
  };

  const launchKickMessage = (
    round: number,
    team: TeamId,
    shooter: BotPlayer,
    keeper: BotPlayer,
    rScore: number,
    bScore: number,
    rCount: number,
    bCount: number,
    variant: GameVariant,
    modeOverride?: ControlMode
  ) => {
    const activeControl = modeOverride ?? controlMode;
    const defendingTeam: TeamId = team === 'red' ? 'blue' : 'red';

    const cardButtons: InlineButton[] =
      variant === 'advanced'
        ? [
            {
              id: 'btn-top-right',
              label: '↗️ يمين فوق',
              action: { type: 'PICK_DIR', dir: 'top-right' },
              variant: 'red',
            },
            {
              id: 'btn-top-left',
              label: '↖️ يسار فوق',
              action: { type: 'PICK_DIR', dir: 'top-left' },
              variant: 'blue',
            },
            {
              id: 'btn-bottom-right',
              label: '↘️ يمين تحت',
              action: { type: 'PICK_DIR', dir: 'bottom-right' },
              variant: 'amber',
            },
            {
              id: 'btn-center',
              label: '🎯 وسط',
              action: { type: 'PICK_DIR', dir: 'center' },
              variant: 'green',
            },
            {
              id: 'btn-bottom-left',
              label: '↙️ يسار تحت',
              action: { type: 'PICK_DIR', dir: 'bottom-left' },
              variant: 'purple',
            },
          ]
        : [
            {
              id: 'btn-right',
              label: '👉 يمين',
              action: { type: 'PICK_DIR', dir: 'right' },
              variant: 'red',
            },
            {
              id: 'btn-center',
              label: '🎯 وسط',
              action: { type: 'PICK_DIR', dir: 'center' },
              variant: 'green',
            },
            {
              id: 'btn-left',
              label: '👉 يسار',
              action: { type: 'PICK_DIR', dir: 'left' },
              variant: 'blue',
            },
          ];

    // If playing vs Bot and it's the Bot's turn to shoot, Bot picks its secret shot immediately!
    const botIsShooting =
      (activeControl === 'bot-play-red' && team === 'blue') ||
      (activeControl === 'bot-play-blue' && team === 'red');

    const prePickedShot = botIsShooting ? randomDir(variant) : null;

    const msg = makeMsg(
      'bot',
      'بوت البلنتيات ⚽',
      buildKickCaption(
        round,
        team,
        shooter,
        keeper,
        botIsShooting,
        false,
        rScore,
        bScore,
        rCount,
        bCount,
        variant
      ),
      {
        pitch: {
          mode: 'ready',
          variant,
          kickingTeam: team,
          defendingTeam,
        },
        inlineButtons: cardButtons,
        buttonsDisabled: false,
        isAdvancedGrid: variant === 'advanced',
      }
    );

    setPendingShotDir(prePickedShot);
    setPendingDiveDir(null);
    setFazaaUsedThisKick(false);
    setActiveCardMsgId(msg.id);
    setPhase('SHOOTOUT_PICK');
    appendMessages(msg);
  };

  const finalizeKickOutcome = (
    shotDir: Direction,
    diveDir: Direction,
    shooter: BotPlayer,
    keeper: BotPlayer,
    team: TeamId,
    round: number,
    variant: GameVariant,
    currentKicks: KickHistoryItem[],
    outcomeType: 'normal' | 'shooter-timeout' | 'keeper-timeout' = 'normal'
  ) => {
    clearCountdownTimer();
    const defendingTeam: TeamId = team === 'red' ? 'blue' : 'red';
    const isGoal =
      outcomeType === 'shooter-timeout'
        ? false
        : outcomeType === 'keeper-timeout'
        ? true
        : shotDir !== diveDir;

    const newKick: KickHistoryItem = {
      round,
      kickingTeam: team,
      shooterName: shooter.name,
      keeperName: keeper.name,
      shotDir,
      diveDir,
      isGoal,
      timedOut: outcomeType !== 'normal',
    };

    const nextKicks = [...currentKicks, newKick];
    setKicks(nextKicks);

    const nextRedScore = nextKicks.filter((k) => k.kickingTeam === 'red' && k.isGoal).length;
    const nextBlueScore = nextKicks.filter((k) => k.kickingTeam === 'blue' && k.isGoal).length;
    const nextRedCount = nextKicks.filter((k) => k.kickingTeam === 'red').length;
    const nextBlueCount = nextKicks.filter((k) => k.kickingTeam === 'blue').length;

    const matchWinner = computeMatchWinner(
      nextRedScore,
      nextBlueScore,
      nextRedCount,
      nextBlueCount,
      round,
      team,
      totalRounds
    );

    const teamBadge = team === 'red' ? 'فريق الأحمر 🔴' : 'فريق الأزرق 🔵';
    const defBadge = defendingTeam === 'red' ? 'فريق الأحمر 🔴' : 'فريق الأزرق 🔵';

    let resultText: string;
    let pitchMode: 'goal' | 'saved' | 'missed' = isGoal ? 'goal' : 'saved';

    if (outcomeType === 'shooter-timeout') {
      pitchMode = 'missed';
      resultText = [
        `💨 انتهى وقت المسدد (20 ثانية) بدون اختيار!`,
        '',
        `❌ شاتها ${shooter.name} (${teamBadge}) فوق العارضة وضاعت الكرة خارج الملعب!`,
      ].join('\n');
    } else if (outcomeType === 'keeper-timeout') {
      pitchMode = 'goal';
      resultText = [
        `⏱️ انتهى وقت الحارس (35 ثانية) ولم يتحرك ${keeper.name}!`,
        '',
        `⚽ قوووول تلقائي لصالح ${shooter.name} (${teamBadge}) في ${DIR_ARABIC[shotDir]}! 🔥`,
      ].join('\n');
    } else if (isGoal) {
      resultText = [
        `⚽ قوووول!! هدف لصالح ${shooter.name} (${teamBadge}) 🔥`,
        '',
        `🎯 المسدد سدد في ${DIR_ARABIC[shotDir]} 👉 والحارس ارتمى إلى ${DIR_ARABIC[diveDir]} 🎯`,
      ].join('\n');
    } else {
      resultText = [
        `🧤 ياساتر صدها الحارس! مستحييل! 💥`,
        '',
        `🛡️ الحارس ${keeper.name} (${defBadge}) تصدى للكرة في ${DIR_ARABIC[diveDir]} 👉!`,
      ].join('\n');
    }

    const resultMsg = makeMsg('bot', 'بوت البلنتيات ⚽', resultText, {
      pitch: {
        mode: pitchMode,
        variant,
        kickingTeam: team,
        defendingTeam,
        shotDir,
        diveDir,
      },
    });

    const scoreMsg = makeMsg(
      'bot',
      'بوت البلنتيات ⚽',
      `📊 النتيجة: 🔴 الأحمر ${nextRedScore} - ${nextBlueScore} الأزرق 🔵`
    );

    if (matchWinner) {
      setPhase('MATCH_OVER');
      const champions = buildChampionsForTeam(players, matchWinner);
      const winTeamTitle = matchWinner === 'red' ? '🔴 الفريق الأحمر' : '🔵 الفريق الأزرق';
      const winMsg = makeMsg(
        'bot',
        'بوت البلنتيات ⚽',
        [
          `🏆 انتهت المباراة! مبروك فوز ${winTeamTitle} (${champions.length} ${
            champions.length === 1 ? 'لاعب' : 'لاعبين'
          }) بالبطولة! 🎉`,
          '',
          `👥 أبطال الفريق: ${champions.map((c) => c.name).join('، ')}`,
          `📊 النتيجة النهائية: 🔴 ${nextRedScore} - ${nextBlueScore} 🔵`,
          '',
          'اكتب (بلنتيات) أو (بلنتيات متطورة) لفتح مباراة جديدة.',
        ].join('\n'),
        {
          pitch: {
            mode: 'victory',
            variant,
            kickingTeam: team,
            defendingTeam,
            winningTeam: matchWinner,
            champions,
          },
        }
      );
      appendMessages(resultMsg, scoreMsg, winMsg);
    } else {
      setPhase('ROUND_RESULT');
      const nextPromptMsg = makeMsg('bot', 'بوت البلنتيات ⚽', '⏸️ اكتب .كمل للركلة التالية.');
      appendMessages(resultMsg, scoreMsg, nextPromptMsg);
    }
  };

  const triggerSuspenseThenOutcome = (
    cardMsgId: string,
    shotDir: Direction,
    diveDir: Direction,
    shooter: BotPlayer,
    keeper: BotPlayer,
    team: TeamId,
    round: number,
    variant: GameVariant
  ) => {
    clearAllTimers();
    setPhase('SUSPENSE_WAIT');

    // Update kick card: disable buttons & mark both Shooter & Keeper as ready
    setMessages((prev) =>
      prev.map((m) =>
        m.id === cardMsgId
          ? {
              ...m,
              buttonsDisabled: true,
              text: buildKickCaption(
                round,
                team,
                shooter,
                keeper,
                true,
                true,
                redScore,
                blueScore,
                kicks.filter((k) => k.kickingTeam === 'red').length,
                kicks.filter((k) => k.kickingTeam === 'blue').length,
                variant
              ),
            }
          : m
      )
    );

    // Post 3-second suspense message
    appendMessages(
      makeMsg('bot', 'بوت البلنتيات ⚽', 'بيصدها الحارس! ولا يسجلها المسدد !! 🔥')
    );

    const snapshotKicks = [...kicks];
    suspenseTimerRef.current = window.setTimeout(() => {
      finalizeKickOutcome(
        shotDir,
        diveDir,
        shooter,
        keeper,
        team,
        round,
        variant,
        snapshotKicks
      );
    }, 3000);
  };

  const handleInlineButtonClick = (msgId: string, btn: InlineButton) => {
    if (btn.action.type === 'DISTRIBUTE') {
      if (phase !== 'DISTRIBUTE_CHOICE') return;
      setMessages((prev) =>
        prev.map((m) => (m.id === msgId ? { ...m, buttonsDisabled: true } : m))
      );

      if (btn.action.method === 'random') {
        const shuffled = [...players];
        for (let i = shuffled.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        const half = Math.ceil(shuffled.length / 2);
        const redCount = half;
        const blueCount = shuffled.length - half;
        const updated: BotPlayer[] = shuffled.map((p, idx) => {
          const team: TeamId = idx < half ? 'red' : 'blue';
          const indexInTeam = idx < half ? idx : idx - half;
          const teamSize = team === 'red' ? redCount : blueCount;
          return {
            ...p,
            team,
            role: teamSize === 1 ? 'both' : indexInTeam === 0 ? 'goalkeeper' : 'shooter',
          };
        });
        setPlayers(updated);
        setPhase('READY_TO_START');
        appendMessages(
          makeMsg(
            'bot',
            'بوت البلنتيات ⚽',
            formatRosterSummary(
              updated,
              `📋 تم التوزيع العشوائي (${
                gameVariant === 'advanced' ? 'البلنتيات المتطورة 🔥' : 'مباراة البلنتيات'
              }) ⚽🥅`
            )
          )
        );
      } else {
        setPhase('MANUAL_ASSIGN');
        const listLines = players.map((p) => `${p.lobbyIndex}. ${p.name}`).join('\n');
        appendMessages(
          makeMsg(
            'bot',
            'بوت البلنتيات ⚽',
            [
              '📋 توزيع اللاعبين يدوياً للبلنتيات:',
              '',
              listLines,
              '',
              'يرجى استخدام الأوامر التالية:',
              '• .احمر رقم رقم لضم اللاعبين للأحمر',
              '• .ازرق رقم رقم لضم اللاعبين للأزرق',
              '',
              '🛡️ لتحديد الحارس يدوياً: ضع * جنب رقمه',
              'مثال: .احمر 2 1* (اللاعب 1 حارس، اللاعب 2 مسدد)',
            ].join('\n')
          )
        );
      }
      return;
    }

    if (btn.action.type === 'PICK_DIR') {
      if (phase !== 'SHOOTOUT_PICK' || msgId !== activeCardMsgId) return;
      if (!activeShooter || !activeKeeper) return;

      const chosenDir = btn.action.dir;

      // In vs-bot modes:
      // - If human is Shooter (pendingShotDir === null): human picks shot, bot picks keeper dive -> 3s suspense!
      // - If human is Goalkeeper (pendingShotDir !== null): bot already picked shot, human picks dive -> 3s suspense!
      if (controlMode === 'bot-play-red' || controlMode === 'bot-play-blue') {
        if (pendingShotDir === null) {
          const botDive = randomDir(gameVariant);
          setPendingShotDir(chosenDir);
          setPendingDiveDir(botDive);
          triggerSuspenseThenOutcome(
            msgId,
            chosenDir,
            botDive,
            activeShooter,
            activeKeeper,
            kickingTeam,
            roundNumber,
            gameVariant
          );
        } else if (pendingDiveDir === null) {
          setPendingDiveDir(chosenDir);
          triggerSuspenseThenOutcome(
            msgId,
            pendingShotDir,
            chosenDir,
            activeShooter,
            activeKeeper,
            kickingTeam,
            roundNumber,
            gameVariant
          );
        }
        return;
      }

      // Manual two-tap turn: 1st click = Shooter, 2nd click = Goalkeeper -> 3s suspense!
      if (pendingShotDir === null) {
        setPendingShotDir(chosenDir);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msgId
              ? {
                  ...m,
                  text: buildKickCaption(
                    roundNumber,
                    kickingTeam,
                    activeShooter,
                    activeKeeper,
                    true,
                    false,
                    redScore,
                    blueScore,
                    kicks.filter((k) => k.kickingTeam === 'red').length,
                    kicks.filter((k) => k.kickingTeam === 'blue').length,
                    gameVariant
                  ),
                }
              : m
          )
        );
      } else if (pendingDiveDir === null) {
        setPendingDiveDir(chosenDir);
        triggerSuspenseThenOutcome(
          msgId,
          pendingShotDir,
          chosenDir,
          activeShooter,
          activeKeeper,
          kickingTeam,
          roundNumber,
          gameVariant
        );
      }
    }
  };

  const handleManualTeamCommand = (team: TeamId, argsText: string) => {
    if (phase !== 'MANUAL_ASSIGN' && phase !== 'READY_TO_START') {
      appendMessages(
        makeMsg('bot', 'بوت البلنتيات ⚽', '⚠️ اكتب (.وزع) واختر «يدوي» أولاً لتوزيع اللاعبين.')
      );
      return;
    }

    const tokens = argsText.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) {
      appendMessages(
        makeMsg(
          'bot',
          'بوت البلنتيات ⚽',
          `⚠️ حدد أرقام اللاعبين بعد الأمر. مثال: ${team === 'red' ? '.احمر' : '.ازرق'} 2 1*`
        )
      );
      return;
    }

    const updates = new Map<number, { team: TeamId; role: 'goalkeeper' | 'shooter' }>();
    for (const raw of tokens) {
      const isKeeper = raw.includes('*');
      const num = parseInt(raw.replace(/\*/g, ''), 10);
      if (!Number.isNaN(num)) {
        updates.set(num, {
          team,
          role: isKeeper ? 'goalkeeper' : 'shooter',
        });
      }
    }

    if (updates.size === 0) {
      appendMessages(makeMsg('bot', 'بوت البلنتيات ⚽', '⚠️ لم يتم التعرف على أرقام لاعبين صحيحة.'));
      return;
    }

    const rawUpdated = players.map((p) => {
      const u = updates.get(p.lobbyIndex);
      return u ? { ...p, team: u.team, role: u.role } : p;
    });

    const redCount = rawUpdated.filter((p) => p.team === 'red').length;
    const blueCount = rawUpdated.filter((p) => p.team === 'blue').length;

    const updated: BotPlayer[] = rawUpdated.map((p) => {
      if (p.team === 'red') {
        if (redCount === 1) return { ...p, role: 'both' };
        if (p.role === 'both') return { ...p, role: 'shooter' };
      }
      if (p.team === 'blue') {
        if (blueCount === 1) return { ...p, role: 'both' };
        if (p.role === 'both') return { ...p, role: 'shooter' };
      }
      return p;
    });
    setPlayers(updated);

    const rKeepers = updated.filter(
      (p) => p.team === 'red' && (p.role === 'goalkeeper' || p.role === 'both')
    );
    const rShooters = updated.filter(
      (p) => p.team === 'red' && (p.role === 'shooter' || p.role === 'both')
    );
    const bKeepers = updated.filter(
      (p) => p.team === 'blue' && (p.role === 'goalkeeper' || p.role === 'both')
    );
    const bShooters = updated.filter(
      (p) => p.team === 'blue' && (p.role === 'shooter' || p.role === 'both')
    );

    const unassigned = updated.filter((p) => p.team === null);
    const bothTeamsReady =
      rKeepers.length >= 1 &&
      rShooters.length >= 1 &&
      bKeepers.length >= 1 &&
      bShooters.length >= 1;

    if (bothTeamsReady && unassigned.length === 0) {
      setPhase('READY_TO_START');
      appendMessages(
        makeMsg(
          'bot',
          'بوت البلنتيات ⚽',
          formatRosterSummary(updated, '📋 اكتمل التوزيع اليدوي لمباراة البلنتيات ⚽🥅')
        )
      );
    } else {
      const statusLines = [
        `✅ تم تحديث ${team === 'red' ? '🔴 الفريق الأحمر' : '🔵 الفريق الأزرق'}.`,
        '',
        `🔴 الأحمر: ${rShooters.map((p) => p.name).join('، ') || '—'} | 🛡️ ${
          rKeepers.map((p) => p.name).join('، ') || 'بدون حارس'
        }`,
        `🔵 الأزرق: ${bShooters.map((p) => p.name).join('، ') || '—'} | 🛡️ ${
          bKeepers.map((p) => p.name).join('، ') || 'بدون حارس'
        }`,
      ];
      if (unassigned.length > 0) {
        statusLines.push(
          '',
          `المتبقيين بدون فريق: ${unassigned
            .map((p) => `${p.lobbyIndex}. ${p.name}`)
            .join(' | ')}`
        );
      }
      if (bothTeamsReady) {
        setPhase('READY_TO_START');
        statusLines.push('', 'جاهزين للبدء! اكتب .ابدا أو أكمل توزيع البقية.');
      } else {
        statusLines.push(
          '',
          'ملاحظة: إذا كان في الفريق أكثر من لاعب، يجب تحديد حارس بـ * ومسدد بدون * (الحارس لا يسدد والمسدد لا يحرس).'
        );
      }
      appendMessages(makeMsg('bot', 'بوت البلنتيات ⚽', statusLines.join('\n')));
    }
  };

  timeoutHandlerRef.current = () => {
    if (phase !== 'SHOOTOUT_PICK' || !activeCardMsgId || !activeShooter || !activeKeeper) return;

    const cardId = activeCardMsgId;
    setMessages((prev) =>
      prev.map((m) => (m.id === cardId ? { ...m, buttonsDisabled: true } : m))
    );

    if (pendingShotDir === null) {
      finalizeKickOutcome(
        'center',
        'center',
        activeShooter,
        activeKeeper,
        kickingTeam,
        roundNumber,
        gameVariant,
        kicks,
        'shooter-timeout'
      );
    } else {
      finalizeKickOutcome(
        pendingShotDir,
        'center',
        activeShooter,
        activeKeeper,
        kickingTeam,
        roundNumber,
        gameVariant,
        kicks,
        'keeper-timeout'
      );
    }
  };

  useEffect(() => {
    clearCountdownTimer();
    if (phase !== 'SHOOTOUT_PICK' || !activeCardMsgId) {
      setTimeLeft(0);
      return;
    }

    const duration = pendingShotDir === null ? SHOOTER_TIMEOUT_SEC : KEEPER_TIMEOUT_SEC;
    let remaining = duration;
    timeoutTriggeredRef.current = false;
    setTimeLeft(duration);

    countdownIntervalRef.current = window.setInterval(() => {
      remaining -= 1;
      setTimeLeft(Math.max(0, remaining));
      if (remaining <= 0 && !timeoutTriggeredRef.current) {
        timeoutTriggeredRef.current = true;
        clearCountdownTimer();
        timeoutHandlerRef.current();
      }
    }, 1000);

    return () => clearCountdownTimer();
  }, [phase, activeCardMsgId, pendingShotDir]);

  const openLobbyForVariant = (variant: GameVariant, userMsg: ChatMessage, initiatorName: string) => {
    clearAllTimers();
    setGameVariant(variant);
    setAdminName(initiatorName);
    setPlayers([]);
    setKicks([]);
    setRoundNumber(1);
    setKickingTeam('red');
    setRedShooterIdx(0);
    setBlueShooterIdx(0);
    setRedKeeperIdx(0);
    setBlueKeeperIdx(0);
    setPendingShotDir(null);
    setPendingDiveDir(null);
    setActiveCardMsgId(null);
    setFazaaLeft({ red: 2, blue: 2 });
    setFazaaUsedThisKick(false);
    setTimeLeft(0);
    setPhase('LOBBY');

    const title =
      variant === 'advanced'
        ? '🔥 تم فتح تسجيل طور «البلنتيات المتطورة» (5 خيارات + .فزعة للحارس مرتين)!'
        : '⚽ تم فتح تسجيل مباراة البلنتيات!';

    appendMessages(
      userMsg,
      makeMsg(
        'bot',
        'بوت البلنتيات ⚽',
        [
          title,
          `👑 الأدمن المسؤول: ${initiatorName}`,
          '',
          '• للمشاركة اكتب: دخول',
          '• للانسحاب قبل البدء اكتب: .خروج',
          '• بعد دخول اللاعبين (2 فأكثر) يكتب الأدمن: .وزع',
        ].join('\n')
      )
    );
  };

  const streamMediaPreviewList = async (variant: GameVariant, userMsg: ChatMessage) => {
    if (streamAbortRef.current) {
      appendMessages(
        userMsg,
        makeMsg(
          'bot',
          'بوت البلنتيات ⚽',
          '⏳ توجد عملية إرسال قيفات قيد التنفيذ حالياً في هذه المجموعة.\nلإلغائها اكتب: الغاء القيفات'
        )
      );
      return;
    }

    const control = { cancelled: false };
    streamAbortRef.current = control;

    const list = variant === 'advanced' ? ADVANCED_MEDIA_SCENARIOS : CLASSIC_MEDIA_SCENARIOS;
    const modeLabel = variant === 'advanced' ? 'البلنتيات المتطورة' : 'البلنتيات العادية';

    appendMessages(
      userMsg,
      makeMsg(
        'bot',
        'بوت البلنتيات ⚽',
        [
          `🎬 جاري إرسال جميع قيفات ${modeLabel} (${list.length} قيف):`,
          '📌 تحت كل قيف رسالة المكان والتوقع — انسخ الجملة واعمل ريبلاي على القيف إذا حبيت تضيفه أو تبدله.',
          '🛑 للإلغاء في أي لحظة اكتب: الغاء القيفات',
        ].join('\n')
      )
    );

    let sentCount = 0;
    try {
      for (let i = 0; i < list.length; i++) {
        if (control.cancelled) {
          appendMessages(
            makeMsg(
              'bot',
              'بوت البلنتيات ⚽',
              `🛑 تم إيقاف إرسال قيفات ${modeLabel} (${sentCount} / ${list.length}).`
            )
          );
          return;
        }

        const scenario = list[i];
        try {
          await fetch(buildRealPitchGifUrl(scenario.visual));
        } catch {
          // RealTelegramGif handles fallback if offline
        }

        if (control.cancelled) {
          appendMessages(
            makeMsg(
              'bot',
              'بوت البلنتيات ⚽',
              `🛑 تم إيقاف إرسال قيفات ${modeLabel} (${sentCount} / ${list.length}).`
            )
          );
          return;
        }

        appendMessages(
          makeMsg(
            'bot',
            'بوت البلنتيات ⚽',
            `${scenario.label}\n🎯 التوقع: ${scenario.outcomeHint}`,
            {
              pitch: scenario.visual,
              forceShowPitch: true,
              copyText: scenario.label,
            }
          )
        );
        sentCount += 1;
        await new Promise((r) => window.setTimeout(r, 120));
      }

      appendMessages(
        makeMsg(
          'bot',
          'بوت البلنتيات ⚽',
          [
            `✅ تم إرسال جميع قيفات ${modeLabel} (${sentCount} / ${list.length}) مع رسالة المكان والتوقع تحت كل قيف!`,
            '💡 لإضافة أي قيف من عندك: أرسله ثم اعمل ريبلاي عليه بالجملة الموجودة تحت القيف المطلوب.',
          ].join('\n')
        )
      );
    } finally {
      if (streamAbortRef.current === control) {
        streamAbortRef.current = null;
      }
    }
  };

  const streamAutoSeedMedia = async (
    variant: GameVariant,
    forceOverwrite: boolean,
    userMsg: ChatMessage
  ) => {
    if (streamAbortRef.current) {
      appendMessages(
        userMsg,
        makeMsg(
          'bot',
          'بوت البلنتيات ⚽',
          '⏳ توجد عملية إضافة قيفات قيد التنفيذ حالياً في هذه المجموعة.\nلإلغائها اكتب: الغاء اضافة القيفات'
        )
      );
      return;
    }

    const list = variant === 'advanced' ? ADVANCED_MEDIA_SCENARIOS : CLASSIC_MEDIA_SCENARIOS;
    const modeLabel = variant === 'advanced' ? 'البلنتيات المتطورة' : 'البلنتيات العادية';
    const targets = forceOverwrite ? list : list.filter((s) => !boundMediaKeys[s.key]);

    if (targets.length === 0) {
      appendMessages(
        userMsg,
        makeMsg(
          'bot',
          'بوت البلنتيات ⚽',
          `✅ جميع قيفات ${modeLabel} (${list.length}/${list.length}) مضافة ومربوطة في أماكنها بالفعل!\n💡 لإعادة رفعها من جديد اكتب: اعادة اضافة قيفات ${
            variant === 'advanced' ? 'بلنتيات متطورة' : 'بلنتيات'
          }`
        )
      );
      return;
    }

    const control = { cancelled: false };
    streamAbortRef.current = control;

    const statusMsg = makeMsg(
      'bot',
      'بوت البلنتيات ⚽',
      [
        `🚀 بدأت إضافة قيفات ${modeLabel} (GIF سريع وخفيف):`,
        `📦 العدد المطلوب: ${targets.length} من أصل ${list.length}`,
        '⏳ سيتم إرسال كل قيف وحفظه تلقائياً في مكانه فوراً...',
        '🛑 للإلغاء في أي لحظة اكتب: الغاء اضافة القيفات',
      ].join('\n')
    );

    appendMessages(userMsg, statusMsg);

    let savedNow = 0;
    try {
      for (let i = 0; i < targets.length; i++) {
        if (control.cancelled) {
          appendMessages(
            makeMsg(
              'bot',
              'بوت البلنتيات ⚽',
              `🛑 تم إيقاف إضافة قيفات ${modeLabel}.\n✅ تم حفظ ${savedNow} قيف في مكانه قبل الإيقاف.`
            )
          );
          return;
        }

        const scenario = targets[i];
        try {
          await fetch(buildRealPitchGifUrl(scenario.visual));
        } catch {
          // RealTelegramGif handles fallback if offline
        }

        if (control.cancelled) {
          appendMessages(
            makeMsg(
              'bot',
              'بوت البلنتيات ⚽',
              `🛑 تم إيقاف إضافة قيفات ${modeLabel}.\n✅ تم حفظ ${savedNow} قيف في مكانه قبل الإيقاف.`
            )
          );
          return;
        }

        setBoundMediaKeys((prev) => {
          const next = { ...prev, [scenario.key]: true };
          try {
            window.localStorage.setItem(BOUND_MEDIA_STORAGE_KEY, JSON.stringify(next));
          } catch {
            // Ignore storage errors
          }
          return next;
        });

        savedNow += 1;

        appendMessages(
          makeMsg(
            'bot',
            'بوت البلنتيات ⚽',
            `${i + 1}/${targets.length} — ${scenario.label}`,
            {
              pitch: scenario.visual,
              forceShowPitch: true,
            }
          )
        );

        if ((i + 1) % 8 === 0 || i === targets.length - 1) {
          const progressCount = i + 1;
          const savedSnapshot = savedNow;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === statusMsg.id
                ? {
                    ...m,
                    text: [
                      `⏳ جاري إضافة وحفظ قيفات ${modeLabel}...`,
                      `📊 التقدم: ${progressCount} / ${targets.length}`,
                      `✅ تم ربطه بمكانه: ${savedSnapshot}`,
                    ].join('\n'),
                  }
                : m
            )
          );
        }

        await new Promise((r) => window.setTimeout(r, 120));
      }

      appendMessages(
        makeMsg(
          'bot',
          'بوت البلنتيات ⚽',
          [
            `✅ اكتمل إرسال وحفظ قيفات ${modeLabel} كل واحد في مكانه!`,
            `📥 تم حفظ الآن: ${savedNow} قيف (GIF)`,
            `🗄️ الإجمالي المحفوظ والجاهز باللعبة: ${list.length} / ${list.length}`,
            '🏆 ملاحظة: قيف الفوز يُولّد تلقائياً عند نهاية المباراة بعدد وأسماء لاعبي الفريق الفائز.',
          ].join('\n')
        )
      );
    } finally {
      if (streamAbortRef.current === control) {
        streamAbortRef.current = null;
      }
    }
  };

  const handleCommand = (rawText: string, senderOverride?: string) => {
    const trimmed = rawText.trim();
    if (!trimmed) return;

    const sender = senderOverride ?? (activeSender.trim() || 'لاعب');
    const userMsg = makeMsg('user', sender, trimmed);

    const normTrimmed = trimmed
      .replace(/^\.+/, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/\s+/g, ' ')
      .trim();

    if (
      normTrimmed === 'الغاء اضافه القيفات' ||
      normTrimmed === 'ايقاف اضافه القيفات' ||
      normTrimmed === 'الغاء ارسال القيفات' ||
      normTrimmed === 'الغاء القيفات' ||
      normTrimmed === 'ايقاف القيفات'
    ) {
      if (!streamAbortRef.current) {
        appendMessages(
          userMsg,
          makeMsg('bot', 'بوت البلنتيات ⚽', 'ℹ️ لا توجد عملية إرسال أو إضافة قيفات قيد التشغيل حالياً.')
        );
        return;
      }
      streamAbortRef.current.cancelled = true;
      appendMessages(userMsg);
      return;
    }

    // 0A-auto. اضافة / اعادة اضافة قيفات بلنتيات / بلنتيات متطورة
    if (
      normTrimmed === 'اضافه قيفات بلنتيات' ||
      normTrimmed === 'اضافه قيفات البلنتيات' ||
      normTrimmed === 'اضافه قيفات بلنتيات العاديه' ||
      normTrimmed === 'اضافه قيفات البلنتيات العاديه' ||
      normTrimmed === 'اعاده اضافه قيفات بلنتيات' ||
      normTrimmed === 'اعاده اضافه قيفات البلنتيات' ||
      normTrimmed === 'اعاده اضافه قيفات بلنتيات العاديه'
    ) {
      void streamAutoSeedMedia('classic', normTrimmed.startsWith('اعاده'), userMsg);
      return;
    }

    if (
      normTrimmed === 'اضافه قيفات بلنتيات متطوره' ||
      normTrimmed === 'اضافه قيفات البلنتيات المتطوره' ||
      normTrimmed === 'اضافه قيفات متطوره' ||
      normTrimmed === 'اضافه قيفات المتطوره' ||
      normTrimmed === 'اعاده اضافه قيفات بلنتيات متطوره' ||
      normTrimmed === 'اعاده اضافه قيفات البلنتيات المتطوره' ||
      normTrimmed === 'اعاده اضافه قيفات متطوره' ||
      normTrimmed === 'اعاده اضافه قيفات المتطوره'
    ) {
      void streamAutoSeedMedia('advanced', normTrimmed.startsWith('اعاده'), userMsg);
      return;
    }

    // 0A-delete. حذف قيفات بلنتيات / حذف قيفات متطورة / حذف قيفات بلنتيات والمتطورة
    if (
      normTrimmed === 'حذف قيفات بلنتيات والمتطوره' ||
      normTrimmed === 'حذف قيفات البلنتيات والمتطوره' ||
      normTrimmed === 'حذف قيفات بلنتيات ومتطوره' ||
      normTrimmed === 'حذف قيفات البلنتيات الثنتين' ||
      normTrimmed === 'حذف كل القيفات' ||
      normTrimmed === 'حذف جميع قيفات البلنتيات'
    ) {
      if (streamAbortRef.current) streamAbortRef.current.cancelled = true;
      setBoundMediaKeys({});
      try {
        window.localStorage.setItem(BOUND_MEDIA_STORAGE_KEY, JSON.stringify({}));
      } catch {
        // Ignore storage errors
      }
      appendMessages(
        userMsg,
        makeMsg(
          'bot',
          'بوت البلنتيات ⚽',
          '🗑️ تم حذف جميع قيفات البلنتيات العادية والمتطورة من البوت بنجاح.'
        )
      );
      return;
    }

    if (
      normTrimmed === 'حذف قيفات بلنتيات' ||
      normTrimmed === 'حذف قيفات البلنتيات' ||
      normTrimmed === 'حذف قيفات بلنتيات العاديه' ||
      normTrimmed === 'حذف قيفات البلنتيات العاديه' ||
      normTrimmed === 'حذف كل قيفات بلنتيات'
    ) {
      if (streamAbortRef.current) streamAbortRef.current.cancelled = true;
      setBoundMediaKeys((prev) => {
        const next = { ...prev };
        for (const s of CLASSIC_MEDIA_SCENARIOS) delete next[s.key];
        try {
          window.localStorage.setItem(BOUND_MEDIA_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Ignore storage errors
        }
        return next;
      });
      appendMessages(
        userMsg,
        makeMsg(
          'bot',
          'بوت البلنتيات ⚽',
          '🗑️ تم حذف جميع قيفات البلنتيات العادية من قاعدة البيانات بنجاح.'
        )
      );
      return;
    }

    if (
      normTrimmed === 'حذف قيفات بلنتيات متطوره' ||
      normTrimmed === 'حذف قيفات البلنتيات المتطوره' ||
      normTrimmed === 'حذف قيفات متطوره' ||
      normTrimmed === 'حذف قيفات المتطوره'
    ) {
      if (streamAbortRef.current) streamAbortRef.current.cancelled = true;
      setBoundMediaKeys((prev) => {
        const next = { ...prev };
        for (const s of ADVANCED_MEDIA_SCENARIOS) delete next[s.key];
        try {
          window.localStorage.setItem(BOUND_MEDIA_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Ignore storage errors
        }
        return next;
      });
      appendMessages(
        userMsg,
        makeMsg(
          'bot',
          'بوت البلنتيات ⚽',
          '🗑️ تم حذف جميع قيفات البلنتيات المتطورة من قاعدة البيانات بنجاح.'
        )
      );
      return;
    }

    if (normTrimmed === 'حاله قيفات البلنتيات' || normTrimmed === 'حاله القيفات') {
      const classicBound = CLASSIC_MEDIA_SCENARIOS.filter((s) => boundMediaKeys[s.key]).length;
      const advBound = ADVANCED_MEDIA_SCENARIOS.filter((s) => boundMediaKeys[s.key]).length;
      appendMessages(
        userMsg,
        makeMsg(
          'bot',
          'بوت البلنتيات ⚽',
          [
            '📦 حالة قيفات لعبة البلنتيات:',
            `⚽ البلنتيات العادية: ${classicBound} / ${CLASSIC_MEDIA_SCENARIOS.length}`,
            `🔥 البلنتيات المتطورة: ${advBound} / ${ADVANCED_MEDIA_SCENARIOS.length}`,
            '',
            '• اكتب اضافة قيفات بلنتيات لإرسال وحفظ قيفات العادية تلقائياً',
            '• اكتب اضافة قيفات بلنتيات متطورة لإرسال وحفظ قيفات المتطورة تلقائياً',
            '• اكتب حذف قيفات بلنتيات أو حذف قيفات متطورة لحذفها',
            '• أو اكتب قيفات البلنتيات / قيفات البلنتيات المتطورة لإرسالها قيفاً قيفاً',
          ].join('\n')
        )
      );
      return;
    }

    // Compact checklist gallery when specifically asking for قائمة
    if (normTrimmed === 'قائمه قيفات البلنتيات' || normTrimmed === 'قائمه قيفات بلنتيات') {
      appendMessages(
        userMsg,
        makeMsg(
          'bot',
          'بوت البلنتيات ⚽',
          '📋 قائمة قيفات البلنتيات العادية (24 قيف):',
          { mediaGalleryVariant: 'classic' }
        )
      );
      return;
    }

    if (
      normTrimmed === 'قائمه قيفات البلنتيات المتطوره' ||
      normTrimmed === 'قائمه قيفات بلنتيات متطوره' ||
      normTrimmed === 'قائمه قيفات متطوره'
    ) {
      appendMessages(
        userMsg,
        makeMsg(
          'bot',
          'بوت البلنتيات ⚽',
          '📋 قائمة قيفات البلنتيات المتطورة (56 قيف):',
          { mediaGalleryVariant: 'advanced' }
        )
      );
      return;
    }

    // 0A. قيفات البلنتيات / قيفات البلنتيات المتطورة -> Stream all real GIFs 1-by-1 exactly like Telegram
    if (
      normTrimmed === 'قيفات البلنتيات' ||
      normTrimmed === 'قيفات بلنتيات' ||
      normTrimmed === 'قيفات بلنتيات العاديه' ||
      normTrimmed === 'قيفات البلنتيات العاديه'
    ) {
      void streamMediaPreviewList('classic', userMsg);
      return;
    }

    if (
      normTrimmed === 'قيفات البلنتيات المتطوره' ||
      normTrimmed === 'قيفات بلنتيات متطوره' ||
      normTrimmed === 'قيفات متطوره' ||
      normTrimmed === 'قيفات المتطوره'
    ) {
      void streamMediaPreviewList('advanced', userMsg);
      return;
    }

    // 0B. Test manual reply-to-GIF label binding inside the simulator
    const matchedScenario = findScenarioByReplyText(trimmed);
    if (matchedScenario) {
      setBoundMediaKeys((prev) => {
        const next = { ...prev, [matchedScenario.key]: true };
        try {
          window.localStorage.setItem(BOUND_MEDIA_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Ignore storage errors
        }
        return next;
      });
      appendMessages(
        userMsg,
        makeMsg(
          'bot',
          'بوت البلنتيات ⚽',
          `✅ تمت تجربة ربط المشهد يدوياً:\n🎬 ${matchedScenario.label}\n(في تيليجرام، اعمل ريبلاي على القيف/الفيديو بهذه الجملة ليحفظه البوت فورياً في قاعدة البيانات)`
        )
      );
      return;
    }

    // 1A. بلنتيات متطورة / البلنتيات المتطورة -> Advanced 5-option mode
    if (trimmed === 'بلنتيات متطورة' || trimmed === 'البلنتيات المتطورة') {
      openLobbyForVariant('advanced', userMsg, sender);
      return;
    }

    // 1B. بلنتيات -> Classic 3-option mode
    if (trimmed === 'بلنتيات') {
      openLobbyForVariant('classic', userMsg, sender);
      return;
    }

    // 2. دخول (أو دخول اسم)
    if (trimmed === 'دخول' || trimmed.startsWith('دخول ')) {
      if (phase !== 'LOBBY' && phase !== 'DISTRIBUTE_CHOICE' && phase !== 'MANUAL_ASSIGN') {
        appendMessages(
          userMsg,
          makeMsg(
            'bot',
            'بوت البلنتيات ⚽',
            phase === 'IDLE' || phase === 'MATCH_OVER'
              ? '⚠️ لا توجد مباراة مفتوحة الآن. اكتب (بلنتيات) أو (بلنتيات متطورة) أولاً.'
              : '⚠️ المباراة بدأت بالفعل! انتظر الجولة القادمة.'
          )
        );
        return;
      }

      const customName = trimmed.startsWith('دخول ') ? trimmed.slice(5).trim() : '';
      const playerName = customName || sender;
      if (players.some((p) => p.name.toLowerCase() === playerName.toLowerCase())) {
        appendMessages(
          userMsg,
          makeMsg('bot', 'بوت البلنتيات ⚽', `ℹ️ اللاعب (${playerName}) مسجل بالفعل في القائمة!`)
        );
        return;
      }

      const nextList: BotPlayer[] = [
        ...players,
        {
          id: `p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          lobbyIndex: players.length + 1,
          name: playerName,
          team: null,
          role: null,
        },
      ];
      setPlayers(nextList);

      appendMessages(
        userMsg,
        makeMsg(
          'bot',
          'بوت البلنتيات ⚽',
          [
            `✅ تم دخول ${playerName} (العدد الآن: ${nextList.length})`,
            nextList.map((p) => `${p.lobbyIndex}. ${p.name}`).join('\n'),
          ].join('\n\n')
        )
      );
      return;
    }

    // 3. .خروج (أو .خروج اسم)
    if (phase !== 'SUSPENSE_WAIT' && (trimmed === '.خروج' || trimmed.startsWith('.خروج '))) {
      if (phase === 'SHOOTOUT_PICK' || phase === 'ROUND_RESULT') {
        appendMessages(
          userMsg,
          makeMsg('bot', 'بوت البلنتيات ⚽', '⚠️ لا يمكن الخروج بعد بدء ركلات الترجيح!')
        );
        return;
      }
      const targetName = trimmed.startsWith('.خروج ') ? trimmed.slice(6).trim() : sender;
      const exists = players.some((p) => p.name.toLowerCase() === targetName.toLowerCase());
      if (!exists) {
        appendMessages(
          userMsg,
          makeMsg('bot', 'بوت البلنتيات ⚽', `ℹ️ (${targetName}) غير موجود في قائمة المباراة.`)
        );
        return;
      }

      const filtered = players
        .filter((p) => p.name.toLowerCase() !== targetName.toLowerCase())
        .map((p, idx) => ({ ...p, lobbyIndex: idx + 1 }));
      setPlayers(filtered);
      if (phase === 'READY_TO_START' || phase === 'MANUAL_ASSIGN') {
        setPhase('LOBBY');
      }

      appendMessages(
        userMsg,
        makeMsg(
          'bot',
          'بوت البلنتيات ⚽',
          `🚪 خرج ${targetName} من المباراة. المتبقيين (${filtered.length}): ${
            filtered.map((p) => p.name).join('، ') || 'لا أحد'
          }`
        )
      );
      return;
    }

    // 4. .وزع -> Two inline buttons (عشوائي / يدوي)
    if (trimmed === '.وزع') {
      if (players.length < 2) {
        appendMessages(
          userMsg,
          makeMsg(
            'bot',
            'بوت البلنتيات ⚽',
            `⚠️ العدد الحالي (${players.length}) لا يكفي! نحتاج لاعبين (2) على الأقل للبدء.\nيمكنك الضغط على «دخول 2 لاعبين» للتجربة السريعة.`
          )
        );
        return;
      }

      setPhase('DISTRIBUTE_CHOICE');
      appendMessages(
        userMsg,
        makeMsg('bot', 'بوت البلنتيات ⚽', `⚖️ اختر طريقة توزيع الـ ${players.length} لاعبين:`, {
          inlineButtons: [
            {
              id: 'dist-random',
              label: '🎲 عشوائي',
              action: { type: 'DISTRIBUTE', method: 'random' },
              variant: 'neutral',
            },
            {
              id: 'dist-manual',
              label: '✍️ يدوي',
              action: { type: 'DISTRIBUTE', method: 'manual' },
              variant: 'neutral',
            },
          ],
          buttonsDisabled: false,
        })
      );
      return;
    }

    // 5. .احمر & .ازرق manual commands
    if (trimmed.startsWith('.احمر')) {
      appendMessages(userMsg);
      handleManualTeamCommand('red', trimmed.slice(5));
      return;
    }
    if (trimmed.startsWith('.ازرق')) {
      appendMessages(userMsg);
      handleManualTeamCommand('blue', trimmed.slice(5));
      return;
    }

    // 6. .ابدا -> Start penalty shootout
    if (trimmed === '.ابدا' || trimmed === '.ابدأ') {
      if (
        redShooters.length < 1 ||
        redKeepers.length < 1 ||
        blueShooters.length < 1 ||
        blueKeepers.length < 1
      ) {
        appendMessages(
          userMsg,
          makeMsg(
            'bot',
            'بوت البلنتيات ⚽',
            '⚠️ لا يمكن البدء! تأكد من توزيع الفريقين عبر (.وزع) بحيث يملك كل فريق حارساً ومسددين.'
          )
        );
        return;
      }

      clearAllTimers();
      setRoundNumber(1);
      setKickingTeam('red');
      setRedShooterIdx(0);
      setBlueShooterIdx(0);
      setRedKeeperIdx(0);
      setBlueKeeperIdx(0);
      setKicks([]);
      setFazaaLeft({ red: 2, blue: 2 });
      setFazaaUsedThisKick(false);

      appendMessages(userMsg);
      launchKickMessage(1, 'red', redShooters[0], blueKeepers[0], 0, 0, 0, 0, gameVariant);
      return;
    }

    // 6B. .فزعة -> Advanced-mode Goalkeeper Lifesaver Hint (2 uses per team per match)
    if (trimmed === '.فزعة') {
      if (gameVariant !== 'advanced') {
        appendMessages(
          userMsg,
          makeMsg('bot', 'بوت البلنتيات ⚽', '⚠️ أمر (.فزعة) متاح فقط في طور البلنتيات المتطورة!')
        );
        return;
      }
      if (phase !== 'SHOOTOUT_PICK') {
        appendMessages(
          userMsg,
          makeMsg('bot', 'بوت البلنتيات ⚽', '⚠️ أمر (.فزعة) يُستخدم فقط أثناء اختيار الحارس في ركلة جارية!')
        );
        return;
      }
      if (pendingShotDir === null) {
        appendMessages(
          userMsg,
          makeMsg('bot', 'بوت البلنتيات ⚽', '⏳ انتظر حتى يختار المسدد زاوية التسديدة أولاً، ثم اكتب (.فزعة)!')
        );
        return;
      }
      if (fazaaUsedThisKick) {
        appendMessages(
          userMsg,
          makeMsg('bot', 'بوت البلنتيات ⚽', '⚠️ تم استخدام (.فزعة) بالفعل في هذه الركلة!')
        );
        return;
      }

      const defendingTeam: TeamId = kickingTeam === 'red' ? 'blue' : 'red';
      const remaining = fazaaLeft[defendingTeam];
      if (remaining <= 0) {
        appendMessages(
          userMsg,
          makeMsg(
            'bot',
            'بوت البلنتيات ⚽',
            `❌ نفدت محاولات (.فزعة) لحارس ${
              defendingTeam === 'red' ? '🔴 الفريق الأحمر' : '🔵 الفريق الأزرق'
            } في هذه المباراة!`
          )
        );
        return;
      }

      const wrongPool = shuffleArray(ADVANCED_DIRS.filter((d) => d !== pendingShotDir));
      // 15% chance to remove 3 options (leave 2 choices); 85% chance to remove 2 options (leave 3 choices)
      const wrongCount = Math.random() < 0.15 ? 1 : 2;
      const hintDirs = shuffleArray([pendingShotDir, ...wrongPool.slice(0, wrongCount)]);
      const nextRemaining = remaining - 1;

      setFazaaLeft((prev) => ({ ...prev, [defendingTeam]: nextRemaining }));
      setFazaaUsedThisKick(true);

      appendMessages(
        userMsg,
        makeMsg(
          'bot',
          'بوت البلنتيات ⚽',
          [
            `🆘 فزعة الحارس (${activeKeeper?.name ?? 'الحارس'}) — المتبقي ${nextRemaining}/2:`,
            `التسديدة بين: ${hintDirs.map((d) => DIR_ARABIC[d]).join(' - ')}`,
          ].join('\n')
        )
      );
      return;
    }

    // 6C. .انهاء -> Admin-only manual termination with no winner
    if (trimmed === '.انهاء' || trimmed === '.إنهاء') {
      if (phase === 'IDLE') {
        appendMessages(
          userMsg,
          makeMsg('bot', 'بوت البلنتيات ⚽', 'ℹ️ لا توجد مباراة نشطة حالياً لإنهائها.')
        );
        return;
      }
      if (adminName && sender.trim().toLowerCase() !== adminName.trim().toLowerCase()) {
        appendMessages(
          userMsg,
          makeMsg(
            'bot',
            'بوت البلنتيات ⚽',
            `⛔ أمر (.انهاء) متاح فقط للأدمن الذي بدأ المباراة (${adminName}).`
          )
        );
        return;
      }

      clearAllTimers();
      setMessages((prev) => [
        ...prev.map((m) => (m.inlineButtons ? { ...m, buttonsDisabled: true } : m)),
        userMsg,
        makeMsg(
          'bot',
          'بوت البلنتيات ⚽',
          `🛑 تم إنهاء المباراة يدوياً بواسطة الأدمن (${adminName ?? sender}) بدون فوز أي فريق.\nاكتب (بلنتيات) أو (بلنتيات متطورة) لبدء لعبة جديدة.`
        ),
      ]);
      setPhase('IDLE');
      setPlayers([]);
      setKicks([]);
      setPendingShotDir(null);
      setPendingDiveDir(null);
      setActiveCardMsgId(null);
      setTimeLeft(0);
      setFazaaLeft({ red: 2, blue: 2 });
      setFazaaUsedThisKick(false);
      setAdminName(null);
      return;
    }

    // 7. .كمل -> Next kick in strict alternating order (Red -> Blue -> Red -> Blue...)
    if (trimmed === '.كمل') {
      if (phase !== 'ROUND_RESULT') {
        appendMessages(
          userMsg,
          makeMsg('bot', 'بوت البلنتيات ⚽', 'ℹ️ لا توجد ركلة معلقة للمتابعة الآن.')
        );
        return;
      }

      let nextRound = roundNumber;
      let nextTeam: TeamId;
      let nextRSIdx = redShooterIdx;
      let nextBSIdx = blueShooterIdx;
      let nextRKIdx = redKeeperIdx;
      let nextBKIdx = blueKeeperIdx;

      if (kickingTeam === 'red') {
        nextRSIdx = redShooterIdx + 1;
        nextBKIdx = blueKeeperIdx + 1;
        nextTeam = 'blue';
      } else {
        nextBSIdx = blueShooterIdx + 1;
        nextRKIdx = redKeeperIdx + 1;
        nextTeam = 'red';
        nextRound = roundNumber + 1;
      }

      setRedShooterIdx(nextRSIdx);
      setBlueShooterIdx(nextBSIdx);
      setRedKeeperIdx(nextRKIdx);
      setBlueKeeperIdx(nextBKIdx);
      setKickingTeam(nextTeam);
      setRoundNumber(nextRound);

      const nextShooter =
        nextTeam === 'red'
          ? redShooters[nextRSIdx % redShooters.length]
          : blueShooters[nextBSIdx % blueShooters.length];
      const nextKeeper =
        nextTeam === 'red'
          ? blueKeepers[nextBKIdx % blueKeepers.length]
          : redKeepers[nextRKIdx % redKeepers.length];

      appendMessages(userMsg);
      launchKickMessage(
        nextRound,
        nextTeam,
        nextShooter,
        nextKeeper,
        redScore,
        blueScore,
        kicks.filter((k) => k.kickingTeam === 'red').length,
        kicks.filter((k) => k.kickingTeam === 'blue').length,
        gameVariant
      );
      return;
    }

    // Normal group chat message
    appendMessages(userMsg);
  };

  const quickAddPlayersList = (namesList: string[]) => {
    clearAllTimers();
    const nextList: BotPlayer[] = namesList.map((name, idx) => ({
      id: `sample-${name}-${idx}-${Date.now()}`,
      lobbyIndex: idx + 1,
      name,
      team: null,
      role: null,
    }));

    if (!adminName) {
      setAdminName(activeSender.trim() || 'الأدمن');
    }
    setPhase('LOBBY');
    setKicks([]);
    setRoundNumber(1);
    setKickingTeam('red');
    setPendingShotDir(null);
    setPendingDiveDir(null);
    setActiveCardMsgId(null);
    setFazaaLeft({ red: 2, blue: 2 });
    setFazaaUsedThisKick(false);
    setTimeLeft(0);
    setPlayers(nextList);

    appendMessages(
      makeMsg(
        'bot',
        'بوت البلنتيات ⚽',
        [
          `✅ تم تسجيل ${nextList.length} لاعبين:`,
          nextList.map((p) => `${p.lobbyIndex}. ${p.name}`).join('\n'),
          '',
          'الآن اكتب (.وزع) لاختيار التوزيع العشوائي أو اليدوي.',
        ].join('\n')
      )
    );
  };

  const defendingTeamForKick: TeamId = kickingTeam === 'red' ? 'blue' : 'red';
  const canUseFazaa =
    gameVariant === 'advanced' &&
    phase === 'SHOOTOUT_PICK' &&
    pendingShotDir !== null &&
    pendingDiveDir === null &&
    !fazaaUsedThisKick &&
    fazaaLeft[defendingTeamForKick] > 0;

  const timerRoleLabel =
    phase === 'SHOOTOUT_PICK'
      ? pendingShotDir === null
        ? 'مهلة المسدد'
        : 'مهلة الحارس'
      : null;

  const quickChips = useMemo(() => {
    if (phase === 'IDLE' || phase === 'MATCH_OVER') {
      return ['بلنتيات', 'بلنتيات متطورة', 'قيفات البلنتيات', 'قيفات البلنتيات المتطورة'];
    }
    if (phase === 'LOBBY') {
      return players.length >= 2 ? ['دخول', '.خروج', '.وزع'] : ['دخول', '.خروج'];
    }
    if (phase === 'DISTRIBUTE_CHOICE') return ['.وزع'];
    if (phase === 'MANUAL_ASSIGN') {
      return players.length === 2
        ? ['.احمر 1', '.ازرق 2', '.ابدا']
        : ['.احمر 2 1*', '.ازرق 4 3*', '.ابدا'];
    }
    if (phase === 'READY_TO_START') return ['.ابدا'];
    if (phase === 'SHOOTOUT_PICK') return canUseFazaa ? ['.فزعة'] : [];
    if (phase === 'ROUND_RESULT') return ['.كمل'];
    return [];
  }, [phase, players.length, canUseFazaa]);

  const roleActionHint = useMemo(() => {
    if (phase === 'SUSPENSE_WAIT') {
      return '⏳ جاري تنفيذ الركلة... ترقب النتيجة بعد لحظات!';
    }
    if (phase !== 'SHOOTOUT_PICK' || !activeShooter || !activeKeeper) return null;
    const timerTag = timeLeft > 0 ? ` — ⏳ ${timeLeft}ث` : '';
    if (controlMode === 'manual-both') {
      return pendingShotDir === null
        ? `الضغطة 1: المسدد (${activeShooter.name}) يختار زاوية التسديد${timerTag}`
        : `الضغطة 2: الحارس (${activeKeeper.name}) يختار زاوية التصدي${timerTag}`;
    }
    const humanIsShooting =
      (controlMode === 'bot-play-red' && kickingTeam === 'red') ||
      (controlMode === 'bot-play-blue' && kickingTeam === 'blue');
    return humanIsShooting
      ? `دورك كمسدد (${activeShooter.name}): اختر زاوية التسديد${timerTag}`
      : `دورك كحارس (${activeKeeper.name}): اختر زاوية التصدي للكرة!${timerTag}`;
  }, [phase, activeShooter, activeKeeper, controlMode, pendingShotDir, kickingTeam, timeLeft]);

  const renderInlineButtons = (msg: ChatMessage) => {
    if (!msg.inlineButtons || msg.inlineButtons.length === 0) return null;

    const btnStyle = (variant: InlineButton['variant']) => {
      if (msg.buttonsDisabled) return 'bg-slate-800/70 text-slate-500 cursor-not-allowed';
      switch (variant) {
        case 'red':
          return 'bg-[#D96B62] hover:bg-[#E07A72] text-white cursor-pointer shadow-sm';
        case 'green':
          return 'bg-[#4CAF6A] hover:bg-[#59BD77] text-white cursor-pointer shadow-sm';
        case 'blue':
          return 'bg-[#5B9BD5] hover:bg-[#6CA9E0] text-white cursor-pointer shadow-sm';
        case 'amber':
          return 'bg-[#D99B26] hover:bg-[#E5A935] text-white cursor-pointer shadow-sm';
        case 'purple':
          return 'bg-[#7C6AC4] hover:bg-[#8B7AD0] text-white cursor-pointer shadow-sm';
        default:
          return 'bg-[#233242] hover:bg-[#2C3E52] text-white border border-slate-700 cursor-pointer shadow-sm';
      }
    };

    // Advanced 5-button spatial layout: Row 1 = 2 top corners; Row 2 = bottom-right, center, bottom-left
    if (msg.isAdvancedGrid && msg.inlineButtons.length === 5) {
      const topRow = msg.inlineButtons.slice(0, 2);
      const bottomRow = msg.inlineButtons.slice(2, 5);
      return (
        <div className="w-full max-w-[92%] sm:max-w-[540px] mt-1.5 space-y-1.5">
          <div className="grid grid-cols-2 gap-1.5">
            {topRow.map((btn) => (
              <button
                key={btn.id}
                type="button"
                disabled={msg.buttonsDisabled}
                onClick={() => handleInlineButtonClick(msg.id, btn)}
                className={`min-h-[44px] px-3 py-2 rounded-xl font-display font-bold text-sm sm:text-base transition-colors flex items-center justify-center gap-1.5 ${btnStyle(
                  btn.variant
                )}`}
              >
                {btn.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {bottomRow.map((btn) => (
              <button
                key={btn.id}
                type="button"
                disabled={msg.buttonsDisabled}
                onClick={() => handleInlineButtonClick(msg.id, btn)}
                className={`min-h-[44px] px-2.5 py-2 rounded-xl font-display font-bold text-xs sm:text-sm transition-colors flex items-center justify-center gap-1 ${btnStyle(
                  btn.variant
                )}`}
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>
      );
    }

    return (
      <div
        className={`w-full max-w-[92%] sm:max-w-[540px] mt-1.5 grid gap-1.5 ${
          msg.inlineButtons.length === 2 ? 'grid-cols-2' : 'grid-cols-3'
        }`}
      >
        {msg.inlineButtons.map((btn) => (
          <button
            key={btn.id}
            type="button"
            disabled={msg.buttonsDisabled}
            onClick={() => handleInlineButtonClick(msg.id, btn)}
            className={`min-h-[44px] px-3 py-2 rounded-xl font-display font-bold text-sm sm:text-base transition-colors flex items-center justify-center gap-1.5 ${btnStyle(
              btn.variant
            )}`}
          >
            {btn.label}
          </button>
        ))}
      </div>
    );
  };

  return (
    <div className="h-screen bg-[#0E1621] text-slate-100 flex overflow-hidden">
      {/* Desktop Sidebar */}
      <div className="hidden lg:block w-80 shrink-0 h-full">
        <BotSidePanel
          phase={phase}
          gameVariant={gameVariant}
          players={players}
          activeSender={activeSender}
          onChangeActiveSender={setActiveSender}
          controlMode={controlMode}
          onChangeControlMode={setControlMode}
          redScore={redScore}
          blueScore={blueScore}
          roundNumber={roundNumber}
          totalRounds={totalRounds}
          onChangeTotalRounds={setTotalRounds}
          kickingTeam={kickingTeam}
          activeShooterName={activeShooter?.name ?? null}
          activeKeeperName={activeKeeper?.name ?? null}
          adminName={adminName}
          fazaaLeft={fazaaLeft}
          canUseFazaa={canUseFazaa}
          timeLeft={timeLeft}
          timerRoleLabel={timerRoleLabel}
          onQuickAddTwoPlayers={() => quickAddPlayersList(TWO_PLAYERS)}
          onQuickAddSixPlayers={() => quickAddPlayersList(SIX_PLAYERS)}
          onSendCommand={(cmd) => handleCommand(cmd)}
        />
      </div>

      {/* Mobile Sidebar Drawer */}
      {mobileSidebarOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 lg:hidden flex"
          onClick={() => setMobileSidebarOpen(false)}
        >
          <div className="w-80 max-w-[85vw] h-full relative" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(false)}
              aria-label="إغلاق القائمة"
              className="absolute top-3 left-3 z-10 w-8 h-8 rounded-lg bg-slate-800 text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <BotSidePanel
              phase={phase}
              gameVariant={gameVariant}
              players={players}
              activeSender={activeSender}
              onChangeActiveSender={setActiveSender}
              controlMode={controlMode}
              onChangeControlMode={setControlMode}
              redScore={redScore}
              blueScore={blueScore}
              roundNumber={roundNumber}
              totalRounds={totalRounds}
              onChangeTotalRounds={setTotalRounds}
              kickingTeam={kickingTeam}
              activeShooterName={activeShooter?.name ?? null}
              activeKeeperName={activeKeeper?.name ?? null}
              adminName={adminName}
              fazaaLeft={fazaaLeft}
              canUseFazaa={canUseFazaa}
              timeLeft={timeLeft}
              timerRoleLabel={timerRoleLabel}
              onQuickAddTwoPlayers={() => {
                quickAddPlayersList(TWO_PLAYERS);
                setMobileSidebarOpen(false);
              }}
              onQuickAddSixPlayers={() => {
                quickAddPlayersList(SIX_PLAYERS);
                setMobileSidebarOpen(false);
              }}
              onSendCommand={(cmd) => {
                handleCommand(cmd);
                setMobileSidebarOpen(false);
              }}
            />
          </div>
        </div>
      )}

      {/* Main Telegram Group Chat Area */}
      <div className="flex-1 flex flex-col min-w-0 h-full">
        {/* Telegram Group Top Header */}
        <header className="bg-[#17212B] border-b border-slate-800 px-4 h-16 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="فتح لوحة القروب"
              className="lg:hidden min-w-[40px] min-h-[40px] rounded-lg bg-[#0E1621] text-slate-200 flex items-center justify-center cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="w-10 h-10 rounded-full bg-gradient-to-br from-red-500 to-blue-600 flex items-center justify-center font-display font-extrabold text-sm text-white shrink-0">
              ⚽
            </div>
            <div className="min-w-0">
              <h1 className="font-display font-bold text-base text-white truncate">
                {gameVariant === 'advanced' ? 'قروب البلنتيات المتطورة 🔥' : 'قروب دوري البلنتيات'}
              </h1>
              <p className="text-xs text-sky-400 truncate">
                {players.length > 0
                  ? `${players.length} مشاركين · الأحمر ${redScore} - ${blueScore} الأزرق`
                  : 'اكتب بلنتيات أو بلنتيات متطورة للبدء'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setShareHint(null);
                setExportModalOpen(true);
                void prepareZipExport();
              }}
              aria-label="تحميل ملفات اللعبة ZIP"
              className="min-h-[40px] px-3 rounded-lg bg-[#233242] hover:bg-[#2B5278] border border-slate-700 text-slate-100 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4 text-sky-300 shrink-0" />
              <span className="hidden sm:inline">تحميل ملفات اللعبة ZIP</span>
              <span className="sm:hidden">ZIP</span>
            </button>
          </div>
        </header>

        {/* Scrollable Chat Messages Feed */}
        <div
          className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 space-y-3"
          style={{
            backgroundImage:
              'radial-gradient(rgba(148, 163, 184, 0.08) 1px, transparent 1px)',
            backgroundSize: '20px 20px',
          }}
        >
          <div className="max-w-2xl mx-auto space-y-3">
            {messages.map((msg) => {
              const isUser = msg.senderType === 'user';
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isUser ? 'items-start' : 'items-end'}`}
                >
                  <div
                    className={`w-full max-w-[92%] sm:max-w-[540px] rounded-2xl overflow-hidden shadow-md ${
                      isUser
                        ? 'bg-[#2B5278] text-white rounded-tr-sm'
                        : 'bg-[#182533] text-slate-100 border border-slate-800 rounded-tl-sm'
                    }`}
                  >
                    <div className="px-3.5 pt-2.5 flex items-center justify-between gap-2 text-xs">
                      <span className={`font-bold ${isUser ? 'text-sky-200' : 'text-amber-400'}`}>
                        {msg.senderName}
                      </span>
                      <span className="text-[10px] text-slate-400 font-mono-num" dir="ltr">
                        {msg.timestamp}
                      </span>
                    </div>

                    {msg.pitch &&
                      (() => {
                        const scenarioKey = buildVisualScenarioKey(msg.pitch);
                        const isBound = Boolean(boundMediaKeys[scenarioKey]);
                        const isVictory = msg.pitch.mode === 'victory';
                        const showPreview =
                          isBound ||
                          Boolean(msg.forceShowPitch) ||
                          isVictory ||
                          Boolean(previewOverrideMsgIds[msg.id]);

                        if (showPreview) {
                          return (
                            <div className="px-2.5 pt-2 space-y-1">
                              <RealTelegramGif visual={msg.pitch} />
                              {!isBound && !msg.forceShowPitch && !isVictory && (
                                <div className="flex items-center justify-between text-[10px] text-slate-400 px-1">
                                  <span>معاينة القيف الحقيقي (في البوت بدون قيف مضاف يُرسل نصاً فوراً)</span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPreviewOverrideMsgIds((prev) => ({
                                        ...prev,
                                        [msg.id]: false,
                                      }))
                                    }
                                    className="text-sky-300 hover:underline cursor-pointer"
                                  >
                                    إخفاء المعاينة
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        }

                        return (
                          <div className="mx-3 mt-2 px-3 py-2 rounded-xl bg-[#0E1621]/90 border border-slate-700/80 flex items-center justify-between gap-2">
                            <span className="text-[11px] text-slate-300">
                              ⚡ بدون قيف مضاف (يُرسل في البوت نصاً فوراً بدون تأخير)
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewOverrideMsgIds((prev) => ({
                                  ...prev,
                                  [msg.id]: true,
                                }))
                              }
                              className="px-2 py-1 rounded-lg bg-[#233242] hover:bg-[#2B5278] text-sky-200 text-[11px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer"
                            >
                              <Eye className="w-3 h-3" />
                              <span>معاينة القيف</span>
                            </button>
                          </div>
                        );
                      })()}

                    {msg.mediaGalleryVariant && (
                      <div className="px-2.5 pt-1.5">
                        <PenaltyMediaGallery
                          variant={msg.mediaGalleryVariant}
                          boundKeys={boundMediaKeys}
                          hasServerMediaPack={hasServerZip}
                          onToggleBindKey={toggleBindMediaScenario}
                        />
                      </div>
                    )}

                    <div className="px-3.5 py-2.5 whitespace-pre-line text-sm sm:text-[15px] leading-relaxed">
                      {msg.text}
                    </div>

                    {msg.copyText && (
                      <div className="px-3.5 pb-2.5 flex items-center justify-between gap-2 border-t border-slate-800/70 pt-2">
                        <code className="text-[11px] text-sky-300 truncate">{msg.copyText}</code>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(msg.copyText ?? '');
                              setCopiedMsgId(msg.id);
                              window.setTimeout(() => setCopiedMsgId(null), 1500);
                            } catch {
                              // Ignore clipboard permission errors
                            }
                          }}
                          className="px-2.5 py-1 rounded-lg bg-[#233242] hover:bg-[#2B5278] text-sky-200 text-[11px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          {copiedMsgId === msg.id ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-400" />
                              <span className="text-emerald-300">تم النسخ</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>نسخ الجملة</span>
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>

                  {renderInlineButtons(msg)}
                </div>
              );
            })}
            <div ref={chatEndRef} />
          </div>
        </div>

        {/* Bottom Chat Input Bar + Quick Command Chips */}
        <div className="bg-[#17212B] border-t border-slate-800 px-3 sm:px-5 py-2.5 shrink-0">
          <div className="max-w-2xl mx-auto space-y-2">
            {(roleActionHint || quickChips.length > 0) && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                {roleActionHint && (
                  <p className="text-xs font-medium text-amber-300">{roleActionHint}</p>
                )}

                {quickChips.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!roleActionHint && (
                      <span className="text-[11px] text-slate-400">أوامر مقترحة:</span>
                    )}
                    {quickChips.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => handleCommand(chip)}
                        className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                          chip === '.فزعة'
                            ? 'bg-cyan-700 hover:bg-cyan-600 text-white'
                            : 'bg-[#233242] hover:bg-[#2B5278] text-sky-200'
                        }`}
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                )}

                {phase === 'LOBBY' && players.length < 2 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => quickAddPlayersList(TWO_PLAYERS)}
                      className="px-2.5 py-1 rounded-md bg-emerald-700 hover:bg-emerald-600 text-xs font-semibold text-white cursor-pointer"
                    >
                      + 2 لاعبين (1 ضد 1)
                    </button>
                    <button
                      type="button"
                      onClick={() => quickAddPlayersList(SIX_PLAYERS)}
                      className="px-2.5 py-1 rounded-md bg-slate-700 hover:bg-slate-600 text-xs font-semibold text-slate-100 cursor-pointer"
                    >
                      + 6 لاعبين
                    </button>
                  </div>
                )}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleCommand(inputValue);
                setInputValue('');
              }}
              className="flex items-center gap-2"
            >
              <span className="hidden sm:inline-block text-xs text-slate-400 shrink-0">
                [{activeSender}]
              </span>
              <input
                type="text"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder="اكتب أمراً (بلنتيات، بلنتيات متطورة، دخول، .وزع، .ابدا، .فزعة، .انهاء، .كمل)..."
                className="flex-1 min-h-[44px] px-4 py-2 rounded-xl bg-[#0E1621] border border-slate-700 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
              />
              <button
                type="submit"
                aria-label="إرسال"
                className="min-w-[44px] min-h-[44px] rounded-xl bg-[#2B5278] hover:bg-sky-600 text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      </div>

      {/* Export ZIP Modal (never navigates away from current tab) */}
      {exportModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={() => setExportModalOpen(false)}
        >
          <div
            className="w-full max-w-lg bg-[#17212B] border border-slate-700 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3.5 border-b border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Download className="w-4 h-4 text-sky-400" />
                <h2 className="font-display font-bold text-sm sm:text-base text-white">
                  تحميل ملفات اللعبة (ZIP)
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setExportModalOpen(false)}
                aria-label="إغلاق نافذة التحميل"
                className="w-8 h-8 rounded-lg bg-[#0E1621] text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 overflow-y-auto">
              <div className="text-xs text-slate-300 leading-relaxed space-y-1.5 bg-[#0E1621] border border-slate-800 rounded-xl p-3">
                <p>
                  حزمة الإضافة الكاملة لمشروع <code className="text-sky-300" dir="ltr">nawaf-games</code> (<code className="text-sky-300">penalty-bot-game.zip</code>) تشمل لعبتي <strong className="text-white">البلنتيات العادية</strong> و<strong className="text-amber-300">البلنتيات المتطورة</strong> بمولّد <strong className="text-emerald-300">GIF فقط سريع وخفيف</strong> (بدون MP4 أو ffmpeg وباستهلاك ذاكرة منخفض جداً):
                </p>
                <ul className="text-[11px] text-slate-400 space-y-0.5 list-disc pr-4">
                  <li>التجهيز التلقائي داخل تيليجرام بأمر <code className="text-emerald-300">اضافة قيفات بلنتيات</code> (24) و <code className="text-amber-300">اضافة قيفات بلنتيات متطورة</code> (56) كملفات GIF مباشرة وحفظ الـ <code className="text-sky-300">file_id</code> تلقائياً في قاعدة البيانات <code className="text-sky-300">penalty_media</code>.</li>
                  <li>إرسال جميع القيفات للمعاينة أو الإضافة اليدوية بالريبلاي (<code className="text-sky-300">قيفات بلنتيات</code> / <code className="text-sky-300">قيفات متطورة</code>).</li>
                  <li>قيف الفوز الديناميكي للأحمر والأزرق بعدد لاعبي الفريق الفائز الحقيقي وأسمائهم.</li>
                </ul>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                {isPreparingZip || (!hasServerZip && !zipBlobUrl) ? (
                  <button
                    type="button"
                    disabled
                    className="flex-1 min-h-[44px] px-4 rounded-xl bg-slate-800 text-slate-400 text-xs font-bold flex items-center justify-center gap-2"
                  >
                    جاري تجهيز ملف ZIP...
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={downloadingZipId === 'addon'}
                    onClick={() =>
                      void triggerZipDownload(
                        'addon',
                        '/api/download-zip',
                        'penalty-bot-game.zip',
                        zipBlob
                      )
                    }
                    className="flex-1 min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-70 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <Download className="w-4 h-4 shrink-0" />
                    <span>
                      {downloadingZipId === 'addon'
                        ? 'جاري تنزيل حزمة البلنتيات...'
                        : 'تنزيل ملفات البلنتيات الثنتين (ZIP)'}
                    </span>
                  </button>
                )}

                {zipBlob && typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const file = new File([zipBlob], 'penalty-bot-game.zip', {
                          type: 'application/zip',
                        });
                        if (navigator.canShare && !navigator.canShare({ files: [file] })) {
                          setShareHint('متصفحك الحالي لا يدعم مشاركة الملفات، استخدم زر تنزيل ZIP أو انسخ الملفات بالأسفل.');
                          return;
                        }
                        await navigator.share({
                          files: [file],
                          title: 'ملفات لعبة البلنتيات والبلنتيات المتطورة',
                        });
                        setShareHint('تم فتح قائمة الحفظ/المشاركة بنجاح.');
                      } catch {
                        setShareHint('تم إلغاء المشاركة أو المتصفح لا يدعمها داخل هذا الإطار.');
                      }
                    }}
                    className="min-h-[44px] px-4 rounded-xl bg-[#2B5278] hover:bg-sky-600 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Share2 className="w-4 h-4 shrink-0" />
                    <span>حفظ في الملفات</span>
                  </button>
                )}
              </div>

              {hasServerZip && (
                <div className="pt-1 space-y-2">
                  <p className="text-[11px] font-semibold text-slate-400">
                    أو حمّل حزم القيفات (GIF) كملفات ZIP جاهزة للرفع اليدوي:
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={downloadingZipId === 'classic-pack'}
                      onClick={() =>
                        void triggerZipDownload(
                          'classic-pack',
                          '/api/download-media-pack?variant=classic',
                          'penalty-classic-gifs.zip'
                        )
                      }
                      className="min-h-[38px] px-3 rounded-lg bg-[#0E1621] hover:bg-[#233242] border border-slate-700 text-xs text-sky-300 font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-70"
                    >
                      <Download className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {downloadingZipId === 'classic-pack'
                          ? 'جاري تجهيز العادية...'
                          : 'قيفات البلنتيات (24 GIF)'}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={downloadingZipId === 'advanced-pack'}
                      onClick={() =>
                        void triggerZipDownload(
                          'advanced-pack',
                          '/api/download-media-pack?variant=advanced',
                          'penalty-advanced-gifs.zip'
                        )
                      }
                      className="min-h-[38px] px-3 rounded-lg bg-[#0E1621] hover:bg-[#233242] border border-slate-700 text-xs text-amber-300 font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-70"
                    >
                      <Download className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {downloadingZipId === 'advanced-pack'
                          ? 'جاري تجهيز المتطورة...'
                          : 'قيفات المتطورة (56 GIF)'}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {shareHint && <p className="text-[11px] text-amber-300">{shareHint}</p>}

              {exportFiles.length > 0 && (
                <div className="pt-2 border-t border-slate-800 space-y-1.5">
                  <p className="text-xs font-semibold text-slate-400">
                    ملفات المشروع المتضمنة ({exportFiles.length} ملف):
                  </p>
                  <div className="max-h-56 overflow-y-auto space-y-1 pr-1">
                    {exportFiles.map((file) => (
                      <div
                        key={file.path}
                        className="flex items-center justify-between gap-2 bg-[#0E1621] border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs"
                      >
                        <span className="font-mono text-[11px] text-slate-200 truncate" dir="ltr">
                          {file.path}
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(file.content);
                              setCopiedFilePath(file.path);
                              window.setTimeout(() => setCopiedFilePath(null), 1800);
                            } catch {
                              setShareHint('تعذر النسخ التلقائي للحافظة.');
                            }
                          }}
                          className="px-2 py-1 rounded bg-[#233242] hover:bg-[#2B5278] text-sky-200 text-[11px] font-medium flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          {copiedFilePath === file.path ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-400" />
                              <span>تم</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>نسخ</span>
                            </>
                          )}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
