// 外部API（キーが必要）のサーバー側インターフェース。今回は未接続で、呼ぶと 501 を返す。
// 候補：経路検索 = NAVITIME Route API / 駅すぱあと、店舗検索 = ホットペッパー / Google Places（docs/architecture.md 4章）
import type { RouteOption, RouteQuery, Shop } from '@life-support/shared';

export interface RouteSearchProvider {
  readonly configured: boolean;
  search(query: RouteQuery): Promise<RouteOption[]>;
}

export interface ShopSearchProvider {
  readonly configured: boolean;
  search(query: { areaHint: string; radiusM: number; at: string; limit: number }): Promise<Shop[]>;
}

export const notConfiguredRoutes: RouteSearchProvider = {
  configured: false,
  async search() {
    throw new Error('経路検索APIは未接続です');
  },
};

export const notConfiguredShops: ShopSearchProvider = {
  configured: false,
  async search() {
    throw new Error('店舗検索APIは未接続です');
  },
};

/**
 * 店舗検索のモック（店名は架空）。店舗検索 API を契約するまでの仮の実装で、Web のモックと同じ店を返す。
 * 検索の中心（areaHint）は見ない。歩いてよい範囲（radiusM）より少し遠い店まで返し、絞り込みは共有ルールに任せる。
 */
const MOCK_SHOPS: Shop[] = [
  { id: 's1', name: 'そば処 やまぶき', genre: 'そば・うどん', walkMin: 4, priceMaxYen: 1000, closesAt: '15:00', rating: 0.7 },
  { id: 's2', name: '定食 こばやし', genre: '定食', walkMin: 6, priceMaxYen: 1000, closesAt: '14:30', rating: 0.8 },
  { id: 's3', name: 'カレーの店 ひまわり', genre: 'カレー', walkMin: 8, priceMaxYen: 1000, closesAt: '21:00', rating: 0.6 },
  { id: 's4', name: '中華 龍門', genre: '中華', walkMin: 3, priceMaxYen: 900, closesAt: '22:00', rating: 0.5 },
  { id: 's5', name: 'ラーメン 一歩', genre: 'ラーメン', walkMin: 5, priceMaxYen: 950, closesAt: '23:00', rating: 0.7 },
  { id: 's6', name: 'カフェ こもれび', genre: 'カフェ', walkMin: 7, priceMaxYen: 1300, closesAt: '18:00', rating: 0.9 },
  { id: 's7', name: '寿司 まる', genre: '寿司', walkMin: 9, priceMaxYen: 1500, closesAt: '14:00', rating: 0.8 },
  { id: 's8', name: '洋食 キッチンさくら', genre: '洋食', walkMin: 6, closesAt: '15:00', rating: 0.6 }, // 価格帯不明
  { id: 's9', name: '丼 どんぶり亭', genre: '丼', walkMin: 12, priceMaxYen: 800, closesAt: '20:00' }, // 遠い
  { id: 's10', name: 'うどん 讃岐屋', genre: 'そば・うどん', walkMin: 2, priceMaxYen: 700, closesAt: '12:10' }, // もうすぐ閉店
];

export class MockShopSearch implements ShopSearchProvider {
  readonly configured = true;
  readonly mock = true;
  constructor(private readonly shops: Shop[] = MOCK_SHOPS) {}
  async search(q: { areaHint: string; radiusM: number; at: string; limit: number }): Promise<Shop[]> {
    const maxWalk = q.radiusM / 80;
    return this.shops
      .filter((s) => s.walkMin <= maxWalk + 2)
      .slice(0, q.limit)
      .map((s) => ({ ...s, mapUrl: s.mapUrl ?? `https://maps.apple.com/?q=${encodeURIComponent(s.name)}` }));
  }
}
