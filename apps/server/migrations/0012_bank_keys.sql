-- Bring your own key: every user's own Enable Banking application (restricted mode
-- only covers the accounts its owner linked). The private key is stored encrypted
-- with BANK_KEY_SECRET (AES-256-GCM), which never lives in the database.
CREATE TABLE bank_keys (
    user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    app_id     TEXT NOT NULL,
    key_enc    TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
