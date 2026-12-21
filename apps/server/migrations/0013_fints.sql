-- FinTS on the server (opt-in per connection, moved here from a device): the login (user id,
-- customer id, PIN) and the bank parameters are stored encrypted with BANK_KEY_SECRET. The
-- server fetches the linked accounts about hourly during the day.
CREATE TABLE fints_links (
    id          TEXT PRIMARY KEY,
    plan_id     TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    bank_name   TEXT NOT NULL,
    blz         TEXT NOT NULL,
    url         TEXT NOT NULL,
    secret_enc  TEXT NOT NULL,
    saved_enc   TEXT NOT NULL,
    -- [{iban, accountNumber, name, planAccount}] – which bank account goes where.
    links       TEXT NOT NULL,
    last_sync   INTEGER,
    last_day    TEXT,
    last_error  TEXT,
    -- The bank wants a TAN the server cannot give (not decoupled): no more automatic fetches.
    needs_tan   INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
);
CREATE INDEX fints_links_plan ON fints_links(plan_id);
