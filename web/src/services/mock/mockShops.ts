// 店舗検索のモック。店名は架空。
import type { ShopSearchProvider } from '../interfaces';
import type { Shop } from '@life-support/shared';

const SHOPS: Shop[] = [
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

export const mockShops: ShopSearchProvider = {
  async search(q) {
    await new Promise((r) => setTimeout(r, 250));
    const maxWalk = q.radiusM / 80;
    return SHOPS.filter((s) => s.walkMin <= maxWalk + 2)
      .slice(0, q.limit)
      .map((s) => ({ ...s, mapUrl: `https://maps.apple.com/?q=${encodeURIComponent(s.name)}` }));
  },
};
