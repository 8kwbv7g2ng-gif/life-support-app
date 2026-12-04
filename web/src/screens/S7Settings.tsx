// S7 設定 画面設計 2章。詳細設計 1章の項目を「共通／乗り換え通知／お店提案」の3グループで並べる
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useApp } from '../state/AppState';
import { Badge, Card, MockNote, PageHeader } from '../components/ui';
import { GenreChips } from './S0Onboarding';
import { SavingsSettings } from './SavingsSettings';
import {
  isStandalone,
  notificationPermission,
  PERMISSION_LABEL,
  requestNotificationPermission,
} from '../components/platform';
import { useAgentStatus } from '../components/useAgentStatus';
import { WEEKDAY_LABEL } from '@life-support/shared';
import type { DelayCriterion, LunchFrequency, WalkSpeed, Weekday } from '@life-support/shared';
import { serverMode } from '../services';
import { subscribeToPush } from '../services/apiPush';
import { loadMockAgent, resetMockAgent, saveMockAgent, type MockAgentConfig } from '../services/mock/mockAgent';

const Req = () => <Badge tone="warn">必須</Badge>;

function Field({ label, required, children, note }: { label: string; required?: boolean; children: ReactNode; note?: string }) {
  return (
    <div className="field">
      <span>{label} {required && <Req />}</span>
      {children}
      {note && <small>{note}</small>}
    </div>
  );
}

export function S7Settings() {
  const app = useApp();
  const s = app.state.settings;
  const L = s.lunch;
  const [perm, setPerm] = useState(notificationPermission());
  const [agentKey, setAgentKey] = useState(0);
  const agent = useAgentStatus(agentKey);
  const [confirmDelete, setConfirmDelete] = useState(0);
  const [subMsg, setSubMsg] = useState<string | null>(null);

  const list = (v: string) => v.split(/[、,\s]+/).filter(Boolean);

  // S10 などから「/settings#savings」で開いたとき、その項目まで送る
  const { hash } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [hash]);

  return (
    <div>
      <PageHeader title="設定" />

      <Card title="権限と連携">
        <ul className="status-list">
          <li>
            通知 <Badge tone={perm === 'granted' ? 'ok' : 'danger'}>{PERMISSION_LABEL[perm]}</Badge>
            {perm === 'default' && <button className="btn small" onClick={async () => setPerm(await requestNotificationPermission())}>許可する</button>}
            {perm === 'granted' && serverMode && (
              <button className="btn small" onClick={async () => { const r = await subscribeToPush(); setSubMsg(r.ok ? 'この端末をサーバーに登録しました' : `登録に失敗しました：${r.reason}`); }}>
                この端末で受け取る
              </button>
            )}
            {subMsg && <small>{subMsg}</small>}
            {perm === 'denied' && <small>iPhone の「設定」→「通知」→「生活サポート」から変更できます。</small>}
          </li>
          <li>
            ホーム画面への追加 <Badge tone={isStandalone() ? 'ok' : 'warn'}>{isStandalone() ? '追加済み' : '未追加'}</Badge>
            {!isStandalone() && <small>Safari の共有ボタン →「ホーム画面に追加」。追加しないと通知が届きません。</small>}
          </li>
          <li>相方エージェント <Badge tone={agent?.connected ? 'ok' : 'warn'}>{agent?.connected ? '連携中' : '未連携'}</Badge></li>
          <li>位置情報 <Badge tone={agent?.location === 'always' ? 'ok' : 'warn'}>{agent?.location === 'always' ? '常に許可' : '未確認'}</Badge>
            {agent?.location !== 'always' && <small>iPhone の設定 → Muse → 位置情報 を「常に」にしてください。</small>}
          </li>
          <li>カレンダー <Badge tone={agent?.calendar === 'granted' ? 'ok' : 'warn'}>{agent?.calendar === 'granted' ? '許可済み' : '未確認'}</Badge></li>
        </ul>
      </Card>

      <Card title="共通">
        <Field label="自宅" required note="自宅にいるときはお店提案を出しません">
          <input value={s.homeArea} onChange={(e) => app.setSettings({ homeArea: e.target.value })} />
        </Field>
        <Field label="勤務地" note="登録すると勤務地周辺を優先して探します">
          <input value={s.workArea} onChange={(e) => app.setSettings({ workArea: e.target.value })} placeholder="未登録" />
        </Field>
        <Field label="静かな時間帯" note="この間は、移動中以外の通知を出しません">
          <div className="row">
            <input type="time" value={s.quietHours.start} onChange={(e) => app.setSettings({ quietHours: { ...s.quietHours, start: e.target.value } })} />
            <span>〜</span>
            <input type="time" value={s.quietHours.end} onChange={(e) => app.setSettings({ quietHours: { ...s.quietHours, end: e.target.value } })} />
          </div>
        </Field>
        <Field label="1日の通知の上限" note="遅延（到着が遅れる）とお店提案の合計。移動中の通知は数えません">
          <input type="number" min={1} max={20} value={s.dailyCapPriority23} onChange={(e) => app.setSettings({ dailyCapPriority23: Number(e.target.value) })} />
        </Field>
        <Field label="通知の音声化" note="iPhone の「通知の読み上げ」で、対応イヤホンに届きます">
          <span>{s.voiceMethod === 'ios_announce_notifications' ? '通知の読み上げ（Siri）' : s.voiceMethod}</span>
        </Field>
      </Card>

      <Card title="乗り換え通知">
        <Field label={`通知タイミング：到着の${s.notifyBeforeMin}分前`}>
          <input type="range" min={1} max={5} value={s.notifyBeforeMin} onChange={(e) => app.setSettings({ notifyBeforeMin: Number(e.target.value) })} />
        </Field>
        <label className="switch">
          <input type="checkbox" checked={s.alightingNotify} onChange={(e) => app.setSettings({ alightingNotify: e.target.checked })} />
          <span>降車前にも通知する</span>
        </label>
        <Field label="乗り換えの歩く速さ">
          <select value={s.walkSpeed} onChange={(e) => app.setSettings({ walkSpeed: e.target.value as WalkSpeed })}>
            <option value="slow">ゆっくり</option>
            <option value="normal">標準</option>
            <option value="fast">速め</option>
          </select>
        </Field>
        <Field label="遅延を知らせる基準">
          <select value={s.delayCriterion} onChange={(e) => app.setSettings({ delayCriterion: e.target.value as DelayCriterion })}>
            <option value="missed_or_5min">乗り継げないとき、または到着が5分以上遅れるとき</option>
            <option value="missed_only">乗り継げないときだけ</option>
          </select>
        </Field>
        <Field label="通知に入れる情報" note="経路データにない項目は自動で省きます">
          <div className="row wrap">
            {([['platform', '番線'], ['transferWalk', '乗換時間'], ['exit', '出口']] as const).map(([k, label]) => (
              <label key={k} className="switch">
                <input type="checkbox" checked={s.includeInfo[k]} onChange={(e) => app.setSettings({ includeInfo: { ...s.includeInfo, [k]: e.target.checked } })} />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </Field>
      </Card>

      <Card title="お店提案">
        <Field label="お昼の時間帯" required>
          <div className="row">
            <input type="time" value={L.windowStart} onChange={(e) => app.setLunchSettings({ windowStart: e.target.value })} />
            <span>〜</span>
            <input type="time" value={L.windowEnd} onChange={(e) => app.setLunchSettings({ windowEnd: e.target.value })} />
          </div>
        </Field>
        <Field label="予算の上限（円）" required>
          <input type="number" step={100} min={0} value={L.budgetMaxYen} onChange={(e) => app.setLunchSettings({ budgetMaxYen: Number(e.target.value) })} />
        </Field>
        <Field label="提案する曜日" note="祝日は除きます">
          <div className="chips">
            {(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as Weekday[]).map((d) => (
              <button
                key={d}
                className={L.weekdays.includes(d) ? 'chip on' : 'chip'}
                aria-pressed={L.weekdays.includes(d)}
                onClick={() => app.setLunchSettings({ weekdays: L.weekdays.includes(d) ? L.weekdays.filter((x) => x !== d) : [...L.weekdays, d] })}
              >
                {WEEKDAY_LABEL[d]}
              </button>
            ))}
          </div>
        </Field>
        <Field label="お店提案の頻度">
          <select value={L.frequency} onChange={(e) => app.setLunchSettings({ frequency: e.target.value as LunchFrequency })}>
            <option value="daily">毎日</option>
            <option value="twice_weekly">週2回（火・木）</option>
            <option value="off">止める</option>
          </select>
        </Field>
        <GenreChips />
        <Field label="除外したいジャンル・キーワード" note="アレルギーなどの安全面は保証できません。最後はお店で確認してください">
          <input defaultValue={L.excludeKeywords.join('、')} onBlur={(e) => app.setLunchSettings({ excludeKeywords: list(e.target.value) })} placeholder="例：辛い、えび" />
        </Field>
        <Field label={`歩いてよい時間：片道${L.walkMaxMin}分（雨の日は${L.walkMaxMinRain}分）`}>
          <input type="range" min={3} max={15} value={L.walkMaxMin} onChange={(e) => app.setLunchSettings({ walkMaxMin: Number(e.target.value) })} />
        </Field>
        <Field label="同じ店を出さない期間（日）">
          <input type="number" min={0} max={30} value={L.noRepeatDays} onChange={(e) => app.setLunchSettings({ noRepeatDays: Number(e.target.value) })} />
        </Field>
        <Field label="食事にかける時間（分）">
          <input type="number" min={10} max={90} step={5} value={L.mealMin} onChange={(e) => app.setLunchSettings({ mealMin: Number(e.target.value) })} />
        </Field>
        <Field label="お昼の予定と見なす語">
          <input defaultValue={L.lunchEventWords.join('、')} onBlur={(e) => app.setLunchSettings({ lunchEventWords: list(e.target.value) })} />
        </Field>
      </Card>

      <SavingsSettings />

      <Card title="通知文">
        <Link to="/settings/templates" className="btn block">通知文を確認する</Link>
      </Card>

      <Card title="データ">
        <Field label="記録の保存期間（日）" note="位置そのもの・移動の軌跡は保存しません">
          <input type="number" min={7} max={365} value={s.retentionDays} onChange={(e) => app.setSettings({ retentionDays: Number(e.target.value) })} />
        </Field>
        {confirmDelete === 0 && <button className="btn danger block" onClick={() => setConfirmDelete(1)}>記録を削除</button>}
        {confirmDelete === 1 && (
          <div className="actions">
            <span>移動・お昼の記録と「出さない店」をすべて削除します。</span>
            <button className="btn" onClick={() => setConfirmDelete(0)}>やめる</button>
            <button className="btn danger" onClick={() => setConfirmDelete(2)}>次へ</button>
          </div>
        )}
        {confirmDelete === 2 && (
          <div className="actions">
            <span>本当に削除しますか？元に戻せません。</span>
            <button className="btn" onClick={() => setConfirmDelete(0)}>やめる</button>
            <button className="btn danger" onClick={() => { app.clearRecords(); setConfirmDelete(0); }}>削除する</button>
          </div>
        )}
      </Card>

      <MockControls onChange={() => setAgentKey((k) => k + 1)} />
    </div>
  );
}

function MockControls({ onChange }: { onChange: () => void }) {
  const app = useApp();
  const [cfg, setCfg] = useState<MockAgentConfig>(loadMockAgent());
  const save = (next: MockAgentConfig) => {
    saveMockAgent(next);
    setCfg(next);
    onChange();
  };
  const lunch = cfg.lunch;
  return (
    <Card title="動作確認（モック）">
      <MockNote>相方エージェントから届く情報を手動で切り替えます。本番では表示しません。</MockNote>
      <label className="switch"><input type="checkbox" checked={cfg.connected} onChange={(e) => save({ ...cfg, connected: e.target.checked })} /><span>相方エージェントと連携中</span></label>
      <label className="switch"><input type="checkbox" checked={cfg.calendarGranted} onChange={(e) => save({ ...cfg, calendarGranted: e.target.checked })} /><span>カレンダーの許可あり</span></label>
      <label className="switch"><input type="checkbox" checked={cfg.serviceStatusAvailable} onChange={(e) => save({ ...cfg, serviceStatusAvailable: e.target.checked })} /><span>運行情報を取得できる</span></label>
      <label className="switch"><input type="checkbox" checked={lunch.awayFromHome} onChange={(e) => save({ ...cfg, lunch: { ...lunch, awayFromHome: e.target.checked } })} /><span>自宅から離れている</span></label>
      <label className="switch"><input type="checkbox" checked={lunch.hasLunchEvent} onChange={(e) => save({ ...cfg, lunch: { ...lunch, hasLunchEvent: e.target.checked } })} /><span>お昼に予定がある</span></label>
      <label className="switch"><input type="checkbox" checked={lunch.raining} onChange={(e) => save({ ...cfg, lunch: { ...lunch, raining: e.target.checked } })} /><span>雨</span></label>
      <div className="row wrap">
        <button className="btn small" onClick={() => { app.setLunchToday(undefined); onChange(); }}>今日のお昼提案をやり直す</button>
        <button className="btn small" onClick={() => { resetMockAgent(); setCfg(loadMockAgent()); onChange(); }}>モックを初期化</button>
        <button className="btn small danger" onClick={() => { resetMockAgent(); app.resetAll(); }}>アプリを初期状態に戻す</button>
      </div>
    </Card>
  );
}
