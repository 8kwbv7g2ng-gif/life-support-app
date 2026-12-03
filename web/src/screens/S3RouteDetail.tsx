// S3 経路詳細・通知プレビュー 画面設計 2章
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { findOverlap, useApp } from '../state/AppState';
import { Badge, Banner, Card, PageHeader } from '../components/ui';
import { buildTripSchedule } from '@life-support/shared';
import type { RouteOption, TripPlan } from '@life-support/shared';
import { KIND_LABEL } from '@life-support/shared';
import { serviceDate } from '@life-support/shared';

export function S3RouteDetail() {
  const { routeId } = useParams();
  const app = useApp();
  const navigate = useNavigate();
  const route = app.state.searchResults.find((r) => r.id === routeId);
  const [alighting, setAlighting] = useState(app.state.settings.alightingNotify);
  const [before, setBefore] = useState(app.state.settings.notifyBeforeMin);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // プレビューは実際の通知と同じテンプレート関数で作る（画面設計 4章）
  const preview = useMemo(() => {
    if (!route) return [];
    return buildTripSchedule(previewTrip(route, alighting, before), app.state.settings);
  }, [route, alighting, before, app.state.settings]);

  if (!route) {
    return (
      <div>
        <PageHeader title="経路詳細" />
        <Banner>経路が見つかりません。もう一度検索してください。</Banner>
        <Link className="btn block" to="/route">経路検索へ</Link>
      </div>
    );
  }

  const overlap = findOverlap(app.tripsToday, route);
  const register = async () => {
    if (overlap && !confirmReplace) {
      setConfirmReplace(true);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await app.registerTrip(route, { alightingNotify: alighting, notifyBeforeMin: before });
      navigate('/', { replace: true });
    } catch (e) {
      setError(`登録できませんでした（${(e as Error).message}）`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        title={`${route.legs[0].from} → ${route.destination.station}`}
        sub={`${route.dep}発 ${route.arr}着・${route.durationMin}分・乗換${route.transferCount}回`}
        back={<Link to="/route" className="back">‹ 検索結果</Link>}
      />

      <Card title="区間">
        <ol className="timeline">
          {route.legs.map((leg, i) => (
            <li key={i}>
              <div className="tl-station"><strong>{leg.from}</strong> <span>{leg.dep}発</span></div>
              <div className="tl-leg">
                <span>{leg.line}（{leg.direction}方面）</span>
                <span>{leg.platform ? `${leg.platform}番線` : <Badge>番線情報なし</Badge>}</span>
                {leg.stops.length > 0 && <small>途中 {leg.stops.map((s) => s.station).join('・')}</small>}
              </div>
              {i < route.legs.length - 1 && (
                <div className="tl-transfer">
                  <strong>{leg.to}</strong> <span>{leg.arr}着</span>
                  <Badge tone="info">乗換{route.transfers[i]?.walkMin !== undefined ? ` 歩き${route.transfers[i].walkMin}分` : '（歩き時間の情報なし）'}</Badge>
                </div>
              )}
              {i === route.legs.length - 1 && (
                <div className="tl-station"><strong>{leg.to}</strong> <span>{leg.arr}着</span>{route.destination.exitHint && <small>{route.destination.exitHint}が近い</small>}</div>
              )}
            </li>
          ))}
        </ol>
      </Card>

      <Card title="この移動の通知">
        <label className="switch">
          <input type="checkbox" checked={alighting} onChange={(e) => setAlighting(e.target.checked)} />
          <span>降車前にも通知する</span>
        </label>
        <label className="field">
          <span>通知タイミング：到着の{before}分前</span>
          <input type="range" min={1} max={5} value={before} onChange={(e) => setBefore(Number(e.target.value))} />
        </label>
      </Card>

      <Card title="届く通知">
        {preview.length === 0 && <p className="muted">この設定では通知は届きません。</p>}
        <ul className="notif-preview">
          {preview.map((n) => (
            <li key={n.id}>
              <div className="row space"><Badge tone="info">{KIND_LABEL[n.kind]}</Badge><span className="time">{n.scheduledAt}ごろ</span></div>
              <div className="notif-mock">
                <strong>{n.rendered.title}</strong>
                <p>{n.rendered.body}</p>
              </div>
            </li>
          ))}
        </ul>
      </Card>

      {confirmReplace && overlap && (
        <Banner>
          時間が重なる移動（{overlap.legs[0].from} → {overlap.destination.station} {overlap.legs[0].dep}発）があります。置き換えますか？
        </Banner>
      )}
      {error && <Banner tone="danger">{error}</Banner>}
      <div className="actions sticky">
        {confirmReplace && <button className="btn" onClick={() => setConfirmReplace(false)}>やめる</button>}
        <button className="btn primary" disabled={saving} onClick={register}>{confirmReplace ? '置き換えて通知する' : 'この経路で通知する'}</button>
      </div>
    </div>
  );
}

function previewTrip(route: RouteOption, alightingNotify: boolean, notifyBeforeMin: number): TripPlan {
  return {
    tripId: 'preview',
    date: serviceDate(),
    legs: route.legs,
    transfers: route.transfers,
    destination: route.destination,
    delayMin: 0,
    state: 'scheduled',
    alightingNotify,
    notifyBeforeMin,
    registeredAt: new Date().toISOString(),
    registeredDuringDayOff: false,
  };
}
