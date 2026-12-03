// 画面の状態。本番ではサーバーが正で、ここはその表示用キャッシュになる。
// いまはサーバーの代わりに localStorage へ保存し、30秒ごとの「モックのスケジューラ」で
// 予定時刻を過ぎた通知を送る（本番ではサーバーのジョブが行う。docs/architecture.md 3-1）。
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DEFAULT_SETTINGS } from '../config/defaultSettings';
import type {
  AppSettings,
  DayOff,
  DayOffScope,
  LunchReaction,
  LunchRecord,
  RenderedNotification,
  RouteOption,
  RouteQuery,
  ScheduledNotification,
  Shop,
  TripFeedback,
  TripPlan,
  TripRecord,
} from '../domain/types';
import { buildTripSchedule, decideSend, priorityOf, tripStateAt } from '../domain/rules';
import { delayLate, delayMissed } from '../domain/templates';
import { addMin, nextBoundary, nowHHMM, serviceDate, toMin } from '../domain/time';
import { services } from '../services';

const KEY = 'lsa-state-v1';

export interface PersistedState {
  onboarded: boolean;
  settings: AppSettings;
  trips: TripPlan[];
  schedule: ScheduledNotification[];
  dayOff?: DayOff;
  lunchToday?: LunchRecord;
  lunchHistory: LunchRecord[];
  tripHistory: TripRecord[];
  blockedShops: { id: string; name: string }[];
  recentQueries: RouteQuery[];
  searchResults: RouteOption[];
  lastQuery?: RouteQuery;
  sentCount: { date: string; count: number };
  pushPermissionAsked: boolean;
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
  now: string;
  toasts: Toast[];
  dismissToast(id: number): void;
  update(fn: (s: PersistedState) => PersistedState): void;
  setSettings(patch: Partial<AppSettings>): void;
  setLunchSettings(patch: Partial<AppSettings['lunch']>): void;
  completeOnboarding(): void;
  setSearch(q: RouteQuery, results: RouteOption[]): void;
  registerTrip(route: RouteOption, opts: { alightingNotify: boolean; notifyBeforeMin: number }): TripPlan;
  replaceTripRoute(tripId: string, route: RouteOption): void;
  stopTrip(tripId: string): void;
  setFeedback(tripId: string, fb: TripFeedback): void;
  setDelay(tripId: string, delayMin: number): void;
  setDayOff(scope: DayOffScope | null): void;
  setLunchToday(rec: LunchRecord | undefined): void;
  reactLunch(reaction: LunchReaction, shopId?: string): void;
  blockShop(shop: Shop): void;
  unblockShop(id: string): void;
  clearRecords(): void;
  resetAll(): void;
  send(n: RenderedNotification, opts?: { countable?: boolean }): Promise<void>;
  tripsToday: TripPlan[];
}

const Ctx = createContext<AppApi | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<PersistedState>(() => rollover(load()));
  const [now, setNow] = useState(nowHHMM());
  const [toasts, setToasts] = useState<Toast[]>([]);
  const stateRef = useRef(state);
  stateRef.current = state;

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

  // ---- モックのスケジューラ（本番はサーバー側） ----
  useEffect(() => {
    const tick = async () => {
      const t = nowHHMM();
      setNow(t);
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
  }, [send]);

  const api = useMemo<AppApi>(() => {
    const today = serviceDate();
    return {
      state,
      now,
      toasts,
      dismissToast: (id) => setToasts((t) => t.filter((x) => x.id !== id)),
      update,
      send,
      tripsToday: state.trips.filter((t) => t.date === today),
      setSettings: (patch) => update((s) => ({ ...s, settings: { ...s.settings, ...patch } })),
      setLunchSettings: (patch) =>
        update((s) => ({ ...s, settings: { ...s.settings, lunch: { ...s.settings.lunch, ...patch } } })),
      completeOnboarding: () => update((s) => ({ ...s, onboarded: true })),
      setSearch: (q, results) =>
        update((s) => ({
          ...s,
          lastQuery: q,
          searchResults: results,
          recentQueries: [q, ...s.recentQueries.filter((r) => !(r.from === q.from && r.to === q.to))].slice(0, 5),
        })),
      registerTrip: (route, opts) => {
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
      replaceTripRoute: (tripId, route) =>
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
        }),
      stopTrip: (tripId) =>
        update((s) => ({ ...s, trips: s.trips.map((t) => (t.tripId === tripId ? { ...t, state: 'stopped' } : t)) })),
      setFeedback: (tripId, fb) =>
        update((s) => ({
          ...s,
          trips: s.trips.map((t) => (t.tripId === tripId ? { ...t, feedback: fb } : t)),
          tripHistory: s.tripHistory.map((r) => (r.tripId === tripId ? { ...r, feedback: fb } : r)),
        })),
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
          return { ...s, trips, schedule: [...schedule, ...delayNotifications(trip, s.settings, schedule)] };
        }),
      setDayOff: (scope) =>
        update((s) => ({
          ...s,
          dayOff: scope ? { scope, until: nextBoundary().toISOString() } : undefined,
        })),
      setLunchToday: (rec) => update((s) => ({ ...s, lunchToday: rec })),
      reactLunch: (reaction, shopId) =>
        update((s) => (s.lunchToday ? { ...s, lunchToday: { ...s.lunchToday, reaction, chosenShopId: shopId } } : s)),
      blockShop: (shop) =>
        update((s) => ({
          ...s,
          blockedShops: [...s.blockedShops.filter((b) => b.id !== shop.id), { id: shop.id, name: shop.name }],
          lunchToday: s.lunchToday
            ? { ...s.lunchToday, shops: s.lunchToday.shops.filter((x) => x.id !== shop.id) }
            : undefined,
        })),
      unblockShop: (id) => update((s) => ({ ...s, blockedShops: s.blockedShops.filter((b) => b.id !== id) })),
      clearRecords: () => update((s) => ({ ...s, tripHistory: [], lunchHistory: [], blockedShops: [] })),
      resetAll: () => {
        localStorage.removeItem(KEY);
        setState(initialState());
      },
    };
  }, [state, now, toasts, update, send]);

  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

/** 遅延の通知（詳細設計 2-3）。乗り継げない／到着が5分以上遅れる。同じ内容は1回だけ */
function delayNotifications(trip: TripPlan, settings: AppSettings, schedule: ScheduledNotification[]): ScheduledNotification[] {
  const out: ScheduledNotification[] = [];
  const now = nowHHMM();
  const exists = (id: string) => schedule.some((n) => n.id === id);
  const missedIdx = trip.transfers.findIndex((t) => toMin(t.arr) + trip.delayMin + (t.walkMin ?? 0) > toMin(t.dep));
  if (missedIdx >= 0) {
    const t = trip.transfers[missedIdx];
    const id = `${trip.tripId}:delay_missed:${t.station}`;
    if (!exists(id)) {
      out.push({
        id,
        tripId: trip.tripId,
        kind: 'delay_missed',
        station: t.station,
        scheduledAt: now,
        rendered: delayMissed({
          tripId: trip.tripId,
          depTime: t.dep,
          nextLine: trip.legs[missedIdx + 1].line,
          delayedLine: trip.legs[missedIdx].line,
          delayMin: trip.delayMin,
          // 代替経路は S4 で再検索して表示する（本番はサーバーが再検索して文面に入れる）
        }),
      });
    }
    return out; // 乗り継げない通知を出したばかりのときは、到着遅れの通知は出さない
  }
  if (settings.delayCriterion === 'missed_or_5min' && trip.delayMin >= 5) {
    const last = trip.legs[trip.legs.length - 1];
    const id = `${trip.tripId}:delay_late:${trip.delayMin >= 15 ? 2 : 1}`;
    if (!exists(id)) {
      out.push({
        id,
        tripId: trip.tripId,
        kind: 'delay_late',
        station: last.to,
        scheduledAt: now,
        rendered: delayLate({
          tripId: trip.tripId,
          lateMin: trip.delayMin,
          delayedLine: last.line,
          station: last.to,
          newArr: addMin(last.arr, trip.delayMin),
        }),
      });
    }
  }
  return out;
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
