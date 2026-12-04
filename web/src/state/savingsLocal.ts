// 52週貯金チャレンジのモック（サーバーなしで動かすとき）。
// サーバー（server/src/services/savings.ts）と同じ共有の純粋関数を使い、端末内（localStorage）に記録する。
// 週次リマインドと未記録フォローの予約・送信はサーバーだけが行う（モックでは予定を表示するだけ）。
import {
  canRecordWeek,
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
} from '@life-support/shared';
import type { SavingsCelebration, SavingsCurrent, SavingsStartInput } from '../services/api';

export interface SavingsLocal {
  challenges: SavingsChallenge[];
  entries: Record<string, SavingsEntry[]>;
  /** 一度だけ送る通知（節目・完走）のID */
  sentOnce: string[];
  seq: number;
}

export const emptySavingsLocal = (): SavingsLocal => ({ challenges: [], entries: {}, sentOnce: [], seq: 0 });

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
  if (!c) return { current: null, upcoming: [], ended };
  const entries = l.entries[c.id] ?? [];
  return {
    current: savingsView(c, entries, serviceDate(now)),
    upcoming: plannedSavingsNotifications(c, entries, now).map((p) => ({ kind: p.kind, weekNo: p.weekNo, at: p.at.toISOString() })),
    ended,
  };
}

export function localStart(l: SavingsLocal, input: SavingsStartInput, now = new Date()): SavingsLocal {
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
  return { ...l, seq: l.seq + 1, challenges: [...l.challenges, c], entries: { ...l.entries, [id]: [] } };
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
  return localStart(ended, { mode: c.mode, baseAmount: c.baseAmount, weekday: c.weekday, notifyTime: c.notifyTime, start: 'next' }, now);
}

/** 記録（済・スキップ・取り消し）。節目・完走に新しく届いたら、送る通知を返す（サーバーと同じ判定） */
export function localRecord(
  l: SavingsLocal,
  weekNo: number,
  status: SavingsEntryStatus | 'none',
  now = new Date(),
): { next: SavingsLocal; celebrations: SavingsCelebration[] } {
  const c = active(l);
  if (!c || !canRecordWeek(c, weekNo, serviceDate(now))) return { next: l, celebrations: [] };
  const before = l.entries[c.id] ?? [];
  const after =
    status === 'none'
      ? before.filter((e) => e.weekNo !== weekNo)
      : [...before.filter((e) => e.weekNo !== weekNo), { weekNo, status, recordedAt: now.toISOString() }].sort((a, b) => a.weekNo - b.weekNo);
  let next: SavingsLocal = { ...l, entries: { ...l.entries, [c.id]: after } };
  const celebrations: SavingsCelebration[] = [];
  if (status === 'none') return { next, celebrations };

  const sBefore = summarize(c, before);
  const sAfter = summarize(c, after);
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
      celebrations.push({ kind: 'savings_milestone', milestone: m, rendered: savingsMilestone({ milestone: m, total: sAfter.total }) });
    }
  }
  return { next, celebrations };
}
