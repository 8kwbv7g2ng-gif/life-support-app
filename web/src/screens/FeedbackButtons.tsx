// フィードバックボタン（画面設計 4章）。通知上のボタンが使えない場合に備え、画面にも必ず置く
import { useState } from 'react';
import { useApp } from '../state/AppState';
import type { FeedbackReason, TripFeedback } from '@life-support/shared';
import { Badge } from '../components/ui';

const REASON_LABEL: Record<FeedbackReason, string> = {
  too_early: '早すぎた',
  too_late: '遅すぎた',
  not_delivered: '届かなかった',
};

export function feedbackText(fb?: TripFeedback): string {
  if (!fb) return '未評価';
  if (fb.value === 'good') return 'ちょうどよかった';
  return fb.reason ? `ずれていた（${REASON_LABEL[fb.reason]}）` : 'ずれていた';
}

export function FeedbackButtons({ trip }: { trip: { tripId: string; feedback?: TripFeedback } }) {
  const app = useApp();
  const [askReason, setAskReason] = useState(false);
  const fb = trip.feedback;
  return (
    <div className="feedback">
      <div className="row">
        <button className={fb?.value === 'good' ? 'btn ok on' : 'btn ok'} onClick={() => { app.setFeedback(trip.tripId, { value: 'good' }); setAskReason(false); }}>
          ちょうどよかった
        </button>
        <button className={fb?.value === 'off' ? 'btn warn on' : 'btn warn'} onClick={() => { app.setFeedback(trip.tripId, { value: 'off' }); setAskReason(true); }}>
          ずれていた
        </button>
      </div>
      {askReason && (
        <div className="reason">
          <small>よければ教えてください（任意）</small>
          <div className="row">
            {(Object.keys(REASON_LABEL) as FeedbackReason[]).map((r) => (
              <button key={r} className={fb?.reason === r ? 'chip on' : 'chip'} onClick={() => { app.setFeedback(trip.tripId, { value: 'off', reason: r }); setAskReason(false); }}>
                {REASON_LABEL[r]}
              </button>
            ))}
          </div>
        </div>
      )}
      {fb && !askReason && <p><Badge tone={fb.value === 'good' ? 'ok' : 'warn'}>{feedbackText(fb)}</Badge></p>}
    </div>
  );
}
