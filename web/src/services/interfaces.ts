// 外部依存のインターフェース。
// 外部APIキーが必要な部分（経路検索・店舗検索・Web Push 送信）は、ここに型だけを置き、
// 今はモック実装（services/mock）で画面を動かす。本番ではサーバーAPI経由の実装に差し替える。
// 構成は docs/architecture.md 3〜4章。
import type {
  AgentStatus,
  LunchContext,
  RenderedNotification,
  RouteOption,
  RouteQuery,
  Shop,
} from '@life-support/shared';

/** 経路検索（NAVITIME / 駅すぱあと等）。途中駅の到着時刻は必須（詳細設計 5章 #1） */
export interface RouteSearchProvider {
  search(query: RouteQuery): Promise<RouteOption[]>;
  /** 遅延時の代替経路（再検索の1件目を使う） */
  searchAlternative(query: RouteQuery & { afterTime: string }): Promise<RouteOption | null>;
  suggestStations(prefix: string): Promise<string[]>;
}

export interface ShopSearchQuery {
  /** 位置そのものは画面に持たせない。エージェントかサーバーが解決するエリア名か基準点のID */
  areaHint: string;
  radiusM: number; // 歩いてよい時間 × 80m
  at: string; // HH:MM
  limit: number; // 最大30件
}

/** 店舗検索（ホットペッパー / Google Places 等）。本番は相方エージェントかサーバー経由 */
export interface ShopSearchProvider {
  search(query: ShopSearchQuery): Promise<Shop[]>;
}

export interface PushSubscriptionInfo {
  endpoint: string;
  keys?: { p256dh: string; auth: string };
}

/** Web Push 送信（本番はサーバーの web-push + VAPID）。Webアプリからは「依頼」だけする */
export interface PushSender {
  /** 購読をサーバーへ登録する */
  register(subscription: PushSubscriptionInfo | null): Promise<void>;
  /** すぐに送る（テスト通知・モックの予定送信） */
  sendNow(notification: RenderedNotification): Promise<{ delivered: boolean; reason?: string }>;
}

/** 相方エージェント（iPhone側）から届く情報。本番はサーバーが保持し、Webアプリは読むだけ */
export interface AgentGateway {
  status(): Promise<AgentStatus>;
  lunchContext(): Promise<LunchContext>;
  /** 乗車中の遅れ（分）の補正。null は「位置が取れず時刻表で推定中」 */
  tripCorrection(tripId: string): Promise<{ delayMin: number; correctedAt: string } | null>;
  /** 運行情報。null は「取得できていない」（「遅延なし」と扱わない） */
  serviceStatus(lines: string[]): Promise<{ line: string; delayMin: number }[] | null>;
}

export interface Services {
  routes: RouteSearchProvider;
  shops: ShopSearchProvider;
  push: PushSender;
  agent: AgentGateway;
  isMock: boolean;
}
