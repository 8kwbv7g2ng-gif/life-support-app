// S8 通知文の一覧 画面設計 2章。例の値を入れた完成形を、実際の通知と同じテンプレート関数で表示する
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../state/AppState';
import { Badge, Card, PageHeader } from '../components/ui';
import {
  alightBefore,
  delayLate,
  delayMissed,
  KIND_LABEL,
  lunchSuggest,
  savingsComplete,
  savingsFollowup,
  savingsMilestone,
  savingsWeekly,
  testNotification,
  transferBefore,
} from '@life-support/shared';
import type { AppSettings, RenderedNotification } from '@life-support/shared';

/** 詳細設計 2-4・3-3 の例の値 */
export function exampleNotifications(s: AppSettings): { timing: string; n: RenderedNotification }[] {
  const tripId = 'example';
  return [
    {
      timing: `乗換駅に着く${s.notifyBeforeMin}分前に届きます`,
      n: transferBefore({
        tripId,
        station: '新宿',
        nextLine: '中央線快速',
        direction: '高尾',
        platform: s.includeInfo.platform ? '12' : undefined,
        walkMin: s.includeInfo.transferWalk ? 4 : undefined,
        depTime: '12:16',
      }),
    },
    ...(s.alightingNotify
      ? [{
          timing: `降車駅に着く${s.notifyBeforeMin}分前に届きます`,
          n: alightBefore({ tripId, station: '三鷹', arrTime: '12:40', exitHint: s.includeInfo.exit ? '南口' : undefined }),
        }]
      : []),
    {
      timing: '乗り継ぐ列車に間に合わないと分かったときに届きます',
      n: delayMissed({ tripId, depTime: '12:16', nextLine: '中央線快速', delayedLine: '山手線', delayMin: 7, altDep: '12:22', altLine: '中央線快速', newArr: '12:46', lateMin: 6 }),
    },
    ...(s.delayCriterion === 'missed_or_5min'
      ? [{
          timing: '到着が5分以上遅れる見込みのときに届きます',
          n: delayLate({ tripId, lateMin: 8, delayedLine: '中央線', station: '三鷹', newArr: '12:48', nextEvent: { time: '13:00', marginMin: 12 } }),
        }]
      : []),
    {
      timing: `${s.lunch.windowStart}〜${s.lunch.windowEnd}の間に、条件がそろった日だけ1回届きます`,
      n: lunchSuggest({ count: 3, freeFrom: s.lunch.windowStart, freeTo: s.lunch.windowEnd, raining: false }),
    },
    {
      timing: '反応がない日が3営業日続いたら、次の提案に付けて1回だけ届きます',
      n: lunchSuggest({ count: 3, freeFrom: s.lunch.windowStart, freeTo: s.lunch.windowEnd, raining: false, withContinueQuestion: true }),
    },
    // 52週貯金チャレンジ（docs/savings-challenge-design.md 4章。例：増加型・基本額100円の第3週）
    { timing: '52週貯金：貯金曜日の指定時刻に届きます', n: savingsWeekly({ weekNo: 3, amount: 300 }) },
    { timing: '52週貯金：貯金日の2日後、その週が未記録のとき1回だけ届きます', n: savingsFollowup({ weekNo: 3, amount: 300 }) },
    { timing: '52週貯金：記録して累計が25%・50%・75%・100%に届いたときに届きます', n: savingsMilestone({ milestone: 50, total: 68_900 }) },
    { timing: '52週貯金：第52週を記録したときに届きます', n: savingsComplete({ total: 137_800 }) },
  ];
}

export function S8Templates() {
  const app = useApp();
  const list = useMemo(() => exampleNotifications(app.state.settings), [app.state.settings]);
  const [selected, setSelected] = useState(0);
  const [sending, setSending] = useState(false);

  return (
    <div>
      <PageHeader title="通知文の一覧" sub="設定を変えると、その場で反映されます" back={<Link to="/settings" className="back">‹ 設定</Link>} />
      {list.map(({ timing, n }, i) => (
        <Card key={n.kind} className={selected === i ? 'selected' : ''}>
          <label className="row space">
            <span><input type="radio" name="tpl" checked={selected === i} onChange={() => setSelected(i)} /> <Badge tone="info">{KIND_LABEL[n.kind]}</Badge></span>
          </label>
          <div className="notif-mock">
            <strong>{n.title}</strong>
            <p>{n.body}</p>
            {n.actions.length > 0 && <div className="row">{n.actions.map((a) => <span key={a} className="chip">{a}</span>)}</div>}
          </div>
          <small className="muted">{timing}</small>
        </Card>
      ))}
      <div className="actions sticky">
        <button
          className="btn primary"
          disabled={sending}
          onClick={async () => {
            setSending(true);
            // テスト通知は上限に数えない
            await app.send(testNotification('test', list[selected].n));
            setSending(false);
          }}
        >
          テスト通知を送る
        </button>
      </div>
    </div>
  );
}
