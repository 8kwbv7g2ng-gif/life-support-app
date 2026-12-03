// 実装の切り替え口。いまはすべてモック。
// サーバー実装後は VITE_API_BASE を設定し、API 経由の実装（未作成）に差し替える。
import type { Services } from './interfaces';
import { mockRoutes } from './mock/mockRoutes';
import { mockShops } from './mock/mockShops';
import { mockPush } from './mock/mockPush';
import { mockAgent } from './mock/mockAgent';

export const services: Services = {
  routes: mockRoutes,
  shops: mockShops,
  push: mockPush,
  agent: mockAgent,
  isMock: true,
};
