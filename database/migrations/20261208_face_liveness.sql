CREATE TABLE IF NOT EXISTS face_liveness_challenges (
    session_key TEXT PRIMARY KEY,
    challenge_id UUID NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('left', 'right')),
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS face_liveness_challenges_expires_idx
    ON face_liveness_challenges (expires_at);

ALTER TABLE face_liveness_challenges ENABLE ROW LEVEL SECURITY;
