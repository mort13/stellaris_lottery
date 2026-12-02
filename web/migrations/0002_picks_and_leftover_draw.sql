-- Players can lock in one ethic option and one origin; the rest of their lot
-- goes back into the pool. An optional second "leftover" draw deals that pool to
-- players who joined after the first draw.

ALTER TABLE sessions ADD COLUMN leftover_at INTEGER;        -- unix ms: leftover draw for late joiners (NULL = none)
ALTER TABLE sessions ADD COLUMN leftover_drawn_at INTEGER;  -- set once, when the leftover draw ran

ALTER TABLE players ADD COLUMN round INTEGER NOT NULL DEFAULT 1;  -- 1 = first draw, 2 = joined late, leftover draw
ALTER TABLE players ADD COLUMN pick_ethic INTEGER;                -- 0-based index into the lot's ethic options
ALTER TABLE players ADD COLUMN pick_origin TEXT;
ALTER TABLE players ADD COLUMN locked_at INTEGER;                 -- set once; the pick can't change after

-- The Gestalt setting becomes a range: the first draw puts a random number from
-- gestalt_min to gestalt_max Gestalt options in play. It replaces the gestalt
-- column (random = 0 to 1, always = 1, never = 0), which is no longer read but
-- stays so the previous version keeps working until the new one is deployed.
ALTER TABLE sessions ADD COLUMN gestalt_min INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN gestalt_max INTEGER NOT NULL DEFAULT 1;
ALTER TABLE sessions ADD COLUMN gestalt_count INTEGER;      -- how many Gestalt options the first draw put in play

UPDATE sessions SET
  gestalt_min = CASE gestalt WHEN 'always' THEN 1 ELSE 0 END,
  gestalt_max = CASE gestalt WHEN 'never' THEN 0 ELSE 1 END;

-- Sessions drawn already: count the Gestalt options that were dealt.
UPDATE sessions SET gestalt_count = (
  SELECT COUNT(*) FROM players p, json_each(p.lot, '$.ethics') e
  WHERE p.session_id = sessions.id AND p.lot IS NOT NULL
    AND json_array_length(e.value) = 1 AND json_extract(e.value, '$[0]') = 'Gestalt Consciousness'
) WHERE drawn_at IS NOT NULL;
