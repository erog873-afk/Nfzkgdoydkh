-- Таблицы для server.js. Безопасно запускать повторно (IF NOT EXISTS).
CREATE TABLE IF NOT EXISTS ma_users (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL DEFAULT '',
  photo      TEXT NOT NULL DEFAULT '',
  stars      NUMERIC(14,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ma_users_stars_idx ON ma_users (stars DESC);

CREATE TABLE IF NOT EXISTS ma_stars_log (
  id         BIGSERIAL PRIMARY KEY,
  user_id    TEXT NOT NULL,
  delta      NUMERIC(14,2) NOT NULL,
  reason     TEXT NOT NULL,
  ref        TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ma_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ma_tasks (
  id     TEXT PRIMARY KEY,
  title  TEXT NOT NULL,
  url    TEXT NOT NULL,
  reward NUMERIC(14,2) NOT NULL,
  icon   TEXT NOT NULL DEFAULT '',
  pos    BIGSERIAL
);

CREATE TABLE IF NOT EXISTS ma_user_tasks (
  user_id    TEXT NOT NULL,
  task_id    TEXT NOT NULL REFERENCES ma_tasks(id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  done_at    TIMESTAMPTZ,
  PRIMARY KEY (user_id, task_id)
);

CREATE TABLE IF NOT EXISTS ma_checks (
  code       TEXT PRIMARY KEY,
  reward     NUMERIC(14,2) NOT NULL,
  max_uses   INTEGER NOT NULL,
  used       INTEGER NOT NULL DEFAULT 0,
  channel    TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ma_check_claims (
  code       TEXT NOT NULL REFERENCES ma_checks(code) ON DELETE CASCADE,
  user_id    TEXT NOT NULL,
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (code, user_id)
);

-- Инвентарь NFT-подарков (gifts.js). depositor_id = кто прислал подарок.
CREATE TABLE IF NOT EXISTS ma_nft_items (
  id               BIGSERIAL PRIMARY KEY,
  owned_gift_id    TEXT NOT NULL UNIQUE,
  collection_id    TEXT,
  gift_name        TEXT,
  gift_number      INTEGER,
  model_name       TEXT,
  model_rarity     TEXT,
  symbol_name      TEXT,
  backdrop_name    TEXT,
  thumb_file_id    TEXT,
  backdrop_colors  TEXT,
  can_transfer     BOOLEAN NOT NULL DEFAULT false,
  transfer_stars   INTEGER NOT NULL DEFAULT 0,
  next_transfer_at BIGINT,
  depositor_id     TEXT,
  status           TEXT NOT NULL DEFAULT 'IN_VAULT', -- IN_VAULT | WITHDRAWING | WITHDRAWN | SOLD | GONE
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ma_nft_items_dep_idx ON ma_nft_items (depositor_id, status);
