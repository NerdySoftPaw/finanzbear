-- Onboarding tours a user has seen (welcome, per-tab tips, "new in version x").
CREATE TABLE user_tours (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tour    TEXT NOT NULL,
    seen_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, tour)
);
