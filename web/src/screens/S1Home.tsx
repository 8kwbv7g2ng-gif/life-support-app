// S1 ホーム（今日）画面設計 2章
import { Link, useNavigate } from 'react-router-dom';
import { useApp } from '../state/AppState';
import { Badge, Banner, Card, PageHeader } from '../components/ui';
import { notificationPermission } from '../components/platform';
import { useAgentStatus } from '../components/useAgentStatus';
import { formatDateJa } from '@life-support/shared';
import type { DayOffScope, TripPlan } from '@life-support/shared';
import { useLunchStatus } from './lunchStatus';
import { FeedbackButtons } from './FeedbackButtons';
import { isPending } from './notificationStatus';
import { SavingsCard } from './SavingsCard';

export const TRIP_STATE_LABEL: Record<TripPlan['state'], { text: string; tone: 'info' | 'ok' | 'neutral' | 'warn' }> = {
  scheduled: { text: '予約済み', tone: 'info' },
  watching: { text: '移動中', tone: 'ok' },
  riding: { text: '移動中', tone: 'ok' },
  finished: { text: '終了', tone: 'neutral' },
  stopped: { text: '通知を止めた', tone: 'warn' },
};

export function S1Home() {
  const app = useApp();
  const { state, now, tripsToday } = app;
  const navigate = useNavigate();
  const agent = useAgentStatus();
  const lunch = useLunchStatus();
  const perm = notificationPermission();
  const active = tripsToday.filter((t) => t.state !== 'finished' && t.state !== 'stopped');
  const awaitingFeedback = tripsToday.filter((t) => t.state === 'finished' && !t.feedback);

  return (
    <div>
      {perm !== 'granted' && (
        <Banner tone="danger">
          通知が届かない状態です。<Link to="/settings">直し方</Link>
        </Banner>
      )}
      {app.syncError && <Banner tone="danger">{app.syncError}</Banner>}
      {agent && !agent.connected && <Banner>位置での補正が止まっています。時刻表で通知します。</Banner>}

      <PageHeader title="今日" sub={formatDateJa()} />

      <DayOffSwitch />

      <Card title="移動" updatedAt={now}>
        {active.length === 0 && <p className="muted">今日の移動は登録されていません。</p>}
        {active.map((t) => {
          const next = state.schedule.find((n) => n.tripId === t.tripId && isPending(n) && (n.kind === 'transfer_before' || n.kind === 'alight_before'));
          const st = TRIP_STATE_LABEL[t.state];
          return (
            <button key={t.tripId} className="trip-row" onClick={() => navigate(`/trip/${t.tripId}`)}>
              <div className="trip-main">
                <strong>{t.legs[0].from} → {t.destination.station}</strong>
                <span>{t.legs[0].dep}発</span>
              </div>
              <Badge tone={st.tone}>{st.text}</Badge>
              {(t.state === 'riding' || t.state === 'watching') && next && (
                <p className="next-note">
                  次の通知 {next.scheduledAt} {next.station}で{next.kind === 'alight_before' ? '降車' : '乗換'}
                  {t.delayMin > 0 && <Badge tone="warn">+{t.delayMin}分</Badge>}
                </p>
              )}
            </button>
          );
        })}
        <Link to="/route" className="btn primary block">経路を登録</Link>
      </Card>

      <Card title="お昼" updatedAt={now}>
        <Link to="/lunch" className="lunch-row">
          <span>{lunch.text}</span>
          <span aria-hidden>›</span>
        </Link>
      </Card>

      <SavingsCard />

      {awaitingFeedback.map((t) => (
        <Card key={t.tripId} title="今日の移動はどうでしたか">
          <p>{t.legs[0].from} → {t.destination.station}（{t.legs[0].dep}発）</p>
          <FeedbackButtons trip={t} />
        </Card>
      ))}

      <Card title="今日の通知数">
        <p className="big-number">
          {state.sentCount.count} <span>／ {state.settings.dailyCapPriority23}</span>
        </p>
        <small className="muted">乗換前・降車前など移動中の通知は数えません。</small>
      </Card>
    </div>
  );
}

function DayOffSwitch() {
  const app = useApp();
  const dayOff = app.state.dayOff;
  const on = !!dayOff;
  const setScope = (scope: DayOffScope) => app.setDayOff(scope);
  return (
    <Card className={on ? 'dayoff on' : 'dayoff'}>
      <div className="row space">
        <label className="switch">
          <input
            type="checkbox"
            checked={on}
            onChange={(e) => app.setDayOff(e.target.checked ? 'all' : null)}
          />
          <span>今日はお休み</span>
        </label>
        {on && <Badge tone="warn">お休み中（{dayOff!.scope === 'all' ? '全部' : 'お店提案だけ'}）・明日4:00に戻ります</Badge>}
      </div>
      {on && (
        <div className="segmented" role="radiogroup" aria-label="お休みの範囲">
          <button aria-pressed={dayOff!.scope === 'all'} onClick={() => setScope('all')}>全部</button>
          <button aria-pressed={dayOff!.scope === 'lunch_only'} onClick={() => setScope('lunch_only')}>お店提案だけ</button>
        </div>
      )}
      <small className="muted">全部お休みでも、このあと登録した移動は通知します。</small>
    </Card>
  );
}
