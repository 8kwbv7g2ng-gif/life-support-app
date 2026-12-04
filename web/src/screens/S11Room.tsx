// S11 へや（docs/savings-game-layer-design.md 7章・12章）
// キャラの部屋。置いた家具とキャラを表示し、ごほうびポイントでアイテムを交換・着せ替え・配置する
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../state/AppState';
import { Badge, Banner, Card, PageHeader } from '../components/ui';
import { PetSprite } from '../components/PetSprite';
import { ItemArt, PlacedFurniture } from '../components/ItemArt';
import {
  ITEM_KIND_LABEL,
  SAVINGS_ITEMS,
  itemAvailability,
  type ItemKind,
} from '@life-support/shared';

const KINDS: ItemKind[] = ['hat', 'accessory', 'furniture'];

export function S11Room() {
  const app = useApp();
  const v = app.savings.current;
  const pet = app.savings.pet;
  const [msg, setMsg] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);
  const [name, setName] = useState<string | null>(null);

  if (!v || !pet) {
    return (
      <div>
        <PageHeader title="へや" back={<Link to="/" className="back">‹ ホーム</Link>} />
        <Card>
          <p>実施中のチャレンジがないので、キャラはまだいません。</p>
          <Link to="/settings#savings" className="btn primary block">設定でチャレンジを始める</Link>
        </Card>
      </div>
    );
  }

  const run = async (p: Promise<string | null>, ok: string) => {
    const err = await p;
    setMsg(err ? { tone: 'danger', text: err } : { tone: 'ok', text: ok });
  };
  const owned = (id: string) => pet.items.find((i) => i.itemId === id);

  return (
    <div>
      <PageHeader title={`${pet.name}のへや`} back={<Link to="/" className="back">‹ ホーム</Link>} />

      <div className="room" role="img" aria-label={`${pet.name}のへや。置いている家具：${pet.equipped.furniture.length ? pet.equipped.furniture.map((id) => SAVINGS_ITEMS.find((i) => i.id === id)?.name).join('、') : 'なし'}`}>
        <svg viewBox="0 0 320 200" width="100%">
          <rect x={0} y={0} width={320} height={150} fill="#FFF8E6" />
          <rect x={0} y={150} width={320} height={50} fill="#E9D3A6" />
          <path d="M0 150 H320" stroke="#C9A96A" strokeWidth={2} />
          <rect x={120} y={22} width={80} height={56} rx={4} fill="#CDE7F5" stroke="#B07A45" strokeWidth={4} />
          <path d="M160 22 V78 M120 50 H200" stroke="#B07A45" strokeWidth={3} />
          {pet.equipped.furniture.includes('gold_rug') && <PlacedFurniture id="gold_rug" />}
          {pet.equipped.furniture.filter((id) => id !== 'gold_rug').map((id) => <PlacedFurniture key={id} id={id} />)}
          <svg x={110} y={66} width={110} height={110} viewBox="0 0 120 120">
            <PetSprite stage={pet.stage} form={pet.form} hat={pet.equipped.hat} accessory={pet.equipped.accessory} size={120} />
          </svg>
        </svg>
      </div>

      <Card>
        <div className="row space">
          <span>ごほうびポイント</span>
          <strong className="points">{pet.points.balance}P</strong>
        </div>
        <small className="muted">貯金を記録するとたまります（ごはん1回 10P＋100円ごとに1P）。実際のお金とは関係ありません。</small>
        {pet.points.balance < 0 && <p className="hint">記録を取り消したため、ポイントがマイナスです。持っているアイテムはそのまま使えます。</p>}
      </Card>

      {msg && <Banner tone={msg.tone}>{msg.text}</Banner>}

      {KINDS.map((kind) => (
        <Card key={kind} title={ITEM_KIND_LABEL[kind]}>
          <ul className="item-list">
            {SAVINGS_ITEMS.filter((i) => i.kind === kind).map((item) => {
              const have = owned(item.id);
              const avail = itemAvailability(item, { milestones: v.summary.milestones, owned: pet.items, balance: pet.points.balance });
              return (
                <li key={item.id} className={avail === 'locked' ? 'locked' : ''}>
                  <ItemArt id={item.id} kind={kind} size={52} />
                  <div className="item-text">
                    <strong>{item.name}</strong>
                    <small className="muted">
                      {item.milestone ? `限定・${item.milestone}%で解放` : `${item.price}P`}
                    </small>
                  </div>
                  {have ? (
                    <button
                      className={have.equipped ? 'btn small primary' : 'btn small'}
                      aria-pressed={have.equipped}
                      onClick={() =>
                        run(
                          app.equipItem(item.id, !have.equipped),
                          have.equipped
                            ? `${item.name}を${kind === 'furniture' ? 'しまいました' : '外しました'}`
                            : `${item.name}を${kind === 'furniture' ? '置きました' : '着けました'}`,
                        )
                      }
                    >
                      {kind === 'furniture' ? (have.equipped ? '置いている' : '置く') : have.equipped ? '着けている' : '着ける'}
                    </button>
                  ) : avail === 'locked' ? (
                    <Badge>まだ</Badge>
                  ) : (
                    <button
                      className="btn small"
                      disabled={avail === 'short'}
                      onClick={() => run(app.buyItem(item.id), `${item.name}を手に入れました`)}
                    >
                      {item.price === 0 ? 'もらう' : avail === 'short' ? 'ポイント不足' : '交換する'}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      ))}

      <Card title="なまえ">
        <div className="row">
          <input
            value={name ?? pet.name}
            maxLength={12}
            onChange={(e) => setName(e.target.value)}
            aria-label="キャラの名前（12文字まで）"
          />
          <button
            className="btn"
            disabled={!name || !name.trim() || name.trim() === pet.name}
            onClick={async () => {
              await run(app.renamePet(name!.trim()), `名前を「${name!.trim()}」にしました`);
              setName(null);
            }}
          >
            変える
          </button>
        </div>
        <small className="muted">候補：こがねまる／まめちょき／コバン</small>
      </Card>
    </div>
  );
}
