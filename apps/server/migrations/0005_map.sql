-- Address → coordinates (Nominatim), looked up once per address.
CREATE TABLE geocache (
    query      TEXT PRIMARY KEY,
    lat        REAL,
    lng        REAL,
    created_at INTEGER NOT NULL
);

-- Server-side random secrets (e.g. for signed map tile URLs).
CREATE TABLE server_secrets (
    name  TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
