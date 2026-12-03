// 実装の切り替え口。
// - 既定（VITE_API_MODE 未設定）：すべてモック。サーバーなしで画面が一通り動く
// - VITE_API_MODE=server：設定・移動・お休み・履歴・Web Push はサーバーへ。
//   経路検索・店舗検索は外部APIが未接続のため、どちらのモードでもモック
import type { Services } from './interfaces';
import { serverMode } from './api';
import { apiPush } from './apiPush';
import { mockRoutes } from './mock/mockRoutes';
import { mockShops } from './mock/mockShops';
import { mockPush } from './mock/mockPush';
import { mockAgent } from './mock/mockAgent';
import { serverAgent } from './serverAgent';

export const services: Services = {
  routes: mockRoutes,
  shops: mockShops,
  push: serverMode ? apiPush : mockPush,
  agent: serverMode ? serverAgent : mockAgent,
  isMock: !serverMode,
};

export { serverMode };
