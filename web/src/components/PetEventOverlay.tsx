// 記録したときの演出：ごはん（給餌）と進化。どの画面で記録しても出る
import { useEffect } from 'react';
import { useApp } from '../state/AppState';
import { PetSprite } from './PetSprite';
import { FORM_LABEL, STAGE_LABEL, formatYenExact } from '@life-support/shared';

const MEAL_ICON: Record<string, string> = { senbei: '🍘', onigiri: '🍙', bento: '🍱', feast: '🍰' };

export function PetEventOverlay() {
  const app = useApp();
  const ev = app.petEvent;
  const pet = app.savings.pet;

  useEffect(() => {
    if (!ev) return;
    const t = setTimeout(() => app.dismissPetEvent(), ev.evolution ? 6000 : 3500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ev]);

  if (!ev || !pet) return null;
  const evo = ev.evolution;
  const graduated = evo?.to === 5;
  return (
    <div className="pet-overlay" role="dialog" aria-live="polite" aria-label={evo ? '進化' : 'ごはん'} onClick={() => app.dismissPetEvent()}>
      <div className={`pet-overlay-card ${evo ? 'evolve' : ''}`}>
        <PetSprite
          stage={pet.stage}
          form={pet.form}
          hat={pet.equipped.hat}
          accessory={pet.equipped.accessory}
          mood={evo ? 'happy' : 'eating'}
          size={150}
        />
        {ev.feed && (
          <p>
            <span aria-hidden className="meal-icon">{MEAL_ICON[ev.feed.id]}</span>
            {pet.name}が{ev.feed.label}（{formatYenExact(ev.feed.amount)}）を食べました。<br />
            <small>ごほうびポイント +{ev.feed.points}P</small>
          </p>
        )}
        {evo && (
          <p className="evolve-text">
            {graduated
              ? `卒業のときがきました。${pet.name}は${pet.form ? FORM_LABEL[pet.form] : STAGE_LABEL[5]}になりました`
              : `${pet.name}が${STAGE_LABEL[evo.to]}に進化しました`}
          </p>
        )}
        <button className="btn small">とじる</button>
      </div>
    </div>
  );
}
