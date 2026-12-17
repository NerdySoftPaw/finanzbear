CREATE TABLE users (
    id         TEXT PRIMARY KEY,
    email      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name       TEXT NOT NULL,
    created_at INTEGER NOT NULL
);

-- Session tokens are stored hashed (sha256); kind = web | desktop.
CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

-- One-time codes for the desktop loopback login.
CREATE TABLE login_codes (
    code_hash  TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
);

CREATE TABLE plans (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES users(id),
    created_at INTEGER NOT NULL,
    -- last sequence number handed out for this plan's entities
    seq        INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE plan_members (
    plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role    TEXT NOT NULL, -- owner | member
    PRIMARY KEY (plan_id, user_id)
);

CREATE TABLE invites (
    plan_id    TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    email      TEXT NOT NULL COLLATE NOCASE,
    invited_by TEXT NOT NULL REFERENCES users(id),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (plan_id, email)
);

-- Synced entities (person, cost, income, debt). data and field_ts are JSON
-- objects; field_ts holds the last-writer-wins timestamp of every field.
CREATE TABLE entities (
    plan_id     TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL,
    id          TEXT NOT NULL,
    data        TEXT NOT NULL,
    field_ts    TEXT NOT NULL,
    deleted     INTEGER NOT NULL DEFAULT 0,
    created_seq INTEGER NOT NULL,
    seq         INTEGER NOT NULL,
    updated_by  TEXT,
    updated_at  INTEGER NOT NULL,
    PRIMARY KEY (plan_id, kind, id)
);
CREATE INDEX entities_seq ON entities(plan_id, seq);

-- Idempotency: an op that arrives twice (retry after reconnect) is applied once.
CREATE TABLE applied_ops (
    plan_id    TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    op_id      TEXT NOT NULL,
    applied_at INTEGER NOT NULL,
    PRIMARY KEY (plan_id, op_id)
);
