// アイテム（帽子・アクセサリー・家具）の小さな絵。キャラに着せた姿は PetSprite が描く。
// へやでは、家具ごとに決まった位置（FURNITURE_SPOT）に置く（v1 は自由配置なし）
import { PetSprite } from './PetSprite';

const C = { gold: '#E9B730', goldDark: '#B8860B', line: '#7A5A12', red: '#D9534F', green: '#5E9E5A', wood: '#B07A45', pink: '#F2A7B8' };

/** へやの中の家具の位置（へやの viewBox 0 0 320 200 での左上と大きさ） */
export const FURNITURE_SPOT: Record<string, { x: number; y: number; w: number }> = {
  bookshelf: { x: 14, y: 52, w: 70 },
  plant: { x: 262, y: 92, w: 48 },
  lamp: { x: 222, y: 64, w: 40 },
  gold_rug: { x: 90, y: 112, w: 140 },
  cushion: { x: 196, y: 150, w: 54 },
  piggy: { x: 96, y: 136, w: 44 },
};

/** 家具の絵（viewBox 0 0 100 100） */
function Furniture({ id }: { id: string }) {
  switch (id) {
    case 'cushion':
      return (
        <g>
          <ellipse cx={50} cy={62} rx={44} ry={20} fill="#C8524A" stroke={C.line} strokeWidth={2} />
          <circle cx={50} cy={58} r={4} fill={C.gold} />
        </g>
      );
    case 'plant':
      return (
        <g>
          <path d="M34 62 h32 l-5 34 h-22 z" fill={C.wood} stroke={C.line} strokeWidth={2} />
          <path d="M50 62 C30 50 22 30 30 14 C42 24 48 40 50 62 C52 40 58 24 70 14 C78 30 70 50 50 62" fill={C.green} stroke={C.line} strokeWidth={2} />
        </g>
      );
    case 'lamp':
      return (
        <g>
          <path d="M28 12 h44 l12 34 h-68 z" fill="#FFE9A8" stroke={C.line} strokeWidth={2} />
          <path d="M50 46 v40" stroke={C.line} strokeWidth={4} />
          <ellipse cx={50} cy={90} rx={20} ry={6} fill={C.wood} stroke={C.line} strokeWidth={2} />
        </g>
      );
    case 'bookshelf':
      return (
        <g>
          <rect x={10} y={4} width={80} height={92} rx={3} fill={C.wood} stroke={C.line} strokeWidth={2} />
          {[30, 60].map((y) => <path key={y} d={`M10 ${y} h80`} stroke={C.line} strokeWidth={2} />)}
          {[16, 26, 36, 50, 64].map((x, i) => <rect key={x} x={x} y={10} width={8} height={19} fill={[C.red, '#4A7FC1', C.green, C.gold, C.pink][i]} />)}
          {[18, 30, 44].map((x, i) => <rect key={x} x={x} y={40} width={10} height={19} fill={[C.gold, C.green, C.red][i]} />)}
        </g>
      );
    case 'piggy':
      return (
        <g>
          <ellipse cx={50} cy={58} rx={36} ry={28} fill={C.pink} stroke={C.line} strokeWidth={2} />
          <path d="M40 30 h20" stroke={C.line} strokeWidth={4} strokeLinecap="round" />
          <ellipse cx={84} cy={58} rx={8} ry={10} fill="#F7C1CD" stroke={C.line} strokeWidth={2} />
          <circle cx={66} cy={48} r={3} fill={C.line} />
          <path d="M30 84 v10 M64 84 v10" stroke={C.line} strokeWidth={6} strokeLinecap="round" />
        </g>
      );
    case 'gold_rug':
      return (
        <g>
          <ellipse cx={50} cy={50} rx={48} ry={22} fill="#F3D36B" stroke={C.goldDark} strokeWidth={2} />
          <ellipse cx={50} cy={50} rx={36} ry={14} fill="none" stroke={C.goldDark} strokeWidth={1.5} strokeDasharray="4 3" />
        </g>
      );
  }
  return null;
}

/** 一覧用の絵。帽子・アクセサリーは、たまごから出たばかりの姿に着せて見せる */
export function ItemArt({ id, kind, size = 56 }: { id: string; kind: 'hat' | 'accessory' | 'furniture'; size?: number }) {
  if (kind !== 'furniture') {
    return <PetSprite stage={2} hat={kind === 'hat' ? id : null} accessory={kind === 'accessory' ? id : null} size={size} />;
  }
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden>
      <Furniture id={id} />
    </svg>
  );
}

/** へやに置いた家具（へやの SVG の中で使う） */
export function PlacedFurniture({ id }: { id: string }) {
  const spot = FURNITURE_SPOT[id];
  if (!spot) return null;
  return (
    <svg x={spot.x} y={spot.y} width={spot.w} height={spot.w} viewBox="0 0 100 100">
      <Furniture id={id} />
    </svg>
  );
}
