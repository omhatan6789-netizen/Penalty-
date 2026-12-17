export type TeamId = 'red' | 'blue';
export type PlayerRole = 'goalkeeper' | 'shooter' | 'both';
export type GameVariant = 'classic' | 'advanced';

export type Direction =
  | 'right'
  | 'center'
  | 'left'
  | 'top-right'
  | 'bottom-right'
  | 'top-left'
  | 'bottom-left';

export type BotPhase =
  | 'IDLE'
  | 'LOBBY'
  | 'DISTRIBUTE_CHOICE'
  | 'MANUAL_ASSIGN'
  | 'READY_TO_START'
  | 'SHOOTOUT_PICK'
  | 'SUSPENSE_WAIT'
  | 'ROUND_RESULT'
  | 'MATCH_OVER';

export interface BotPlayer {
  id: string;
  lobbyIndex: number;
  name: string;
  team: TeamId | null;
  role: PlayerRole | null;
  jerseyNumber?: number;
}

export interface VictoryChampion {
  name: string;
  role: PlayerRole;
  jerseyNumber: number;
}

export interface PitchVisualState {
  mode: 'ready' | 'goal' | 'saved' | 'missed' | 'victory';
  variant?: GameVariant;
  kickingTeam: TeamId;
  defendingTeam: TeamId;
  shotDir?: Direction;
  diveDir?: Direction;
  winningTeam?: TeamId;
  champions?: VictoryChampion[];
}

export interface InlineButton {
  id: string;
  label: string;
  action:
    | { type: 'DISTRIBUTE'; method: 'random' | 'manual' }
    | { type: 'PICK_DIR'; dir: Direction };
  variant: 'neutral' | 'red' | 'green' | 'blue' | 'amber' | 'purple';
}

export interface ChatMessage {
  id: string;
  senderType: 'bot' | 'user';
  senderName: string;
  timestamp: string;
  text: string;
  pitch?: PitchVisualState;
  forceShowPitch?: boolean;
  copyText?: string;
  inlineButtons?: InlineButton[];
  buttonsDisabled?: boolean;
  isAdvancedGrid?: boolean;
  mediaGalleryVariant?: GameVariant;
}

export interface KickHistoryItem {
  round: number;
  kickingTeam: TeamId;
  shooterName: string;
  keeperName: string;
  shotDir: Direction;
  diveDir: Direction;
  isGoal: boolean;
  timedOut?: boolean;
}

export const DIR_ARABIC: Record<Direction, string> = {
  right: 'يمين',
  center: 'وسط',
  left: 'يسار',
  'top-right': 'فوق يمين',
  'bottom-right': 'تحت يمين',
  'top-left': 'فوق يسار',
  'bottom-left': 'تحت يسار',
};

export const CLASSIC_DIRS: Direction[] = ['right', 'center', 'left'];
export const ADVANCED_DIRS: Direction[] = [
  'top-right',
  'top-left',
  'bottom-right',
  'center',
  'bottom-left',
];
