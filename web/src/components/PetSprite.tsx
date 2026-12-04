// 貯金キャラ「こがねまる」の絵（docs/savings-game-layer-design.md 12章）。
// v1 は SVG のシンプルなベクター絵：丸い体＋コイン模様、金とクリーム色。
// キャラの見た目（ステージ・最終形態のフォーム・着せ替え・表情）は、すべてこのコンポーネントで描く。
// 絵柄を差し替えるときは、このファイルだけを変えればよい。
import type { PetForm, PetStage } from '@life-support/shared';

export type PetMood = 'normal' | 'happy' | 'eating' | 'sleepy';

export interface PetSpriteProps {
  stage: PetStage;
  form?: PetForm | null;
  hat?: string | null;
  accessory?: string | null;
  mood?: PetMood;
  size?: number;
  /** 読み上げ用の説明（省略時は飾りとして扱う） */
  label?: string;
  /** シルエット（ずかんの未入手） */
  silhouette?: boolean;
  className?: string;
}

const C = {
  gold: '#E9B730',
  goldDark: '#B8860B',
  cream: '#FFF3D1',
  line: '#7A5A12',
  eye: '#3A2A10',
  cheek: '#F4A3A3',
  red: '#D9534F',
  blue: '#4A7FC1',
  green: '#5E9E5A',
};

interface Geo {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}

/** ステージ・フォームごとの体の大きさ */
function geometry(stage: PetStage, form?: PetForm | null): Geo {
  if (stage === 0) return { cx: 60, cy: 68, rx: 28, ry: 36 };
  if (stage === 1) return { cx: 60, cy: 78, rx: 24, ry: 22 };
  if (stage === 2) return { cx: 60, cy: 74, rx: 29, ry: 27 };
  if (stage === 3) return { cx: 60, cy: 72, rx: 31, ry: 29 };
  if (stage === 4) return { cx: 60, cy: 70, rx: 33, ry: 31 };
  if (form === 'round') return { cx: 60, cy: 70, rx: 40, ry: 36 };
  return { cx: 60, cy: 68, rx: 35, ry: 33 };
}

/** コイン模様（1枚） */
function Coin({ x, y, r }: { x: number; y: number; r: number }) {
  return (
    <g>
      <circle cx={x} cy={y} r={r} fill={C.gold} stroke={C.goldDark} strokeWidth={1.2} />
      <circle cx={x} cy={y} r={r * 0.62} fill="none" stroke={C.goldDark} strokeWidth={0.9} />
      <path d={`M${x} ${y - r * 0.38} V${y + r * 0.38}`} stroke={C.goldDark} strokeWidth={1.1} strokeLinecap="round" />
    </g>
  );
}

function Egg({ g }: { g: Geo }) {
  const { cx, cy, rx, ry } = g;
  return (
    <g className="pet-wobble">
      <ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill={C.cream} stroke={C.line} strokeWidth={2} />
      {/* 金色のジグザグ模様 */}
      <path
        d={`M${cx - rx + 2} ${cy + 2} l7 -7 l7 7 l7 -7 l7 7 l7 -7 l7 7 l7 -7 l7 7`}
        fill="none"
        stroke={C.gold}
        strokeWidth={4}
        strokeLinejoin="round"
      />
      <Coin x={cx - 10} y={cy - 16} r={6} />
      <Coin x={cx + 12} y={cy + 18} r={7} />
    </g>
  );
}

function Face({ g, mood }: { g: Geo; mood: PetMood }) {
  const ex = Math.max(8, g.rx * 0.32);
  const ey = g.cy - g.ry * 0.18;
  const eye = (x: number) => {
    if (mood === 'happy') return <path d={`M${x - 4} ${ey + 1} q4 -5 8 0`} fill="none" stroke={C.eye} strokeWidth={2.2} strokeLinecap="round" />;
    if (mood === 'sleepy') return <path d={`M${x - 4} ${ey} h8`} stroke={C.eye} strokeWidth={2.2} strokeLinecap="round" />;
    return (
      <g>
        <circle cx={x} cy={ey} r={3.4} fill={C.eye} />
        <circle cx={x + 1.1} cy={ey - 1.2} r={1.1} fill="#fff" />
      </g>
    );
  };
  const my = ey + 9;
  return (
    <g>
      {eye(g.cx - ex)}
      {eye(g.cx + ex)}
      <ellipse cx={g.cx - ex - 5} cy={ey + 6} rx={4} ry={2.6} fill={C.cheek} opacity={0.8} />
      <ellipse cx={g.cx + ex + 5} cy={ey + 6} rx={4} ry={2.6} fill={C.cheek} opacity={0.8} />
      {mood === 'eating' ? (
        <ellipse cx={g.cx} cy={my + 1} rx={4} ry={4.5} fill={C.eye} />
      ) : (
        <path d={`M${g.cx - 4} ${my} q4 4 8 0`} fill="none" stroke={C.eye} strokeWidth={2} strokeLinecap="round" />
      )}
      {mood === 'sleepy' && (
        <text x={g.cx + g.rx - 4} y={g.cy - g.ry} fontSize={10} fill={C.line} fontWeight={700}>z z</text>
      )}
    </g>
  );
}

function Body({ g, stage, form }: { g: Geo; stage: PetStage; form?: PetForm | null }) {
  const { cx, cy, rx, ry } = g;
  const safe = stage === 5 && form === 'safe';
  const limbs = stage >= 3;
  return (
    <g>
      {stage === 5 && form === 'legend' && (
        <g>
          <circle cx={cx} cy={cy} r={rx + 16} fill={C.gold} opacity={0.18} />
          <circle cx={cx} cy={cy} r={rx + 9} fill={C.gold} opacity={0.22} />
        </g>
      )}
      {stage === 5 && form === 'express' && (
        <g stroke={C.goldDark} strokeWidth={2.4} strokeLinecap="round" opacity={0.7}>
          <path d={`M${cx - rx - 16} ${cy - 8} h10`} />
          <path d={`M${cx - rx - 20} ${cy + 2} h13`} />
          <path d={`M${cx - rx - 15} ${cy + 12} h9`} />
        </g>
      )}
      {limbs && (
        <g fill={C.cream} stroke={C.line} strokeWidth={1.8}>
          <ellipse cx={cx - rx + 1} cy={cy + 4} rx={6} ry={9} transform={`rotate(25 ${cx - rx + 1} ${cy + 4})`} />
          <ellipse cx={cx + rx - 1} cy={cy + 4} rx={6} ry={9} transform={`rotate(-25 ${cx + rx - 1} ${cy + 4})`} />
          <ellipse cx={cx - rx * 0.45} cy={cy + ry - 1} rx={8} ry={5} />
          <ellipse cx={cx + rx * 0.45} cy={cy + ry - 1} rx={8} ry={5} />
        </g>
      )}
      {safe ? (
        <rect x={cx - rx} y={cy - ry} width={rx * 2} height={ry * 2} rx={16} fill={C.cream} stroke={C.line} strokeWidth={2} />
      ) : (
        <ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill={C.cream} stroke={C.line} strokeWidth={2} />
      )}
      {/* 頭の金色のとんがり（あかちゃん以降） */}
      <path
        d={`M${cx - 6} ${cy - ry + 2} q6 ${stage === 5 && form === 'express' ? -16 : -11} ${stage === 5 && form === 'express' ? 16 : 12} -6`}
        fill={C.gold}
        stroke={C.goldDark}
        strokeWidth={1.4}
      />
      {/* コイン模様：ステージが上がるほど増える */}
      {safe ? (
        <g>
          <circle cx={cx} cy={cy + ry * 0.4} r={10} fill={C.gold} stroke={C.goldDark} strokeWidth={1.4} />
          {[0, 60, 120, 180, 240, 300].map((a) => (
            <path key={a} d={`M${cx} ${cy + ry * 0.4 - 7} v3`} stroke={C.goldDark} strokeWidth={1.3} transform={`rotate(${a} ${cx} ${cy + ry * 0.4})`} />
          ))}
          <circle cx={cx} cy={cy + ry * 0.4} r={2.4} fill={C.goldDark} />
        </g>
      ) : (
        <Coin x={cx} y={cy + ry * 0.42} r={stage >= 2 ? 8 : 6} />
      )}
      {stage >= 2 && (
        <g>
          <Coin x={cx - rx * 0.62} y={cy + ry * 0.18} r={4.2} />
          <Coin x={cx + rx * 0.62} y={cy + ry * 0.18} r={4.2} />
        </g>
      )}
      {stage >= 4 && (
        <g>
          {/* おとな：首飾り */}
          <path d={`M${cx - rx * 0.5} ${cy + ry * 0.05} q${rx * 0.5} ${ry * 0.3} ${rx} 0`} fill="none" stroke={C.goldDark} strokeWidth={1.6} />
          <path d={`M${cx} ${cy + ry * 0.12} l4 5 l-4 5 l-4 -5 z`} fill={C.blue} stroke={C.line} strokeWidth={1} />
        </g>
      )}
      {stage === 5 && form === 'round' && <ellipse cx={cx} cy={cy + ry * 0.75} rx={rx * 0.55} ry={3} fill={C.gold} opacity={0.4} />}
      {stage === 5 && form === 'legend' && (
        <path
          d={`M${cx} ${cy - ry * 0.62} l2.6 5.2 5.8 0.8 -4.2 4 1 5.8 -5.2 -2.8 -5.2 2.8 1 -5.8 -4.2 -4 5.8 -0.8 z`}
          fill="#FFD84D"
          stroke={C.goldDark}
          strokeWidth={1}
        />
      )}
      {stage === 5 && form === 'express' && (
        <path d={`M${cx - rx + 4} ${cy - ry * 0.55} q${rx - 4} -8 ${rx * 2 - 8} 0`} fill="none" stroke={C.red} strokeWidth={4} strokeLinecap="round" />
      )}
    </g>
  );
}

function Hat({ g, id }: { g: Geo; id: string }) {
  const top = g.cy - g.ry;
  const { cx } = g;
  if (id === 'ribbon') {
    const x = cx + g.rx * 0.45;
    const y = top + 6;
    return (
      <g>
        <path d={`M${x} ${y} l-10 -7 v14 z`} fill={C.red} stroke={C.line} strokeWidth={1.2} />
        <path d={`M${x} ${y} l10 -7 v14 z`} fill={C.red} stroke={C.line} strokeWidth={1.2} />
        <circle cx={x} cy={y} r={3} fill={C.red} stroke={C.line} strokeWidth={1.2} />
      </g>
    );
  }
  if (id === 'straw_hat') {
    return (
      <g>
        <ellipse cx={cx} cy={top + 3} rx={g.rx * 0.9} ry={5} fill="#E8C872" stroke={C.line} strokeWidth={1.4} />
        <path d={`M${cx - 14} ${top + 2} q0 -16 14 -16 q14 0 14 16 z`} fill="#E8C872" stroke={C.line} strokeWidth={1.4} />
        <path d={`M${cx - 14} ${top - 1} h28`} stroke={C.red} strokeWidth={3} />
      </g>
    );
  }
  if (id === 'crown') {
    return (
      <path
        d={`M${cx - 14} ${top + 2} v-12 l7 6 l7 -10 l7 10 l7 -6 v12 z`}
        fill="#FFD84D"
        stroke={C.goldDark}
        strokeWidth={1.4}
        strokeLinejoin="round"
      />
    );
  }
  return null;
}

function Accessory({ g, id }: { g: Geo; id: string }) {
  const { cx, cy, rx, ry } = g;
  if (id === 'scarf') {
    const y = cy + ry * 0.05;
    return (
      <g>
        <path d={`M${cx - rx * 0.8} ${y} q${rx * 0.8} ${ry * 0.32} ${rx * 1.6} 0`} fill="none" stroke={C.red} strokeWidth={6} strokeLinecap="round" />
        <path d={`M${cx + rx * 0.45} ${y + 6} l4 12 l6 -2 l-4 -11 z`} fill={C.red} stroke={C.line} strokeWidth={1} />
      </g>
    );
  }
  if (id === 'glasses') {
    const ex = Math.max(8, rx * 0.32);
    const ey = cy - ry * 0.18;
    return (
      <g fill="none" stroke={C.eye} strokeWidth={1.6}>
        <circle cx={cx - ex} cy={ey} r={6} />
        <circle cx={cx + ex} cy={ey} r={6} />
        <path d={`M${cx - ex + 6} ${ey} h${ex * 2 - 12}`} />
      </g>
    );
  }
  if (id === 'bowtie') {
    const y = cy + ry * 0.12;
    return (
      <g>
        <path d={`M${cx} ${y} l-10 -6 v12 z`} fill={C.blue} stroke={C.line} strokeWidth={1.2} />
        <path d={`M${cx} ${y} l10 -6 v12 z`} fill={C.blue} stroke={C.line} strokeWidth={1.2} />
        <circle cx={cx} cy={y} r={2.6} fill={C.blue} stroke={C.line} strokeWidth={1.2} />
      </g>
    );
  }
  return null;
}

export function PetSprite({ stage, form, hat, accessory, mood = 'normal', size = 120, label, silhouette, className }: PetSpriteProps) {
  const g = geometry(stage, form);
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 120 120"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={`pet-sprite ${mood === 'happy' || mood === 'eating' ? 'pet-bounce' : ''} ${className ?? ''}`}
      style={silhouette ? { filter: 'brightness(0) opacity(0.25)' } : undefined}
    >
      <ellipse cx={60} cy={112} rx={g.rx * 0.8} ry={4} fill="#000" opacity={0.08} />
      {stage === 0 ? (
        <Egg g={g} />
      ) : (
        <>
          <Body g={g} stage={stage} form={form} />
          <Face g={g} mood={mood} />
          {accessory && <Accessory g={g} id={accessory} />}
        </>
      )}
      {hat && <Hat g={g} id={hat} />}
    </svg>
  );
}
