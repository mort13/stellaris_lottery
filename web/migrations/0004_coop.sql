-- Co-op: a player can invite partners (the Worker allows up to three) to run
-- their empire with them. Partners share the player's seat and lot, so they
-- aren't in the players table and take no part in the draws.

ALTER TABLE players ADD COLUMN coop_token TEXT;  -- secret part of the player's co-op link; made when they first need it

CREATE TABLE partners (
  session_id  TEXT NOT NULL,
  user_id     TEXT NOT NULL REFERENCES users(id),
  captain_id  TEXT NOT NULL,                    -- the player whose seat and lot the partner shares
  joined_at   INTEGER NOT NULL,
  PRIMARY KEY (session_id, user_id),
  FOREIGN KEY (session_id, captain_id) REFERENCES players(session_id, user_id) ON DELETE CASCADE
);
CREATE INDEX partners_by_captain ON partners(session_id, captain_id);
CREATE INDEX partners_by_user ON partners(user_id);
