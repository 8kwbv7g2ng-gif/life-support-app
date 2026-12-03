// S6 履歴 画面設計 2章
import { useState } from 'react';
import { useApp } from '../state/AppState';
import { Badge, Card, PageHeader } from '../components/ui';
import { KIND_LABEL } from '@life-support/shared';
import type { LunchReaction, TripRecord } from '@life-support/shared';
import { FeedbackButtons, feedbackText } from './FeedbackButtons';

const REACTION_LABEL: Record<LunchReaction, string> = {
  chosen: '選んだ',
  viewed: '見ただけ',
  declined: 'いらない',
  none: '反応なし',
};

export function S6History() {
  const app = useApp();
  const { state, tripsToday } = app;
  const [tab, setTab] = useState<'trip' | 'lunch'>('trip');
  const [editing, setEditing] = useState<string | null>(null);

  // 今日の終わった移動も履歴に並べる
  const todayRecords: TripRecord[] = tripsToday
    .filter((t) => t.state === 'finished' || t.state === 'stopped')
    .map((t) => ({
      tripId: t.tripId,
      date: t.date,
      summary: `${t.legs[0].from} → ${t.destination.station}`,
      notifications: state.schedule
        .filter((n) => n.tripId === t.tripId)
        .map((n) => ({ kind: n.kind, station: n.station, scheduledAt: n.scheduledAt, sentAt: n.sentAt })),
      delayMin: t.delayMin,
      feedback: t.feedback,
    }));
  const trips = [...todayRecords, ...state.tripHistory];
  const lunches = [...(state.lunchToday ? [state.lunchToday] : []), ...state.lunchHistory];

  // 直近2週間の集計（MVPの目標と並べる）
  const since = Date.now() - 14 * 86400_000;
  const recentTrips = trips.filter((t) => new Date(t.date).getTime() >= since && t.feedback);
  const offRate = recentTrips.length ? recentTrips.filter((t) => t.feedback!.value === 'off').length / recentTrips.length : null;
  const recentLunch = lunches.filter((l) => new Date(l.date).getTime() >= since && l.shops.length > 0);
  const chosenRate = recentLunch.length ? recentLunch.filter((l) => l.reaction === 'chosen').length / recentLunch.length : null;
  const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v * 100)}%`);

  return (
    <div>
      <PageHeader title="履歴" />
      <Card title="直近2週間">
        <div className="stats">
          <div><span className="stat">{pct(offRate)}</span><small>乗換通知で「ずれていた」<br />目標 5%未満</small></div>
          <div><span className="stat">{pct(chosenRate)}</span><small>お店提案で地図を開いた<br />目標 30%以上（仮）</small></div>
        </div>
      </Card>

      <div className="segmented" role="tablist">
        <button role="tab" aria-pressed={tab === 'trip'} onClick={() => setTab('trip')}>移動</button>
        <button role="tab" aria-pressed={tab === 'lunch'} onClick={() => setTab('lunch')}>お昼</button>
      </div>

      {tab === 'trip' && (
        <>
          {trips.length === 0 && <p className="muted">記録はまだありません。</p>}
          {trips.map((r) => (
            <Card key={r.tripId} title={<>{r.date} {r.summary}</>}>
              <ul className="list compact">
                {r.notifications.map((n, i) => (
                  <li key={i} className="row space">
                    <span>{KIND_LABEL[n.kind]}{n.station && `・${n.station}`}</span>
                    <span>予定 {n.scheduledAt} / 送信 {n.sentAt ?? '—'}</span>
                  </li>
                ))}
              </ul>
              <div className="row space">
                <span>遅れ {r.delayMin}分</span>
                <Badge tone={r.feedback?.value === 'good' ? 'ok' : r.feedback ? 'warn' : 'neutral'}>{feedbackText(r.feedback)}</Badge>
              </div>
              {editing === r.tripId ? (
                <FeedbackButtons trip={r} />
              ) : (
                <button className="btn small" onClick={() => setEditing(r.tripId)}>評価を変える</button>
              )}
            </Card>
          ))}
        </>
      )}

      {tab === 'lunch' && (
        <>
          {lunches.length === 0 && <p className="muted">記録はまだありません。</p>}
          {lunches.map((l, i) => (
            <Card key={`${l.date}-${i}`} title={l.date}>
              <p>提案：{l.shops.map((s) => s.name).join('、') || 'なし'}</p>
              {l.chosenShopId && <p>選んだ店：{l.shops.find((s) => s.id === l.chosenShopId)?.name}</p>}
              <Badge>{REACTION_LABEL[l.reaction]}</Badge>
            </Card>
          ))}
          <Card title="出さない店">
            {state.blockedShops.length === 0 && <p className="muted">ありません。</p>}
            <ul className="list">
              {state.blockedShops.map((b) => (
                <li key={b.id} className="row space">
                  <span>{b.name}</span>
                  <button className="btn small" onClick={() => app.unblockShop(b.id)}>解除</button>
                </li>
              ))}
            </ul>
          </Card>
        </>
      )}
    </div>
  );
}
