// S4 移動中 画面設計 2章。歩きながら一瞬見る前提で、次の駅と時刻を最も大きくする
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useApp } from '../state/AppState';
import { Badge, Banner, Card, MockNote, PageHeader } from '../components/ui';
import { estimatedSection } from '@life-support/shared';
import { delayMissed, KIND_LABEL } from '@life-support/shared';
import { addMin, toMin } from '@life-support/shared';
import type { RouteOption, ScheduledNotification } from '@life-support/shared';
import { services } from '../services';
import { loadMockAgent, saveMockAgent } from '../services/mock/mockAgent';
import { TRIP_STATE_LABEL } from './S1Home';
import { FeedbackButtons } from './FeedbackButtons';
import { isPending } from './notificationStatus';

export function S4Trip() {
  const { tripId } = useParams();
  const app = useApp();
  const { now } = app;
  const navigate = useNavigate();
  const location = useLocation();
  const trip = app.state.trips.find((t) => t.tripId === tripId);
  const [correction, setCorrection] = useState<{ delayMin: number; correctedAt: string } | null | undefined>(undefined);
  const [serviceOk, setServiceOk] = useState(true);
  const [alt, setAlt] = useState<RouteOption | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);

  // 相方エージェントの補正と運行情報を読む（本番はサーバー経由）
  useEffect(() => {
    if (!trip) return;
    let c = false;
    (async () => {
      const corr = await services.agent.tripCorrection(trip.tripId);
      const svc = await services.agent.serviceStatus(trip.legs.map((l) => l.line));
      if (c) return;
      setCorrection(corr);
      setServiceOk(svc !== null);
      // モックでは補正を端末内で反映する。サーバー接続時はサーバーが反映済み
      if (!app.serverMode && corr && Math.abs(corr.delayMin - trip.delayMin) >= 2) app.setDelay(trip.tripId, corr.delayMin);
    })();
    return () => { c = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip?.tripId, now]);

  // 乗り継げないかの判定と代替案（再検索の1件目）
  const missed = trip?.transfers.find((t) => toMin(t.arr) + trip.delayMin + (t.walkMin ?? 0) > toMin(t.dep));
  useEffect(() => {
    if (!trip || !missed) return setAlt(null);
    services.routes
      .searchAlternative({
        from: missed.station,
        to: trip.destination.station,
        mode: 'depart_at',
        walkSpeed: app.state.settings.walkSpeed,
        afterTime: addMin(missed.arr, trip.delayMin + (missed.walkMin ?? 0)),
      })
      .then(setAlt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip?.tripId, trip?.delayMin, missed?.station]);

  useEffect(() => {
    const hash = (location.state as { hash?: string } | null)?.hash ?? location.hash.replace('#', '');
    if (hash) document.getElementById(hash)?.scrollIntoView({ behavior: 'smooth' });
  }, [location, alt]);

  if (!trip) {
    // 移動がすでに終わって履歴に回っている場合は履歴を開く（画面設計 4章）
    const inHistory = app.state.tripHistory.some((r) => r.tripId === tripId);
    return (
      <div>
        <PageHeader title="移動中" />
        <Banner>{inHistory ? 'この移動は終わっています。' : '移動が見つかりません。'}</Banner>
        <Link className="btn block" to={inHistory ? '/history' : '/'}>{inHistory ? '履歴を開く' : 'ホームへ'}</Link>
      </div>
    );
  }

  const notifs = app.state.schedule.filter((n) => n.tripId === trip.tripId);
  const next = notifs.find((n) => isPending(n) && (n.kind === 'transfer_before' || n.kind === 'alight_before'));
  const st = TRIP_STATE_LABEL[trip.state];
  const ended = trip.state === 'finished' || trip.state === 'stopped';
  const nextLeg = missed ? trip.legs[trip.transfers.indexOf(missed) + 1] : undefined;

  return (
    <div className="trip-screen">
      <PageHeader title={`${trip.legs[0].from} → ${trip.destination.station}`} back={<Link to="/" className="back">‹ ホーム</Link>} />

      {correction === null && <Banner>位置での補正が止まっています。時刻表で通知します。</Banner>}
      {!serviceOk && <Banner>遅延情報を取得できていません。駅の案内もご確認ください。</Banner>}

      <Card className="hero">
        <Badge tone={st.tone}>{st.text}</Badge>
        {next && !ended ? (
          <>
            <p className="hero-station">{next.station}</p>
            <p className="hero-time">{next.scheduledAt}<span>に{next.kind === 'alight_before' ? '降車' : '乗換'}の通知</span></p>
          </>
        ) : (
          <p className="hero-station">{ended ? '移動は終わりました' : '通知はすべて送りました'}</p>
        )}
        <div className="row space">
          <span>いまの推定：{estimatedSection(trip, now)}</span>
          <Badge tone={trip.delayMin > 0 ? 'warn' : 'ok'}>{trip.delayMin > 0 ? `遅れ +${trip.delayMin}分` : '遅れなし'}</Badge>
        </div>
        <small className="muted">
          {correction ? `${correction.correctedAt} 位置で補正` : '位置が取れないため時刻表で推定中'}
        </small>
        <p className="updated">最終更新 {now}</p>
      </Card>

      {missed && !ended && (
        <Card title="代替案" id="alternative" className="alt">
          <p>{delayMissed({ tripId: trip.tripId, depTime: missed.dep, nextLine: nextLeg?.line ?? '', delayedLine: trip.legs[0].line, delayMin: trip.delayMin }).title}</p>
          {alt ? (
            <>
              <p className="time-big">{alt.dep}発 → {alt.arr}着</p>
              <p>{alt.legs.map((l) => l.line).join(' → ')}</p>
              <button className="btn primary block" onClick={async () => {
                const id = await app.replaceTripRoute(trip.tripId, alt);
                if (id !== trip.tripId) navigate(`/trip/${id}`, { replace: true });
              }}>この経路に切り替える</button>
            </>
          ) : (
            <p className="muted">代替経路を探しています…</p>
          )}
        </Card>
      )}

      <Card title="通知">
        <ul className="list">
          {notifs.map((n) => (
            <li key={n.id} className="row space wrap">
              <span>{n.station}（{KIND_LABEL[n.kind]}）</span>
              <NotificationBadge n={n} />
            </li>
          ))}
        </ul>
      </Card>

      {ended ? (
        <Card title="今日の移動はどうでしたか">
          <FeedbackButtons trip={trip} />
          <button className="btn block" onClick={() => navigate('/')}>ホームに戻る</button>
        </Card>
      ) : (
        <>
          {confirmStop ? (
            <div className="actions">
              <span>この移動の通知を止めますか？</span>
              <button className="btn" onClick={() => setConfirmStop(false)}>やめる</button>
              <button className="btn danger" onClick={() => { app.stopTrip(trip.tripId); setConfirmStop(false); }}>止める</button>
            </div>
          ) : (
            <button className="btn danger block" onClick={() => setConfirmStop(true)}>通知を止める</button>
          )}
          {app.serverMode ? <ServerDelayHint tripId={trip.tripId} /> : <MockDelayControls tripId={trip.tripId} />}
        </>
      )}
    </div>
  );
}

function NotificationBadge({ n }: { n: ScheduledNotification }) {
  if (n.status === 'skipped') return <Badge tone="warn">送らなかった（{n.skipReason}）</Badge>;
  if (n.status === 'cancelled') return <Badge>取り消し</Badge>;
  if (n.status === 'failed') return <Badge tone="danger">届けられなかった（{n.skipReason}）</Badge>;
  if (n.sentAt) return <Badge tone="ok">送信済み {n.sentAt}</Badge>;
  return <Badge tone="info">予定 {n.scheduledAt}</Badge>;
}

/** サーバー接続時：遅れは相方エージェントがサーバーへ報告する。動作確認はコマンドで行う */
function ServerDelayHint({ tripId }: { tripId: string }) {
  return (
    <Card title="動作確認">
      <p className="mock-note">
        相方エージェントの遅れ報告は、サーバーのコマンドで代わりに送れます：
        <code className="block">npm run agent:correct -w server -- {tripId} 3</code>
        30秒以内にこの画面へ反映されます。
      </p>
    </Card>
  );
}

function MockDelayControls({ tripId }: { tripId: string }) {
  const app = useApp();
  const setDelay = (d: number) => {
    const cfg = loadMockAgent();
    saveMockAgent({ ...cfg, delays: { ...cfg.delays, [tripId]: d } });
    app.setDelay(tripId, d);
  };
  return (
    <Card title="動作確認（モック）">
      <MockNote>相方エージェントから届く遅れを手動で変えます。+8分で乗り継げなくなります。</MockNote>
      <div className="row">
        <button className="btn small" onClick={() => setDelay(0)}>遅れなし</button>
        <button className="btn small" onClick={() => setDelay(2)}>+2分</button>
        <button className="btn small" onClick={() => setDelay(8)}>+8分</button>
      </div>
    </Card>
  );
}
