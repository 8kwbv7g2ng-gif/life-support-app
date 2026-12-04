// 52週貯金チャレンジのモック（サーバーなしで動かすとき）。
// サーバー（server/src/services/savings.ts）と同じ共有の純粋関数を使い、端末内（localStorage）に記録する。
// 週次リマインドと未記録フォローの予約・送信はサーバーだけが行う（モックでは予定を表示するだけ）。
import {
  PET_DEFAULT_NAME,
  albumEntry,
  applyEquip,
  buildZukan,
  canPat,
  canRecordWeek,
  itemAvailability,
  itemById,
  petView,
  pointsEarned,
  recordEffects,
  firstSavingsDate,
  newMilestones,
  plannedSavingsNotifications,
  savingsComplete,
  savingsMilestone,
  savingsView,
  serviceDate,
  shiftStartForWeekday,
  summarize,
  type SavingsChallenge,
  type SavingsEntry,
  type SavingsEntryStatus,
  type PetState,
  type Zukan,
} from '@life-support/shared';
import type { SavingsCelebration, SavingsCurrent, SavingsRecordEffects, SavingsStartInput } from '../services/api';

export interface SavingsLocal {
  challenges: SavingsChallenge[];
  entries: Record<string, SavingsEntry[]>;
  /** 一度だけ送る通知（節目・完走）のID */
  sentOnce: string[];
  seq: number;
  /** キャラ（チャレンジごと） */
  pets?: Record<string, PetState>;
}

export const emptySavingsLocal = (): SavingsLocal => ({ challenges: [], entries: {}, sentOnce: [], seq: 0, pets: {} });

const newPet = (name = PET_DEFAULT_NAME): PetState => ({ name, patCount: 0, lastPattedOn: null, items: [] });
const petOf = (l: SavingsLocal, id: string): PetState => l.pets?.[id] ?? newPet();

const active = (l: SavingsLocal) => l.challenges.find((c) => c.status === 'active');

export function localCurrent(l: SavingsLocal, now = new Date()): SavingsCurrent {
  const c = active(l);
  const ended = l.challenges
    .filter((x) => x.status !== 'active')
    .sort((a, b) => (b.endedAt ?? '').localeCompare(a.endedAt ?? ''))
    .slice(0, 3)
    .map((x) => {
      const s = summarize(x, l.entries[x.id] ?? []);
      return { id: x.id, mode: x.mode, baseAmount: x.baseAmount, status: x.status, startedOn: x.startedOn, endedAt: x.endedAt, total: s.total, doneWeeks: s.doneWeeks };
    });
  if (!c) return { current: null, upcoming: [], ended, pet: null };
  const entries = l.entries[c.id] ?? [];
  const today = serviceDate(now);
  const view = savingsView(c, entries, today);
  return {
    current: view,
    upcoming: plannedSavingsNotifications(c, entries, now).map((p) => ({ kind: p.kind, weekNo: p.weekNo, at: p.at.toISOString() })),
    ended,
    pet: petView(c, entries, petOf(l, c.id), today, view.summary),
  };
}

export function localStart(l: SavingsLocal, input: SavingsStartInput, now = new Date(), petName?: string): SavingsLocal {
  if (active(l)) throw new Error('実施中のチャレンジがあります');
  const id = `local-${l.seq + 1}`;
  const first = firstSavingsDate(serviceDate(now), input.weekday, input.start);
  const c: SavingsChallenge = {
    id,
    mode: input.mode,
    baseAmount: input.baseAmount,
    notifyTime: input.notifyTime,
    ...first,
    status: 'active',
    createdAt: now.toISOString(),
  };
  return {
    ...l,
    seq: l.seq + 1,
    challenges: [...l.challenges, c],
    entries: { ...l.entries, [id]: [] },
    pets: { ...l.pets, [id]: newPet(petName) },
  };
}

function mapActive(l: SavingsLocal, id: string, fn: (c: SavingsChallenge) => SavingsChallenge): SavingsLocal {
  return { ...l, challenges: l.challenges.map((c) => (c.id === id && c.status === 'active' ? fn(c) : c)) };
}

export function localUpdate(l: SavingsLocal, id: string, patch: { weekday?: number; notifyTime?: string }): SavingsLocal {
  return mapActive(l, id, (c) => {
    const weekday = patch.weekday ?? c.weekday;
    return {
      ...c,
      weekday,
      notifyTime: patch.notifyTime ?? c.notifyTime,
      startedOn: weekday === c.weekday ? c.startedOn : shiftStartForWeekday(c.startedOn, weekday),
    };
  });
}

export function localEnd(l: SavingsLocal, id: string, how: 'abandon' | 'complete' | 'reset', now = new Date()): SavingsLocal {
  const c = l.challenges.find((x) => x.id === id && x.status === 'active');
  if (!c) return l;
  const ended = mapActive(l, id, (x) => ({ ...x, status: how === 'complete' ? 'completed' : 'abandoned', endedAt: now.toISOString() }));
  if (how !== 'reset') return ended;
  // 新しいたまごから。名前は引き継ぐ
  return localStart(ended, { mode: c.mode, baseAmount: c.baseAmount, weekday: c.weekday, notifyTime: c.notifyTime, start: 'next' }, now, petOf(l, id).name);
}

/** 記録（済・スキップ・取り消し）。節目・完走に新しく届いたら、送る通知を返す（サーバーと同じ判定） */
export function localRecord(
  l: SavingsLocal,
  weekNo: number,
  status: SavingsEntryStatus | 'none',
  now = new Date(),
): { next: SavingsLocal; celebrations: SavingsCelebration[]; effects: SavingsRecordEffects } {
  const none: SavingsRecordEffects = { feed: null, evolution: null };
  const c = active(l);
  if (!c || !canRecordWeek(c, weekNo, serviceDate(now))) return { next: l, celebrations: [], effects: none };
  const before = l.entries[c.id] ?? [];
  const after =
    status === 'none'
      ? before.filter((e) => e.weekNo !== weekNo)
      : [...before.filter((e) => e.weekNo !== weekNo), { weekNo, status, recordedAt: now.toISOString() }].sort((a, b) => a.weekNo - b.weekNo);
  let next: SavingsLocal = { ...l, entries: { ...l.entries, [c.id]: after } };
  const celebrations: SavingsCelebration[] = [];
  const sBefore = summarize(c, before);
  const sAfter = summarize(c, after);
  const effects = recordEffects(c, weekNo, status, sBefore, sAfter);
  if (status === 'none') return { next, celebrations, effects };
  const petName = petOf(l, c.id).name;
  const once = (id: string) => {
    if (next.sentOnce.includes(id)) return false;
    next = { ...next, sentOnce: [...next.sentOnce, id] };
    return true;
  };
  let completed = false;
  if (weekNo === 52 && once(`savings:${c.id}:complete`)) {
    celebrations.push({ kind: 'savings_complete', rendered: savingsComplete({ total: sAfter.total }) });
    completed = true;
  }
  for (const m of newMilestones(sBefore, sAfter)) {
    if (once(`savings:${c.id}:milestone:${m}`) && !(completed && m === 100)) {
      celebrations.push({ kind: 'savings_milestone', milestone: m, rendered: savingsMilestone({ milestone: m, total: sAfter.total, petName }) });
    }
  }
  return { next, celebrations, effects };
}

// ---------- キャラ（ゲーム層） ----------

/** 実施中のキャラを変える。失敗したら理由を投げる（サーバーと同じ判定） */
function mapPet(l: SavingsLocal, fn: (pet: PetState, c: SavingsChallenge) => PetState): SavingsLocal {
  const c = active(l);
  if (!c) throw new Error('実施中のチャレンジがありません');
  return { ...l, pets: { ...l.pets, [c.id]: fn(petOf(l, c.id), c) } };
}

export function localPat(l: SavingsLocal, now = new Date()): SavingsLocal {
  const today = serviceDate(now);
  return mapPet(l, (pet) => {
    if (!canPat(pet.lastPattedOn, today)) throw new Error('今日はもうなでました。また明日なでてください');
    return { ...pet, patCount: pet.patCount + 1, lastPattedOn: today };
  });
}

export function localRename(l: SavingsLocal, name: string): SavingsLocal {
  return mapPet(l, (pet) => ({ ...pet, name }));
}

export function localBuy(l: SavingsLocal, itemId: string, now = new Date()): SavingsLocal {
  const item = itemById(itemId);
  if (!item) throw new Error('そのアイテムはありません');
  return mapPet(l, (pet, c) => {
    const entries = l.entries[c.id] ?? [];
    const balance = pointsEarned(c, entries) - pet.items.reduce((sum, i) => sum + i.price, 0);
    const avail = itemAvailability(item, { milestones: summarize(c, entries).milestones, owned: pet.items, balance });
    if (avail === 'owned') throw new Error(`${item.name}はもう持っています`);
    if (avail === 'locked') throw new Error(`${item.name}は節目（${item.milestone}%）に届くと手に入ります`);
    if (avail === 'short') throw new Error(`ポイントが足りません（あと${item.price - balance}P）`);
    return { ...pet, items: [...pet.items, { itemId, price: item.price, equipped: false, acquiredAt: now.toISOString() }] };
  });
}

export function localEquip(l: SavingsLocal, itemId: string, equipped: boolean): SavingsLocal {
  return mapPet(l, (pet) => ({ ...pet, items: applyEquip(pet.items, itemId, equipped) }));
}

export function localZukan(l: SavingsLocal): Zukan {
  const albums = l.challenges.map((c) => albumEntry(c, l.entries[c.id] ?? [], petOf(l, c.id)));
  const items = Object.values(l.pets ?? {}).flatMap((p) => p.items.map((i) => i.itemId));
  return buildZukan(albums, [...new Set(items)]);
}
