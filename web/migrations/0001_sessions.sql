-- Everyone signs in with Discord. A user row is created on first sign-in and
-- refreshed on every later one.
CREATE TABLE users (
  id            TEXT PRIMARY KEY,                 -- Discord user id
  username      TEXT NOT NULL,                    -- Discord @username
  display_name  TEXT NOT NULL,                    -- Discord display name, falls back to username
  avatar        TEXT,                             -- Discord avatar hash
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

-- A signed-in browser. The cookie holds a random token; only its hash is stored.
CREATE TABLE logins (
  token_hash  TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX logins_by_user ON logins(user_id);

-- A lottery session, owned by the user who opened it.
CREATE TABLE sessions (
  id                 TEXT PRIMARY KEY,          -- public id, used in the invite link
  host_id            TEXT NOT NULL REFERENCES users(id),
  name               TEXT NOT NULL,
  draw_at            INTEGER NOT NULL,          -- unix ms: sign-ups close, lots are drawn
  reveal_at          INTEGER NOT NULL,          -- unix ms: players can see their lot
  ruleset            TEXT NOT NULL DEFAULT 'vanilla',  -- vanilla | evolved
  options_per_player INTEGER NOT NULL DEFAULT 3,       -- ethic combinations per player
  gestalt            TEXT NOT NULL DEFAULT 'random',   -- random | always | never
  drawn_at           INTEGER,                   -- set once, when the lottery ran
  created_at         INTEGER NOT NULL
);
CREATE INDEX sessions_by_host ON sessions(host_id, drawn_at);

-- One seat per Discord account per session.
CREATE TABLE players (
  session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id),
  joined_at   INTEGER NOT NULL,
  lot         TEXT,                             -- JSON, written by the draw
  seen_at     INTEGER,                          -- first time the player opened their revealed lot
  PRIMARY KEY (session_id, user_id)
);
CREATE INDEX players_by_user ON players(user_id);
