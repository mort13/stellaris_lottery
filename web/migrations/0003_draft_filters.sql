-- Hosts can choose which ethics and origins a session drafts.

ALTER TABLE sessions ADD COLUMN ethics TEXT;            -- JSON array of the single ethics combinations may use; NULL = all
ALTER TABLE sessions ADD COLUMN excluded_origins TEXT;  -- JSON array of origins left out of the draft; NULL = none
