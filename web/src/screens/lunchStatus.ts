// お昼の状態と判定。
// - サーバー接続時：サーバーの判定ジョブ（時間帯の開始・30分後・60分後）が判定・送信し、画面は結果を表示するだけ
// - モック：LunchScheduler（App に常駐）が同じ判定（共有パッケージの decideLunch / rankShops）を画面側で行う
import { useEffect, useState } from 'react';
import { useApp } from '../state/AppState';
import { decideLunch, rankShops, walkLimit } from '@life-support/shared';
import { serviceDate, weekdayOf, addMin } from '@life-support/shared';
import { lunchSuggest } from '@life-support/shared';
import type { LunchContext, Shop } from '@life-support/shared';
import { services, serverMode } from '../services';

export async function searchLunchShops(app: ReturnType<typeof useApp>, ctx: LunchContext, now: string): Promise<Shop[]> {
  const s = app.state;
  const limit = walkLimit(s.settings, ctx.raining);
  const all = await services.shops.search({
    areaHint: s.settings.workArea || 'current',
    radiusM: limit * 80,
    at: now,
    limit: 30,
  });
  const since = Date.now() - s.settings.lunch.noRepeatDays * 86400_000;
  const recentlyChosenIds = s.lunchHistory
    .filter((r) => r.chosenShopId && new Date(r.date).getTime() >= since)
    .map((r) => r.chosenShopId!);
  const last = s.lunchHistory[0];
  const notChosenLastTimeIds = last && last.reaction === 'viewed' ? last.shops.map((x) => x.id) : [];
  return rankShops({
    shops: all,
    settings: s.settings,
    // 手動で探すときは空き時間を「今から」で計算する
    ctx: { ...ctx, freeFrom: ctx.freeFrom ?? now, freeTo: ctx.freeTo ?? addMin(now, 60) },
    now,
    recentlyChosenIds,
    blockedIds: s.blockedShops.map((b) => b.id),
    notChosenLastTimeIds,
  });
}

/** App に常駐し、お昼の時間帯になったら判定して提案を送る（モックのサーバー役） */
export function LunchScheduler() {
  const app = useApp();
  const { now, state } = app;
  useEffect(() => {
    // サーバー接続時は、サーバーの判定ジョブが判定して Web Push で送る
    if (serverMode || state.lunchToday || !state.onboarded) return;
    let cancelled = false;
    (async () => {
      const agent = await services.agent.status();
      if (!agent.connected || agent.calendar !== 'granted') return;
      const ctx = await services.agent.lunchContext();
      const riding = app.tripsToday.some((t) => t.state === 'riding' || t.state === 'watching');
      const d = decideLunch(state.settings, ctx, {
        now,
        weekday: weekdayOf(),
        isHoliday: false, // 祝日判定は未実装（サーバー側で内閣府の祝日CSVを使う予定）
        alreadySuggestedToday: false,
        riding,
        dayOff: state.dayOff,
      });
      if (!d.ok || cancelled) return;
      const shops = await searchLunchShops(app, ctx, now);
      if (cancelled) return;
      // 条件を満たす店が1件もない日は通知しない
      app.setLunchToday({ date: serviceDate(), shops, reaction: 'none' });
      if (shops.length > 0) {
        await app.send(
          lunchSuggest({ count: shops.length, freeFrom: ctx.freeFrom!, freeTo: ctx.freeTo!, raining: ctx.raining }),
          { countable: true },
        );
      }
    })();
    return () => {
      cancelled = true;
    };
    // now が変わるたび（30秒ごと）に判定する
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now, state.lunchToday, state.onboarded, state.dayOff, state.settings]);
  return null;
}

/** S1 のお昼カードに出す1行 */
export function useLunchStatus(): { text: string } {
  const app = useApp();
  const { state, now } = app;
  const [text, setText] = useState('確認中…');
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (serverMode) return void (!cancelled && setText(state.lunchServer?.status ?? '確認中…'));
      const today = state.lunchToday;
      if (today) {
        if (today.shops.length === 0) return void (!cancelled && setText('条件に合う店がありませんでした'));
        const map: Record<string, string> = {
          none: `近くの${today.shops.length}件を提案しました`,
          viewed: `近くの${today.shops.length}件を提案しました（見ただけ）`,
          chosen: 'お店を選びました',
          declined: '今日はいらないにしました',
        };
        return void (!cancelled && setText(map[today.reaction]));
      }
      const agent = await services.agent.status();
      if (!agent.connected) return void (!cancelled && setText('相方エージェントと連携していないため止まっています'));
      if (agent.calendar !== 'granted') return void (!cancelled && setText('カレンダーの許可待ちのため止まっています'));
      const ctx = await services.agent.lunchContext();
      const d = decideLunch(state.settings, ctx, {
        now,
        weekday: weekdayOf(),
        isHoliday: false,
        alreadySuggestedToday: false,
        riding: false,
        dayOff: state.dayOff,
      });
      if (!cancelled) setText(d.ok ? '判定中…' : d.reason);
    })();
    return () => {
      cancelled = true;
    };
  }, [state.lunchToday, state.lunchServer, state.settings, state.dayOff, now]);
  return { text };
}

