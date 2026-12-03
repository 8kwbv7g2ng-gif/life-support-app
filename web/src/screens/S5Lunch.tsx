// S5 お昼の提案 画面設計 2章
// - サーバー接続時：一覧・状況はサーバー（GET /api/lunch/today）から。反応・確認への答え・手動の検索もサーバーへ送る
// - モック：端末内で判定・検索する
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useApp } from '../state/AppState';
import { Badge, Banner, Card, MockNote, PageHeader } from '../components/ui';
import { nowHHMM, serviceDate, yen } from '@life-support/shared';
import type { LunchContext, LunchContinueAnswer, Shop } from '@life-support/shared';
import { services, serverMode } from '../services';
import { searchLunchShops, useLunchStatus } from './lunchStatus';

/** 通知のボタン（Service Worker が ?action= で渡す）と、確認への答え */
const CONTINUE_ACTIONS: Record<string, LunchContinueAnswer> = {
  続ける: 'continue',
  週2回に減らす: 'twice_weekly',
  止める: 'off',
};

const CHECK_LABEL = { suggested: '提案した', no_shops: '店がなかった', not_met: '出さない', missed: '判定できなかった' } as const;

export function S5Lunch() {
  const app = useApp();
  const { state, now } = app;
  const [params, setParams] = useSearchParams();
  const [mockCtx, setMockCtx] = useState<LunchContext | null>(null);
  const [searching, setSearching] = useState(false);
  const status = useLunchStatus();
  const today = state.lunchToday;
  const server = state.lunchServer;

  // 画面に出す状況（空き時間・次の予定・雨）。サーバー接続時は相方エージェントの報告から作ったもの
  const ctx = serverMode
    ? server?.context
      ? {
          freeFrom: server.context.freeFrom ?? undefined,
          freeTo: server.context.freeTo ?? undefined,
          nextEvent: server.context.nextEvent ?? undefined,
          raining: server.context.raining,
        }
      : null
    : mockCtx;
  const freeFrom = (serverMode ? server?.record?.freeFrom : undefined) ?? ctx?.freeFrom;
  const freeTo = (serverMode ? server?.record?.freeTo : undefined) ?? ctx?.freeTo;

  useEffect(() => {
    if (!serverMode) services.agent.lunchContext().then(setMockCtx);
  }, [now]);

  // 一覧を開いたら「見ただけ」（反応なしから格上げ）。店を選べば「選んだ」に上書きされる
  useEffect(() => {
    if (today && today.reaction === 'none' && today.shops.length > 0) app.reactLunch('viewed');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [today?.date, today?.reaction]);

  // 通知のボタンから開いたとき（Android / PC。iPhone は通知にボタンが出ないので、画面のボタンを使う）
  useEffect(() => {
    const action = params.get('action');
    if (!action) return;
    if (action === '今日はいらない') app.reactLunch('declined');
    else if (CONTINUE_ACTIONS[action]) app.answerLunchContinue(CONTINUE_ACTIONS[action]);
    setParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const manualSearch = async () => {
    setSearching(true);
    try {
      if (serverMode) {
        await app.searchLunchNow();
      } else if (mockCtx) {
        // 手動で探す場合は通知の上限に数えない
        const shops = await searchLunchShops(app, { ...mockCtx, freeFrom: nowHHMM(), freeTo: undefined }, nowHHMM());
        app.setLunchToday({ date: serviceDate(), shops, reaction: 'viewed' });
      }
    } finally {
      setSearching(false);
    }
  };

  const choose = (shop: Shop) => {
    app.reactLunch('chosen', shop.id);
    window.open(shop.mapUrl ?? `https://maps.apple.com/?q=${encodeURIComponent(shop.name)}`, '_blank', 'noopener');
  };

  const answer = (a: LunchContinueAnswer) => {
    app.answerLunchContinue(a);
    setParams({});
  };

  const askContinue = params.get('confirm') === '1' || (today?.continueAsked && !today.continueAnswer);

  return (
    <div>
      <PageHeader title="お昼の提案" sub={freeFrom && freeTo ? `空き時間 ${freeFrom}〜${freeTo}` : undefined} />

      {askContinue && (
        <Card title="お昼の提案、続けますか？">
          <div className="row wrap">
            <button className="btn primary" onClick={() => answer('continue')}>続ける</button>
            <button className="btn" onClick={() => answer('twice_weekly')}>週2回に減らす</button>
            <button className="btn danger" onClick={() => answer('off')}>止める</button>
          </div>
          <p className="hint">答えがなければ、週2回（火・木）に減らします。設定画面でいつでも戻せます。</p>
        </Card>
      )}

      {ctx?.nextEvent && (
        <p className="muted">次の予定：{ctx.nextEvent.time} {ctx.nextEvent.title}{ctx.nextEvent.place && `・${ctx.nextEvent.place}`}</p>
      )}
      {ctx?.raining && <Banner tone="info">雨なので、近い店（徒歩{state.settings.lunch.walkMaxMinRain}分以内）から出しています。</Banner>}

      {(!today || serverMode) && <Banner tone="info">{status.text}</Banner>}
      {today && today.shops.length === 0 && !serverMode && <Banner>条件に合う店がありませんでした。</Banner>}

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

      <button className="btn block" disabled={(!serverMode && !mockCtx) || searching} onClick={manualSearch}>
        {searching ? '探しています…' : '今いる場所で探す'}
      </button>
      <small className="muted center block">手動で探した分は、通知の上限に数えません。</small>

      {serverMode && server && server.plannedChecks.length > 0 && (
        <Card title="今日の判定">
          <ul className="list compact">
            {server.plannedChecks.map((c) => (
              <li key={c.slot}>
                {c.at}{' '}
                {c.check ? (
                  <>
                    <Badge tone={c.check.result === 'suggested' ? 'ok' : 'neutral'}>{CHECK_LABEL[c.check.result]}</Badge>
                    {c.check.reason && <span className="muted">　{c.check.reason}</span>}
                  </>
                ) : (
                  <span className="muted">まだ</span>
                )}
              </li>
            ))}
          </ul>
          {server.context?.stale && <p className="hint">相方エージェントの報告が古くなっています。</p>}
        </Card>
      )}

      {serverMode ? (
        <MockNote>店舗は架空のデータです（店舗検索 API は未接続）。判定はサーバーが、相方エージェントの報告をもとに行います。</MockNote>
      ) : (
        <MockNote>店舗は架空のデータです。お昼の状況（自宅にいるか・予定・雨）は設定画面の「動作確認（モック）」で変えられます。</MockNote>
      )}
    </div>
  );
}
