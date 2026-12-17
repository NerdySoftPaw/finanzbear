-- Monthly snapshots ("Monatsstände") of each plan's key figures.
CREATE TABLE snapshots (
    plan_id    TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    month      TEXT NOT NULL, -- YYYY-MM
    data       TEXT NOT NULL, -- JSON (kostenplaner_core::history::Snapshot)
    created_at INTEGER NOT NULL,
    PRIMARY KEY (plan_id, month)
);
