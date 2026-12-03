// S2 経路検索 画面設計 2章
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../state/AppState';
import { Banner, Card, MockNote, PageHeader } from '../components/ui';
import { services } from '../services';
import type { RouteQuery, RouteTimeMode, WalkSpeed } from '@life-support/shared';

const WALK_LABEL: Record<WalkSpeed, string> = { slow: 'ゆっくり', normal: '標準', fast: '速め' };

export function S2RouteSearch() {
  const app = useApp();
  const navigate = useNavigate();
  const last = app.state.lastQuery;
  const [from, setFrom] = useState(last?.from ?? '');
  const [to, setTo] = useState(last?.to ?? '');
  const [mode, setMode] = useState<RouteTimeMode>('now');
  const [time, setTime] = useState('');
  const [walkSpeed, setWalkSpeed] = useState<WalkSpeed>(app.state.settings.walkSpeed);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);
  const results = app.state.searchResults;

  const run = async (q: RouteQuery) => {
    setLoading(true);
    setError(null);
    try {
      const r = await services.routes.search(q);
      app.setSearch(q, r);
      setSearched(true);
    } catch (e) {
      setError(`検索に失敗しました（${String(e)}）`);
    } finally {
      setLoading(false);
    }
  };

  const query = (): RouteQuery => ({ from, to, mode, time: mode === 'now' ? undefined : time, walkSpeed });

  return (
    <div>
      <PageHeader title="経路検索" />
      <Card>
        <StationInput label="出発" value={from} onChange={setFrom} withCurrent />
        <div className="swap-row">
          <button className="btn small" onClick={() => { setFrom(to); setTo(from); }} aria-label="出発と到着を入れ替え">⇅ 入れ替え</button>
        </div>
        <StationInput label="到着" value={to} onChange={setTo} />

        <div className="segmented" role="radiogroup" aria-label="日時">
          <button aria-pressed={mode === 'now'} onClick={() => setMode('now')}>今すぐ</button>
          <button aria-pressed={mode === 'depart_at'} onClick={() => setMode('depart_at')}>出発時刻</button>
          <button aria-pressed={mode === 'arrive_by'} onClick={() => setMode('arrive_by')}>到着時刻</button>
        </div>
        {mode !== 'now' && (
          <label className="field">
            <span>{mode === 'depart_at' ? '出発' : '到着'}時刻</span>
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </label>
        )}
        <label className="field">
          <span>乗り換えの歩く速さ</span>
          <select value={walkSpeed} onChange={(e) => setWalkSpeed(e.target.value as WalkSpeed)}>
            {(Object.keys(WALK_LABEL) as WalkSpeed[]).map((w) => <option key={w} value={w}>{WALK_LABEL[w]}</option>)}
          </select>
        </label>
        <button className="btn primary block" disabled={!from || !to || loading || (mode !== 'now' && !time)} onClick={() => run(query())}>
          {loading ? '検索中…' : '検索'}
        </button>
        <MockNote>経路はダミーです。「渋谷→三鷹」「春日部→新宿」は設計書の例に近い経路、それ以外は架空の経路を返します。</MockNote>
      </Card>

      {error && (
        <Banner tone="danger">
          {error} <button className="btn small" onClick={() => run(query())}>もう一度検索</button>
        </Banner>
      )}

      {searched && !loading && results.length === 0 && !error && (
        <Banner>経路が見つかりませんでした。駅名を確かめて、もう一度検索してください。</Banner>
      )}

      {results.length > 0 && (
        <Card title="検索結果">
          <ul className="list">
            {results.map((r) => (
              <li key={r.id}>
                <button className="route-row" onClick={() => navigate(`/route/${r.id}`)}>
                  <strong className="time-big">{r.dep} → {r.arr}</strong>
                  <span>{r.durationMin}分・乗換{r.transferCount}回{r.fareYen !== undefined && `・${r.fareYen.toLocaleString('ja-JP')}円`}</span>
                  <small>{r.legs.map((l) => l.line).join(' → ')}</small>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {app.state.recentQueries.length > 0 && (
        <Card title="最近の経路">
          <ul className="list">
            {app.state.recentQueries.map((q, i) => (
              <li key={i}>
                <button className="link-row" onClick={() => { setFrom(q.from); setTo(q.to); run({ ...q, mode: 'now', time: undefined }); }}>
                  {q.from} → {q.to} <span aria-hidden>›</span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function StationInput({ label, value, onChange, withCurrent }: { label: string; value: string; onChange: (v: string) => void; withCurrent?: boolean }) {
  const [cands, setCands] = useState<string[]>([]);
  const [focus, setFocus] = useState(false);
  useEffect(() => {
    let c = false;
    services.routes.suggestStations(value).then((r) => !c && setCands(r.filter((x) => x !== value)));
    return () => { c = true; };
  }, [value]);
  return (
    <div className="field">
      <span>{label}</span>
      <div className="row">
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setFocus(true)}
          onBlur={() => setTimeout(() => setFocus(false), 150)}
          placeholder="駅名"
        />
        {withCurrent && (
          // 本番：相方エージェントが現在地の最寄り駅を返す。座標は画面に持たない
          <button className="btn small" onClick={() => onChange('春日部')} title="モック：最寄り駅として春日部を入れます">現在地</button>
        )}
      </div>
      {focus && cands.length > 0 && (
        <ul className="suggest">
          {cands.map((c) => <li key={c}><button onMouseDown={() => onChange(c)}>{c}</button></li>)}
        </ul>
      )}
    </div>
  );
}

