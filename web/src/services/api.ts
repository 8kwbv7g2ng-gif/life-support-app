// サーバー API のクライアント（VITE_API_MODE=server のときだけ使う）
// 開発中は Vite のプロキシで /api をサーバー（既定 http://localhost:8787）へ送る。
import type {
  AgentStatus,
  AppSettings,
  DayOff,
  DayOffScope,
  LunchContinueAnswer,
  LunchFrequency,
  LunchReaction,
  LunchRecord,
  Meal,
  PetStage,
  PetView,
  RenderedNotification,
  RouteOption,
  SavingsChallenge,
  SavingsEntryStatus,
  SavingsMilestone,
  SavingsMode,
  SavingsStart,
  SavingsView,
  Shop,
  Zukan,
  ScheduledNotification,
  TripFeedback,
  TripPlan,
  TripRecord,
} from '@life-support/shared';
import type { PushSubscriptionInfo } from './interfaces';

export const serverMode = import.meta.env.VITE_API_MODE === 'server';
const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';
const TOKEN = (import.meta.env.VITE_API_TOKEN as string | undefined) ?? '';

export interface TripView {
  trip: TripPlan & { lastCorrectionAt?: string; correctedByLocation?: boolean };
  notifications: ScheduledNotification[];
}

/** お昼の今日の状態（GET /api/lunch/today） */
export interface LunchToday {
  serviceDate: string;
  now: string;
  frequency: LunchFrequency;
  record: (LunchRecord & { source: 'auto' | 'manual'; freeFrom?: string; freeTo?: string; notificationSkipReason?: string }) | null;
  /** S1 に出す1行 */
  status: string;
  plannedChecks: { slot: number; at: string; check: { result: 'suggested' | 'no_shops' | 'not_met' | 'missed'; reason?: string } | null }[];
  nextCheckAt: string | null;
  context: {
    receivedAt: string;
    stale: boolean;
    raining: boolean;
    freeFrom: string | null;
    freeTo: string | null;
    nextEvent: { time: string; title: string; place?: string } | null;
  } | null;
}

/** 52週貯金チャレンジ（GET /api/savings/current）。モックでも同じ形を端末内で作る */
export interface SavingsCurrent {
  current: SavingsView | null;
  upcoming: { kind: 'savings_weekly' | 'savings_followup'; weekNo: number; at: string }[];
  ended: {
    id: string;
    mode: SavingsMode;
    baseAmount: number;
    status: SavingsChallenge['status'];
    startedOn: string;
    endedAt?: string;
    total: number;
    doneWeeks: number;
  }[];
  /** 実施中のチャレンジのキャラ（ゲーム層） */
  pet: PetView | null;
}

/** 記録の演出（ごはん・進化） */
export interface SavingsRecordEffects {
  feed: (Meal & { amount: number; points: number }) | null;
  evolution: { from: PetStage; to: PetStage } | null;
}

export interface SavingsCelebration {
  kind: 'savings_milestone' | 'savings_complete';
  milestone?: SavingsMilestone;
  rendered: RenderedNotification;
  delivery?: { status: string; reason?: string; delivered?: number };
}

export interface SavingsStartInput {
  mode: SavingsMode;
  baseAmount: number;
  weekday: number;
  notifyTime: string;
  start: SavingsStart;
}

export type BlockedShop = { id: string; name: string; genre?: string };

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: unknown) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(res.status, json?.error ?? 'error', json?.message ?? `HTTP ${res.status}`, json?.details);
  return json as T;
}

export const api = {
  getSettings: () => call<AppSettings>('GET', '/settings'),
  putSettings: (s: Partial<AppSettings>) => call<AppSettings>('PUT', '/settings', s),
  vapidPublicKey: () => call<{ publicKey: string }>('GET', '/push/vapid-public-key'),
  subscribe: (s: PushSubscriptionInfo) => call<{ ok: true }>('POST', '/push/subscriptions', s),
  testPush: (n: { title: string; body: string; url: string; kind: string }) =>
    call<{ id: string; delivered: number }>('POST', '/push/test', n),
  registerTrip: (route: RouteOption, opts: { alightingNotify: boolean; notifyBeforeMin: number; replaceOverlapping: boolean }) =>
    call<TripView>('POST', '/trips', { route, ...opts }),
  tripsToday: () => call<{ trips: TripView[] }>('GET', '/trips/today'),
  trip: (id: string) => call<TripView>('GET', `/trips/${encodeURIComponent(id)}`),
  stopTrip: (id: string) => call<TripView>('POST', `/trips/${encodeURIComponent(id)}/stop`),
  feedback: (id: string, fb: TripFeedback) => call<TripView>('POST', `/trips/${encodeURIComponent(id)}/feedback`, fb),
  dayOff: () => call<{ dayOff: DayOff | null }>('GET', '/day-off'),
  setDayOff: (scope: DayOffScope | null) => call<{ dayOff: DayOff | null }>('PUT', '/day-off', { scope }),
  today: () => call<{ serviceDate: string; sentCountPriority23: number; dailyCap: number; dayOff: DayOff | null }>('GET', '/today'),
  history: (days = 14) =>
    call<{
      trips: (TripRecord & { notifications: (TripRecord['notifications'][number] & { status: string })[] })[];
      lunches: LunchRecord[];
    }>('GET', `/history?days=${days}`),
  lunchToday: () => call<LunchToday>('GET', '/lunch/today'),
  lunchReaction: (reaction: Exclude<LunchReaction, 'none'>, shopId?: string) =>
    call<LunchToday>('POST', '/lunch/reaction', { reaction, ...(shopId ? { shopId } : {}) }),
  lunchContinue: (answer: LunchContinueAnswer) =>
    call<{ frequency: LunchFrequency; today: LunchToday }>('POST', '/lunch/continue', { answer }),
  lunchSearch: () => call<LunchToday>('POST', '/lunch/search'),
  blockedShops: () => call<{ shops: BlockedShop[] }>('GET', '/lunch/blocked-shops'),
  blockShop: (shop: Shop) =>
    call<{ shops: BlockedShop[] }>('POST', '/lunch/blocked-shops', { id: shop.id, name: shop.name, genre: shop.genre }),
  unblockShop: (id: string) => call<{ shops: BlockedShop[] }>('DELETE', `/lunch/blocked-shops/${encodeURIComponent(id)}`),
  agentStatus: () => call<AgentStatus>('GET', '/agent-status'),
  savingsCurrent: () => call<SavingsCurrent>('GET', '/savings/current'),
  savingsStart: (input: SavingsStartInput) => call<SavingsCurrent>('POST', '/savings/challenges', input),
  savingsUpdate: (id: string, patch: { weekday?: number; notifyTime?: string }) =>
    call<SavingsCurrent>('PATCH', `/savings/challenges/${encodeURIComponent(id)}`, patch),
  savingsEnd: (id: string, how: 'abandon' | 'complete' | 'reset') =>
    call<SavingsCurrent>('POST', `/savings/challenges/${encodeURIComponent(id)}/${how}`),
  savingsRecord: (weekNo: number, status: SavingsEntryStatus | 'none') =>
    call<SavingsCurrent & { celebrations: SavingsCelebration[] } & SavingsRecordEffects>('PUT', `/savings/entries/${weekNo}`, { status }),
  petPat: () => call<SavingsCurrent>('POST', '/savings/pet/pat'),
  petRename: (name: string) => call<SavingsCurrent>('PATCH', '/savings/pet', { name }),
  petBuy: (itemId: string) => call<SavingsCurrent>('POST', `/savings/pet/items/${encodeURIComponent(itemId)}/buy`),
  petEquip: (itemId: string, equipped: boolean) =>
    call<SavingsCurrent>('PUT', `/savings/pet/items/${encodeURIComponent(itemId)}`, { equipped }),
  savingsZukan: () => call<Zukan>('GET', '/savings/zukan'),
};
