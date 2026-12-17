import {
  ADVANCED_DIRS,
  CLASSIC_DIRS,
  DIR_ARABIC,
  Direction,
  GameVariant,
  PitchVisualState,
  TeamId,
} from '../types/telegramBot.ts';

export interface PenaltyMediaScenario {
  key: string;
  variant: GameVariant;
  category: 'ready' | 'kick' | 'missed' | 'victory';
  label: string;
  aliases: string[];
  outcomeHint: string;
  visual: PitchVisualState;
}

export function normalizePenaltyLabel(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[.,!؟،:؛"'`()\[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getKickScenarioKey(
  variant: GameVariant,
  kickingTeam: TeamId,
  shotDir: Direction,
  defendingTeam: TeamId,
  diveDir: Direction
): string {
  return `${variant}:kick:${kickingTeam}:${shotDir}:${defendingTeam}:${diveDir}`;
}

export function getReadyScenarioKey(
  variant: GameVariant,
  kickingTeam: TeamId,
  defendingTeam: TeamId
): string {
  return `${variant}:ready:${kickingTeam}:${defendingTeam}`;
}

export function getMissedScenarioKey(
  variant: GameVariant,
  kickingTeam: TeamId,
  defendingTeam: TeamId
): string {
  return `${variant}:missed:${kickingTeam}:${defendingTeam}`;
}

export function getVictoryScenarioKey(variant: GameVariant, winningTeam: TeamId): string {
  return `${variant}:victory:${winningTeam}`;
}

export function buildVisualScenarioKey(visual: PitchVisualState): string {
  const variant: GameVariant = visual.variant ?? 'classic';
  if (visual.mode === 'ready') {
    return getReadyScenarioKey(variant, visual.kickingTeam, visual.defendingTeam);
  }
  if (visual.mode === 'missed') {
    return getMissedScenarioKey(variant, visual.kickingTeam, visual.defendingTeam);
  }
  if (visual.mode === 'victory') {
    return getVictoryScenarioKey(variant, visual.winningTeam ?? visual.kickingTeam);
  }
  return getKickScenarioKey(
    variant,
    visual.kickingTeam,
    visual.shotDir ?? 'center',
    visual.defendingTeam,
    visual.diveDir ?? 'center'
  );
}

function teamAdjective(team: TeamId): string {
  return team === 'red' ? 'الاحمر' : 'الازرق';
}

function buildVariantScenarios(variant: GameVariant): PenaltyMediaScenario[] {
  const list: PenaltyMediaScenario[] = [];
  const prefix = variant === 'advanced' ? 'متطورة ' : '';
  const dirs = variant === 'advanced' ? ADVANCED_DIRS : CLASSIC_DIRS;

  const teamPairs: Array<{ kickingTeam: TeamId; defendingTeam: TeamId }> = [
    { kickingTeam: 'red', defendingTeam: 'blue' },
    { kickingTeam: 'blue', defendingTeam: 'red' },
  ];

  // 1. Ready scenes (2)
  for (const { kickingTeam, defendingTeam } of teamPairs) {
    const label = `${prefix}استعداد المسدد ${teamAdjective(kickingTeam)} والحارس ${teamAdjective(defendingTeam)}`;
    list.push({
      key: getReadyScenarioKey(variant, kickingTeam, defendingTeam),
      variant,
      category: 'ready',
      label,
      aliases: [
        label,
        `${prefix}استعداد ${teamAdjective(kickingTeam)} ضد ${teamAdjective(defendingTeam)}`,
      ],
      outcomeHint: `استعداد (${kickingTeam === 'red' ? 'الأحمر يسدد' : 'الأزرق يسدد'})`,
      visual: {
        mode: 'ready',
        variant,
        kickingTeam,
        defendingTeam,
      },
    });
  }

  // 2. All kick combinations (Classic: 3*3*2 = 18 | Advanced: 5*5*2 = 50)
  for (const { kickingTeam, defendingTeam } of teamPairs) {
    const keeperAdj = teamAdjective(defendingTeam);
    const shooterAdj = teamAdjective(kickingTeam);

    for (const diveDir of dirs) {
      for (const shotDir of dirs) {
        const isSave = diveDir === shotDir;
        const diveText = DIR_ARABIC[diveDir];
        const shotText = DIR_ARABIC[shotDir];
        const basePhrase = `الحارس ${keeperAdj} يروح ${diveText} والمسدد ${shooterAdj} يشوت ${shotText}`;
        const label = `${prefix}${basePhrase}`;

        const aliases = [
          label,
          `${prefix}الحارس ${keeperAdj} ${diveText} والمسدد ${shooterAdj} ${shotText}`,
        ];
        // Unambiguous 5-zone corner directions can also match without the "متطورة" prefix
        if (
          variant === 'advanced' &&
          (diveDir !== 'center' || shotDir !== 'center')
        ) {
          aliases.push(basePhrase);
        }

        list.push({
          key: getKickScenarioKey(variant, kickingTeam, shotDir, defendingTeam, diveDir),
          variant,
          category: 'kick',
          label,
          aliases,
          outcomeHint: isSave
            ? `تصدي (${diveText})`
            : `هدف (${shotText} — الحارس ${diveText})`,
          visual: {
            mode: isSave ? 'saved' : 'goal',
            variant,
            kickingTeam,
            defendingTeam,
            shotDir,
            diveDir,
          },
        });
      }
    }
  }

  // 3. Missed / Timeout scenes (2)
  for (const { kickingTeam, defendingTeam } of teamPairs) {
    const label = `${prefix}ضاعت من المسدد ${teamAdjective(kickingTeam)} ضد الحارس ${teamAdjective(defendingTeam)}`;
    list.push({
      key: getMissedScenarioKey(variant, kickingTeam, defendingTeam),
      variant,
      category: 'missed',
      label,
      aliases: [label],
      outcomeHint: `ضاعت فوق العارضة (${kickingTeam === 'red' ? 'الأحمر' : 'الأزرق'})`,
      visual: {
        mode: 'missed',
        variant,
        kickingTeam,
        defendingTeam,
        shotDir: 'center',
        diveDir: 'center',
      },
    });
  }

  // 4. Victory scenes (2)
  for (const winningTeam of ['red', 'blue'] as TeamId[]) {
    const losingTeam: TeamId = winningTeam === 'red' ? 'blue' : 'red';
    const label = `${prefix}احتفال فوز الفريق ${teamAdjective(winningTeam)}`;
    list.push({
      key: getVictoryScenarioKey(variant, winningTeam),
      variant,
      category: 'victory',
      label,
      aliases: [label, `${prefix}فوز الفريق ${teamAdjective(winningTeam)}`],
      outcomeHint: `احتفال فوز ${winningTeam === 'red' ? 'الفريق الأحمر' : 'الفريق الأزرق'}`,
      visual: {
        mode: 'victory',
        variant,
        kickingTeam: winningTeam,
        defendingTeam: losingTeam,
        winningTeam,
        champions:
          winningTeam === 'red'
            ? [
                { name: 'نواف', role: 'goalkeeper', jerseyNumber: 1 },
                { name: 'layan', role: 'shooter', jerseyNumber: 7 },
                { name: 'Faisal', role: 'shooter', jerseyNumber: 10 },
              ]
            : [
                { name: 'سعود', role: 'goalkeeper', jerseyNumber: 1 },
                { name: 'مها', role: 'shooter', jerseyNumber: 7 },
                { name: 'زياد', role: 'shooter', jerseyNumber: 9 },
              ],
      },
    });
  }

  return list;
}

export const CLASSIC_MEDIA_SCENARIOS: PenaltyMediaScenario[] = buildVariantScenarios('classic');
export const ADVANCED_MEDIA_SCENARIOS: PenaltyMediaScenario[] = buildVariantScenarios('advanced');
export const ALL_MEDIA_SCENARIOS: PenaltyMediaScenario[] = [
  ...CLASSIC_MEDIA_SCENARIOS,
  ...ADVANCED_MEDIA_SCENARIOS,
];

const SCENARIO_BY_KEY = new Map<string, PenaltyMediaScenario>();
const SCENARIO_BY_ALIAS = new Map<string, PenaltyMediaScenario>();

for (const item of ALL_MEDIA_SCENARIOS) {
  SCENARIO_BY_KEY.set(item.key, item);
  for (const alias of item.aliases) {
    const norm = normalizePenaltyLabel(alias);
    if (norm && !SCENARIO_BY_ALIAS.has(norm)) {
      SCENARIO_BY_ALIAS.set(norm, item);
    }
  }
}

export function getScenariosForVariant(variant: GameVariant): PenaltyMediaScenario[] {
  return variant === 'advanced' ? ADVANCED_MEDIA_SCENARIOS : CLASSIC_MEDIA_SCENARIOS;
}

export function getScenarioByKey(key: string): PenaltyMediaScenario | null {
  return SCENARIO_BY_KEY.get(key) ?? null;
}

export function findScenarioByReplyText(rawText: string): PenaltyMediaScenario | null {
  const norm = normalizePenaltyLabel(rawText);
  if (!norm) return null;
  const direct = SCENARIO_BY_ALIAS.get(norm);
  if (direct) return direct;

  const lines = String(rawText || '').split(/\r?\n/);
  for (const line of lines) {
    const normLine = normalizePenaltyLabel(line);
    if (!normLine) continue;
    const match = SCENARIO_BY_ALIAS.get(normLine);
    if (match) return match;
  }
  return null;
}
