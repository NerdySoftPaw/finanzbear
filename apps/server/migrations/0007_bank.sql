-- Bank access via Enable Banking (PSD2). Started authorisations wait for the
-- bank's redirect; the state is single-use.
CREATE TABLE bank_auth (
    state         TEXT PRIMARY KEY,
    plan_id       TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    account       TEXT NOT NULL,
    user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    aspsp_name    TEXT NOT NULL,
    aspsp_country TEXT NOT NULL,
    created_at    INTEGER NOT NULL
);

-- One bank account per finanzbear account (person id or 'joint').
CREATE TABLE bank_links (
    plan_id       TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    account       TEXT NOT NULL,
    user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_id    TEXT NOT NULL,
    account_uid   TEXT NOT NULL,
    aspsp_name    TEXT NOT NULL,
    aspsp_country TEXT NOT NULL,
    iban          TEXT NOT NULL DEFAULT '',
    valid_until   INTEGER NOT NULL,
    -- First day fetched (transactions before it are not known).
    synced_from   TEXT,
    last_sync     INTEGER,
    last_error    TEXT,
    created_at    INTEGER NOT NULL,
    PRIMARY KEY (plan_id, account)
);
