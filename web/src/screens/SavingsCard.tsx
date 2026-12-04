// S1 ホームの「キャラパネル」（docs/savings-game-design.md 5章、docs/savings-game-layer-design.md 12章）
// チャレンジ実施中だけ出す。キャラ・ステージ・なかよし度・今週の金額・「貯金した（ごはんをあげる）」。
// キャラをタップすると1日1回なでられる。金額の行をタップすると S10
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApp } from '../state/AppState';
import { Badge, Card } from '../components/ui';
import { PetSprite } from '../components/PetSprite';
import { FORM_LABEL, formatSavingsDate, formatYenExact } from '@life-support/shared';

export function SavingsCard() {
  const app = useApp();
  const navigate = useNavigate();
  const v = app.savings.current;
  const pet = app.savings.pet;
  const [note, setNote] = useState<string | null>(null);
  const [petted, setPetted] = useState(false);
  if (!v) return null;
  const week = v.weeks[v.focusWeek - 1];
  const s = v.summary;
  const over = v.currentWeek > 52;

  const pat = async () => {
    if (!pet) return;
    if (!pet.canPat) {
      setNote('今日はもうなでました。また明日なでてください');
      return;
    }
    const err = await app.patPet();
    setPetted(!err);
    setNote(err ?? `${pet.name}がよろこんでいます（なかよし度 +1）`);
  };

  return (
    <Card title="52週貯金" className="pet-panel">
      {pet && (
        <div className="pet-panel-main">
          <button className="pet-tap" onClick={pat} aria-label={`${pet.name}をなでる`}>
            <PetSprite
              stage={pet.stage}
              form={pet.form}
              hat={pet.equipped.hat}
              accessory={pet.equipped.accessory}
              mood={petted ? 'happy' : 'normal'}
              size={112}
            />
          </button>
          <div className="pet-info">
            <strong className="pet-name">{pet.name}</strong>
            <Badge tone="info">{pet.form ? FORM_LABEL[pet.form] : pet.stageLabel}</Badge>
            <p className="pet-affection">
              なかよし Lv.{pet.affection.level}
              <span aria-hidden> {'♥'.repeat(pet.affection.level)}</span>
            </p>
            <small className="muted">{pet.canPat ? 'タップしてなでる（1日1回）' : '今日はなでました'}</small>
          </div>
        </div>
      )}
      {note && <p className="hint" role="status">{note}</p>}

      <button className="savings-row" onClick={() => navigate('/savings')} aria-label="成長の記録（52週の詳細）を開く">
        <span>
          第{v.focusWeek}週／52週
          {v.currentWeek === 0 && <span className="muted">（{formatSavingsDate(v.challenge.startedOn)}から）</span>}
        </span>
        <span>
          今週のごはん <span className="amount">{formatYenExact(week.amount)}</span>
        </span>
        <span>累計 {formatYenExact(s.total)}（目標の{s.percent}%）</span>
      </button>
      {over ? (
        <p className="hint">52週が終わりました。{s.finalWeekRecorded ? '卒業おめでとうございます。' : '記録していない週は、詳細から記録できます。'}</p>
      ) : week.status ? (
        <div className="row space">
          <Badge tone={week.status === 'done' ? 'ok' : 'neutral'}>{week.status === 'done' ? '今週は貯金済み（ごはん済み）' : '今週はスキップ（お昼寝）'}</Badge>
          <button className="btn small" onClick={() => app.recordSavings(week.weekNo, 'none')}>取り消す</button>
        </div>
      ) : (
        <button className="btn primary block" onClick={() => app.recordSavings(week.weekNo, 'done')}>貯金した（ごはんをあげる）</button>
      )}
      <div className="row wrap pet-links">
        <Link to="/savings/room" className="btn small">へや</Link>
        <Link to="/savings/zukan" className="btn small">ずかん</Link>
        <Link to="/savings" className="btn small">成長の記録</Link>
      </div>
    </Card>
  );
}
