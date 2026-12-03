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
