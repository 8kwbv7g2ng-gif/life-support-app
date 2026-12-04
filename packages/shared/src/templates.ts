// 通知文のテンプレート（詳細設計 2-4・3-3、企画書「読み上げに合わせた通知文のルール」）
//
// - 実際の通知と、画面のプレビュー（S3・S8）で同じ関数を使う（画面設計 4章）。
//   サーバー実装時はこのファイルをそのまま共有する。
// - タイトルは「通知の読み上げ」で耳で一回で分かる 1 文にし、駅名・時刻を文の早い位置に置く。
// - { } の値が無い項目は、その文ごと省く。
import type { NotificationKind, RenderedNotification } from './types';
import { yen } from './time';

/** 値が揃っている文だけを残して連結する */
function sentences(...parts: (string | false | undefined | null)[]): string {
  return parts.filter((p): p is string => typeof p === 'string' && p.length > 0).join('');
}

function has(v: unknown): boolean {
  return v !== undefined && v !== null && v !== '';
}

export interface TransferBeforeVars {
  tripId: string;
  station: string;
  nextLine: string;
  direction?: string;
  platform?: string;
  walkMin?: number;
  depTime: string;
}

export function transferBefore(v: TransferBeforeVars): RenderedNotification {
  const lineWithDir = has(v.direction) ? `${v.nextLine}（${v.direction}方面）` : v.nextLine;
  return {
    kind: 'transfer_before',
    title: `次は${v.station}で乗り換えです`,
    body: sentences(
      has(v.platform) ? `${lineWithDir} ${v.platform}番線へ。` : `${lineWithDir}へ。`,
      has(v.walkMin) && `乗換${v.walkMin}分、`,
      `${v.depTime}発。`,
    ),
    url: `/trip/${v.tripId}`,
    actions: [],
  };
}

export interface AlightBeforeVars {
  tripId: string;
  station: string;
  arrTime: string;
  exitHint?: string;
}

export function alightBefore(v: AlightBeforeVars): RenderedNotification {
  return {
    kind: 'alight_before',
    title: `次は${v.station}で降ります`,
    body: sentences(`${v.arrTime}着予定。`, has(v.exitHint) && `${v.exitHint}が近いです。`),
    url: `/trip/${v.tripId}`,
    actions: ['ちょうどよかった', 'ずれていた'],
  };
}

export interface DelayMissedVars {
  tripId: string;
  depTime: string;
  nextLine: string;
  delayedLine: string;
  delayMin: number;
  altDep?: string;
  altLine?: string;
  newArr?: string;
  lateMin?: number;
}

export function delayMissed(v: DelayMissedVars): RenderedNotification {
  const alt = has(v.altDep) && has(v.altLine) && has(v.newArr);
  return {
    kind: 'delay_missed',
    title: `${v.depTime}の${v.nextLine}に間に合いません`,
    body: sentences(
      `${v.delayedLine}が約${v.delayMin}分遅れています。`,
      alt && `${v.altDep}発の${v.altLine}なら${v.newArr}着${has(v.lateMin) ? `（${v.lateMin}分遅れ）` : ''}。`,
      '駅の案内もご確認ください。',
    ),
    url: `/trip/${v.tripId}#alternative`,
    actions: [],
  };
}

export interface DelayLateVars {
  tripId: string;
  lateMin: number;
  delayedLine: string;
  station: string;
  newArr: string;
  nextEvent?: { time: string; marginMin: number };
}

export function delayLate(v: DelayLateVars): RenderedNotification {
  return {
    kind: 'delay_late',
    title: `到着が約${v.lateMin}分遅れる見込みです`,
    body: sentences(
      `${v.delayedLine}の遅れの影響で、${v.station}着は${v.newArr}ごろ。`,
      v.nextEvent && `${v.nextEvent.time}の予定まで${v.nextEvent.marginMin}分です。`,
    ),
    url: `/trip/${v.tripId}`,
    actions: [],
  };
}

export interface LunchVars {
  count: number;
  freeFrom: string;
  freeTo: string;
  raining: boolean;
  withContinueQuestion?: boolean;
}

/**
 * お昼の提案。企画書の決定により、読み上げられる部分は短い一言だけにし、
 * 店名・徒歩・価格帯はタップ後の S5 で見せる（詳細設計 3-3 の本文 ①②③ は通知には入れない）。
 */
export function lunchSuggest(v: LunchVars): RenderedNotification {
  return {
    kind: v.withContinueQuestion ? 'lunch_continue' : 'lunch',
    title: `近くのお昼を${v.count}件見つけました`,
    body: sentences(
      `${v.freeFrom}〜${v.freeTo}が空いています。`,
      v.raining && '雨なので近い店からです。',
      v.withContinueQuestion && 'お昼の提案、続けますか？',
    ),
    url: v.withContinueQuestion ? '/lunch?confirm=1' : '/lunch',
    actions: v.withContinueQuestion ? ['続ける', '週2回に減らす', '止める'] : ['今日はいらない'],
  };
}

export function testNotification(kind: NotificationKind, sample: RenderedNotification): RenderedNotification {
  return { ...sample, kind, title: `［テスト］${sample.title}`, url: '/settings/templates', actions: [] };
}

/** S5 で見せる店ごとの1行（通知には入れない） */
export function shopLine(name: string, genre: string, walkMin: number, priceMaxYen?: number): string {
  return sentences(`${name}（${genre}）徒歩${walkMin}分`, priceMaxYen !== undefined && `・${yen(priceMaxYen)}`);
}

export const KIND_LABEL: Record<NotificationKind, string> = {
  transfer_before: '乗換前',
  alight_before: '降車前',
  delay_missed: '遅延（乗り継げない）',
  delay_late: '遅延（到着が遅れる）',
  lunch: 'お店提案',
  lunch_continue: '続けるかの確認',
  savings_weekly: '貯金（週次リマインド）',
  savings_followup: '貯金（未記録フォロー）',
  savings_milestone: '貯金（節目）',
  savings_complete: '貯金（完走）',
  test: 'テスト通知',
};
