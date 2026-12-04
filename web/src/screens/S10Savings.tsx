// S10 52週貯金チャレンジ詳細（docs/savings-challenge-design.md 3章）
// - 進捗（記録済み週数・累計・ストリーク）、52マスのグリッド、次回情報、節目のバッジ
// - マスをタップすると、その週の記録（貯金した／スキップ／取り消し）を選べる
// - 通知から開いたとき：/savings?week=n でその週を選ぶ。通知のボタン（?action=）はその週に記録する
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApp } from '../state/AppState';
import { Badge, Banner, Card, MockNote, PageHeader } from '../components/ui';
import { PetSprite } from '../components/PetSprite';
import {
  FORM_LABEL,
  MILESTONE_LABEL,
  SAVINGS_MILESTONES,
  SAVINGS_MODE_LABEL,
  SAVINGS_WEEKS,
  WEEKDAY_JA,
  canRecordWeek,
  formatSavingsDate,
  formatYenExact,
  type SavingsWeekView,
} from '@life-support/shared';
import { serverMode } from '../services';

const STATE_LABEL: Record<SavingsWeekView['state'], string> = {
  done: '済',
  skipped: 'スキップ',
  current: '今週',
  missed: '未記録',
  future: 'これから',
};

/** 通知のボタン（Service Worker が ?action= で渡す） */
const ACTIONS: Record<string, 'done' | 'skipped'> = { 貯金した: 'done', 今週はスキップ: 'skipped' };

export function S10Savings() {
  const app = useApp();
  const v = app.savings.current;
  const [params, setParams] = useSearchParams();
  const [selected, setSelected] = useState<number | null>(null);

  useEffect(() => {
    const week = Number(params.get('week'));
    const action = params.get('action');
    if (!v || !params.size) return;
    if (week >= 1 && week <= SAVINGS_WEEKS) {
      setSelected(week);
      if (action && ACTIONS[action]) void app.recordSavings(week, ACTIONS[action]);
    }
    setParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, v?.challenge.id]);

  if (!v) {
    return (
      <div>
        <PageHeader title="52週貯金" back={<Link to="/" className="back">‹ ホーム</Link>} />
        <Card>
          <p>実施中のチャレンジはありません。</p>
          <Link to="/settings#savings" className="btn primary block">設定で始める</Link>
        </Card>
        <Ended />
      </div>
    );
  }

  const c = v.challenge;
  const s = v.summary;
  const sel = selected ? v.weeks[selected - 1] : null;
  const recordable = sel ? canRecordWeek(c, sel.weekNo, v.today) : false;
  const record = (weekNo: number, status: 'done' | 'skipped' | 'none') => void app.recordSavings(weekNo, status);

  return (
    <div>
      <PageHeader
        title="52週貯金"
        sub={`${SAVINGS_MODE_LABEL[c.mode]}・基本額${formatYenExact(c.baseAmount)}・毎週${WEEKDAY_JA[c.weekday]}曜 ${c.notifyTime}`}
        back={<Link to="/" className="back">‹ ホーム</Link>}
      />

      {s.finalWeekRecorded && (
        <Banner tone="ok">
          52週完走です。合計{formatYenExact(s.total)}貯まりました。
          <button className="btn small" onClick={() => app.endSavings('complete')}>チャレンジを終える</button>
        </Banner>
      )}

      {app.savings.pet && <StageCard />}

      <Card title="進み具合">
        <p className="big-number">
          {formatYenExact(s.total)} <span>／ {formatYenExact(s.target)}（{s.percent}%）</span>
        </p>
        <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={s.percent} aria-label="目標額に対する累計">
          <div style={{ width: `${s.percent}%` }} />
        </div>
        <ul className="stats">
          <li><strong>{s.recordedWeeks}</strong>／52週 記録済み<small>済 {s.doneWeeks}・スキップ {s.skippedWeeks}</small></li>
          <li><strong>{s.streak}</strong>週 連続<small>スキップ・未記録で途切れます</small></li>
        </ul>
        <div className="row wrap" aria-label="節目">
          {SAVINGS_MILESTONES.map((m) => (
            <Badge key={m} tone={s.milestones.includes(m) ? 'ok' : 'neutral'}>
              {s.milestones.includes(m) ? MILESTONE_LABEL[m] : `${m}% まだ`}
            </Badge>
          ))}
        </div>
      </Card>

      <Card title="次の貯金">
        {v.next ? (
          <p>次の貯金日は {formatSavingsDate(v.next.date)}、<strong>{formatYenExact(v.next.amount)}</strong>（第{v.next.weekNo}週）</p>
        ) : (
          <p>52週が終わりました。記録していない週は、あとからでも記録できます。</p>
        )}
        {v.currentWeek === 0 && <p className="hint">第1週は {formatSavingsDate(c.startedOn)} からです。先に記録しておくこともできます。</p>}
        <Upcoming />
      </Card>

      <Card title="成長の記録（52週）">
        <p className="hint">マスをタップすると、その週を記録・スキップ・取り消しできます。</p>
        <div className="week-grid" role="list">
          {v.weeks.map((w) => (
            <button
              key={w.weekNo}
              role="listitem"
              className={`week-cell ${w.state}${selected === w.weekNo ? ' selected' : ''}`}
              aria-pressed={selected === w.weekNo}
              aria-label={`第${w.weekNo}週 ${formatSavingsDate(w.date)} ${formatYenExact(w.amount)} ${STATE_LABEL[w.state]}`}
              onClick={() => setSelected(selected === w.weekNo ? null : w.weekNo)}
            >
              <span>{w.weekNo}</span>
              <small aria-hidden>{w.state === 'done' ? '✓' : w.state === 'skipped' ? '−' : ''}</small>
            </button>
          ))}
        </div>
        <ul className="legend" aria-hidden>
          {(['done', 'skipped', 'current', 'missed', 'future'] as const).map((k) => (
            <li key={k}><span className={`week-cell ${k}`} />{STATE_LABEL[k]}</li>
          ))}
        </ul>

        {sel && (
          <div className="week-panel" aria-live="polite">
            <div className="row space">
              <strong>第{sel.weekNo}週・{formatSavingsDate(sel.date)}</strong>
              <Badge tone={sel.status === 'done' ? 'ok' : 'neutral'}>{STATE_LABEL[sel.state]}</Badge>
            </div>
            <p className="big-number">{formatYenExact(sel.amount)}</p>
            {recordable ? (
              <div className="row wrap">
                {sel.status !== 'done' && <button className="btn primary" onClick={() => record(sel.weekNo, 'done')}>貯金した</button>}
                {sel.status !== 'skipped' && <button className="btn" onClick={() => record(sel.weekNo, 'skipped')}>スキップ</button>}
                {sel.status && <button className="btn danger" onClick={() => record(sel.weekNo, 'none')}>取り消し</button>}
              </div>
            ) : (
              <p className="hint">この週はまだ来ていないので記録できません。</p>
            )}
          </div>
        )}
      </Card>

      <Link to="/settings#savings" className="btn block">曜日・通知時刻の変更、終了・中断</Link>
      {!serverMode && <MockNote>記録はこの端末に保存します。週次リマインドと未記録フォローの通知は、サーバー接続時にサーバーが送ります。</MockNote>}
    </div>
  );
}

/** キャラの成長ステージと次の進化 */
function StageCard() {
  const pet = useApp().savings.pet!;
  return (
    <Card title="成長ステージ">
      <div className="pet-panel-main">
        <PetSprite stage={pet.stage} form={pet.form} hat={pet.equipped.hat} accessory={pet.equipped.accessory} size={96} />
        <div className="pet-info">
          <strong className="pet-name">{pet.name}</strong>
          <Badge tone="info">{pet.form ? FORM_LABEL[pet.form] : pet.stageLabel}</Badge>
          <ol className="stage-steps" aria-label="成長ステージ">
            {[0, 1, 2, 3, 4, 5].map((st) => (
              <li key={st} className={st <= pet.stage ? 'reached' : ''} aria-current={st === pet.stage ? 'step' : undefined}>
                <span className="sr-only">{st <= pet.stage ? '到達' : 'まだ'}</span>
              </li>
            ))}
          </ol>
          <small className="muted">{pet.next ? `次の進化（${pet.next.label}）：${pet.next.condition}` : '卒業しました'}</small>
        </div>
      </div>
    </Card>
  );
}

function Upcoming() {
  const { savings } = useApp();
  if (!savings.upcoming.length) return null;
  const fmt = (iso: string) => {
    const d = new Date(iso);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  return (
    <ul className="list compact">
      {savings.upcoming.map((u) => (
        <li key={`${u.kind}${u.weekNo}`}>
          {fmt(u.at)} {u.kind === 'savings_weekly' ? `第${u.weekNo}週のお知らせ` : `第${u.weekNo}週が未記録ならもう一度お知らせ`}
        </li>
      ))}
    </ul>
  );
}

export function Ended() {
  const { savings } = useApp();
  if (!savings.ended.length) return null;
  return (
    <Card title="これまでのチャレンジ">
      <ul className="list compact">
        {savings.ended.map((e) => (
          <li key={e.id}>
            {formatSavingsDate(e.startedOn)}から・{SAVINGS_MODE_LABEL[e.mode]} {formatYenExact(e.baseAmount)}{' '}
            <Badge tone={e.status === 'completed' ? 'ok' : 'neutral'}>{e.status === 'completed' ? '達成' : '中断'}</Badge>
            <span className="muted">　累計{formatYenExact(e.total)}（{e.doneWeeks}週）</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
