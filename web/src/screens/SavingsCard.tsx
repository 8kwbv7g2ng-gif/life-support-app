// S1 ホームの「52週貯金」カード（docs/savings-challenge-design.md 3章）
// チャレンジ実施中だけ出す。カードのタップで S10、「貯金した」でその場で今週を記録する
import { useNavigate } from 'react-router-dom';
import { useApp } from '../state/AppState';
import { Badge, Card } from '../components/ui';
import { formatSavingsDate, formatYenExact } from '@life-support/shared';

export function SavingsCard() {
  const app = useApp();
  const navigate = useNavigate();
  const v = app.savings.current;
  if (!v) return null;
  const week = v.weeks[v.focusWeek - 1];
  const s = v.summary;
  const over = v.currentWeek > 52;

  return (
    <Card title="52週貯金">
      <button className="savings-row" onClick={() => navigate('/savings')} aria-label="52週貯金の詳細を開く">
        <span>
          第{v.focusWeek}週／52週
          {v.currentWeek === 0 && <span className="muted">（{formatSavingsDate(v.challenge.startedOn)}から）</span>}
        </span>
        <span>
          今週の貯金 <span className="amount">{formatYenExact(week.amount)}</span>
        </span>
        <span>累計 {formatYenExact(s.total)}（目標の{s.percent}%）</span>
      </button>
      {over ? (
        <p className="hint">52週が終わりました。{s.finalWeekRecorded ? '完走おめでとうございます。' : '記録していない週は、詳細から記録できます。'}</p>
      ) : week.status ? (
        <div className="row space">
          <Badge tone={week.status === 'done' ? 'ok' : 'neutral'}>{week.status === 'done' ? '今週は貯金済み' : '今週はスキップ'}</Badge>
          <button className="btn small" onClick={() => app.recordSavings(week.weekNo, 'none')}>取り消す</button>
        </div>
      ) : (
        <button className="btn primary block" onClick={() => app.recordSavings(week.weekNo, 'done')}>貯金した</button>
      )}
    </Card>
  );
}
