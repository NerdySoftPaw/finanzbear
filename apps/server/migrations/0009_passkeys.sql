-- Own login without Cloudflare Access: passkeys (WebAuthn), sign-up links and the
-- short-lived state of a running passkey ceremony.

CREATE TABLE passkeys (
    id           TEXT PRIMARY KEY,          -- credential id (base64url)
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    public_key   BLOB NOT NULL,             -- COSE public key
    counter      INTEGER NOT NULL DEFAULT 0,
    transports   TEXT NOT NULL DEFAULT '[]',-- JSON array
    name         TEXT NOT NULL,
    created_at   INTEGER NOT NULL,
    last_used_at INTEGER
);
CREATE INDEX passkeys_user ON passkeys(user_id);

-- One-time links that let a person create an account (kind 'invite', for an e-mail)
-- or set up a fresh server (kind 'setup', the code printed to the log).
CREATE TABLE auth_links (
    token_hash TEXT PRIMARY KEY,
    kind       TEXT NOT NULL,               -- 'invite' | 'setup'
    email      TEXT COLLATE NOCASE,         -- invite: the address the account gets
    created_by TEXT REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
);
CREATE INDEX auth_links_email ON auth_links(email);

-- A passkey ceremony between "options" and "verify" (challenge plus what it is for).
CREATE TABLE webauthn_flows (
    id         TEXT PRIMARY KEY,
    kind       TEXT NOT NULL,               -- 'login' | 'register'
    challenge  TEXT NOT NULL,
    data       TEXT NOT NULL,               -- JSON: user, link, e-mail, name, mobile state …
    expires_at INTEGER NOT NULL
);
