-- Settings the server makes for itself (e.g. its own Web-Push key on first start), so they
-- live in the database and come along with every backup.
CREATE TABLE server_settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
