// ドメインの型。DOM に依存させない（サーバーと共有する前提。docs/architecture.md 2章）

export type Weekday = 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun';
export type WalkSpeed = 'slow' | 'normal' | 'fast';
export type DelayCriterion = 'missed_or_5min' | 'missed_only';
export type LunchFrequency = 'daily' | 'twice_weekly' | 'off';

/** 設定（詳細設計 1章）。初期値は docs/settings.json と詳細設計の初期値から作る */
export interface AppSettings {
  // 共通
  homeArea: string; // 必須
  workArea: string; // 任意
  quietHours: { start: string; end: string };
  dailyCapPriority23: number;
  // 乗り換え通知
  notifyBeforeMin: number; // 1〜5
  alightingNotify: boolean;
  walkSpeed: WalkSpeed;
  delayCriterion: DelayCriterion;
  includeInfo: { platform: boolean; transferWalk: boolean; exit: boolean };
  tripOverrideQuietAndCap: boolean;
  // お店提案
  lunch: {
    windowStart: string; // 必須
    windowEnd: string; // 必須
    budgetMaxYen: number; // 必須
    weekdays: Weekday[];
    favoriteGenres: string[]; // 最大5
    excludeKeywords: string[];
    walkMaxMin: number;
    walkMaxMinRain: number;
    noRepeatDays: number;
    mealMin: number;
    frequency: LunchFrequency;
    lunchEventWords: string[];
  };
  voiceMethod: string;
  retentionDays: number;
}

export interface Stop {
  station: string;
  arr: string; // HH:MM
}

export interface Leg {
  line: string;
  direction: string;
  from: string;
  to: string;
  dep: string;
  arr: string;
  platform?: string;
  stops: Stop[];
}

export interface Transfer {
  station: string;
  arr: string;
  dep: string;
  walkMin?: number;
}

export type TripState = 'scheduled' | 'watching' | 'riding' | 'finished' | 'stopped';

/** 移動プラン（詳細設計 2-1 のデータ例と同じ形） */
export interface TripPlan {
  tripId: string;
  date: string; // YYYY-MM-DD（4:00 区切りの日付）
  legs: Leg[];
  transfers: Transfer[];
  destination: { station: string; exitHint?: string };
  delayMin: number;
  state: TripState;
  alightingNotify: boolean;
  notifyBeforeMin: number;
  registeredAt: string; // ISO
  registeredDuringDayOff: boolean;
  feedback?: TripFeedback;
}

export type FeedbackValue = 'good' | 'off';
export type FeedbackReason = 'too_early' | 'too_late' | 'not_delivered';
export interface TripFeedback {
  value: FeedbackValue;
  reason?: FeedbackReason;
}

/** 経路検索の結果1件 */
export interface RouteOption {
  id: string;
  legs: Leg[];
  transfers: Transfer[];
  destination: { station: string; exitHint?: string };
  dep: string;
  arr: string;
  durationMin: number;
  transferCount: number;
  fareYen?: number;
}

export type RouteTimeMode = 'now' | 'depart_at' | 'arrive_by';
export interface RouteQuery {
  from: string;
  to: string;
  mode: RouteTimeMode;
  time?: string; // HH:MM
  walkSpeed: WalkSpeed;
}

export interface Shop {
  id: string;
  name: string;
  genre: string;
  walkMin: number;
  priceMaxYen?: number; // 不明なら undefined
  closesAt: string; // HH:MM
  rating?: number; // 0〜1
  mapUrl?: string;
}

export type NotificationKind =
  | 'transfer_before'
  | 'alight_before'
  | 'delay_missed'
  | 'delay_late'
  | 'lunch'
  | 'lunch_continue'
  | 'savings_weekly'
  | 'savings_followup'
  | 'savings_milestone'
  | 'savings_complete'
  | 'test';

export type Priority = 1 | 2 | 3 | 0; // 0 = テスト・確認表示（上限に数えない）

export interface RenderedNotification {
  kind: NotificationKind;
  title: string;
  body: string;
  url: string; // タップで開く画面
  actions: string[]; // 通知上のボタン（同じものを画面にも置く）
}

export type NotificationStatus = 'scheduled' | 'sent' | 'skipped' | 'cancelled' | 'failed';

export interface ScheduledNotification {
  id: string;
  tripId?: string;
  kind: NotificationKind;
  station?: string;
  scheduledAt: string; // HH:MM
  sentAt?: string; // HH:MM
  rendered: RenderedNotification;
  /** サーバーが持つ送信の状態（モックでは省略） */
  status?: NotificationStatus;
  skipReason?: string;
}

export type DayOffScope = 'all' | 'lunch_only';
export interface DayOff {
  scope: DayOffScope;
  until: string; // ISO（翌 4:00）
}

export type LunchReaction = 'chosen' | 'viewed' | 'declined' | 'none';
export interface LunchRecord {
  date: string;
  shops: Shop[];
  chosenShopId?: string;
  reaction: LunchReaction;
  /** 以下はサーバーが持つ記録（モックでは省略） */
  source?: 'auto' | 'manual';
  continueAsked?: boolean;
  continueAnswer?: LunchContinueAnswer | 'auto_twice_weekly';
  notificationStatus?: NotificationStatus;
}

export type LunchContinueAnswer = 'continue' | 'twice_weekly' | 'off';

export interface TripRecord {
  tripId: string;
  date: string;
  summary: string; // 「渋谷 → 三鷹」
  notifications: { kind: NotificationKind; station?: string; scheduledAt: string; sentAt?: string }[];
  delayMin: number;
  feedback?: TripFeedback;
}

/** 相方エージェントとの連携状態（画面設計 0章） */
export interface AgentStatus {
  connected: boolean;
  location: 'always' | 'while_using' | 'denied' | 'unknown';
  calendar: 'granted' | 'denied' | 'unknown';
  lastSeen?: string;
}

/** お昼の判定に使う、その日の状況（相方エージェントから届く想定） */
export interface LunchContext {
  awayFromHome: boolean;
  settled: boolean;
  freeFrom?: string;
  freeTo?: string;
  hasLunchEvent: boolean;
  nextEvent?: { time: string; title: string; place?: string };
  raining: boolean;
}
