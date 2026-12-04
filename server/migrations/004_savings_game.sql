-- 004_savings_game: 貯金キャラ育成ゲームのゲーム層（docs/savings-game-layer-design.md 10章）
-- ステージ・分岐・なかよし度・獲得ポイントは記録（savings_entries）から計算するので持たない。
-- ここに持つのは、記録から出せないもの（名前・なでた回数・買ったアイテム）だけ。

CREATE TABLE savings_pets (
  challenge_id    bigint PRIMARY KEY REFERENCES savings_challenges (id) ON DELETE CASCADE,
  name            text NOT NULL DEFAULT 'こがねまる' CHECK (char_length(name) BETWEEN 1 AND 12),
  pat_count       integer NOT NULL DEFAULT 0 CHECK (pat_count >= 0),
  last_patted_on  date,                                   -- 最後になでた日（4:00 区切り）
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- すでにあるチャレンジにもキャラを用意する
INSERT INTO savings_pets (challenge_id, created_at) SELECT id, created_at FROM savings_challenges;

CREATE TABLE savings_pet_items (
  challenge_id  bigint NOT NULL REFERENCES savings_pets (challenge_id) ON DELETE CASCADE,
  item_id       text NOT NULL,                            -- packages/shared の SAVINGS_ITEMS の ID
  price         integer NOT NULL CHECK (price >= 0),      -- 交換に使ったポイント
  equipped      boolean NOT NULL DEFAULT false,           -- 着けている／部屋に置いている
  acquired_at   timestamptz NOT NULL,
  PRIMARY KEY (challenge_id, item_id)
);
