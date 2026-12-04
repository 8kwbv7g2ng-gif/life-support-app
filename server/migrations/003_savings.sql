-- 003_savings: 52週貯金チャレンジ（docs/savings-challenge-design.md 5章）
-- 銀行連携や送金はしない。記録とリマインドだけを持つ。

CREATE TABLE savings_challenges (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mode         text NOT NULL CHECK (mode IN ('increment', 'decrement', 'flat')),
  base_amount  integer NOT NULL CHECK (base_amount BETWEEN 1 AND 10000),
  weekday      smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),     -- 0=日曜
  notify_time  text NOT NULL CHECK (notify_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  started_on   date NOT NULL,                                          -- 第1週の貯金日
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'abandoned')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  ended_at     timestamptz
);
-- 実施中は1つだけ
CREATE UNIQUE INDEX savings_challenges_one_active ON savings_challenges ((true)) WHERE status = 'active';

-- 週ごとの記録。未記録は行なしで表す
CREATE TABLE savings_entries (
  challenge_id  bigint NOT NULL REFERENCES savings_challenges (id) ON DELETE CASCADE,
  week_no       smallint NOT NULL CHECK (week_no BETWEEN 1 AND 52),
  status        text NOT NULL CHECK (status IN ('done', 'skipped')),
  recorded_at   timestamptz NOT NULL,
  PRIMARY KEY (challenge_id, week_no)
);

-- 通知の種類を追加（週次リマインド・未記録フォロー・節目・完走。いずれも優先度3）
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN (
  'transfer_before', 'alight_before', 'delay_missed', 'delay_late', 'lunch', 'lunch_continue',
  'savings_weekly', 'savings_followup', 'savings_milestone', 'savings_complete', 'test'));
CREATE INDEX notifications_savings_idx ON notifications (kind, status) WHERE kind LIKE 'savings_%';
