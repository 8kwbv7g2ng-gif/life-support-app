-- 002_lunch: お昼の提案（詳細設計 3章）
-- 相方エージェントからは「区分」だけを受け取る（自宅からの距離区分・滞在状態・カレンダーの予定の時刻）。
-- 位置の座標はどのテーブルにも保存しない。

-- 今日の状況（相方エージェントの最新の報告。日付ごとに1行で上書き）
CREATE TABLE lunch_context (
  service_date   date PRIMARY KEY,
  calendar       text NOT NULL CHECK (calendar IN ('granted', 'denied', 'unknown')),
  events         jsonb NOT NULL DEFAULT '[]',   -- 今日の予定（HH:MM・予定名・場所・終日か）
  stay           text NOT NULL CHECK (stay IN ('settled', 'moving', 'unknown')),
  home_distance  text NOT NULL CHECK (home_distance IN ('near', 'away', 'unknown')),
  near_work      boolean NOT NULL DEFAULT false,
  raining        boolean NOT NULL DEFAULT false,
  area_hint      text,                          -- 最寄り駅名などのおおまかな場所（座標ではない）
  received_at    timestamptz NOT NULL
);

-- 判定の記録（1日最大3回。同じ時刻の回を2度判定しないよう主キーで守る。
-- 時刻で区別するので、その日のうちにお昼の時間帯を変えても、新しい時刻で判定される）
CREATE TABLE lunch_checks (
  service_date  date NOT NULL,
  slot          smallint NOT NULL CHECK (slot BETWEEN 0 AND 2),
  check_time    text NOT NULL,                 -- 予定していた判定時刻 HH:MM
  checked_at    timestamptz NOT NULL,
  result        text NOT NULL CHECK (result IN ('suggested', 'no_shops', 'not_met', 'missed')),
  reason        text,
  PRIMARY KEY (service_date, check_time)
);

-- 提案と反応の記録（001 で作ったテーブルに列を足す）
ALTER TABLE lunch_records
  ADD COLUMN source           text NOT NULL DEFAULT 'auto' CHECK (source IN ('auto', 'manual')),
  ADD COLUMN notification_id  text REFERENCES notifications (id) ON DELETE SET NULL,
  ADD COLUMN free_from        text,
  ADD COLUMN free_to          text,
  ADD COLUMN raining          boolean NOT NULL DEFAULT false,
  ADD COLUMN next_event       jsonb,
  ADD COLUMN continue_asked   boolean NOT NULL DEFAULT false,
  ADD COLUMN continue_answer  text CHECK (continue_answer IN ('continue', 'twice_weekly', 'off', 'auto_twice_weekly')),
  ADD COLUMN reacted_at       timestamptz,
  ADD COLUMN followup_done    boolean NOT NULL DEFAULT false;

-- 「この店は出さない」
CREATE TABLE lunch_blocked_shops (
  shop_id     text PRIMARY KEY,
  name        text NOT NULL,
  genre       text,
  blocked_at  timestamptz NOT NULL DEFAULT now()
);
