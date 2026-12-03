// 時刻のユーティリティ。表示は 24 時間制 HH:MM（画面設計 4章 表示のルール）
import type { Weekday } from './types';

export const DAY_BOUNDARY_HOUR = 4; // 上限・お休みは 4:00 で切り替える（詳細設計 4-1）

export function toMin(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function fromMin(total: number): string {
  const t = ((Math.round(total) % 1440) + 1440) % 1440;
  const h = Math.floor(t / 60);
  const m = t % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function addMin(hhmm: string, delta: number): string {
  return fromMin(toMin(hhmm) + delta);
}

export function nowHHMM(d: Date = new Date()): string {
  return fromMin(d.getHours() * 60 + d.getMinutes());
}

/** start〜end（日をまたぐ範囲も可）に t が入るか */
export function inRange(t: string, start: string, end: string): boolean {
  const x = toMin(t);
  const s = toMin(start);
  const e = toMin(end);
  return s <= e ? x >= s && x < e : x >= s || x < e;
}

/** 4:00 区切りの「その日」の日付（YYYY-MM-DD） */
export function serviceDate(d: Date = new Date()): string {
  const shifted = new Date(d.getTime() - DAY_BOUNDARY_HOUR * 3600_000);
  const y = shifted.getFullYear();
  const m = String(shifted.getMonth() + 1).padStart(2, '0');
  const day = String(shifted.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 次の 4:00（お休みの期限） */
export function nextBoundary(d: Date = new Date()): Date {
  const b = new Date(d);
  b.setHours(DAY_BOUNDARY_HOUR, 0, 0, 0);
  if (b.getTime() <= d.getTime()) b.setDate(b.getDate() + 1);
  return b;
}

const WEEKDAYS: Weekday[] = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export function weekdayOf(d: Date = new Date()): Weekday {
  return WEEKDAYS[d.getDay()];
}

export const WEEKDAY_LABEL: Record<Weekday, string> = {
  Mon: '月', Tue: '火', Wed: '水', Thu: '木', Fri: '金', Sat: '土', Sun: '日',
};

export function yen(n: number): string {
  return `〜${n.toLocaleString('ja-JP')}円`;
}

export function formatDateJa(d: Date = new Date()): string {
  return `${d.getMonth() + 1}月${d.getDate()}日（${WEEKDAY_LABEL[weekdayOf(d)]}）`;
}

/** サービスのタイムゾーン（日本の電車移動が前提）。サーバーは TZ=Asia/Tokyo で動かす */
export const SERVICE_TZ_OFFSET = '+09:00';

/**
 * 4:00 区切りの日付と HH:MM から、実際の日時を作る。
 * 4:00 より前の時刻は翌日の暦日として扱う（終電後の移動を前日として扱うため）。
 */
export function zonedTimestamp(serviceDay: string, hhmm: string): Date {
  const base = new Date(`${serviceDay}T${hhmm}:00${SERVICE_TZ_OFFSET}`);
  if (toMin(hhmm) < DAY_BOUNDARY_HOUR * 60) base.setUTCDate(base.getUTCDate() + 1);
  return base;
}
