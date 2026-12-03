// お昼の提案（詳細設計 3章）
// - 相方エージェントの報告（カレンダーの予定・滞在状態・自宅からの距離区分）を日付ごとに保存する
// - 判定ジョブ（tick）：お昼の時間帯の開始・30分後・60分後の最大3回だけ判定する。条件を満たしたら
//   店を探して絞り込み（共有ルール rankShops）、提案を既存の通知スケジューラへ予約する。
//   送信直前の判定（優先度・上限・静かな時間帯・今日はお休み）は NotificationService.deliver が行う
// - 反応（選んだ／見ただけ／今日はいらない／反応なし）を記録し、反応なしが続いたら「続けますか？」を付ける
import type pg from 'pg';
import {
  LUNCH_CHECK_GRACE_MIN,
  LUNCH_CHECK_OFFSETS_MIN,
  LUNCH_CONTEXT_MAX_AGE_MIN,
  LUNCH_NO_REACTION_MIN,
  addMin,
  decideLunch,
  decideSend,
  lunchCheckSlots,
  lunchContextFromReport,
  lunchSuggest,
  nextReaction,
  nowHHMM,
  priorityOf,
  rankShops,
  serviceDate,
  shouldAskToContinue,
  toMin,
  tripStateAt,
  walkLimit,
  weekdayOf,
  type AppSettings,
  type LunchContext,
  type LunchContinueAnswer,
  type LunchReaction,
  type LunchReport,
  type Shop,
} from '@life-support/shared';
import type { Queryable } from '../db';
import { withTx } from '../db';
import { HttpError } from '../errors';
import * as repo from '../repo';
import * as rl from '../repoLunch';
import type { ShopSearchProvider } from './external';
import type { Clock, NotificationService } from './notifications';

export interface LunchDeps {
  pool: pg.Pool;
  notifications: NotificationService;
  shops: ShopSearchProvider;
  clock: Clock;
  defaultSettings: AppSettings;
  log?: (msg: string) => void;
}

type Evaluation =
  | { ok: true; ctx: LunchContext; report: rl.StoredReport }
  | { ok: false; reason: string };

export interface TickResult {
  checked?: { slot: number; at: string; result: rl.CheckResult; reason?: string; shops?: number; continueAsked?: boolean };
  missed: number;
  followups: number;
}

/** 条件の前半（曜日・頻度・お休み・時間帯）だけを先に見るための、すべて満たす状況 */
const PASSING_CTX: LunchContext = {
  awayFromHome: true,
  settled: true,
  freeFrom: '00:00',
  freeTo: '23:59',
  hasLunchEvent: false,
  raining: false,
};

/** 何日前までの記録を、絞り込み（直近に選んだ店・前回選ばれなかった店・好みのジャンル）に使うか */
const RANK_LOOKBACK_DAYS = 90;

const LUNCH_TICK_LOCK = 727002;

export class LunchService {
  constructor(private readonly d: LunchDeps) {}

  private log(msg: string) {
    (this.d.log ?? console.log)(`[lunch] ${msg}`);
  }

  private settings(q: Queryable) {
    return repo.getSettings(q, this.d.defaultSettings);
  }

  // ---------- 相方エージェントの報告 ----------

  async report(r: LunchReport) {
    const now = this.d.clock();
    const date = serviceDate(now);
    await rl.saveReport(this.d.pool, date, r, now);
    const settings = await this.settings(this.d.pool);
    const done = await this.decidedToday(this.d.pool, date);
    const next = done ? undefined : this.nextSlot(settings, nowHHMM(now), await rl.listChecks(this.d.pool, date));
    // エージェントは、done になるまでお昼の時間帯に報告を送り続ければよい
    return { serviceDate: date, done, nextCheckAt: next?.at ?? null };
  }

  // ---------- 判定ジョブ ----------

  /** 1分ごとに呼ぶ。判定の時刻が来た回だけ判定する（同じ回は2度判定しない） */
  async tick(): Promise<TickResult> {
    const now = this.d.clock();
    const followups = await this.followup(now);
    const enqueue: { id: string; at: Date }[] = [];

    const out = await withTx(this.d.pool, async (c): Promise<TickResult> => {
      // 複数のプロセスが同時に判定しないようにする
      await c.query('SELECT pg_advisory_xact_lock($1)', [LUNCH_TICK_LOCK]);
      const date = serviceDate(now);
      const hhmm = nowHHMM(now);
      if (await this.decidedToday(c, date)) return { missed: 0, followups };

      const settings = await this.settings(c);
      const checks = await rl.listChecks(c, date);
      const done = new Set(checks.map((x) => x.checkTime));
      // 時間帯を途中で変えても、1日に判定するのは最大3回まで
      if (checks.filter((x) => x.result !== 'missed').length >= LUNCH_CHECK_OFFSETS_MIN.length) return { missed: 0, followups };
      let missed = 0;
      let due: { slot: number; at: string } | undefined;
      for (const s of lunchCheckSlots(settings)) {
        if (done.has(s.at) || toMin(hhmm) < toMin(s.at)) continue;
        if (toMin(hhmm) >= toMin(s.at) + LUNCH_CHECK_GRACE_MIN) {
          await rl.insertCheck(c, date, { slot: s.slot, checkTime: s.at, result: 'missed', reason: '判定の時刻に判定できなかった（サーバーが止まっていた等）' }, now);
          missed++;
          continue;
        }
        due = s;
      }
      if (!due) return { missed, followups };

      const ev = await this.evaluate(c, settings, now);
      if (!ev.ok) {
        await rl.insertCheck(c, date, { slot: due.slot, checkTime: due.at, result: 'not_met', reason: ev.reason }, now);
        this.log(`${date} ${due.at} 出さない: ${ev.reason}`);
        return { checked: { ...due, result: 'not_met', reason: ev.reason }, missed, followups };
      }

      let shops: Shop[];
      try {
        shops = await this.rank(c, settings, ev.ctx, ev.report, now);
      } catch (e) {
        const reason = `店舗検索に失敗しました（${(e as Error).message}）`;
        await rl.insertCheck(c, date, { slot: due.slot, checkTime: due.at, result: 'not_met', reason }, now);
        return { checked: { ...due, result: 'not_met', reason }, missed, followups };
      }

      const base = { date, shops, source: 'auto' as const, freeFrom: ev.ctx.freeFrom, freeTo: ev.ctx.freeTo, raining: ev.ctx.raining, nextEvent: ev.ctx.nextEvent };
      if (shops.length === 0) {
        // 条件を満たす店が1件もない日は通知しない（その日はもう判定しない）
        await rl.insertLunch(c, base, now);
        await rl.insertCheck(c, date, { slot: due.slot, checkTime: due.at, result: 'no_shops', reason: '条件に合う店がなかった' }, now);
        return { checked: { ...due, result: 'no_shops', shops: 0 }, missed, followups };
      }

      const history = await rl.listDeliveredSuggestions(c, date);
      const continueAsked = shouldAskToContinue(history);
      const rendered = lunchSuggest({
        count: shops.length,
        freeFrom: ev.ctx.freeFrom!,
        freeTo: ev.ctx.freeTo!,
        raining: ev.ctx.raining,
        withContinueQuestion: continueAsked,
      });
      const notificationId = `lunch:${date}`;
      await repo.insertNotification(c, {
        id: notificationId,
        kind: rendered.kind,
        priority: priorityOf(rendered.kind),
        serviceDate: date,
        scheduledAt: now,
        payload: rendered,
      });
      await rl.insertLunch(c, { ...base, notificationId, continueAsked }, now);
      await rl.insertCheck(c, date, { slot: due.slot, checkTime: due.at, result: 'suggested' }, now);
      enqueue.push({ id: notificationId, at: now });
      this.log(`${date} ${due.at} ${shops.length}件を提案${continueAsked ? '（続けるかの確認付き）' : ''}`);
      return { checked: { ...due, result: 'suggested', shops: shops.length, continueAsked }, missed, followups };
    });

    // ジョブはコミット後に作る。送信直前に共通ルールでもう一度判定される
    await this.d.notifications.enqueue(enqueue);
    return out;
  }

  /**
   * 3-1 の条件をすべて見る（記録はしない）。
   * 曜日・頻度・お休み・時間帯 → 相方エージェントの報告 → 場所・滞在・予定・移動中 → 共通ルール（静かな時間帯・上限）
   */
  private async evaluate(c: Queryable, settings: AppSettings, now: Date): Promise<Evaluation> {
    const date = serviceDate(now);
    const hhmm = nowHHMM(now);
    const dayOff = (await repo.getActiveDayOff(c, now)) ?? undefined;
    const trips = await repo.listTripsByDate(c, date);
    const riding = trips.some((t) => {
      if (t.state === 'stopped') return false;
      const s = tripStateAt(t, hhmm);
      return s === 'watching' || s === 'riding';
    });
    const opts = { now: hhmm, weekday: weekdayOf(now), isHoliday: false, alreadySuggestedToday: false, riding, dayOff };

    const pre = decideLunch(settings, PASSING_CTX, opts);
    if (!pre.ok) return pre;

    const report = await rl.getReport(c, date);
    if (!report) return { ok: false, reason: '相方エージェントから今日の状況が届いていません' };
    if (now.getTime() - report.receivedAt.getTime() > LUNCH_CONTEXT_MAX_AGE_MIN * 60_000) {
      return { ok: false, reason: '相方エージェントの報告が古いため判定できません' };
    }
    if (report.calendar !== 'granted') return { ok: false, reason: 'カレンダーの許可がないため止まっています' };
    if (report.homeDistance === 'unknown') return { ok: false, reason: '自宅から離れているか分からないため判定できません' };
    if (report.stay === 'unknown') return { ok: false, reason: '落ち着いているか分からないため判定できません' };

    const ctx = lunchContextFromReport(report, settings, hhmm);
    const d = decideLunch(settings, ctx, opts);
    if (!d.ok) return d;

    const send = decideSend('lunch', {
      now: hhmm,
      settings,
      sentCountPriority23: await repo.countSentPriority23(c, date),
      dayOff,
    });
    if (!send.send) return { ok: false, reason: send.reason };
    return { ok: true, ctx, report };
  }

  /** 3-2 候補の絞り込み。店舗検索は ShopSearchProvider 経由、並べ方は共有ルール rankShops */
  private async rank(c: Queryable, settings: AppSettings, ctx: LunchContext, report: LunchReport | null, now: Date): Promise<Shop[]> {
    const date = serviceDate(now);
    const hhmm = nowHHMM(now);
    const limit = walkLimit(settings, ctx.raining);
    const areaHint = report?.nearWork && settings.workArea ? settings.workArea : (report?.areaHint ?? 'current');
    const all = await this.d.shops.search({ areaHint, radiusM: limit * 80, at: hhmm, limit: 30 });

    const past = await rl.listLunches(c, serviceDate(new Date(now.getTime() - RANK_LOOKBACK_DAYS * 86400_000)), date);
    const noRepeatFrom = serviceDate(new Date(now.getTime() - settings.lunch.noRepeatDays * 86400_000));
    const chosen = past.filter((l) => l.reaction === 'chosen' && l.chosenShopId);
    const last = past.find((l) => l.shops.length > 0);
    return rankShops({
      shops: all,
      settings,
      ctx,
      now: hhmm,
      recentlyChosenIds: chosen.filter((l) => l.date >= noRepeatFrom).map((l) => l.chosenShopId!),
      blockedIds: (await rl.listBlockedShops(c)).map((b) => b.id),
      notChosenLastTimeIds: last?.reaction === 'viewed' ? last.shops.map((s) => s.id) : [],
      chosenGenres: chosen.map((l) => l.shops.find((s) => s.id === l.chosenShopId)?.genre).filter((g): g is string => !!g),
    });
  }

  /**
   * 提案から30分たったものを締める。「続けますか？」を付けた提案に反応がなかったら、自動で週2回（火・木）に減らす（3-4）
   */
  private async followup(now: Date): Promise<number> {
    const before = new Date(now.getTime() - LUNCH_NO_REACTION_MIN * 60_000);
    return withTx(this.d.pool, async (c) => {
      const due = await rl.listFollowupDue(c, before);
      for (const l of due) {
        if (l.notificationStatus === 'sent' && l.continueAsked && !l.continueAnswer && l.reaction === 'none') {
          const s = await this.settings(c);
          if (s.lunch.frequency === 'daily') {
            await repo.saveSettings(c, { ...s, lunch: { ...s.lunch, frequency: 'twice_weekly' } });
            this.log(`${l.date} 確認に反応がなかったので週2回（火・木）に減らしました`);
          }
          await rl.setContinueAnswer(c, l.date, 'auto_twice_weekly');
        }
        await rl.markFollowupDone(c, l.date);
      }
      return due.length;
    });
  }

  private async decidedToday(q: Queryable, date: string): Promise<boolean> {
    return !!(await rl.getLunch(q, date));
  }

  private nextSlot(settings: AppSettings, hhmm: string, checks: rl.LunchCheck[]) {
    const done = new Set(checks.map((x) => x.checkTime));
    return lunchCheckSlots(settings).find((s) => !done.has(s.at) && toMin(s.at) + LUNCH_CHECK_GRACE_MIN > toMin(hhmm));
  }

  // ---------- Web 向け ----------

  /** 今日の状態（S1 の1行、S5 の一覧） */
  async today() {
    const now = this.d.clock();
    const date = serviceDate(now);
    const hhmm = nowHHMM(now);
    const settings = await this.settings(this.d.pool);
    const record = await rl.getLunch(this.d.pool, date);
    const checks = await rl.listChecks(this.d.pool, date);
    const report = await rl.getReport(this.d.pool, date);
    const ctx = report ? lunchContextFromReport(report, settings, hhmm) : null;
    const next = record ? undefined : this.nextSlot(settings, hhmm, checks);

    let status: string;
    if (record) status = recordStatus(record);
    else {
      const ev = await this.evaluate(this.d.pool, settings, now);
      if (!ev.ok) status = ev.reason;
      else status = next ? `${next.at}に判定します` : '判定中…';
      if (!next && checks.length) {
        const last = checks[checks.length - 1];
        status = last.reason ?? status;
      }
    }

    return {
      serviceDate: date,
      now: hhmm,
      frequency: settings.lunch.frequency,
      record,
      status,
      checks,
      plannedChecks: lunchCheckSlots(settings).map((s) => ({ ...s, check: checks.find((x) => x.checkTime === s.at) ?? null })),
      nextCheckAt: next?.at ?? null,
      context:
        report && ctx
          ? {
              receivedAt: report.receivedAt.toISOString(),
              stale: now.getTime() - report.receivedAt.getTime() > LUNCH_CONTEXT_MAX_AGE_MIN * 60_000,
              calendar: report.calendar,
              stay: report.stay,
              homeDistance: report.homeDistance,
              nearWork: !!report.nearWork,
              raining: ctx.raining,
              freeFrom: ctx.freeFrom ?? null,
              freeTo: ctx.freeTo ?? null,
              hasLunchEvent: ctx.hasLunchEvent,
              nextEvent: ctx.nextEvent ?? null,
            }
          : null,
    };
  }

  /** 反応の記録（3-4）。「見ただけ」は「選んだ」「今日はいらない」を上書きしない */
  async react(reaction: Exclude<LunchReaction, 'none'>, shopId?: string) {
    const now = this.d.clock();
    const date = serviceDate(now);
    const jobs = await withTx(this.d.pool, async (c) => {
      const l = await rl.getLunch(c, date, true);
      if (!l) throw new HttpError(404, 'no_lunch', '今日のお昼の提案はまだありません');
      if (reaction === 'chosen' && !l.shops.some((s) => s.id === shopId)) {
        throw new HttpError(400, 'unknown_shop', '今日の候補にない店です');
      }
      const next = nextReaction(l.reaction, reaction);
      const chosenId = next === 'chosen' ? (reaction === 'chosen' ? shopId! : l.chosenShopId!) : null;
      await rl.setReaction(c, date, next, chosenId, now);
      // ［今日はいらない］：まだ送っていなければ送らない
      if (next === 'declined' && l.notificationId && l.notificationStatus === 'scheduled') {
        const n = await repo.getNotification(c, l.notificationId, true);
        await repo.finishNotification(c, l.notificationId, 'cancelled', now, { reason: '今日はいらないにした' });
        return n?.jobId ? [n.jobId] : [];
      }
      return [];
    });
    await this.d.notifications.cancelJobs(jobs);
    return this.today();
  }

  /** 「お昼の提案、続けますか？」への答え。頻度の設定を変える（設定画面でいつでも戻せる） */
  async answerContinue(answer: LunchContinueAnswer) {
    const now = this.d.clock();
    const frequency = answer === 'continue' ? 'daily' : answer;
    await withTx(this.d.pool, async (c) => {
      const s = await this.settings(c);
      await repo.saveSettings(c, { ...s, lunch: { ...s.lunch, frequency } });
      const l = await rl.getLunch(c, serviceDate(now));
      if (l?.continueAsked) await rl.setContinueAnswer(c, l.date, answer);
    });
    return { frequency, today: await this.today() };
  }

  /** 「今いる場所で探す」：条件を見ずに今から探す。通知は送らず、上限にも数えない */
  async manualSearch() {
    const now = this.d.clock();
    const date = serviceDate(now);
    const hhmm = nowHHMM(now);
    await withTx(this.d.pool, async (c) => {
      const settings = await this.settings(c);
      const report = await rl.getReport(c, date);
      const base: LunchContext = report
        ? lunchContextFromReport(report, settings, hhmm)
        : { awayFromHome: true, settled: true, hasLunchEvent: false, raining: false };
      const ctx = { ...base, freeFrom: hhmm, freeTo: base.freeTo && toMin(base.freeTo) > toMin(hhmm) ? base.freeTo : addMin(hhmm, 60) };
      const shops = await this.rank(c, settings, ctx, report, now);
      const l = await rl.getLunch(c, date, true);
      if (l) await rl.updateLunchShops(c, date, shops);
      else await rl.insertLunch(c, { date, shops, source: 'manual', reaction: 'viewed', freeFrom: ctx.freeFrom, freeTo: ctx.freeTo, raining: ctx.raining, nextEvent: ctx.nextEvent }, now);
    });
    return this.today();
  }

  // ---------- 「この店は出さない」 ----------

  async block(shop: { id: string; name: string; genre?: string }) {
    const date = serviceDate(this.d.clock());
    await withTx(this.d.pool, async (c) => {
      await rl.blockShop(c, shop);
      const l = await rl.getLunch(c, date, true);
      if (l) await rl.updateLunchShops(c, date, l.shops.filter((s) => s.id !== shop.id));
    });
    return this.blocked();
  }

  async unblock(id: string) {
    await rl.unblockShop(this.d.pool, id);
    return this.blocked();
  }

  blocked() {
    return rl.listBlockedShops(this.d.pool);
  }

  // ---------- 履歴 ----------

  async history(days: number) {
    const now = this.d.clock();
    const from = serviceDate(new Date(now.getTime() - days * 86400_000));
    const lunches = await rl.listLunches(this.d.pool, from);
    const suggested = lunches.filter((l) => l.source === 'auto' && l.shops.length > 0);
    const count = (r: LunchReaction) => suggested.filter((l) => l.reaction === r).length;
    return {
      lunches: lunches.map((l) => ({
        date: l.date,
        shops: l.shops,
        chosenShopId: l.chosenShopId,
        reaction: l.reaction,
        source: l.source,
        continueAsked: l.continueAsked,
        continueAnswer: l.continueAnswer,
        notificationStatus: l.notificationStatus,
        notificationSkipReason: l.notificationSkipReason,
        freeFrom: l.freeFrom,
        freeTo: l.freeTo,
      })),
      lunchStats: {
        suggested: suggested.length,
        chosen: count('chosen'),
        viewed: count('viewed'),
        declined: count('declined'),
        none: count('none'),
        chosenRate: suggested.length ? count('chosen') / suggested.length : null,
      },
    };
  }
}

function recordStatus(l: rl.StoredLunch): string {
  if (l.shops.length === 0) return '条件に合う店がありませんでした';
  if (l.reaction === 'chosen') return 'お店を選びました';
  if (l.reaction === 'declined') return '今日はいらないにしました';
  const n = l.shops.length;
  if (l.source === 'manual') return `今いる場所で${n}件を探しました`;
  if (l.notificationStatus === 'skipped' || l.notificationStatus === 'failed' || l.notificationStatus === 'cancelled') {
    return `近くの${n}件を見つけました（通知はしていません：${l.notificationSkipReason ?? l.notificationStatus}）`;
  }
  return l.reaction === 'viewed' ? `近くの${n}件を提案しました（見ただけ）` : `近くの${n}件を提案しました`;
}
