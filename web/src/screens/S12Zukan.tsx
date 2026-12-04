// S12 ずかん（docs/savings-game-layer-design.md 8章）
// 進化フォーム（卒業したもの。まだのものはシルエット）、集めたアイテム、卒業アルバム（卒業証書は PNG で保存できる）
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../state/AppState';
import { Badge, Card, PageHeader } from '../components/ui';
import { PetSprite } from '../components/PetSprite';
import { ItemArt } from '../components/ItemArt';
import {
  FORM_HINT,
  FORM_LABEL,
  SAVINGS_MODE_LABEL,
  STAGE_LABEL,
  formatSavingsDate,
  formatYenExact,
  type AlbumEntry,
  type Zukan,
} from '@life-support/shared';

export function S12Zukan() {
  const app = useApp();
  const [z, setZ] = useState<Zukan | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  // チャレンジ・記録・アイテムが変わったら読み直す
  const key = `${app.savings.current?.challenge.id}:${app.savings.current?.summary.recordedWeeks}:${app.savings.pet?.items.length}:${app.savings.ended.length}`;
  useEffect(() => {
    void app.loadZukan().then(setZ);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return (
    <div>
      <PageHeader title="ずかん" back={<Link to="/" className="back">‹ ホーム</Link>} />
      {!z ? (
        <p className="muted">読み込んでいます…</p>
      ) : (
        <>
          <Card title={`進化フォーム（${z.forms.filter((f) => f.obtained).length}／${z.forms.length}）`}>
            <ul className="zukan-grid">
              {z.forms.map((f) => (
                <li key={f.form}>
                  <PetSprite stage={5} form={f.form} size={84} silhouette={!f.obtained} label={f.obtained ? FORM_LABEL[f.form] : 'まだ見つけていないフォーム'} />
                  <strong>{f.obtained ? FORM_LABEL[f.form] : '？？？'}</strong>
                  <small className="muted">{f.obtained ? `${f.count}回 卒業` : FORM_HINT[f.form]}</small>
                </li>
              ))}
            </ul>
            <p className="hint">卒業すると、次の年は新しいたまごから。ずかんは引き継がれます。</p>
          </Card>

          <Card title={`アイテム（${z.items.filter((i) => i.obtained).length}／${z.items.length}）`}>
            <ul className="zukan-grid small">
              {z.items.map(({ item, obtained }) => (
                <li key={item.id} className={obtained ? '' : 'locked'}>
                  <ItemArt id={item.id} kind={item.kind} size={48} />
                  <small>{obtained ? item.name : '？？？'}</small>
                </li>
              ))}
            </ul>
          </Card>

          <Card title="卒業アルバム">
            {z.albums.length === 0 && <p className="muted">まだ記録がありません。</p>}
            <ul className="list">
              {z.albums.map((a) => (
                <li key={a.challengeId}>
                  <div className="row space">
                    <span>
                      <strong>{a.name}</strong>　{formatSavingsDate(a.startedOn)}から
                    </span>
                    <Badge tone={a.graduated ? 'ok' : a.status === 'active' ? 'info' : 'neutral'}>
                      {a.graduated ? '卒業' : a.status === 'active' ? '育成中' : '中断'}
                    </Badge>
                  </div>
                  <small className="muted">
                    {SAVINGS_MODE_LABEL[a.mode]} {formatYenExact(a.baseAmount)}・累計 {formatYenExact(a.total)}・済 {a.doneWeeks}週・
                    {a.form ? FORM_LABEL[a.form] : STAGE_LABEL[a.stage]}・なかよし Lv.{a.affectionLevel}
                  </small>
                  {a.graduated && (
                    <button className="btn small block" onClick={() => setOpen(open === a.challengeId ? null : a.challengeId)}>
                      {open === a.challengeId ? '卒業証書をとじる' : '卒業証書を見る'}
                    </button>
                  )}
                  {open === a.challengeId && <Certificate a={a} />}
                </li>
              ))}
            </ul>
          </Card>
        </>
      )}
    </div>
  );
}

/** 卒業証書（1年の記録まとめ）。PNG として保存・共有できる */
function Certificate({ a }: { a: AlbumEntry }) {
  const ref = useRef<SVGSVGElement>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const end = a.endedAt ? new Date(a.endedAt) : null;

  const save = async () => {
    if (!ref.current) return;
    try {
      const blob = await svgToPng(ref.current, 2);
      const file = new File([blob], `卒業証書_${a.name}_${a.startedOn}.png`, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: '卒業証書' });
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMsg('画像を保存しました');
    } catch (e) {
      setMsg(`画像にできませんでした（${(e as Error).message}）`);
    }
  };

  return (
    <div className="certificate">
      <svg ref={ref} viewBox="0 0 360 250" width="100%" xmlns="http://www.w3.org/2000/svg" role="img" aria-label={`${a.name}の卒業証書`}>
        <rect x={0} y={0} width={360} height={250} fill="#FFF8E6" />
        <rect x={8} y={8} width={344} height={234} fill="none" stroke="#E9B730" strokeWidth={4} />
        <rect x={14} y={14} width={332} height={222} fill="none" stroke="#B8860B" strokeWidth={1} />
        <text x={180} y={44} textAnchor="middle" fontSize={22} fontWeight={700} fill="#7A5A12">卒業証書</text>
        <svg x={20} y={66} width={120} height={120} viewBox="0 0 120 120">
          <PetSprite stage={5} form={a.form} size={120} />
        </svg>
        <text x={150} y={86} fontSize={15} fontWeight={700} fill="#3A2A10">{a.name}（{a.form ? FORM_LABEL[a.form] : ''}）</text>
        <text x={150} y={110} fontSize={12} fill="#3A2A10">{SAVINGS_MODE_LABEL[a.mode]}・基本額 {formatYenExact(a.baseAmount)}</text>
        <text x={150} y={130} fontSize={12} fill="#3A2A10">{formatSavingsDate(a.startedOn)}から52週</text>
        <text x={150} y={150} fontSize={12} fill="#3A2A10">貯金した週 {a.doneWeeks}週・お昼寝 {a.skippedWeeks}週</text>
        <text x={150} y={170} fontSize={12} fill="#3A2A10">なかよし Lv.{a.affectionLevel}</text>
        <text x={150} y={196} fontSize={18} fontWeight={700} fill="#7A5A12">合計 {formatYenExact(a.total)}</text>
        <text x={180} y={228} textAnchor="middle" fontSize={10} fill="#7A5A12">
          1年間、ごはんをありがとう。{end ? `${end.getFullYear()}年${end.getMonth() + 1}月${end.getDate()}日` : ''}
        </text>
      </svg>
      <button className="btn small block" onClick={save}>画像として保存・共有</button>
      {msg && <small className="muted">{msg}</small>}
    </div>
  );
}

/** SVG を PNG にする（端末内で描くだけ。外部には送らない） */
async function svgToPng(svg: SVGSVGElement, scale: number): Promise<Blob> {
  const vb = svg.viewBox.baseVal;
  const xml = new XMLSerializer().serializeToString(svg);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = vb.width * scale;
  canvas.height = vb.height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas が使えません');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG にできません'))), 'image/png'));
}
