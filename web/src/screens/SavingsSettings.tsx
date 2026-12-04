// S7 設定の「52週貯金」（docs/savings-challenge-design.md 3章 S7）
// - 開始：方式・基本額・曜日・通知時刻・開始日を選ぶ
// - 実施中：方式と基本額は変えられない（記録がぶれるため）。曜日と通知時刻は変えられる
// - 終了（達成）／中断（やめる）／リセット（最初から）
import { useState, type ReactNode } from 'react';
import { useApp } from '../state/AppState';
import { Badge, Banner, Card } from '../components/ui';
import {
  SAVINGS_BASE_MAX,
  SAVINGS_BASE_MIN,
  SAVINGS_BASE_PRESETS,
  SAVINGS_DEFAULT_TIME,
  SAVINGS_DEFAULT_WEEKDAY,
  SAVINGS_MODE_HINT,
  SAVINGS_MODE_LABEL,
  WEEKDAY_JA,
  firstSavingsDate,
  formatSavingsDate,
  formatYenExact,
  isValidBaseAmount,
  serviceDate,
  targetTotal,
  type SavingsMode,
  type SavingsStart,
} from '@life-support/shared';
import { Ended } from './S10Savings';

const MODES: SavingsMode[] = ['increment', 'decrement', 'flat'];

function Field({ label, children, note }: { label: string; children: ReactNode; note?: string }) {
  return (
    <div className="field">
      <span>{label}</span>
      {children}
      {note && <small>{note}</small>}
    </div>
  );
}

function WeekdaySelect({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(Number(e.target.value))}>
      {WEEKDAY_JA.map((d, i) => (
        <option key={d} value={i}>{d}曜日</option>
      ))}
    </select>
  );
}

export function SavingsSettings() {
  const app = useApp();
  const v = app.savings.current;
  return (
    <>
      <Card title="52週貯金" id="savings">{v ? <Running /> : <StartForm />}</Card>
      <Ended />
    </>
  );
}

function StartForm() {
  const app = useApp();
  const [mode, setMode] = useState<SavingsMode>('increment');
  const [preset, setPreset] = useState<number | 'custom'>(100);
  const [custom, setCustom] = useState('');
  const [weekday, setWeekday] = useState(SAVINGS_DEFAULT_WEEKDAY);
  const [time, setTime] = useState(SAVINGS_DEFAULT_TIME);
  const [start, setStart] = useState<SavingsStart>('next');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const base = preset === 'custom' ? Number(custom) : preset;
  const valid = isValidBaseAmount(base) && /^\d{2}:\d{2}$/.test(time);
  const today = serviceDate();
  const first = firstSavingsDate(today, weekday, start);

  const submit = async () => {
    setBusy(true);
    setError(await app.startSavings({ mode, baseAmount: base, weekday, notifyTime: time, start }));
    setBusy(false);
  };

  return (
    <>
      <p className="hint">毎週決まった曜日に、その週の金額を貯金して記録します。銀行とはつながず、記録とお知らせだけを行います。</p>
      <Field label="方式" note={SAVINGS_MODE_HINT[mode]}>
        <div className="segmented" role="radiogroup" aria-label="方式">
          {MODES.map((m) => (
            <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>{SAVINGS_MODE_LABEL[m]}</button>
          ))}
        </div>
      </Field>
      <Field label="基本額">
        <div className="chips">
          {SAVINGS_BASE_PRESETS.map((p) => (
            <button key={p} className={preset === p ? 'chip on' : 'chip'} aria-pressed={preset === p} onClick={() => setPreset(p)}>
              {formatYenExact(p)}
            </button>
          ))}
          <button className={preset === 'custom' ? 'chip on' : 'chip'} aria-pressed={preset === 'custom'} onClick={() => setPreset('custom')}>
            カスタム
          </button>
        </div>
        {preset === 'custom' && (
          <input
            type="number"
            inputMode="numeric"
            min={SAVINGS_BASE_MIN}
            max={SAVINGS_BASE_MAX}
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            placeholder={`${SAVINGS_BASE_MIN}〜${SAVINGS_BASE_MAX.toLocaleString('ja-JP')}円`}
            aria-label="基本額（円）"
          />
        )}
        {preset === 'custom' && custom !== '' && !isValidBaseAmount(base) && (
          <small className="error">1〜10,000円の整数で入力してください。</small>
        )}
      </Field>
      {isValidBaseAmount(base) && (
        <p>
          52週の総額 <strong>{formatYenExact(targetTotal(mode, base))}</strong>
          <span className="muted">
            （第1週 {formatYenExact(mode === 'decrement' ? base * 52 : base)}・第52週 {formatYenExact(mode === 'increment' ? base * 52 : base)}）
          </span>
        </p>
      )}
      <Field label="開始日">
        <div className="segmented" role="radiogroup" aria-label="開始日">
          <button aria-pressed={start === 'next'} onClick={() => setStart('next')}>次の貯金曜日から</button>
          <button aria-pressed={start === 'today'} onClick={() => setStart('today')}>今日から</button>
        </div>
      </Field>
      {start === 'next' && (
        <Field label="貯金曜日">
          <WeekdaySelect value={weekday} onChange={setWeekday} />
        </Field>
      )}
      <Field label="お知らせの時刻" note="貯金曜日のこの時刻に「今週のごはんは◯円です」と通知します。2日後までに記録がなければ、もう一度だけお知らせします">
        <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
      </Field>
      <p className="hint">
        第1週は {formatSavingsDate(first.startedOn)}。毎週{WEEKDAY_JA[first.weekday]}曜日が貯金日です。
      </p>
      {error && <Banner tone="danger">{error}</Banner>}
      <button className="btn primary block" disabled={!valid || busy} onClick={submit}>
        {busy ? '始めています…' : 'チャレンジを始める'}
      </button>
    </>
  );
}

function Running() {
  const app = useApp();
  const v = app.savings.current!;
  const c = v.challenge;
  const [confirm, setConfirm] = useState<'complete' | 'abandon' | 'reset' | null>(null);
  const CONFIRM_TEXT = {
    complete: 'チャレンジを達成として終えます。記録は「これまでのチャレンジ」に残ります。',
    abandon: 'チャレンジを中断します。お知らせも止まります。記録は「これまでのチャレンジ」に残ります。',
    reset: '今のチャレンジを中断して、同じ方式・基本額で次の貯金曜日から始め直します。',
  } as const;
  const BUTTON = { complete: '終了（達成）', abandon: '中断（やめる）', reset: 'リセット（最初から）' } as const;

  return (
    <>
      <ul className="status-list">
        <li>方式 <strong>{SAVINGS_MODE_LABEL[c.mode]}</strong>・基本額 <strong>{formatYenExact(c.baseAmount)}</strong> <Badge>実施中は変えられません</Badge></li>
        <li>第1週 {formatSavingsDate(c.startedOn)}・累計 {formatYenExact(v.summary.total)}（{v.summary.percent}%）</li>
      </ul>
      <Field label="貯金曜日" note="変えると、貯金日を前後3日以内の同じ曜日にずらします。記録済みの週はそのままです">
        <WeekdaySelect value={c.weekday} onChange={(weekday) => app.updateSavings({ weekday })} />
      </Field>
      <Field label="お知らせの時刻">
        <input type="time" defaultValue={c.notifyTime} key={c.notifyTime} onBlur={(e) => e.target.value && e.target.value !== c.notifyTime && app.updateSavings({ notifyTime: e.target.value })} />
      </Field>
      {confirm ? (
        <div className="actions">
          <span>{CONFIRM_TEXT[confirm]}</span>
          <button className="btn" onClick={() => setConfirm(null)}>やめる</button>
          <button className={confirm === 'complete' ? 'btn primary' : 'btn danger'} onClick={() => { app.endSavings(confirm); setConfirm(null); }}>
            {BUTTON[confirm]}
          </button>
        </div>
      ) : (
        <div className="row wrap">
          <button className="btn" onClick={() => setConfirm('complete')}>{BUTTON.complete}</button>
          <button className="btn danger" onClick={() => setConfirm('abandon')}>{BUTTON.abandon}</button>
          <button className="btn danger" onClick={() => setConfirm('reset')}>{BUTTON.reset}</button>
        </div>
      )}
    </>
  );
}
