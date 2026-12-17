import fs from 'node:fs';
import path from 'node:path';
import {
  ALL_MEDIA_SCENARIOS,
  CLASSIC_MEDIA_SCENARIOS,
  ADVANCED_MEDIA_SCENARIOS,
  buildVisualScenarioKey,
  findScenarioByReplyText,
  normalizePenaltyLabel,
} from '../src/shared/penaltyMediaCatalog.ts';
import {
  ADVANCED_DIRS,
  CLASSIC_DIRS,
  DIR_ARABIC,
  Direction,
  GameVariant,
  PitchVisualState,
  PlayerRole,
  TeamId,
  VictoryChampion,
} from '../src/types/telegramBot.ts';

const SHOOTER_TIMEOUT_MS = 20_000;
const KEEPER_TIMEOUT_MS = 35_000;
const SUSPENSE_WAIT_MS = 3_000;

export interface TgUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  is_bot?: boolean;
}

export interface TgMediaRef {
  file_id: string;
  mime_type?: string;
}

export interface TgMessage {
  message_id: number;
  chat: { id: number; type: string };
  from?: TgUser;
  text?: string;
  caption?: string;
  animation?: TgMediaRef;
  video?: TgMediaRef;
  document?: TgMediaRef;
  reply_to_message?: TgMessage;
}

export interface TgCallbackQuery {
  id: string;
  from: TgUser;
  message?: TgMessage;
  data?: string;
}

interface StoredMediaItem {
  key: string;
  variant: GameVariant;
  label: string;
  fileId: string;
  mediaType: 'animation' | 'video' | 'document';
}

interface BotPlayer {
  userId: number;
  lobbyIndex: number;
  name: string;
  team: TeamId | null;
  role: PlayerRole | null;
  jerseyNumber: number;
}

interface KickRecord {
  round: number;
  kickingTeam: TeamId;
  isGoal: boolean;
}

type MatchPhase =
  | 'LOBBY'
  | 'DISTRIBUTE_CHOICE'
  | 'MANUAL_ASSIGN'
  | 'READY_TO_START'
  | 'SHOOTOUT_PICK'
  | 'SUSPENSE_WAIT'
  | 'ROUND_RESULT'
  | 'MATCH_OVER';

interface GroupMatchState {
  chatId: number;
  phase: MatchPhase;
  variant: GameVariant;
  adminUserId: number;
  adminName: string;
  players: BotPlayer[];
  totalRounds: 3 | 5;
  roundNumber: number;
  kickingTeam: TeamId;
  redShooterIdx: number;
  blueShooterIdx: number;
  redKeeperIdx: number;
  blueKeeperIdx: number;
  pendingShotDir: Direction | null;
  pendingDiveDir: Direction | null;
  activeCardMsgId: number | null;
  activeCardIsMedia: boolean;
  kicks: KickRecord[];
  fazaaLeft: { red: number; blue: number };
  fazaaUsedThisKick: boolean;
  turnTimer: ReturnType<typeof setTimeout> | null;
  suspenseTimer: ReturnType<typeof setTimeout> | null;
}

interface NawafDeps {
  loaded: boolean;
  pool: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount?: number }> } | null;
  getRankLevel: ((userId: number, chatId?: number | null) => Promise<number>) | null;
  ownerId: number | null;
  addPoints: ((user: TgUser, amount: number) => Promise<unknown>) | null;
  lockBigGame: ((chatId: number, key: string, name: string) => boolean) | null;
  unlockBigGame: ((chatId: number, key: string) => boolean) | null;
  getBigGame: ((chatId: number) => { key: string; name: string } | null) | null;
}

const matches = new Map<number, GroupMatchState>();
const mediaStore = new Map<string, StoredMediaItem>();
const activeSeedingChats = new Map<number, { cancelled: boolean }>();
let mediaLoaded = false;
let schemaReadyPromise: Promise<void> | null = null;

interface GifRendererMod {
  GIF_WIDTH: number;
  GIF_HEIGHT: number;
  renderPitchGifBuffer: (visual: PitchVisualState, options?: { useCache?: boolean }) => Buffer;
}

let cachedGifRenderer: GifRendererMod | null | undefined;
async function loadGifRenderer(): Promise<GifRendererMod | null> {
  if (cachedGifRenderer !== undefined) return cachedGifRenderer;
  const mod = await tryImportFirst([
    '../src/server/gifGenerator.ts',
    './gifGenerator.ts',
    '../../server/gifGenerator.ts',
    '../../../server/gifGenerator.ts',
  ]);
  if (mod && typeof mod.renderPitchGifBuffer === 'function') {
    cachedGifRenderer = mod as GifRendererMod;
  } else {
    cachedGifRenderer = null;
  }
  return cachedGifRenderer;
}

const nawafDeps: NawafDeps = {
  loaded: false,
  pool: null,
  getRankLevel: null,
  ownerId: null,
  addPoints: null,
  lockBigGame: null,
  unlockBigGame: null,
  getBigGame: null,
};

async function tryImportFirst(relPaths: string[]): Promise<any | null> {
  for (const relPath of relPaths) {
    try {
      const url = new URL(relPath, import.meta.url).href;
      return await import(/* @vite-ignore */ url);
    } catch {
      // Try next candidate path
    }
  }
  return null;
}

async function ensureNawafDeps(): Promise<NawafDeps> {
  if (nawafDeps.loaded) return nawafDeps;
  nawafDeps.loaded = true;

  const [dbMod, ranksMod, pointsMod, lockMod] = await Promise.all([
    tryImportFirst(['../src/db.js', '../../db.js', '../../../db.js']),
    tryImportFirst(['../src/ranks.js', '../../ranks.js', '../../../ranks.js']),
    tryImportFirst(['../src/points.js', '../../points.js', '../../../points.js']),
    tryImportFirst([
      '../src/games/big-game-lock.js',
      '../big-game-lock.js',
      '../../big-game-lock.js',
    ]),
  ]);

  if (dbMod?.pool) nawafDeps.pool = dbMod.pool;
  if (typeof ranksMod?.getRankLevel === 'function') nawafDeps.getRankLevel = ranksMod.getRankLevel;
  if (typeof ranksMod?.OWNER_ID === 'number') nawafDeps.ownerId = ranksMod.OWNER_ID;
  if (typeof pointsMod?.addPoints === 'function') nawafDeps.addPoints = pointsMod.addPoints;
  if (typeof lockMod?.lockBigGame === 'function') nawafDeps.lockBigGame = lockMod.lockBigGame;
  if (typeof lockMod?.unlockBigGame === 'function') nawafDeps.unlockBigGame = lockMod.unlockBigGame;
  if (typeof lockMod?.getBigGame === 'function') nawafDeps.getBigGame = lockMod.getBigGame;

  return nawafDeps;
}

const FALLBACK_MEDIA_PATH = path.join(process.cwd(), '.data', 'penalty-media.json');

function readFallbackMediaFile() {
  try {
    if (!fs.existsSync(FALLBACK_MEDIA_PATH)) return;
    const raw = fs.readFileSync(FALLBACK_MEDIA_PATH, 'utf8');
    const parsed = JSON.parse(raw) as StoredMediaItem[];
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item?.key && item?.fileId) {
          mediaStore.set(item.key, item);
        }
      }
    }
  } catch {
    // Ignore local fallback cache read errors
  }
}

function writeFallbackMediaFile() {
  try {
    const dir = path.dirname(FALLBACK_MEDIA_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(FALLBACK_MEDIA_PATH, JSON.stringify([...mediaStore.values()], null, 2), 'utf8');
  } catch {
    // Ignore local fallback cache write errors
  }
}

export async function ensurePenaltyMediaSchema(): Promise<void> {
  if (schemaReadyPromise) return schemaReadyPromise;
  schemaReadyPromise = (async () => {
    const deps = await ensureNawafDeps();
    if (deps.pool) {
      await deps.pool.query(
        `CREATE TABLE IF NOT EXISTS penalty_media (
          media_key TEXT PRIMARY KEY,
          variant TEXT NOT NULL,
          label TEXT NOT NULL,
          file_id TEXT NOT NULL,
          media_type TEXT NOT NULL DEFAULT 'animation',
          added_by BIGINT,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`
      );
      if (!mediaLoaded) {
        const res = await deps.pool.query(
          'SELECT media_key, variant, label, file_id, media_type FROM penalty_media'
        );
        for (const row of res.rows) {
          if (row.media_key && row.file_id) {
            mediaStore.set(String(row.media_key), {
              key: String(row.media_key),
              variant: row.variant === 'advanced' ? 'advanced' : 'classic',
              label: String(row.label || ''),
              fileId: String(row.file_id),
              mediaType:
                row.media_type === 'video' || row.media_type === 'document'
                  ? row.media_type
                  : 'animation',
            });
          }
        }
        mediaLoaded = true;
      }
    } else if (!mediaLoaded) {
      readFallbackMediaFile();
      mediaLoaded = true;
    }
  })().catch((err) => {
    schemaReadyPromise = null;
    console.error('[PENALTY] Schema init error:', err);
  });
  return schemaReadyPromise;
}

async function saveBoundMedia(
  item: StoredMediaItem,
  addedBy: number
): Promise<void> {
  await ensurePenaltyMediaSchema();
  mediaStore.set(item.key, item);
  const deps = await ensureNawafDeps();
  if (deps.pool) {
    await deps.pool.query(
      `INSERT INTO penalty_media (media_key, variant, label, file_id, media_type, added_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW())
       ON CONFLICT (media_key) DO UPDATE
       SET variant = EXCLUDED.variant,
           label = EXCLUDED.label,
           file_id = EXCLUDED.file_id,
           media_type = EXCLUDED.media_type,
           added_by = EXCLUDED.added_by,
           updated_at = NOW()`,
      [item.key, item.variant, item.label, item.fileId, item.mediaType, addedBy]
    );
  } else {
    writeFallbackMediaFile();
  }
}

async function deleteBoundMediaByKeyOrFileId(key?: string, fileId?: string): Promise<boolean> {
  await ensurePenaltyMediaSchema();
  let removed = false;
  if (key && mediaStore.has(key)) {
    mediaStore.delete(key);
    removed = true;
  }
  if (fileId) {
    for (const [k, v] of mediaStore.entries()) {
      if (v.fileId === fileId) {
        mediaStore.delete(k);
        removed = true;
      }
    }
  }

  const deps = await ensureNawafDeps();
  if (deps.pool) {
    if (key) {
      const r = await deps.pool.query('DELETE FROM penalty_media WHERE media_key = $1', [key]);
      if ((r.rowCount ?? 0) > 0) removed = true;
    }
    if (fileId) {
      const r = await deps.pool.query('DELETE FROM penalty_media WHERE file_id = $1', [fileId]);
      if ((r.rowCount ?? 0) > 0) removed = true;
    }
  } else if (removed) {
    writeFallbackMediaFile();
  }
  return removed;
}

async function deleteBoundMediaByVariant(target: GameVariant | 'all'): Promise<number> {
  await ensurePenaltyMediaSchema();
  let removedCount = 0;

  for (const [key, item] of mediaStore.entries()) {
    if (target === 'all' || item.variant === target) {
      mediaStore.delete(key);
      removedCount += 1;
    }
  }

  const deps = await ensureNawafDeps();
  if (deps.pool) {
    const res =
      target === 'all'
        ? await deps.pool.query('DELETE FROM penalty_media')
        : await deps.pool.query('DELETE FROM penalty_media WHERE variant = $1', [target]);
    if ((res.rowCount ?? 0) > removedCount) {
      removedCount = res.rowCount ?? removedCount;
    }
  } else if (removedCount > 0) {
    writeFallbackMediaFile();
  }

  return removedCount;
}

function getApiBase(): string {
  const token = process.env.BOT_TOKEN?.trim();
  if (!token) {
    throw new Error('BOT_TOKEN is not configured');
  }
  return `https://api.telegram.org/bot${token}`;
}

function escMd(text: string): string {
  return String(text || '').replace(/([_*`\[])/g, '\\$1');
}

function getDisplayName(user?: TgUser): string {
  if (!user) return 'لاعب';
  const full = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  return full || user.username || `لاعب_${user.id}`;
}

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

async function tgCall<T = unknown>(
  method: string,
  payload: Record<string, unknown>
): Promise<T | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${getApiBase()}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        ok: boolean;
        result?: T;
        error_code?: number;
        description?: string;
        parameters?: { retry_after?: number };
      };
      if (data.ok) {
        return data.result ?? null;
      }
      if (data.error_code === 429 && data.parameters?.retry_after) {
        const waitMs = (data.parameters.retry_after + 1) * 1000;
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      console.error(`[PENALTY] Telegram API error (${method}):`, data.description);
      return null;
    } catch (err) {
      console.error(`[PENALTY] Telegram network error (${method}):`, err);
      return null;
    }
  }
  return null;
}

async function isUserAdminOrDev(userId: number, chatId: number): Promise<boolean> {
  const deps = await ensureNawafDeps();
  if (deps.ownerId !== null && Number(userId) === deps.ownerId) return true;
  if (deps.getRankLevel) {
    try {
      const level = Number(await deps.getRankLevel(userId, chatId));
      if (level >= 2) return true;
    } catch {
      // Fallback to Telegram chat member check
    }
  }
  const member = await tgCall<{ status?: string }>('getChatMember', {
    chat_id: chatId,
    user_id: userId,
  });
  return member?.status === 'creator' || member?.status === 'administrator';
}

async function tgSendText(
  chatId: number,
  text: string,
  replyMarkup?: Record<string, unknown>
): Promise<TgMessage | null> {
  return tgCall<TgMessage>('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'Markdown',
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });
}

async function tgSendChunkedText(chatId: number, lines: string[], parseMode?: 'Markdown') {
  const chunks: string[] = [];
  let current = '';
  for (const line of lines) {
    if (current.length + line.length + 1 > 3600) {
      if (current) chunks.push(current);
      current = line;
    } else {
      current = current ? `${current}\n${line}` : line;
    }
  }
  if (current) chunks.push(current);

  for (const chunk of chunks) {
    await tgCall('sendMessage', {
      chat_id: chatId,
      text: chunk,
      ...(parseMode ? { parse_mode: parseMode } : {}),
    });
  }
}

async function tgSendRenderedGif(
  chatId: number,
  visual: PitchVisualState,
  filename: string,
  caption: string,
  replyMarkup?: Record<string, unknown>,
  useCache = false
): Promise<{
  message: TgMessage | null;
  savedMedia: { fileId: string; mediaType: 'animation' | 'video' | 'document' } | null;
}> {
  const renderer = await loadGifRenderer();
  if (!renderer) {
    return { message: null, savedMedia: null };
  }

  const gifBuffer = renderer.renderPitchGifBuffer(visual, { useCache });
  const blob = new Blob([new Uint8Array(gifBuffer)], { type: 'image/gif' });
  const gifFilename = filename.endsWith('.gif') ? filename : `${filename}.gif`;

  for (let attempt = 0; attempt < 3; attempt++) {
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('animation', blob, gifFilename);
    form.append('caption', caption);
    form.append('parse_mode', 'Markdown');
    if (replyMarkup) {
      form.append('reply_markup', JSON.stringify(replyMarkup));
    }

    const res = await fetch(`${getApiBase()}/sendAnimation`, {
      method: 'POST',
      body: form,
    });
    const data = (await res.json()) as {
      ok: boolean;
      result?: TgMessage;
      error_code?: number;
      description?: string;
      parameters?: { retry_after?: number };
    };

    if (data.ok && data.result) {
      const savedMedia = extractReplyMedia(data.result);
      return { message: data.result, savedMedia };
    }

    if (data.error_code === 429 && data.parameters?.retry_after) {
      const waitMs = (data.parameters.retry_after + 1) * 1000;
      await new Promise((r) => setTimeout(r, waitMs));
      continue;
    }

    console.error('[PENALTY] sendAnimation GIF error:', data.description);
    break;
  }

  return { message: null, savedMedia: null };
}

async function tgSendScenarioOrText(
  chatId: number,
  visual: PitchVisualState,
  caption: string,
  replyMarkup?: Record<string, unknown>
): Promise<{ message: TgMessage | null; isMedia: boolean }> {
  await ensurePenaltyMediaSchema();
  const key = buildVisualScenarioKey(visual);
  const bound = mediaStore.get(key);

  if (bound) {
    const method =
      bound.mediaType === 'video'
        ? 'sendVideo'
        : bound.mediaType === 'document'
        ? 'sendDocument'
        : 'sendAnimation';
    const fieldName =
      bound.mediaType === 'video'
        ? 'video'
        : bound.mediaType === 'document'
        ? 'document'
        : 'animation';

    const sent = await tgCall<TgMessage>(method, {
      chat_id: chatId,
      [fieldName]: bound.fileId,
      caption,
      parse_mode: 'Markdown',
      ...(bound.mediaType === 'video' ? { supports_streaming: true } : {}),
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });
    if (sent) {
      return { message: sent, isMedia: true };
    }
  }

  // Zero-delay text card when no GIF/video has been manually bound yet
  const textMsg = await tgSendText(chatId, caption, replyMarkup);
  return { message: textMsg, isMedia: false };
}

function clearTimers(state: GroupMatchState) {
  if (state.turnTimer) {
    clearTimeout(state.turnTimer);
    state.turnTimer = null;
  }
  if (state.suspenseTimer) {
    clearTimeout(state.suspenseTimer);
    state.suspenseTimer = null;
  }
}

function getTeamRoles(state: GroupMatchState) {
  const redShooters = state.players.filter(
    (p) => p.team === 'red' && (p.role === 'shooter' || p.role === 'both')
  );
  const redKeepers = state.players.filter(
    (p) => p.team === 'red' && (p.role === 'goalkeeper' || p.role === 'both')
  );
  const blueShooters = state.players.filter(
    (p) => p.team === 'blue' && (p.role === 'shooter' || p.role === 'both')
  );
  const blueKeepers = state.players.filter(
    (p) => p.team === 'blue' && (p.role === 'goalkeeper' || p.role === 'both')
  );
  return { redShooters, redKeepers, blueShooters, blueKeepers };
}

function getActivePair(state: GroupMatchState): { shooter: BotPlayer; keeper: BotPlayer } | null {
  const { redShooters, redKeepers, blueShooters, blueKeepers } = getTeamRoles(state);
  if (
    redShooters.length === 0 ||
    redKeepers.length === 0 ||
    blueShooters.length === 0 ||
    blueKeepers.length === 0
  ) {
    return null;
  }
  if (state.kickingTeam === 'red') {
    return {
      shooter: redShooters[state.redShooterIdx % redShooters.length],
      keeper: blueKeepers[state.blueKeeperIdx % blueKeepers.length],
    };
  }
  return {
    shooter: blueShooters[state.blueShooterIdx % blueShooters.length],
    keeper: redKeepers[state.redKeeperIdx % redKeepers.length],
  };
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
    if (nextRedScore > nextBlueScore + blueRemaining) return 'red';
    if (nextBlueScore > nextRedScore + redRemaining) return 'blue';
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

function formatRosterSummary(players: BotPlayer[], heading: string): string {
  const labelFor = (p: BotPlayer) =>
    p.role === 'both' ? `${escMd(p.name)} (حارس ومسدد)` : escMd(p.name);
  const redS = players
    .filter((p) => p.team === 'red' && (p.role === 'shooter' || p.role === 'both'))
    .map(labelFor);
  const redK = players
    .filter((p) => p.team === 'red' && (p.role === 'goalkeeper' || p.role === 'both'))
    .map(labelFor);
  const blueS = players
    .filter((p) => p.team === 'blue' && (p.role === 'shooter' || p.role === 'both'))
    .map(labelFor);
  const blueK = players
    .filter((p) => p.team === 'blue' && (p.role === 'goalkeeper' || p.role === 'both'))
    .map(labelFor);

  return [
    heading,
    '',
    '🔴 الفريق الأحمر:',
    `🎯 المسددين: ${redS.join('، ') || 'لا يوجد'}`,
    `🛡️ الحراس: ${redK.join('، ') || 'لا يوجد'}`,
    '',
    '🔵 الفريق الأزرق:',
    `🎯 المسددين: ${blueS.join('، ') || 'لا يوجد'}`,
    `🛡️ الحراس: ${blueK.join('، ') || 'لا يوجد'}`,
    '',
    'الحكم/الأدمن يكتب *.ابدا* لبدء ركلات الترجيح! 🚀',
  ].join('\n');
}

function getInlineButtonsForVariant(variant: GameVariant) {
  if (variant === 'advanced') {
    return {
      inline_keyboard: [
        [
          { text: '↗️ يمين فوق', callback_data: 'penalty:pick:top-right' },
          { text: '↖️ يسار فوق', callback_data: 'penalty:pick:top-left' },
        ],
        [
          { text: '↘️ يمين تحت', callback_data: 'penalty:pick:bottom-right' },
          { text: '🎯 وسط', callback_data: 'penalty:pick:center' },
          { text: '↙️ يسار تحت', callback_data: 'penalty:pick:bottom-left' },
        ],
      ],
    };
  }
  return {
    inline_keyboard: [
      [
        { text: '👉 يمين', callback_data: 'penalty:pick:right' },
        { text: '🎯 وسط', callback_data: 'penalty:pick:center' },
        { text: '👈 يسار', callback_data: 'penalty:pick:left' },
      ],
    ],
  };
}

function buildKickCaption(
  state: GroupMatchState,
  shooter: BotPlayer,
  keeper: BotPlayer,
  shooterReady: boolean,
  keeperReady: boolean
): string {
  const team = state.kickingTeam;
  const defendingTeam: TeamId = team === 'red' ? 'blue' : 'red';
  const teamEmoji = team === 'red' ? '🔴' : '🔵';
  const defEmoji = defendingTeam === 'red' ? '🔴' : '🔵';
  const kickingLabel = team === 'red' ? '🔴 الفريق الأحمر' : '🔵 الفريق الأزرق';
  const defendingLabel = defendingTeam === 'red' ? '🔴 الفريق الأحمر' : '🔵 الفريق الأزرق';
  const turnLabel = team === 'red' ? 'الركلة الأولى' : 'الركلة الثانية';
  const modeTag = state.variant === 'advanced' ? ' (البلنتيات المتطورة 🔥)' : '';

  const roundTitle =
    state.roundNumber > state.totalRounds
      ? `🎮 *ركلات الترجيح الإضافية (${state.roundNumber - state.totalRounds}) — ${turnLabel} ${teamEmoji}*${modeTag}`
      : `🎮 *الجولة ${state.roundNumber} — ${turnLabel} ${teamEmoji}*${modeTag}`;

  const rScore = state.kicks.filter((k) => k.kickingTeam === 'red' && k.isGoal).length;
  const bScore = state.kicks.filter((k) => k.kickingTeam === 'blue' && k.isGoal).length;
  const rCount = state.kicks.filter((k) => k.kickingTeam === 'red').length;
  const bCount = state.kicks.filter((k) => k.kickingTeam === 'blue').length;
  const nextRCount = rCount + (team === 'red' ? 1 : 0);
  const nextBCount = bCount + (team === 'blue' ? 1 : 0);

  const goalWinner = computeMatchWinner(
    rScore + (team === 'red' ? 1 : 0),
    bScore + (team === 'blue' ? 1 : 0),
    nextRCount,
    nextBCount,
    state.roundNumber,
    team,
    state.totalRounds
  );
  const saveWinner = computeMatchWinner(
    rScore,
    bScore,
    nextRCount,
    nextBCount,
    state.roundNumber,
    team,
    state.totalRounds
  );

  const decisiveParts: string[] = [];
  if (goalWinner === team) {
    decisiveParts.push(
      `⚠️ *ركلة حاسمة للبطولة!* إذا سجلها "${escMd(shooter.name)}"، يفوز *${kickingLabel}* باللقب! 🏆`
    );
  }
  if (saveWinner === defendingTeam) {
    decisiveParts.push(
      `⚠️ *تصدي حاسم للبطولة!* إذا صدها الحارس "${escMd(keeper.name)}"، يفوز *${defendingLabel}* باللقب! 🏆`
    );
  }

  return [
    roundTitle,
    '',
    `🎯 المسدد: ${escMd(shooter.name)} ${teamEmoji} ${
      shooterReady ? '(✅ جاهز)' : '(⏳ ينتظر الاختيار — 20ث)'
    }`,
    `🛡️ الحارس: ${escMd(keeper.name)} ${defEmoji} ${
      keeperReady ? '(✅ جاهز)' : '(⏳ ينتظر الاختيار — 35ث)'
    }`,
    ...(decisiveParts.length > 0 ? ['', ...decisiveParts, ''] : ['']),
    'اختر الزاوية من الأزرار بالأسفل:',
  ].join('\n');
}

async function updateActiveCardMessage(
  state: GroupMatchState,
  messageId: number,
  caption: string,
  replyMarkup: Record<string, unknown>
) {
  if (state.activeCardIsMedia) {
    await tgCall('editMessageCaption', {
      chat_id: state.chatId,
      message_id: messageId,
      caption,
      parse_mode: 'Markdown',
      reply_markup: replyMarkup,
    });
  } else {
    await tgCall('editMessageText', {
      chat_id: state.chatId,
      message_id: messageId,
      text: caption,
      parse_mode: 'Markdown',
      reply_markup: replyMarkup,
    });
  }
}

async function finalizeKickOutcome(
  state: GroupMatchState,
  shotDir: Direction,
  diveDir: Direction,
  shooter: BotPlayer,
  keeper: BotPlayer,
  outcomeType: 'normal' | 'shooter-timeout' | 'keeper-timeout'
) {
  clearTimers(state);
  const team = state.kickingTeam;
  const defendingTeam: TeamId = team === 'red' ? 'blue' : 'red';
  const isGoal =
    outcomeType === 'shooter-timeout'
      ? false
      : outcomeType === 'keeper-timeout'
      ? true
      : shotDir !== diveDir;

  state.kicks.push({ round: state.roundNumber, kickingTeam: team, isGoal });

  const nextRedScore = state.kicks.filter((k) => k.kickingTeam === 'red' && k.isGoal).length;
  const nextBlueScore = state.kicks.filter((k) => k.kickingTeam === 'blue' && k.isGoal).length;
  const nextRedCount = state.kicks.filter((k) => k.kickingTeam === 'red').length;
  const nextBlueCount = state.kicks.filter((k) => k.kickingTeam === 'blue').length;

  const matchWinner = computeMatchWinner(
    nextRedScore,
    nextBlueScore,
    nextRedCount,
    nextBlueCount,
    state.roundNumber,
    team,
    state.totalRounds
  );

  const teamBadge = team === 'red' ? 'فريق الأحمر 🔴' : 'فريق الأزرق 🔵';
  const defBadge = defendingTeam === 'red' ? 'فريق الأحمر 🔴' : 'فريق الأزرق 🔵';

  let pitchMode: 'goal' | 'saved' | 'missed' = isGoal ? 'goal' : 'saved';
  let resultCaption: string;

  if (outcomeType === 'shooter-timeout') {
    pitchMode = 'missed';
    resultCaption = [
      '💨 انتهى وقت المسدد (20 ثانية) بدون اختيار!',
      '',
      `❌ شاتها ${escMd(shooter.name)} (${teamBadge}) فوق العارضة وضاعت خارج المرمى!`,
    ].join('\n');
  } else if (outcomeType === 'keeper-timeout') {
    pitchMode = 'goal';
    resultCaption = [
      `⏱️ انتهى وقت الحارس (35 ثانية) ولم يتحرك ${escMd(keeper.name)}!`,
      '',
      `⚽ قوووول تلقائي لصالح ${escMd(shooter.name)} (${teamBadge}) في ${DIR_ARABIC[shotDir]}! 🔥`,
    ].join('\n');
  } else if (isGoal) {
    resultCaption = [
      `⚽ قوووول!! هدف لصالح ${escMd(shooter.name)} (${teamBadge}) 🔥`,
      '',
      `🎯 المسدد سدد في ${DIR_ARABIC[shotDir]} 👉 والحارس ارتمى إلى ${DIR_ARABIC[diveDir]} 🎯`,
    ].join('\n');
  } else {
    resultCaption = [
      '🧤 ياساتر صدها الحارس! مستحييل! 💥',
      '',
      `🛡️ الحارس ${escMd(keeper.name)} (${defBadge}) تصدى للكرة في ${DIR_ARABIC[diveDir]} 👉!`,
    ].join('\n');
  }

  await tgSendScenarioOrText(
    state.chatId,
    {
      mode: pitchMode,
      variant: state.variant,
      kickingTeam: team,
      defendingTeam,
      shotDir,
      diveDir,
    },
    resultCaption
  );

  await tgSendText(
    state.chatId,
    `📊 النتيجة: 🔴 الأحمر ${nextRedScore} - ${nextBlueScore} الأزرق 🔵`
  );

  if (matchWinner) {
    state.phase = 'MATCH_OVER';
    const winningPlayers = state.players.filter((p) => p.team === matchWinner);
    const champions: VictoryChampion[] = winningPlayers.map((p) => ({
      name: p.name,
      role: p.role ?? (winningPlayers.length === 1 ? 'both' : 'shooter'),
      jerseyNumber: p.jerseyNumber,
    }));

    const deps = await ensureNawafDeps();
    if (deps.addPoints) {
      for (const p of winningPlayers) {
        try {
          await deps.addPoints({ id: p.userId, first_name: p.name, is_bot: false }, 30);
        } catch {
          // Ignore point award errors
        }
      }
    }
    deps.unlockBigGame?.(state.chatId, 'penalty');
    matches.delete(state.chatId);

    const winTitle = matchWinner === 'red' ? '🔴 الفريق الأحمر' : '🔵 الفريق الأزرق';
    const winCaption = [
      `🏆 انتهت المباراة! مبروك فوز *${winTitle}* (${champions.length} ${
        champions.length === 1 ? 'لاعب' : 'لاعبين'
      }) بالبطولة! 🎉`,
      '',
      `👥 أبطال الفريق: ${champions.map((c) => escMd(c.name)).join('، ')}`,
      `📊 النتيجة النهائية: 🔴 ${nextRedScore} - ${nextBlueScore} 🔵`,
      ...(deps.addPoints ? ['💰 +30 نقطة لكل لاعب في الفريق الفائز!'] : []),
      '',
      'اكتب *بلنتيات* أو *بلنتيات متطورة* لبدء مباراة جديدة.',
    ].join('\n');

    const victoryVisual: PitchVisualState = {
      mode: 'victory',
      variant: state.variant,
      kickingTeam: team,
      defendingTeam,
      winningTeam: matchWinner,
      champions,
    };

    // Always render dynamic GIF victory celebration with the winning team's exact player count & real names
    const renderedVictory = await tgSendRenderedGif(
      state.chatId,
      victoryVisual,
      `victory_${matchWinner}.gif`,
      winCaption,
      undefined,
      false
    ).catch(() => ({ message: null, savedMedia: null }));

    if (!renderedVictory.message) {
      await tgSendScenarioOrText(state.chatId, victoryVisual, winCaption);
    }
  } else {
    state.phase = 'ROUND_RESULT';
    await tgSendText(state.chatId, '⏸️ اكتب *.كمل* للركلة التالية.');
  }
}

function scheduleTurnTimeout(state: GroupMatchState, shooter: BotPlayer, keeper: BotPlayer) {
  if (state.turnTimer) {
    clearTimeout(state.turnTimer);
    state.turnTimer = null;
  }

  const isShooterTurn = state.pendingShotDir === null;
  const timeoutMs = isShooterTurn ? SHOOTER_TIMEOUT_MS : KEEPER_TIMEOUT_MS;

  state.turnTimer = setTimeout(async () => {
    if (state.phase !== 'SHOOTOUT_PICK') return;
    if (state.activeCardMsgId) {
      await tgCall('editMessageReplyMarkup', {
        chat_id: state.chatId,
        message_id: state.activeCardMsgId,
        reply_markup: { inline_keyboard: [] },
      });
    }

    if (state.pendingShotDir === null) {
      await finalizeKickOutcome(state, 'center', 'center', shooter, keeper, 'shooter-timeout');
    } else {
      await finalizeKickOutcome(
        state,
        state.pendingShotDir,
        'center',
        shooter,
        keeper,
        'keeper-timeout'
      );
    }
  }, timeoutMs);
}

async function launchKick(state: GroupMatchState) {
  clearTimers(state);
  const pair = getActivePair(state);
  if (!pair) return;

  state.phase = 'SHOOTOUT_PICK';
  state.pendingShotDir = null;
  state.pendingDiveDir = null;
  state.fazaaUsedThisKick = false;

  const defendingTeam: TeamId = state.kickingTeam === 'red' ? 'blue' : 'red';
  const caption = buildKickCaption(state, pair.shooter, pair.keeper, false, false);
  const { message, isMedia } = await tgSendScenarioOrText(
    state.chatId,
    {
      mode: 'ready',
      variant: state.variant,
      kickingTeam: state.kickingTeam,
      defendingTeam,
    },
    caption,
    getInlineButtonsForVariant(state.variant)
  );

  state.activeCardMsgId = message?.message_id ?? null;
  state.activeCardIsMedia = isMedia;
  scheduleTurnTimeout(state, pair.shooter, pair.keeper);
}

function extractReplyMedia(msg?: TgMessage): {
  fileId: string;
  mediaType: 'animation' | 'video' | 'document';
} | null {
  if (!msg) return null;
  if (msg.animation?.file_id) {
    return { fileId: msg.animation.file_id, mediaType: 'animation' };
  }
  if (msg.video?.file_id) {
    return { fileId: msg.video.file_id, mediaType: 'video' };
  }
  if (msg.document?.file_id) {
    const mime = msg.document.mime_type || '';
    if (mime.includes('gif') || mime.includes('mp4') || mime.includes('video')) {
      return { fileId: msg.document.file_id, mediaType: 'document' };
    }
    return { fileId: msg.document.file_id, mediaType: 'document' };
  }
  return null;
}

async function sendMediaChecklist(chatId: number, variant: GameVariant) {
  await ensurePenaltyMediaSchema();
  const list = variant === 'advanced' ? ADVANCED_MEDIA_SCENARIOS : CLASSIC_MEDIA_SCENARIOS;
  const boundCount = list.filter((s) => mediaStore.has(s.key)).length;

  const title =
    variant === 'advanced'
      ? `🎬 قائمة قيفات البلنتيات المتطورة (${boundCount} / ${list.length})`
      : `🎬 قائمة قيفات البلنتيات العادية (${boundCount} / ${list.length})`;

  const lines: string[] = [
    title,
    '📌 طريقة الإضافة اليدوية:',
    '1) أرسل القيف/الفيديو في القروب (بدون صوت وبجودة عالية).',
    '2) اعمل ريبلاي (رد) على القيف واكتب الجملة المطلوبة تحته بالضبط كما هي:',
    '',
  ];

  list.forEach((item, idx) => {
    const status = mediaStore.has(item.key) ? '✅' : '⬜';
    lines.push(`${idx + 1}. ${status} ${item.label}`);
  });

  lines.push('');
  lines.push('💡 لحذف قيف مضاف: اعمل ريبلاي عليه واكتب: حذف قيف');

  await tgSendChunkedText(chatId, lines);
}

async function runSendMediaPreviewList(chatId: number, variant: GameVariant) {
  await ensurePenaltyMediaSchema();
  if (activeSeedingChats.has(chatId)) {
    await tgSendText(
      chatId,
      '⏳ توجد عملية إرسال قيفات قيد التنفيذ حالياً في هذه المجموعة.\nلإلغائها اكتب: *الغاء القيفات*'
    );
    return;
  }

  const control = { cancelled: false };
  activeSeedingChats.set(chatId, control);

  try {
    const list = variant === 'advanced' ? ADVANCED_MEDIA_SCENARIOS : CLASSIC_MEDIA_SCENARIOS;
    const modeLabel = variant === 'advanced' ? 'البلنتيات المتطورة' : 'البلنتيات العادية';
    const renderer = await loadGifRenderer();

    await tgSendText(
      chatId,
      [
        `🎬 جاري إرسال جميع قيفات *${modeLabel}* (${list.length} قيف):`,
        '📌 تحت كل قيف رسالة المكان والتوقع — انسخ الجملة واعمل ريبلاي على القيف إذا حبيت تضيفه أو تبدله.',
        '🛑 للإلغاء في أي لحظة اكتب: `الغاء القيفات`',
      ].join('\n')
    );

    let sentCount = 0;
    for (let i = 0; i < list.length; i++) {
      if (control.cancelled) {
        await tgSendText(
          chatId,
          `🛑 تم إيقاف إرسال قيفات *${modeLabel}* (${sentCount} / ${list.length}).`
        );
        return;
      }

      const scenario = list[i];
      const caption = [
        `\`${scenario.label}\``,
        `🎯 التوقع: ${scenario.outcomeHint}`,
      ].join('\n');

      const bound = mediaStore.get(scenario.key);
      let delivered = false;

      if (bound) {
        const method =
          bound.mediaType === 'video'
            ? 'sendVideo'
            : bound.mediaType === 'document'
            ? 'sendDocument'
            : 'sendAnimation';
        const fieldName =
          bound.mediaType === 'video'
            ? 'video'
            : bound.mediaType === 'document'
            ? 'document'
            : 'animation';

        const sent = await tgCall<TgMessage>(method, {
          chat_id: chatId,
          [fieldName]: bound.fileId,
          caption,
          parse_mode: 'Markdown',
          ...(bound.mediaType === 'video' ? { supports_streaming: true } : {}),
        });
        delivered = Boolean(sent);
      }

      if (!delivered && renderer) {
        try {
          const { message } = await tgSendRenderedGif(
            chatId,
            scenario.visual,
            `${scenario.key.replace(/:/g, '_')}.gif`,
            caption,
            undefined,
            false
          );
          delivered = Boolean(message);
        } catch (err) {
          console.error(`[PENALTY] Preview GIF send error for ${scenario.key}:`, err);
        }
      }

      if (!delivered) {
        await tgSendText(chatId, `${i + 1}. ${caption}`);
      }

      sentCount += 1;
      await new Promise((r) => setTimeout(r, 900));
    }

    await tgSendText(
      chatId,
      [
        `✅ تم إرسال جميع قيفات *${modeLabel}* (${sentCount} / ${list.length}) مع رسالة المكان والتوقع تحت كل قيف!`,
        '💡 لإضافة أي قيف من عندك: أرسله ثم اعمل ريبلاي عليه بالجملة الموجودة تحت القيف المطلوب.',
      ].join('\n')
    );
  } finally {
    activeSeedingChats.delete(chatId);
  }
}

async function runAutoSeedMedia(
  chatId: number,
  userId: number,
  variant: GameVariant,
  forceOverwrite: boolean
) {
  await ensurePenaltyMediaSchema();
  if (activeSeedingChats.has(chatId)) {
    await tgSendText(
      chatId,
      '⏳ توجد عملية إضافة قيفات قيد التنفيذ حالياً في هذه المجموعة.\nلإلغائها اكتب: *الغاء اضافة القيفات*'
    );
    return;
  }

  const control = { cancelled: false };
  activeSeedingChats.set(chatId, control);

  try {
    const renderer = await loadGifRenderer();
    if (!renderer) {
      await tgSendText(
        chatId,
        '❌ محرك توليد القيفات غير متوفر في هذا المسار (`src/server/gifGenerator.ts`). يمكنك إضافة القيفات يدوياً بالريبلاي.'
      );
      return;
    }

    const list = variant === 'advanced' ? ADVANCED_MEDIA_SCENARIOS : CLASSIC_MEDIA_SCENARIOS;
    const targets = forceOverwrite ? list : list.filter((s) => !mediaStore.has(s.key));
    const modeLabel = variant === 'advanced' ? 'البلنتيات المتطورة' : 'البلنتيات العادية';

    if (targets.length === 0) {
      await tgSendText(
        chatId,
        `✅ جميع قيفات *${modeLabel}* (${list.length}/${list.length}) مضافة ومربوطة في أماكنها بالفعل في قاعدة البيانات!\n💡 لإعادة رفعها من جديد اكتب: *اعادة اضافة قيفات ${
          variant === 'advanced' ? 'بلنتيات متطورة' : 'بلنتيات'
        }*`
      );
      return;
    }

    const statusMsg = await tgSendText(
      chatId,
      [
        `🚀 بدأت إضافة قيفات *${modeLabel}* (GIF سريع وخفيف):`,
        `📦 العدد المطلوب: *${targets.length}* من أصل *${list.length}*`,
        '⏳ سيتم إرسال كل قيف وحفظه تلقائياً في مكانه بقاعدة البيانات فوراً...',
        '🛑 للإلغاء في أي لحظة اكتب: `الغاء اضافة القيفات`',
      ].join('\n')
    );

    let savedNow = 0;
    let failedNow = 0;

    for (let i = 0; i < targets.length; i++) {
      if (control.cancelled) {
        await tgSendText(
          chatId,
          `🛑 تم إيقاف إضافة قيفات *${modeLabel}*.\n✅ تم حفظ *${savedNow}* قيف في مكانه قبل الإيقاف.`
        );
        return;
      }

      const scenario = targets[i];
      try {
        const { message, savedMedia } = await tgSendRenderedGif(
          chatId,
          scenario.visual,
          `${scenario.key.replace(/:/g, '_')}.gif`,
          `${i + 1}/${targets.length} — ${scenario.label}`,
          undefined,
          false
        );

        if (message && savedMedia?.fileId) {
          await saveBoundMedia(
            {
              key: scenario.key,
              variant: scenario.variant,
              label: scenario.label,
              fileId: savedMedia.fileId,
              mediaType: savedMedia.mediaType,
            },
            userId
          );
          savedNow += 1;
        } else {
          failedNow += 1;
        }
      } catch (err) {
        console.error(`[PENALTY] Auto-seed error for ${scenario.key}:`, err);
        failedNow += 1;
      }

      if (statusMsg && ((i + 1) % 8 === 0 || i === targets.length - 1)) {
        await tgCall('editMessageText', {
          chat_id: chatId,
          message_id: statusMsg.message_id,
          text: [
            `⏳ جاري إضافة وحفظ قيفات *${modeLabel}*...`,
            `📊 التقدم: *${i + 1} / ${targets.length}*`,
            `✅ تم ربطه بمكانه: *${savedNow}*${failedNow > 0 ? ` | ⚠️ تعذر: *${failedNow}*` : ''}`,
          ].join('\n'),
          parse_mode: 'Markdown',
        });
      }

      // Polite pacing to respect Telegram group rate limits
      await new Promise((r) => setTimeout(r, 900));
    }

    const totalBound = list.filter((s) => mediaStore.has(s.key)).length;
    await tgSendText(
      chatId,
      [
        `✅ *اكتمل إرسال وحفظ قيفات ${modeLabel} كل واحد في مكانه!*`,
        `📥 تم حفظ الآن: *${savedNow}* قيف (GIF)`,
        ...(failedNow > 0 ? [`⚠️ تعذر إرسال: *${failedNow}* قيف (اكتب الأمر مرة أخرى لإكمال الناقص)`] : []),
        `🗄️ الإجمالي المحفوظ والجاهز باللعبة: *${totalBound} / ${list.length}*`,
        '🏆 ملاحظة: قيف الفوز يُولّد تلقائياً عند نهاية المباراة بعدد وأسماء لاعبي الفريق الفائز.',
      ].join('\n')
    );
  } finally {
    activeSeedingChats.delete(chatId);
  }
}

async function handleMediaManagementMessage(msg: TgMessage): Promise<boolean> {
  const chatId = msg.chat.id;
  const userId = msg.from?.id;
  if (!userId) return false;

  const text = (msg.text || msg.caption || '').trim().replace(/\s+/g, ' ');
  if (!text) return false;
  const norm = normalizePenaltyLabel(text.replace(/^\.+/, ''));

  if (
    norm === 'الغاء اضافه القيفات' ||
    norm === 'ايقاف اضافه القيفات' ||
    norm === 'الغاء ارسال القيفات' ||
    norm === 'الغاء القيفات' ||
    norm === 'ايقاف القيفات'
  ) {
    const active = activeSeedingChats.get(chatId);
    if (!active) {
      await tgSendText(chatId, 'ℹ️ لا توجد عملية إرسال أو إضافة قيفات قيد التشغيل حالياً.');
      return true;
    }
    if (!(await isUserAdminOrDev(userId, chatId))) {
      await tgSendText(chatId, '❌ هذا الأمر للأدمن والمشرفين فقط.');
      return true;
    }
    active.cancelled = true;
    return true;
  }

  if (
    norm === 'اضافه قيفات بلنتيات' ||
    norm === 'اضافه قيفات البلنتيات' ||
    norm === 'اضافه قيفات بلنتيات العاديه' ||
    norm === 'اضافه قيفات البلنتيات العاديه' ||
    norm === 'اعاده اضافه قيفات بلنتيات' ||
    norm === 'اعاده اضافه قيفات البلنتيات' ||
    norm === 'اعاده اضافه قيفات البلنتيات العاديه'
  ) {
    if (!(await isUserAdminOrDev(userId, chatId))) {
      await tgSendText(chatId, '❌ إضافة قيفات البلنتيات للأدمن والمشرفين فقط.');
      return true;
    }
    const force = norm.startsWith('اعاده');
    void runAutoSeedMedia(chatId, userId, 'classic', force);
    return true;
  }

  if (
    norm === 'اضافه قيفات بلنتيات متطوره' ||
    norm === 'اضافه قيفات البلنتيات المتطوره' ||
    norm === 'اضافه قيفات متطوره' ||
    norm === 'اضافه قيفات المتطوره' ||
    norm === 'اعاده اضافه قيفات بلنتيات متطوره' ||
    norm === 'اعاده اضافه قيفات البلنتيات المتطوره' ||
    norm === 'اعاده اضافه قيفات متطوره' ||
    norm === 'اعاده اضافه قيفات المتطوره'
  ) {
    if (!(await isUserAdminOrDev(userId, chatId))) {
      await tgSendText(chatId, '❌ إضافة قيفات البلنتيات المتطورة للأدمن والمشرفين فقط.');
      return true;
    }
    const force = norm.startsWith('اعاده');
    void runAutoSeedMedia(chatId, userId, 'advanced', force);
    return true;
  }

  if (norm === 'قائمه قيفات البلنتيات' || norm === 'قائمه قيفات بلنتيات') {
    await sendMediaChecklist(chatId, 'classic');
    return true;
  }

  if (
    norm === 'قائمه قيفات البلنتيات المتطوره' ||
    norm === 'قائمه قيفات بلنتيات متطوره' ||
    norm === 'قائمه قيفات متطوره'
  ) {
    await sendMediaChecklist(chatId, 'advanced');
    return true;
  }

  if (
    norm === 'قيفات البلنتيات' ||
    norm === 'قيفات بلنتيات' ||
    norm === 'قيفات بلنتيات العاديه' ||
    norm === 'قيفات البلنتيات العاديه'
  ) {
    void runSendMediaPreviewList(chatId, 'classic');
    return true;
  }

  if (
    norm === 'قيفات البلنتيات المتطوره' ||
    norm === 'قيفات بلنتيات متطوره' ||
    norm === 'قيفات متطوره' ||
    norm === 'قيفات المتطوره'
  ) {
    void runSendMediaPreviewList(chatId, 'advanced');
    return true;
  }

  if (norm === 'حاله قيفات البلنتيات' || norm === 'حاله القيفات') {
    await ensurePenaltyMediaSchema();
    const classicBound = CLASSIC_MEDIA_SCENARIOS.filter((s) => mediaStore.has(s.key)).length;
    const advBound = ADVANCED_MEDIA_SCENARIOS.filter((s) => mediaStore.has(s.key)).length;
    await tgSendText(
      chatId,
      [
        '📦 *حالة قيفات لعبة البلنتيات:*',
        `⚽ البلنتيات العادية: *${classicBound} / ${CLASSIC_MEDIA_SCENARIOS.length}*`,
        `🔥 البلنتيات المتطورة: *${advBound} / ${ADVANCED_MEDIA_SCENARIOS.length}*`,
        '',
        '• اكتب `اضافة قيفات بلنتيات` لإرسال وحفظ قيفات العادية تلقائياً',
        '• اكتب `اضافة قيفات بلنتيات متطورة` لإرسال وحفظ قيفات المتطورة تلقائياً',
        '• اكتب `حذف قيفات بلنتيات` أو `حذف قيفات متطورة` لحذفها',
        '• أو اكتب `قيفات البلنتيات` / `قيفات البلنتيات المتطورة` لعرض القائمة الكاملة',
      ].join('\n')
    );
    return true;
  }

  if (
    norm === 'حذف قيفات بلنتيات والمتطوره' ||
    norm === 'حذف قيفات البلنتيات والمتطوره' ||
    norm === 'حذف قيفات بلنتيات ومتطوره' ||
    norm === 'حذف قيفات البلنتيات الثنتين' ||
    norm === 'حذف كل القيفات' ||
    norm === 'حذف جميع قيفات البلنتيات'
  ) {
    if (!(await isUserAdminOrDev(userId, chatId))) {
      await tgSendText(chatId, '❌ حذف قيفات البلنتيات للأدمن والمشرفين فقط.');
      return true;
    }
    const active = activeSeedingChats.get(chatId);
    if (active) active.cancelled = true;
    const deletedCount = await deleteBoundMediaByVariant('all');
    await tgSendText(
      chatId,
      deletedCount > 0
        ? `🗑️ تم حذف جميع قيفات البلنتيات العادية والمتطورة (*${deletedCount}* مقطع) من قاعدة البيانات بنجاح.`
        : 'ℹ️ لا توجد قيفات محفوظة حالياً في البلنتيات العادية أو المتطورة.'
    );
    return true;
  }

  if (
    norm === 'حذف قيفات بلنتيات' ||
    norm === 'حذف قيفات البلنتيات' ||
    norm === 'حذف قيفات بلنتيات العاديه' ||
    norm === 'حذف قيفات البلنتيات العاديه' ||
    norm === 'حذف كل قيفات بلنتيات' ||
    norm === 'حذف كل قيفات البلنتيات'
  ) {
    if (!(await isUserAdminOrDev(userId, chatId))) {
      await tgSendText(chatId, '❌ حذف قيفات البلنتيات للأدمن والمشرفين فقط.');
      return true;
    }
    const active = activeSeedingChats.get(chatId);
    if (active) active.cancelled = true;
    const deletedCount = await deleteBoundMediaByVariant('classic');
    await tgSendText(
      chatId,
      deletedCount > 0
        ? `🗑️ تم حذف جميع قيفات *البلنتيات العادية* (*${deletedCount}* مقطع) من قاعدة البيانات بنجاح.`
        : 'ℹ️ لا توجد قيفات محفوظة حالياً للبلنتيات العادية.'
    );
    return true;
  }

  if (
    norm === 'حذف قيفات بلنتيات متطوره' ||
    norm === 'حذف قيفات البلنتيات المتطوره' ||
    norm === 'حذف قيفات متطوره' ||
    norm === 'حذف قيفات المتطوره' ||
    norm === 'حذف كل قيفات متطوره' ||
    norm === 'حذف كل قيفات البلنتيات المتطوره'
  ) {
    if (!(await isUserAdminOrDev(userId, chatId))) {
      await tgSendText(chatId, '❌ حذف قيفات البلنتيات المتطورة للأدمن والمشرفين فقط.');
      return true;
    }
    const active = activeSeedingChats.get(chatId);
    if (active) active.cancelled = true;
    const deletedCount = await deleteBoundMediaByVariant('advanced');
    await tgSendText(
      chatId,
      deletedCount > 0
        ? `🗑️ تم حذف جميع قيفات *البلنتيات المتطورة* (*${deletedCount}* مقطع) من قاعدة البيانات بنجاح.`
        : 'ℹ️ لا توجد قيفات محفوظة حالياً للبلنتيات المتطورة.'
    );
    return true;
  }

  const replyMedia = extractReplyMedia(msg.reply_to_message);
  const directMedia = extractReplyMedia(msg);
  const targetMedia = replyMedia || (msg.caption ? directMedia : null);

  if (replyMedia && (text === 'حذف قيف' || text === '.حذف قيف')) {
    if (!(await isUserAdminOrDev(userId, chatId))) {
      await tgSendText(chatId, '❌ إضافة أو حذف قيفات البلنتيات للأدمن والمشرفين فقط.');
      return true;
    }
    const deleted = await deleteBoundMediaByKeyOrFileId(undefined, replyMedia.fileId);
    await tgSendText(
      chatId,
      deleted
        ? '🗑️ تم حذف هذا القيف من لعبة البلنتيات بنجاح.'
        : 'ℹ️ هذا القيف غير مسجل في لعبة البلنتيات.'
    );
    return true;
  }

  if (targetMedia) {
    const scenario = findScenarioByReplyText(text);
    if (!scenario) return false;

    if (!(await isUserAdminOrDev(userId, chatId))) {
      await tgSendText(chatId, '❌ إضافة قيفات البلنتيات للأدمن والمشرفين فقط.');
      return true;
    }

    await saveBoundMedia(
      {
        key: scenario.key,
        variant: scenario.variant,
        label: scenario.label,
        fileId: targetMedia.fileId,
        mediaType: targetMedia.mediaType,
      },
      userId
    );

    const list =
      scenario.variant === 'advanced' ? ADVANCED_MEDIA_SCENARIOS : CLASSIC_MEDIA_SCENARIOS;
    const boundCount = list.filter((s) => mediaStore.has(s.key)).length;

    await tgSendText(
      chatId,
      [
        '✅ *تمت إضافة القيف في مكانه الصحيح!*',
        `🎬 المشهد: *${escMd(scenario.label)}*`,
        `⚽ الطور: *${scenario.variant === 'advanced' ? 'البلنتيات المتطورة' : 'البلنتيات العادية'}*`,
        `📊 المكتمل: *${boundCount} / ${list.length}*`,
      ].join('\n')
    );
    return true;
  }

  return false;
}

async function handleTextMessage(msg: TgMessage): Promise<boolean> {
  if (await handleMediaManagementMessage(msg)) {
    return true;
  }

  const text = (msg.text || '').trim().replace(/\s+/g, ' ');
  if (!text || !msg.from) return false;

  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const senderName = getDisplayName(msg.from);
  let state = matches.get(chatId);

  if (text === 'بلنتيات' || text === 'بلنتيات متطورة' || text === 'البلنتيات المتطورة') {
    const deps = await ensureNawafDeps();
    if (deps.getBigGame) {
      const current = deps.getBigGame(chatId);
      if (current && current.key !== 'penalty') {
        await tgSendText(
          chatId,
          `⚠️ توجد لعبة أخرى شغالة حالياً (${escMd(current.name)}). أنهِها أولاً عبر *.انهاء*.`
        );
        return true;
      }
      if (!current && deps.lockBigGame) {
        deps.lockBigGame(chatId, 'penalty', 'البلنتيات');
      }
    }

    if (state) clearTimers(state);
    const variant: GameVariant = text === 'بلنتيات' ? 'classic' : 'advanced';
    state = {
      chatId,
      phase: 'LOBBY',
      variant,
      adminUserId: userId,
      adminName: senderName,
      players: [],
      totalRounds: 5,
      roundNumber: 1,
      kickingTeam: 'red',
      redShooterIdx: 0,
      blueShooterIdx: 0,
      redKeeperIdx: 0,
      blueKeeperIdx: 0,
      pendingShotDir: null,
      pendingDiveDir: null,
      activeCardMsgId: null,
      activeCardIsMedia: false,
      kicks: [],
      fazaaLeft: { red: 2, blue: 2 },
      fazaaUsedThisKick: false,
      turnTimer: null,
      suspenseTimer: null,
    };
    matches.set(chatId, state);

    const title =
      variant === 'advanced'
        ? '🔥 تم فتح تسجيل طور «البلنتيات المتطورة» (5 خيارات + .فزعة للحارس مرتين)!'
        : '⚽ تم فتح تسجيل مباراة البلنتيات!';

    await tgSendText(
      chatId,
      [
        title,
        `👑 الأدمن المسؤول: ${escMd(senderName)}`,
        '',
        '• للمشاركة اكتب: *دخول*',
        '• للانسحاب قبل البدء اكتب: *.خروج*',
        '• بعد دخول اللاعبين (2 فأكثر) يكتب الأدمن: *.وزع*',
      ].join('\n')
    );
    return true;
  }

  if (!state) return false;

  if (text === 'دخول') {
    if (
      state.phase !== 'LOBBY' &&
      state.phase !== 'DISTRIBUTE_CHOICE' &&
      state.phase !== 'MANUAL_ASSIGN'
    ) {
      await tgSendText(chatId, '⚠️ التسجيل مغلق حالياً لأن المباراة بدأت.');
      return true;
    }
    if (state.players.some((p) => p.userId === userId)) {
      await tgSendText(chatId, `ℹ️ ${escMd(senderName)} مسجل بالفعل!`);
      return true;
    }
    const usedNums = new Set(state.players.map((p) => p.jerseyNumber));
    let num = Math.floor(Math.random() * 98) + 1;
    while (usedNums.has(num)) num = Math.floor(Math.random() * 98) + 1;

    state.players.push({
      userId,
      lobbyIndex: state.players.length + 1,
      name: senderName,
      team: null,
      role: null,
      jerseyNumber: num,
    });

    await tgSendText(
      chatId,
      [
        `✅ تم دخول ${escMd(senderName)} (العدد: ${state.players.length})`,
        state.players.map((p) => `${p.lobbyIndex}. ${escMd(p.name)}`).join('\n'),
      ].join('\n\n')
    );
    return true;
  }

  if (text === '.خروج' || text === 'خروج') {
    if (
      state.phase === 'SHOOTOUT_PICK' ||
      state.phase === 'SUSPENSE_WAIT' ||
      state.phase === 'ROUND_RESULT'
    ) {
      await tgSendText(chatId, '⚠️ لا يمكن الخروج بعد بدء ركلات الترجيح!');
      return true;
    }
    const before = state.players.length;
    state.players = state.players
      .filter((p) => p.userId !== userId)
      .map((p, idx) => ({ ...p, lobbyIndex: idx + 1 }));
    if (state.players.length === before) {
      await tgSendText(chatId, `ℹ️ ${escMd(senderName)} غير موجود في القائمة.`);
      return true;
    }
    if (state.phase === 'READY_TO_START' || state.phase === 'MANUAL_ASSIGN') {
      state.phase = 'LOBBY';
    }
    await tgSendText(chatId, `🚪 خرج ${escMd(senderName)}. المتبقيين: ${state.players.length}`);
    return true;
  }

  if (text === '.وزع') {
    if (state.players.length < 2) {
      await tgSendText(chatId, '⚠️ نحتاج لاعبين (2) على الأقل قبل التوزيع!');
      return true;
    }
    state.phase = 'DISTRIBUTE_CHOICE';
    await tgSendText(chatId, `⚖️ اختر طريقة توزيع الـ ${state.players.length} لاعبين:`, {
      inline_keyboard: [
        [
          { text: '🎲 عشوائي', callback_data: 'penalty:dist:random' },
          { text: '✍️ يدوي', callback_data: 'penalty:dist:manual' },
        ],
      ],
    });
    return true;
  }

  if (/^\.(?:احمر|ازرق)(?:\s+\d+\*?)+$/.test(text)) {
    if (state.phase !== 'MANUAL_ASSIGN' && state.phase !== 'READY_TO_START') return false;
    const team: TeamId = text.startsWith('.احمر') ? 'red' : 'blue';
    const tokens = text.slice(5).trim().split(/\s+/).filter(Boolean);
    const updates = new Map<number, { team: TeamId; role: 'goalkeeper' | 'shooter' }>();
    for (const raw of tokens) {
      const isKeeper = raw.includes('*');
      const num = parseInt(raw.replace(/\*/g, ''), 10);
      if (!Number.isNaN(num)) {
        updates.set(num, { team, role: isKeeper ? 'goalkeeper' : 'shooter' });
      }
    }
    state.players = state.players.map((p) => {
      const u = updates.get(p.lobbyIndex);
      return u ? { ...p, team: u.team, role: u.role } : p;
    });
    const rCount = state.players.filter((p) => p.team === 'red').length;
    const bCount = state.players.filter((p) => p.team === 'blue').length;
    state.players = state.players.map((p) => {
      if (p.team === 'red') {
        if (rCount === 1) return { ...p, role: 'both' };
        if (p.role === 'both') return { ...p, role: 'shooter' };
      }
      if (p.team === 'blue') {
        if (bCount === 1) return { ...p, role: 'both' };
        if (p.role === 'both') return { ...p, role: 'shooter' };
      }
      return p;
    });

    const roles = getTeamRoles(state);
    const ready =
      roles.redKeepers.length >= 1 &&
      roles.redShooters.length >= 1 &&
      roles.blueKeepers.length >= 1 &&
      roles.blueShooters.length >= 1;

    if (ready && state.players.every((p) => p.team !== null)) {
      state.phase = 'READY_TO_START';
      await tgSendText(
        chatId,
        formatRosterSummary(state.players, '📋 اكتمل التوزيع اليدوي لمباراة البلنتيات ⚽🥅')
      );
    } else {
      if (ready) state.phase = 'READY_TO_START';
      await tgSendText(
        chatId,
        `✅ تم تحديث ${team === 'red' ? '🔴 الأحمر' : '🔵 الأزرق'}. ${
          ready ? 'اكتب *.ابدا* للبدء!' : 'أكمل تحديد الحارس (*) والمسددين للطرفين.'
        }`
      );
    }
    return true;
  }

  if (text === '.ابدا' || text === '.ابدأ') {
    const roles = getTeamRoles(state);
    if (
      roles.redShooters.length < 1 ||
      roles.redKeepers.length < 1 ||
      roles.blueShooters.length < 1 ||
      roles.blueKeepers.length < 1
    ) {
      await tgSendText(chatId, '⚠️ تأكد من توزيع الفريقين أولاً عبر *.وزع*!');
      return true;
    }
    clearTimers(state);
    state.roundNumber = 1;
    state.kickingTeam = 'red';
    state.redShooterIdx = 0;
    state.blueShooterIdx = 0;
    state.redKeeperIdx = 0;
    state.blueKeeperIdx = 0;
    state.kicks = [];
    state.fazaaLeft = { red: 2, blue: 2 };
    await launchKick(state);
    return true;
  }

  if (text === '.فزعة') {
    if (state.variant !== 'advanced') {
      await tgSendText(chatId, '⚠️ أمر *.فزعة* متاح فقط في طور البلنتيات المتطورة!');
      return true;
    }
    if (state.phase !== 'SHOOTOUT_PICK') return false;
    if (state.pendingShotDir === null) {
      await tgSendText(chatId, '⏳ انتظر حتى يختار المسدد زاوية التسديدة أولاً، ثم اكتب *.فزعة*!');
      return true;
    }
    const pair = getActivePair(state);
    if (!pair || userId !== pair.keeper.userId) {
      await tgSendText(chatId, `⚠️ أمر *.فزعة* متاح فقط للحارس (${escMd(pair?.keeper.name ?? '')})!`);
      return true;
    }
    if (state.fazaaUsedThisKick) {
      await tgSendText(chatId, '⚠️ تم استخدام *.فزعة* بالفعل في هذه الركلة!');
      return true;
    }
    const defTeam: TeamId = state.kickingTeam === 'red' ? 'blue' : 'red';
    if (state.fazaaLeft[defTeam] <= 0) {
      await tgSendText(chatId, '❌ نفدت محاولات *.فزعة* لفريقك في هذه المباراة!');
      return true;
    }
    const wrongPool = shuffleArray(ADVANCED_DIRS.filter((d) => d !== state.pendingShotDir));
    const wrongCount = Math.random() < 0.15 ? 1 : 2;
    const hintDirs = shuffleArray([state.pendingShotDir, ...wrongPool.slice(0, wrongCount)]);
    state.fazaaLeft[defTeam] -= 1;
    state.fazaaUsedThisKick = true;

    await tgSendText(
      chatId,
      `🆘 فزعة الحارس (${escMd(pair.keeper.name)}) — المتبقي ${state.fazaaLeft[defTeam]}/2:\nالتسديدة بين: *${hintDirs
        .map((d) => DIR_ARABIC[d])
        .join(' - ')}*`
    );
    return true;
  }

  if (text === '.كمل') {
    if (state.phase !== 'ROUND_RESULT') return false;
    if (state.kickingTeam === 'red') {
      state.redShooterIdx += 1;
      state.blueKeeperIdx += 1;
      state.kickingTeam = 'blue';
    } else {
      state.blueShooterIdx += 1;
      state.redKeeperIdx += 1;
      state.kickingTeam = 'red';
      state.roundNumber += 1;
    }
    await launchKick(state);
    return true;
  }

  if (text === '.انهاء' || text === '.إنهاء') {
    const deps = await ensureNawafDeps();
    let isDevController =
      userId === state.adminUserId ||
      (deps.ownerId !== null && Number(userId) === deps.ownerId);
    if (!isDevController && deps.getRankLevel) {
      try {
        if (Number(await deps.getRankLevel(userId, chatId)) >= 6) {
          isDevController = true;
        }
      } catch {
        // Ignore rank lookup errors
      }
    }
    if (!isDevController) {
      await tgSendText(chatId, `⛔ أمر *.انهاء* متاح فقط للأدمن الذي بدأ اللعبة (${escMd(state.adminName)}).`);
      return true;
    }
    clearTimers(state);
    matches.delete(chatId);
    deps.unlockBigGame?.(chatId, 'penalty');
    await tgSendText(
      chatId,
      `🛑 تم إنهاء المباراة يدوياً بواسطة الأدمن (${escMd(senderName)}) بدون فوز أي فريق.`
    );
    return true;
  }

  return false;
}

async function handleCallbackQuery(cb: TgCallbackQuery): Promise<boolean> {
  const msg = cb.message;
  const rawData = cb.data || '';
  if (!msg) return false;

  const data = rawData.startsWith('penalty:') ? rawData.slice('penalty:'.length) : rawData;
  const chatId = msg.chat.id;
  const state = matches.get(chatId);

  if (!state) {
    if (rawData.startsWith('penalty:')) {
      await tgCall('answerCallbackQuery', {
        callback_query_id: cb.id,
        text: 'انتهت هذه المباراة.',
      });
      return true;
    }
    return false;
  }

  if (data.startsWith('dist:')) {
    if (state.phase !== 'DISTRIBUTE_CHOICE') {
      await tgCall('answerCallbackQuery', { callback_query_id: cb.id });
      return true;
    }
    const method = data.split(':')[1];
    await tgCall('editMessageReplyMarkup', {
      chat_id: chatId,
      message_id: msg.message_id,
      reply_markup: { inline_keyboard: [] },
    });

    if (method === 'random') {
      const shuffled = shuffleArray(state.players);
      const half = Math.ceil(shuffled.length / 2);
      const redCount = half;
      const blueCount = shuffled.length - half;
      state.players = shuffled.map((p, idx) => {
        const team: TeamId = idx < half ? 'red' : 'blue';
        const indexInTeam = idx < half ? idx : idx - half;
        const teamSize = team === 'red' ? redCount : blueCount;
        return {
          ...p,
          team,
          role: teamSize === 1 ? 'both' : indexInTeam === 0 ? 'goalkeeper' : 'shooter',
        };
      });
      state.phase = 'READY_TO_START';
      await tgCall('answerCallbackQuery', { callback_query_id: cb.id, text: 'تم التوزيع العشوائي!' });
      await tgSendText(
        chatId,
        formatRosterSummary(
          state.players,
          `📋 تم التوزيع العشوائي (${
            state.variant === 'advanced' ? 'البلنتيات المتطورة 🔥' : 'مباراة البلنتيات'
          }) ⚽🥅`
        )
      );
    } else {
      state.phase = 'MANUAL_ASSIGN';
      await tgCall('answerCallbackQuery', { callback_query_id: cb.id, text: 'التوزيع اليدوي' });
      await tgSendText(
        chatId,
        [
          '📋 توزيع اللاعبين يدوياً للبلنتيات:',
          '',
          state.players.map((p) => `${p.lobbyIndex}. ${escMd(p.name)}`).join('\n'),
          '',
          '• `.احمر رقم رقم` لضم اللاعبين للأحمر',
          '• `.ازرق رقم رقم` لضم اللاعبين للأزرق',
          '🛡️ لتحديد الحارس يدوياً: ضع `*` جنب رقمه (مثال: `.احمر 2 1*`)',
        ].join('\n')
      );
    }
    return true;
  }

  if (data.startsWith('pick:')) {
    if (state.phase !== 'SHOOTOUT_PICK' || msg.message_id !== state.activeCardMsgId) {
      await tgCall('answerCallbackQuery', {
        callback_query_id: cb.id,
        text: 'انتهى وقت هذه الركلة!',
        show_alert: true,
      });
      return true;
    }

    const pair = getActivePair(state);
    if (!pair) return true;

    const chosenDir = data.split(':')[1] as Direction;
    const validDirs = state.variant === 'advanced' ? ADVANCED_DIRS : CLASSIC_DIRS;
    if (!validDirs.includes(chosenDir)) return true;

    if (state.pendingShotDir === null) {
      if (cb.from.id !== pair.shooter.userId) {
        await tgCall('answerCallbackQuery', {
          callback_query_id: cb.id,
          text: `الآن دور المسدد (${pair.shooter.name}) فقط!`,
          show_alert: true,
        });
        return true;
      }
      state.pendingShotDir = chosenDir;
      await tgCall('answerCallbackQuery', {
        callback_query_id: cb.id,
        text: `تم اختيار زاوية التسديد (${DIR_ARABIC[chosenDir]}) ✅`,
      });
      await updateActiveCardMessage(
        state,
        msg.message_id,
        buildKickCaption(state, pair.shooter, pair.keeper, true, false),
        getInlineButtonsForVariant(state.variant)
      );
      scheduleTurnTimeout(state, pair.shooter, pair.keeper);
      return true;
    }

    if (state.pendingDiveDir === null) {
      if (cb.from.id !== pair.keeper.userId) {
        await tgCall('answerCallbackQuery', {
          callback_query_id: cb.id,
          text: `الآن دور الحارس (${pair.keeper.name}) فقط!`,
          show_alert: true,
        });
        return true;
      }
      clearTimers(state);
      state.pendingDiveDir = chosenDir;
      state.phase = 'SUSPENSE_WAIT';

      await tgCall('answerCallbackQuery', {
        callback_query_id: cb.id,
        text: `تم اختيار زاوية التصدي (${DIR_ARABIC[chosenDir]}) ✅`,
      });
      await updateActiveCardMessage(
        state,
        msg.message_id,
        buildKickCaption(state, pair.shooter, pair.keeper, true, true),
        { inline_keyboard: [] }
      );

      await tgSendText(chatId, 'بيصدها الحارس! ولا يسجلها المسدد !! 🔥');
      const shotDir = state.pendingShotDir;
      state.suspenseTimer = setTimeout(() => {
        void finalizeKickOutcome(state, shotDir, chosenDir, pair.shooter, pair.keeper, 'normal');
      }, SUSPENSE_WAIT_MS);
    }
    return true;
  }

  return false;
}

// ===== Public Adapter API for nawaf-games (grammY + PostgreSQL) =====
export function isPenaltyGameActive(chatId: number): boolean {
  return matches.has(Number(chatId));
}

export async function handlePenaltyTextMessage(msg: TgMessage): Promise<boolean> {
  if (!msg || !msg.from || !msg.chat?.id) return false;
  return handleTextMessage(msg);
}

export async function handlePenaltyCallbackQuery(cb: TgCallbackQuery): Promise<boolean> {
  if (!cb?.data?.startsWith('penalty:')) return false;
  return handleCallbackQuery(cb);
}

export async function handlePenaltyMessage(ctx: { message?: TgMessage }): Promise<boolean> {
  if (!ctx?.message) return false;
  return handlePenaltyTextMessage(ctx.message);
}

export async function handlePenaltyCallback(ctx: {
  callbackQuery?: TgCallbackQuery;
}): Promise<boolean> {
  if (!ctx?.callbackQuery) return false;
  return handlePenaltyCallbackQuery(ctx.callbackQuery);
}

export { ALL_MEDIA_SCENARIOS, CLASSIC_MEDIA_SCENARIOS, ADVANCED_MEDIA_SCENARIOS };
