// S5 お昼の提案 画面設計 2章
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useApp } from '../state/AppState';
import { Badge, Banner, Card, MockNote, PageHeader } from '../components/ui';
import { nowHHMM, serviceDate, yen } from '@life-support/shared';
import type { LunchContext, LunchFrequency, Shop } from '@life-support/shared';
import { services } from '../services';
import { searchLunchShops, useLunchStatus } from './lunchStatus';

export function S5Lunch() {
  const app = useApp();
  const { state, now } = app;
  const [params, setParams] = useSearchParams();
  const [ctx, setCtx] = useState<LunchContext | null>(null);
  const [searching, setSearching] = useState(false);
  const status = useLunchStatus();
  const today = state.lunchToday;

  useEffect(() => {
    services.agent.lunchContext().then(setCtx);
  }, [now]);

  // 一覧を開いたら「見ただけ」（反応なしから格上げ）。店を選べば「選んだ」に上書きされる
  useEffect(() => {
    if (today && today.reaction === 'none' && today.shops.length > 0) app.reactLunch('viewed');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [today?.date]);

  const manualSearch = async () => {
    if (!ctx) return;
    setSearching(true);
    // 手動で探す場合は通知の上限に数えない
    const shops = await searchLunchShops(app, { ...ctx, freeFrom: nowHHMM(), freeTo: undefined }, nowHHMM());
    app.setLunchToday({ date: serviceDate(), shops, reaction: 'viewed' });
    setSearching(false);
  };

  const choose = (shop: Shop) => {
    app.reactLunch('chosen', shop.id);
    window.open(shop.mapUrl ?? `https://maps.apple.com/?q=${encodeURIComponent(shop.name)}`, '_blank', 'noopener');
  };

  const setFrequency = (f: LunchFrequency) => {
    app.setLunchSettings({ frequency: f });
    setParams({});
  };

  return (
    <div>
      <PageHeader
        title="お昼の提案"
        sub={ctx?.freeFrom && ctx.freeTo ? `空き時間 ${ctx.freeFrom}〜${ctx.freeTo}` : undefined}
      />

      {params.get('confirm') === '1' && (
        <Card title="お昼の提案、続けますか？">
          <div className="row">
            <button className="btn primary" onClick={() => setFrequency('daily')}>続ける</button>
            <button className="btn" onClick={() => setFrequency('twice_weekly')}>週2回に減らす</button>
            <button className="btn danger" onClick={() => setFrequency('off')}>止める</button>
          </div>
        </Card>
      )}

      {ctx?.nextEvent && (
        <p className="muted">次の予定：{ctx.nextEvent.time} {ctx.nextEvent.title}{ctx.nextEvent.place && `・${ctx.nextEvent.place}`}</p>
      )}
      {ctx?.raining && <Banner tone="info">雨なので、近い店（徒歩{state.settings.lunch.walkMaxMinRain}分以内）から出しています。</Banner>}

      {!today && <Banner tone="info">{status.text}</Banner>}
      {today && today.shops.length === 0 && <Banner>条件に合う店がありませんでした。</Banner>}

      {today?.shops.map((shop) => (
        <Card key={shop.id} className={today.chosenShopId === shop.id ? 'shop chosen' : 'shop'}>
          <div className="row space">
            <h2 className="card-title">{shop.name}</h2>
            {today.chosenShopId === shop.id && <Badge tone="ok">選んだ</Badge>}
          </div>
          <p>
            {shop.genre}・徒歩{shop.walkMin}分{shop.priceMaxYen !== undefined ? `・${yen(shop.priceMaxYen)}` : '・価格帯不明'}・{shop.closesAt}閉店
          </p>
          {ctx?.nextEvent && <Badge tone="ok">次の予定に間に合います</Badge>}
          <div className="row">
            <button className="btn primary" onClick={() => choose(shop)}>地図・ルート</button>
            <button className="btn" onClick={() => app.blockShop(shop)}>この店は出さない</button>
          </div>
        </Card>
      ))}

      {today && today.reaction !== 'declined' && today.shops.length > 0 && (
        <button className="btn block" onClick={() => app.reactLunch('declined')}>今日はいらない</button>
      )}
      {today?.reaction === 'declined' && <p className="muted center">今日はいらないにしました。</p>}

      <button className="btn block" disabled={!ctx || searching} onClick={manualSearch}>
        {searching ? '探しています…' : '今いる場所で探す'}
      </button>
      <small className="muted center block">手動で探した分は、通知の上限に数えません。</small>
      <MockNote>店舗は架空のデータです。お昼の状況（自宅にいるか・予定・雨）は設定画面の「動作確認（モック）」で変えられます。</MockNote>
    </div>
  );
}
