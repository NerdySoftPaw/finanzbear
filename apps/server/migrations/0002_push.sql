-- "Ich bin …": which person of the plan a user is (for personal reminders).
ALTER TABLE plan_members ADD COLUMN person_id TEXT;

-- Web push subscriptions (one per browser/device).
CREATE TABLE push_subscriptions (
    endpoint   TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    p256dh     TEXT NOT NULL,
    auth       TEXT NOT NULL,
    lead_days  INTEGER NOT NULL DEFAULT 3,
    user_agent TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
);
CREATE INDEX push_subscriptions_user ON push_subscriptions(user_id);

-- Reminders already delivered (each key once per user and plan).
CREATE TABLE reminders_sent (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    key     TEXT NOT NULL,
    sent_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, plan_id, key)
);
