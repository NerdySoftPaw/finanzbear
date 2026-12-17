-- Read-only access tokens per plan: Home Assistant (bearer) and calendar feeds (in the URL).
CREATE TABLE api_tokens (
    token_hash  TEXT PRIMARY KEY,
    plan_id     TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL,          -- 'ha' | 'ical'
    created_at  INTEGER NOT NULL,
    last_used   INTEGER
);
CREATE INDEX api_tokens_plan ON api_tokens(plan_id, user_id);
