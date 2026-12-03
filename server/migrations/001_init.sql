-- 001_init: 生活サポート サーバーの初期スキーマ
-- MVP は単一ユーザー前提（docs/architecture.md 3章）。
-- 位置の座標・移動の軌跡はどのテーブルにも保存しない（企画書の方針）。
-- pg-boss は自分のスキーマ（pgboss）を自動で作るため、ここでは扱わない。

-- 設定（1行だけ）。中身は共有パッケージの AppSettings をそのまま JSON で持つ
CREATE TABLE settings (
  id          smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  data        jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Web Push の購読（端末ごと）
CREATE TABLE push_subscriptions (
  endpoint         text PRIMARY KEY,
  p256dh           text NOT NULL,
  auth             text NOT NULL,
  user_agent       text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  last_success_at  timestamptz,
  failure_count    integer NOT NULL DEFAULT 0
);

-- 移動プラン（詳細設計 2-1）。終了後も通知の記録と評価のために残す
CREATE TABLE trips (
  trip_id                    text PRIMARY KEY,
  service_date               date NOT NULL,                 -- 4:00 区切りの日付
  legs                       jsonb NOT NULL,
  transfers                  jsonb NOT NULL,
  destination                jsonb NOT NULL,
  delay_min                  integer NOT NULL DEFAULT 0,    -- 最後に反映した遅れ（分）
  state                      text NOT NULL DEFAULT 'scheduled'
                               CHECK (state IN ('scheduled', 'watching', 'riding', 'finished', 'stopped')),
  alighting_notify           boolean NOT NULL,
  notify_before_min          smallint NOT NULL CHECK (notify_before_min BETWEEN 1 AND 5),
  departs_at                 timestamptz NOT NULL,
  arrives_at                 timestamptz NOT NULL,
  registered_at              timestamptz NOT NULL DEFAULT now(),
  registered_during_day_off  boolean NOT NULL DEFAULT false, -- 「全部お休み」の後に登録した移動か（4-3）
  last_correction_at         timestamptz,                   -- 相方エージェントの補正を最後に受けた時刻
  corrected_by_location      boolean NOT NULL DEFAULT false,
  stopped_at                 timestamptz,
  feedback_value             text CHECK (feedback_value IN ('good', 'off')),
  feedback_reason            text CHECK (feedback_reason IN ('too_early', 'too_late', 'not_delivered'))
);
CREATE INDEX trips_service_date_idx ON trips (service_date);

-- 通知の予約と記録（詳細設計 4-4）
CREATE TABLE notifications (
  id            text PRIMARY KEY,                       -- 例: t_20261203_1203_ab12cd:transfer:新宿
  trip_id       text REFERENCES trips (trip_id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN (
                  'transfer_before', 'alight_before', 'delay_missed', 'delay_late', 'lunch', 'lunch_continue', 'test')),
  priority      smallint NOT NULL CHECK (priority BETWEEN 0 AND 3),
  station       text,
  service_date  date NOT NULL,
  scheduled_at  timestamptz NOT NULL,                   -- 予約時刻（遅れで後ろ倒しされる）
  status        text NOT NULL DEFAULT 'scheduled'
                  CHECK (status IN ('scheduled', 'sent', 'skipped', 'cancelled', 'failed')),
  sent_at       timestamptz,
  skip_reason   text,
  delay_min     integer,                                -- 送った時点の遅れ（分）
  payload       jsonb NOT NULL,                         -- RenderedNotification（タイトル・本文・URL）
  job_id        text,                                   -- pg-boss のジョブ。後ろ倒しのたびに入れ替わる
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_trip_idx ON notifications (trip_id);
CREATE INDEX notifications_day_status_idx ON notifications (service_date, status);

-- 今日はお休み（詳細設計 4-3）。日付ごとに1行。期限は翌 4:00
CREATE TABLE day_off (
  service_date  date PRIMARY KEY,
  scope         text NOT NULL CHECK (scope IN ('all', 'lunch_only')),
  until         timestamptz NOT NULL,
  source        text NOT NULL DEFAULT 'web' CHECK (source IN ('web', 'agent')),
  set_at        timestamptz NOT NULL DEFAULT now()
);

-- 相方エージェントの連携状態（1行だけ）
CREATE TABLE agent_status (
  id            smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  location      text NOT NULL DEFAULT 'unknown' CHECK (location IN ('always', 'while_using', 'denied', 'unknown')),
  calendar      text NOT NULL DEFAULT 'unknown' CHECK (calendar IN ('granted', 'denied', 'unknown')),
  last_seen_at  timestamptz
);

-- お昼の提案の記録（3-4）。API は次の段階で追加する
CREATE TABLE lunch_records (
  service_date    date PRIMARY KEY,
  shops           jsonb NOT NULL,
  chosen_shop_id  text,
  reaction        text NOT NULL DEFAULT 'none' CHECK (reaction IN ('chosen', 'viewed', 'declined', 'none')),
  created_at      timestamptz NOT NULL DEFAULT now()
);
