// S0 初回設定（5ステップ）画面設計 2章
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../state/AppState';
import { Badge, Banner, Card, PageHeader } from '../components/ui';
import {
  isIOS,
  isStandalone,
  notificationPermission,
  PERMISSION_LABEL,
  requestNotificationPermission,
  type PermissionState,
} from '../components/platform';
import { useAgentStatus } from '../components/useAgentStatus';
import { GENRE_CHOICES } from '../config/defaultSettings';
import { serverMode } from '../services';
import { subscribeToPush } from '../services/apiPush';

const STEPS = ['ホーム画面に追加', '通知の許可', '場所', 'お昼', '連携の確認'];

export function S0Onboarding() {
  const app = useApp();
  const { settings } = app.state;
  const navigate = useNavigate();
  const standalone = isStandalone();
  // ホーム画面に追加済みなら、ステップ1は飛ばす
  const [step, setStep] = useState(standalone ? 1 : 0);
  const [perm, setPerm] = useState<PermissionState>(notificationPermission());
  const [subError, setSubError] = useState<string | null>(null);
  const agent = useAgentStatus();

  const homeOk = settings.homeArea.trim().length > 0;
  const lunchOk = !!settings.lunch.windowStart && !!settings.lunch.windowEnd && settings.lunch.budgetMaxYen > 0;
  const canNext = step === 2 ? homeOk : step === 3 ? lunchOk : true;

  const next = () => {
    if (step < STEPS.length - 1) setStep(step + 1);
    else {
      app.completeOnboarding();
      navigate('/', { replace: true });
    }
  };

  return (
    <div className="onboarding">
      <PageHeader title="はじめの設定" sub={`ステップ ${step + 1} / ${STEPS.length}：${STEPS[step]}`} />
      <ol className="stepper" aria-label="進み具合">
        {STEPS.map((s, i) => (
          <li key={s} className={i === step ? 'current' : i < step ? 'done' : ''}>{i + 1}</li>
        ))}
      </ol>

      {step === 0 && (
        <Card title="ホーム画面に追加してください">
          <p>iPhone では、ホーム画面に追加したアプリでだけ通知を受け取れます。</p>
          {isIOS() ? (
            <ol className="howto">
              <li>Safari の下にある共有ボタン（□に↑）を押す</li>
              <li>「ホーム画面に追加」を選ぶ</li>
              <li>ホーム画面のアイコンから開き直す</li>
            </ol>
          ) : (
            <p>ブラウザのメニューから「ホーム画面に追加」または「アプリをインストール」を選んでください。</p>
          )}
          <p className="hint">あとで追加する場合は、このまま進めます（通知は届きません）。</p>
        </Card>
      )}

      {step === 1 && (
        <Card title="通知を受け取る">
          <p>乗り換え・降車の合図と、お昼の提案を通知で届けます。</p>
          <p>状態：<Badge tone={perm === 'granted' ? 'ok' : perm === 'denied' ? 'danger' : 'neutral'}>{PERMISSION_LABEL[perm]}</Badge></p>
          {perm !== 'granted' && perm !== 'unsupported' && (
            <button
              className="btn primary block"
              onClick={async () => {
                // ボタン操作をきっかけに許可を求める（iPhone の制約）
                const p = await requestNotificationPermission();
                setPerm(p);
                // サーバー接続時は、購読を作ってサーバーへ登録する（以後、通知はサーバーから届く）
                if (p === 'granted' && serverMode) {
                  const r = await subscribeToPush();
                  setSubError(r.ok ? null : r.reason ?? '登録できませんでした');
                }
              }}
            >
              通知を受け取る
            </button>
          )}
          {perm === 'denied' && (
            <Banner>通知が拒否されています。iPhone の「設定」→「通知」→「生活サポート」から変更できます。このまま先へ進めます。</Banner>
          )}
          {subError && <Banner tone="danger">通知の登録に失敗しました：{subError}</Banner>}
          {perm === 'unsupported' && <Banner>この環境では通知を使えません。ホーム画面に追加してから開き直してください。</Banner>}
        </Card>
      )}

      {step === 2 && (
        <Card title="場所">
          <label className="field">
            <span>自宅 <Badge tone="warn">必須</Badge></span>
            <input
              value={settings.homeArea}
              onChange={(e) => app.setSettings({ homeArea: e.target.value })}
              placeholder="住所や駅名（例：春日部）"
            />
            <small>自宅にいるときは、お昼の提案を出しません。地図での指定は今後対応します。</small>
          </label>
          <label className="field">
            <span>勤務地 <Badge>任意</Badge></span>
            <input
              value={settings.workArea}
              onChange={(e) => app.setSettings({ workArea: e.target.value })}
              placeholder="登録すると勤務地周辺を優先して探します"
            />
          </label>
        </Card>
      )}

      {step === 3 && (
        <Card title="お昼">
          <div className="field">
            <span>時間帯 <Badge tone="warn">必須</Badge></span>
            <div className="row">
              <input type="time" value={settings.lunch.windowStart} onChange={(e) => app.setLunchSettings({ windowStart: e.target.value })} />
              <span>〜</span>
              <input type="time" value={settings.lunch.windowEnd} onChange={(e) => app.setLunchSettings({ windowEnd: e.target.value })} />
            </div>
          </div>
          <label className="field">
            <span>予算の上限（円） <Badge tone="warn">必須</Badge></span>
            <input
              type="number"
              inputMode="numeric"
              step={100}
              min={0}
              value={settings.lunch.budgetMaxYen}
              onChange={(e) => app.setLunchSettings({ budgetMaxYen: Number(e.target.value) })}
            />
          </label>
          <GenreChips />
        </Card>
      )}

      {step === 4 && (
        <Card title="相方エージェントとの連携">
          {agent ? (
            <>
              <ul className="status-list">
                <li>連携 <Badge tone={agent.connected ? 'ok' : 'warn'}>{agent.connected ? '連携中' : '未連携'}</Badge></li>
                <li>位置情報 <Badge tone={agent.location === 'always' ? 'ok' : 'warn'}>{agent.location === 'always' ? '常に許可' : '未確認'}</Badge></li>
                <li>カレンダー <Badge tone={agent.calendar === 'granted' ? 'ok' : 'warn'}>{agent.calendar === 'granted' ? '許可済み' : '未確認'}</Badge></li>
              </ul>
              {agent.location !== 'always' && <Banner>乗り換え通知は時刻表だけで動きます。</Banner>}
              {(agent.location !== 'always' || agent.calendar !== 'granted') && (
                <Banner>お店提案は止まります。{agent.calendar !== 'granted' && 'カレンダーの許可は、お昼の初回チェック時に iPhone 側で求めます。'}</Banner>
              )}
            </>
          ) : (
            <p>確認中…</p>
          )}
        </Card>
      )}

      <div className="actions sticky">
        {step > 0 && <button className="btn" onClick={() => setStep(step - 1)}>戻る</button>}
        <button className="btn primary" disabled={!canNext} onClick={next}>
          {step === STEPS.length - 1 ? 'はじめる' : '次へ'}
        </button>
      </div>
    </div>
  );
}

export function GenreChips() {
  const app = useApp();
  const genres = app.state.settings.lunch.favoriteGenres;
  const toggle = (g: string) => {
    if (genres.includes(g)) app.setLunchSettings({ favoriteGenres: genres.filter((x) => x !== g) });
    else if (genres.length < 5) app.setLunchSettings({ favoriteGenres: [...genres, g] });
  };
  return (
    <div className="field">
      <span>好きなジャンル <Badge>任意・最大5つ</Badge></span>
      <div className="chips">
        {GENRE_CHOICES.map((g) => (
          <button
            key={g}
            type="button"
            className={genres.includes(g) ? 'chip on' : 'chip'}
            aria-pressed={genres.includes(g)}
            onClick={() => toggle(g)}
            disabled={!genres.includes(g) && genres.length >= 5}
          >
            {g}
          </button>
        ))}
      </div>
    </div>
  );
}
