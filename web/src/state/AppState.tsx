// 画面の状態。
// - モック（既定）：サーバーの代わりに localStorage へ保存し、30秒ごとの「モックのスケジューラ」で
//   予定時刻を過ぎた通知を送る。
// - サーバー接続（VITE_API_MODE=server）：設定・移動・お休み・履歴はサーバーが正。ここは表示用の
//   キャッシュで、起動時と30秒ごとにサーバーから読み直す。通知はサーバーが Web Push で送る。
//   お昼の提案もサーバーが判定・送信し、画面は結果（GET /api/lunch/today）を表示して反応を送るだけ。
// - 52週貯金：サーバー接続時はサーバー（/api/savings）が正。モックでは端末内に記録する（savingsLocal.ts）。
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DEFAULT_SETTINGS } from '../config/defaultSettings';
import type {
  AppSettings,
  DayOff,
  DayOffScope,
  LunchContinueAnswer,
  LunchReaction,
  LunchRecord,
  RenderedNotification,
  RouteOption,
  RouteQuery,
  SavingsEntryStatus,
  ScheduledNotification,
  Shop,
  TripFeedback,
  TripPlan,
  TripRecord,
} from '@life-support/shared';
import {
  buildTripSchedule,
  decideSend,
  delayNotifications,
  nextBoundary,
  nowHHMM,
  priorityOf,
  serviceDate,
  toMin,
  tripStateAt,
} from '@life-support/shared';
import { services, serverMode } from '../services';
import {
  api,
  type LunchToday,
  type SavingsCelebration,
  type SavingsCurrent,
  type SavingsRecordEffects,
  type SavingsStartInput,
  type TripView,
} from '../services/api';
import {
  emptySavingsLocal,
  localBuy,
  localCurrent,
  localEnd,
  localEquip,
  localPat,
  localRecord,
  localRename,
  localStart,
  localUpdate,
  localZukan,
  type SavingsLocal,
} from './savingsLocal';
import type { Zukan } from '@life-support/shared';

const KEY = 'lsa-state-v1';

export interface PersistedState {
  onboarded: boolean;
  settings: AppSettings;
  trips: TripPlan[];
  schedule: ScheduledNotification[];
  dayOff?: DayOff;
  lunchToday?: LunchRecord;
  lunchHistory: LunchRecord[];
  /** サーバー接続時：お昼の今日の状態（判定の予定・状況・S1 の1行） */
  lunchServer?: LunchToday;
  tripHistory: TripRecord[];
  blockedShops: { id: string; name: string }[];
  recentQueries: RouteQuery[];
  searchResults: RouteOption[];
  lastQuery?: RouteQuery;
  sentCount: { date: string; count: number };
  pushPermissionAsked: boolean;
  /** モック：52週貯金の記録 */
  savingsLocal: SavingsLocal;
  /** サーバー接続時：52週貯金の状態 */
  savingsServer?: SavingsCurrent;
}

function seedHistory(): Pick<PersistedState, 'tripHistory' | 'lunchHistory'> {
  // 履歴画面の見た目を確認するためのサンプル（「記録の削除」で消える）
  return {
    tripHistory: [
      {
        tripId: 'sample_t1',
        date: '2026-12-01',
        summary: '春日部 → 新宿（サンプル）',
        notifications: [
          { kind: 'transfer_before', station: '大宮', scheduledAt: '08:20', sentAt: '08:20' },
          { kind: 'alight_before', station: '新宿', scheduledAt: '08:58', sentAt: '08:59' },
        ],
        delayMin: 1,
        feedback: { value: 'good' },
      },
      {
        tripId: 'sample_t2',
        date: '2026-12-02',
        summary: '渋谷 → 三鷹（サンプル）',
        notifications: [
          { kind: 'transfer_before', station: '新宿', scheduledAt: '12:08', sentAt: '12:08' },
          { kind: 'alight_before', station: '三鷹', scheduledAt: '12:38', sentAt: '12:41' },
        ],
        delayMin: 3,
        feedback: { value: 'off', reason: 'too_late' },
      },
    ],
    lunchHistory: [
      {
        date: '2026-12-02',
        shops: [
          { id: 's1', name: 'そば処 やまぶき', genre: 'そば・うどん', walkMin: 4, priceMaxYen: 1000, closesAt: '15:00' },
          { id: 's2', name: '定食 こばやし', genre: '定食', walkMin: 6, priceMaxYen: 1000, closesAt: '14:30' },
        ],
        chosenShopId: 's2',
        reaction: 'chosen',
      },
    ],
  };
}

function initialState(): PersistedState {
  return {
    onboarded: false,
    settings: DEFAULT_SETTINGS,
    trips: [],
    schedule: [],
    blockedShops: [],
    recentQueries: [],
    searchResults: [],
    sentCount: { date: serviceDate(), count: 0 },
    pushPermissionAsked: false,
    savingsLocal: emptySavingsLocal(),
    ...seedHistory(),
  };
}

function load(): PersistedState {
  try {
    const s = localStorage.getItem(KEY);
    if (s) return { ...initialState(), ...JSON.parse(s) };
  } catch {
    /* noop */
  }
  return initialState();
}

/** 4:00 を過ぎたら、その日のもの（お休み・送信数・今日の移動・今日のお昼）を履歴へ回す */
function rollover(s: PersistedState): PersistedState {
  const today = serviceDate();
  let next = s;
  if (s.dayOff && new Date(s.dayOff.until).getTime() <= Date.now()) next = { ...next, dayOff: undefined };
  if (s.sentCount.date !== today) next = { ...next, sentCount: { date: today, count: 0 } };
  const oldTrips = next.trips.filter((t) => t.date !== today);
  if (oldTrips.length) {
    next = {
      ...next,
      trips: next.trips.filter((t) => t.date === today),
      schedule: next.schedule.filter((n) => !oldTrips.some((t) => t.tripId === n.tripId)),
      tripHistory: [...oldTrips.map((t) => toRecord(t, next.schedule)), ...next.tripHistory],
    };
  }
  if (next.lunchToday && next.lunchToday.date !== today) {
    next = { ...next, lunchHistory: [next.lunchToday, ...next.lunchHistory], lunchToday: undefined };
  }
  return next;
}

function toRecord(t: TripPlan, schedule: ScheduledNotification[]): TripRecord {
  return {
    tripId: t.tripId,
    date: t.date,
    summary: `${t.legs[0].from} → ${t.destination.station}`,
    notifications: schedule
      .filter((n) => n.tripId === t.tripId)
      .map((n) => ({ kind: n.kind, station: n.station, scheduledAt: n.scheduledAt, sentAt: n.sentAt })),
    delayMin: t.delayMin,
    feedback: t.feedback,
  };
}

export interface Toast {
  id: number;
  notification: RenderedNotification;
  note?: string;
}

interface AppApi {
  state: PersistedState;
  /** サーバー接続時：最後の同期の失敗内容 */
  syncError?: string;
  serverMode: boolean;
  now: string;
  toasts: Toast[];
  dismissToast(id: number): void;
  update(fn: (s: PersistedState) => PersistedState): void;
  setSettings(patch: Partial<AppSettings>): void;
  setLunchSettings(patch: Partial<AppSettings['lunch']>): void;
  completeOnboarding(): void;
  setSearch(q: RouteQuery, results: RouteOption[]): void;
  registerTrip(route: RouteOption, opts: { alightingNotify: boolean; notifyBeforeMin: number }): Promise<TripPlan>;
  /** 遅延時の代替経路に切り替える。新しい移動のIDを返す（モックでは同じID） */
  replaceTripRoute(tripId: string, route: RouteOption): Promise<string>;
  stopTrip(tripId: string): void;
  setFeedback(tripId: string, fb: TripFeedback): void;
  setDelay(tripId: string, delayMin: number): void;
  setDayOff(scope: DayOffScope | null): void;
  setLunchToday(rec: LunchRecord | undefined): void;
  reactLunch(reaction: Exclude<LunchReaction, 'none'>, shopId?: string): void;
  /** 「お昼の提案、続けますか？」への答え（頻度の設定を変える） */
  answerLunchContinue(answer: LunchContinueAnswer): void;
  /** サーバー接続時：「今いる場所で探す」 */
  searchLunchNow(): Promise<void>;
  blockShop(shop: Shop): void;
  unblockShop(id: string): void;
  clearRecords(): void;
  resetAll(): void;
  send(n: RenderedNotification, opts?: { countable?: boolean }): Promise<void>;
  tripsToday: TripPlan[];
  /** 52週貯金チャレンジ（実施中・予約中の通知・終わったもの） */
  savings: SavingsCurrent;
  /** 開始。失敗したら理由を返す */
  startSavings(input: SavingsStartInput): Promise<string | null>;
  updateSavings(patch: { weekday?: number; notifyTime?: string }): void;
  endSavings(how: 'abandon' | 'complete' | 'reset'): void;
  /** 週の記録（済・スキップ・取り消し）。節目・完走に届いたら知らせる */
  recordSavings(weekNo: number, status: SavingsEntryStatus | 'none'): Promise<void>;
  /** 貯金キャラ：ごはん・進化の演出（表示中のもの） */
  petEvent: SavingsRecordEffects | null;
  dismissPetEvent(): void;
  /** なでる。失敗したら理由を返す */
  patPet(): Promise<string | null>;
  renamePet(name: string): Promise<string | null>;
  /** アイテムを手に入れる。失敗したら理由を返す */
  buyItem(itemId: string): Promise<string | null>;
  equipItem(itemId: string, equipped: boolean): Promise<string | null>;
  loadZukan(): Promise<Zukan | null>;
}

const Ctx = createContext<AppApi | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<PersistedState>(() => rollover(load()));
  const [now, setNow] = useState(nowHHMM());
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [syncError, setSyncError] = useState<string>();
  const [petEvent, setPetEvent] = useState<SavingsRecordEffects | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const settingsTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  /** サーバーへの書き込み。失敗したら帯で知らせ、次の同期でサーバーの状態に戻る */
  const remote = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (!serverMode) return undefined;
    try {
      const r = await fn();
      setSyncError(undefined);
      return r;
    } catch (e) {
      setSyncError(`サーバーに保存できませんでした（${(e as Error).message}）`);
      return undefined;
    }
  }, []);

  /** サーバー接続時：サーバーの状態を読み直す */
  const sync = useCallback(async () => {
    if (!serverMode) return;
    try {
      const [settings, today, summary, history, lunch, blocked, savings] = await Promise.all([
        api.getSettings(),
        api.tripsToday(),
        api.today(),
        api.history(14),
        api.lunchToday(),
        api.blockedShops(),
        api.savingsCurrent(),
      ]);
      setState((s) => ({
        ...s,
        settings,
        dayOff: summary.dayOff ?? undefined,
        sentCount: { date: summary.serviceDate, count: summary.sentCountPriority23 },
        trips: today.trips.map((v) => v.trip),
        schedule: today.trips.flatMap((v) => v.notifications),
        tripHistory: history.trips.filter((t) => t.date !== summary.serviceDate),
        lunchServer: lunch,
        lunchToday: lunch.record ?? undefined,
        lunchHistory: history.lunches.filter((l) => l.date !== summary.serviceDate),
        blockedShops: blocked.shops,
        savingsServer: savings,
      }));
      setSyncError(undefined);
    } catch (e) {
      setSyncError(`サーバーとつながりません（${(e as Error).message}）。表示は最後に読んだ内容です`);
    }
  }, []);

  const mergeLunch = useCallback((lunch: LunchToday) => {
    setState((s) => ({ ...s, lunchServer: lunch, lunchToday: lunch.record ?? undefined }));
  }, []);

  const mergeTrip = useCallback((v: TripView) => {
    setState((s) => ({
      ...s,
      trips: [...s.trips.filter((t) => t.tripId !== v.trip.tripId), v.trip],
      schedule: [...s.schedule.filter((n) => n.tripId !== v.trip.tripId), ...v.notifications],
    }));
  }, []);

  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(state));
  }, [state]);

  const update = useCallback((fn: (s: PersistedState) => PersistedState) => setState((s) => fn(s)), []);

  const pushToast = useCallback((notification: RenderedNotification, note?: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, notification, note }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 8000);
  }, []);

  const send = useCallback(
    async (n: RenderedNotification, opts?: { countable?: boolean }) => {
      const res = await services.push.sendNow(n);
      pushToast(n, res.delivered ? undefined : res.reason);
      if (opts?.countable) {
        setState((s) => ({ ...s, sentCount: { date: serviceDate(), count: s.sentCount.count + 1 } }));
      }
    },
    [pushToast],
  );

  // ---- モックのスケジューラ（サーバー接続時は、サーバーから読み直すだけ） ----
  useEffect(() => {
    const tick = async () => {
      const t = nowHHMM();
      setNow(t);
      if (serverMode) {
        await sync();
        return;
      }
      const s = rollover(stateRef.current);
      const due = s.schedule.filter((n) => !n.sentAt && toMin(n.scheduledAt) <= toMin(t));
      const trips = s.trips.map((trip) => ({ ...trip, state: tripStateAt(trip, t) }));
      const sentIds: string[] = [];
      for (const n of due) {
        const trip = trips.find((x) => x.tripId === n.tripId);
        if (!trip || trip.state === 'stopped') continue;
        const d = decideSend(n.kind, {
          now: t,
          settings: s.settings,
          sentCountPriority23: s.sentCount.count,
          dayOff: s.dayOff,
          tripRegisteredAfterDayOff: trip.registeredDuringDayOff,
        });
        sentIds.push(n.id);
        if (d.send) await send(n.rendered, { countable: priorityOf(n.kind) >= 2 });
      }
      setState((cur) => ({
        ...rollover(cur),
        trips: cur.trips.map((trip) => ({ ...trip, state: tripStateAt(trip, t) })),
        schedule: cur.schedule.map((n) => (sentIds.includes(n.id) ? { ...n, sentAt: t } : n)),
      }));
    };
    tick();
    const id = setInterval(tick, 30_000);
    return () => clearInterval(id);
  }, [send, sync]);

  const app = useMemo<AppApi>(() => {
    const today = serviceDate();
    const savings = serverMode
      ? state.savingsServer ?? { current: null, upcoming: [], ended: [], pet: null }
      : localCurrent(state.savingsLocal ?? emptySavingsLocal());
    const savingsId = savings.current?.challenge.id;
    const setSavings = (v: SavingsCurrent) => update((s) => ({ ...s, savingsServer: v }));
    const updateLocal = (fn: (l: SavingsLocal) => SavingsLocal) =>
      update((s) => ({ ...s, savingsLocal: fn(s.savingsLocal ?? emptySavingsLocal()) }));
    const celebrate = (list: SavingsCelebration[]) => {
      for (const c of list) {
        // サーバー接続時は Web Push でも届く。画面を開いているので、画面にも出す
        if (serverMode) pushToast(c.rendered, c.delivery?.status === 'sent' ? undefined : c.delivery?.reason);
        else void send(c.rendered, { countable: true });
      }
    };
    /** キャラの操作。サーバーなら API、モックなら端末内。失敗は理由（画面に出す）を返す */
    const petAction = async (server: () => Promise<SavingsCurrent>, local: (l: SavingsLocal) => SavingsLocal): Promise<string | null> => {
      try {
        if (serverMode) setSavings(await server());
        else {
          const next = local(stateRef.current.savingsLocal ?? emptySavingsLocal());
          updateLocal(() => next);
        }
        return null;
      } catch (e) {
        return (e as Error).message;
      }
    };
    const showEffects = (e: SavingsRecordEffects) => {
      if (e.feed || e.evolution) setPetEvent({ feed: e.feed, evolution: e.evolution });
    };
    return {
      savings,
      petEvent,
      dismissPetEvent: () => setPetEvent(null),
      patPet: () => petAction(() => api.petPat(), (l) => localPat(l)),
      renamePet: (name) => petAction(() => api.petRename(name), (l) => localRename(l, name)),
      buyItem: (itemId) => petAction(() => api.petBuy(itemId), (l) => localBuy(l, itemId)),
      equipItem: (itemId, equipped) => petAction(() => api.petEquip(itemId, equipped), (l) => localEquip(l, itemId, equipped)),
      loadZukan: async () => {
        if (!serverMode) return localZukan(stateRef.current.savingsLocal ?? emptySavingsLocal());
        return (await remote(() => api.savingsZukan())) ?? null;
      },
      startSavings: async (input) => {
        if (serverMode) {
          try {
            setSavings(await api.savingsStart(input));
            return null;
          } catch (e) {
            return (e as Error).message;
          }
        }
        try {
          const next = localStart(stateRef.current.savingsLocal ?? emptySavingsLocal(), input);
          updateLocal(() => next);
          return null;
        } catch (e) {
          return (e as Error).message;
        }
      },
      updateSavings: (patch) => {
        if (!savingsId) return;
        if (serverMode) remote(() => api.savingsUpdate(savingsId, patch)).then((r) => r && setSavings(r));
        else updateLocal((l) => localUpdate(l, savingsId, patch));
      },
      endSavings: (how) => {
        if (!savingsId) return;
        if (serverMode) remote(() => api.savingsEnd(savingsId, how)).then((r) => r && setSavings(r));
        else updateLocal((l) => localEnd(l, savingsId, how));
      },
      recordSavings: async (weekNo, status) => {
        if (serverMode) {
          const r = await remote(() => api.savingsRecord(weekNo, status));
          if (r) {
            setSavings({ current: r.current, upcoming: r.upcoming, ended: r.ended, pet: r.pet });
            showEffects(r);
            celebrate(r.celebrations);
          }
          return;
        }
        const { next, celebrations, effects } = localRecord(stateRef.current.savingsLocal ?? emptySavingsLocal(), weekNo, status);
        updateLocal(() => next);
        showEffects(effects);
        celebrate(celebrations);
      },
      state,
      now,
      toasts,
      syncError,
      serverMode,
      dismissToast: (id) => setToasts((t) => t.filter((x) => x.id !== id)),
      update,
      send,
      tripsToday: state.trips.filter((t) => t.date === today),
      setSettings: (patch) => {
        update((s) => ({ ...s, settings: { ...s.settings, ...patch } }));
        saveSettingsSoon();
      },
      setLunchSettings: (patch) => {
        update((s) => ({ ...s, settings: { ...s.settings, lunch: { ...s.settings.lunch, ...patch } } }));
        saveSettingsSoon();
      },
      completeOnboarding: () => update((s) => ({ ...s, onboarded: true })),
      setSearch: (q, results) =>
        update((s) => ({
          ...s,
          lastQuery: q,
          searchResults: results,
          recentQueries: [q, ...s.recentQueries.filter((r) => !(r.from === q.from && r.to === q.to))].slice(0, 5),
        })),
      registerTrip: async (route, opts) => {
        if (serverMode) {
          // 時間が重なる移動の確認は S3 で済ませているので、置き換えを許す
          const v = await api.registerTrip(route, { ...opts, replaceOverlapping: true });
          await sync();
          mergeTrip(v);
          return v.trip;
        }
        const trip: TripPlan = {
          tripId: `t_${today.replace(/-/g, '')}_${route.dep.replace(':', '')}_${Math.floor(Math.random() * 1000)}`,
          date: today,
          legs: route.legs,
          transfers: route.transfers,
          destination: route.destination,
          delayMin: 0,
          state: 'scheduled',
          alightingNotify: opts.alightingNotify,
          notifyBeforeMin: opts.notifyBeforeMin,
          registeredAt: new Date().toISOString(),
          registeredDuringDayOff: stateRef.current.dayOff?.scope === 'all',
        };
        trip.state = tripStateAt(trip, nowHHMM());
        update((s) => {
          // 時間が重なる移動は置き換える（確認は S3 で済ませている）
          const overlapping = s.trips.filter((t) => overlaps(t, trip)).map((t) => t.tripId);
          return {
            ...s,
            trips: [...s.trips.filter((t) => !overlapping.includes(t.tripId)), trip],
            schedule: [
              ...s.schedule.filter((n) => !overlapping.includes(n.tripId ?? '')),
              ...buildTripSchedule(trip, s.settings),
            ],
          };
        });
        return trip;
      },
      replaceTripRoute: async (tripId, route) => {
        if (serverMode) {
          const cur = stateRef.current.trips.find((t) => t.tripId === tripId);
          await remote(() => api.stopTrip(tripId));
          const v = await api.registerTrip(route, {
            alightingNotify: cur?.alightingNotify ?? stateRef.current.settings.alightingNotify,
            notifyBeforeMin: cur?.notifyBeforeMin ?? stateRef.current.settings.notifyBeforeMin,
            replaceOverlapping: true,
          });
          await sync();
          return v.trip.tripId;
        }
        update((s) => {
          const trips = s.trips.map((t) =>
            t.tripId === tripId
              ? { ...t, legs: route.legs, transfers: route.transfers, destination: route.destination, delayMin: 0 }
              : t,
          );
          const trip = trips.find((t) => t.tripId === tripId)!;
          const sent = s.schedule.filter((n) => n.tripId === tripId && n.sentAt);
          const fresh = buildTripSchedule(trip, s.settings).filter((n) => !sent.some((x) => x.id === n.id));
          return { ...s, trips, schedule: [...s.schedule.filter((n) => n.tripId !== tripId), ...sent, ...fresh] };
        });
        return tripId;
      },
      stopTrip: (tripId) => {
        update((s) => ({ ...s, trips: s.trips.map((t) => (t.tripId === tripId ? { ...t, state: 'stopped' } : t)) }));
        remote(() => api.stopTrip(tripId)).then((v) => v && mergeTrip(v));
      },
      setFeedback: (tripId, fb) => {
        remote(() => api.feedback(tripId, fb));
        update((s) => ({
          ...s,
          trips: s.trips.map((t) => (t.tripId === tripId ? { ...t, feedback: fb } : t)),
          tripHistory: s.tripHistory.map((r) => (r.tripId === tripId ? { ...r, feedback: fb } : r)),
        }));
      },
      // モック専用（サーバー接続時は、相方エージェントがサーバーへ遅れを報告する）
      setDelay: (tripId, delayMin) =>
        update((s) => {
          const trips = s.trips.map((t) => (t.tripId === tripId ? { ...t, delayMin } : t));
          const trip = trips.find((t) => t.tripId === tripId)!;
          // 遅れが2分以上変わったら、未送信の予約を後ろへずらす。早めない（詳細設計 2-2）
          const rebuilt = buildTripSchedule(trip, s.settings);
          const schedule = s.schedule.map((n) => {
            if (n.tripId !== tripId || n.sentAt) return n;
            const r = rebuilt.find((x) => x.id === n.id);
            if (!r || toMin(r.scheduledAt) <= toMin(n.scheduledAt)) return n;
            return toMin(r.scheduledAt) - toMin(n.scheduledAt) >= 2 ? r : n;
          });
          const added = delayNotifications(trip, s.settings, schedule.map((n) => n.id), nowHHMM());
          return { ...s, trips, schedule: [...schedule, ...added] };
        }),
      setDayOff: (scope) => {
        update((s) => ({
          ...s,
          dayOff: scope ? { scope, until: nextBoundary().toISOString() } : undefined,
        }));
        remote(() => api.setDayOff(scope)).then((r) => r && update((s) => ({ ...s, dayOff: r.dayOff ?? undefined })));
      },
      // モック専用（サーバー接続時は、お昼の記録はサーバーが作る）
      setLunchToday: (rec) => {
        if (!serverMode) update((s) => ({ ...s, lunchToday: rec }));
      },
      reactLunch: (reaction, shopId) => {
        if (serverMode) {
          remote(() => api.lunchReaction(reaction, shopId)).then((r) => r && mergeLunch(r));
          return;
        }
        update((s) => {
          if (!s.lunchToday) return s;
          // 「見ただけ」は「選んだ」「今日はいらない」を上書きしない（サーバーと同じ）
          if (reaction === 'viewed' && s.lunchToday.reaction !== 'none') return s;
          return { ...s, lunchToday: { ...s.lunchToday, reaction, chosenShopId: reaction === 'chosen' ? shopId : undefined } };
        });
      },
      answerLunchContinue: (answer) => {
        const frequency = answer === 'continue' ? 'daily' : answer;
        update((s) => ({ ...s, settings: { ...s.settings, lunch: { ...s.settings.lunch, frequency } } }));
        if (serverMode) remote(() => api.lunchContinue(answer)).then((r) => r && mergeLunch(r.today));
      },
      searchLunchNow: async () => {
        const r = await remote(() => api.lunchSearch());
        if (r) mergeLunch(r);
      },
      blockShop: (shop) => {
        if (serverMode) remote(() => api.blockShop(shop)).then(() => sync());
        update((s) => ({
          ...s,
          blockedShops: [...s.blockedShops.filter((b) => b.id !== shop.id), { id: shop.id, name: shop.name }],
          lunchToday: s.lunchToday
            ? { ...s.lunchToday, shops: s.lunchToday.shops.filter((x) => x.id !== shop.id) }
            : undefined,
        }));
      },
      unblockShop: (id) => {
        update((s) => ({ ...s, blockedShops: s.blockedShops.filter((b) => b.id !== id) }));
        remote(() => api.unblockShop(id));
      },
      clearRecords: () => update((s) => ({ ...s, tripHistory: [], lunchHistory: [], blockedShops: [] })),
      resetAll: () => {
        localStorage.removeItem(KEY);
        setState(initialState());
      },
    };
    function saveSettingsSoon() {
      if (!serverMode) return;
      // 入力のたびに送らないよう、まとめて送る（サーバーの設定がそのまま正になる）
      clearTimeout(settingsTimer.current);
      settingsTimer.current = setTimeout(() => {
        remote(() => api.putSettings(stateRef.current.settings));
      }, 600);
    }
  }, [state, now, toasts, syncError, update, send, sync, remote, mergeTrip, mergeLunch, pushToast, petEvent]);

  return <Ctx.Provider value={app}>{children}</Ctx.Provider>;
}

function overlaps(a: TripPlan, b: TripPlan): boolean {
  if (a.date !== b.date || a.state === 'stopped' || a.state === 'finished') return false;
  const aS = toMin(a.legs[0].dep);
  const aE = toMin(a.legs[a.legs.length - 1].arr);
  const bS = toMin(b.legs[0].dep);
  const bE = toMin(b.legs[b.legs.length - 1].arr);
  return aS < bE && bS < aE;
}

export function findOverlap(trips: TripPlan[], route: RouteOption): TripPlan | undefined {
  const s = toMin(route.dep);
  const e = toMin(route.arr);
  return trips.find(
    (t) =>
      t.state !== 'stopped' &&
      t.state !== 'finished' &&
      toMin(t.legs[0].dep) < e &&
      s < toMin(t.legs[t.legs.length - 1].arr),
  );
}

export function useApp(): AppApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('AppStateProvider がありません');
  return v;
}
