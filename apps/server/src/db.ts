// SQLite via node:sqlite (synchronous: a transaction can't interleave with other
// requests). Schema and migrations stay those of the Rust server, including its
// `_sqlx_migrations` bookkeeping, so either server can run on the same file.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";

export type Param = SQLInputValue;
export type Row = Record<string, unknown>;

export const MIGRATIONS_DIR = join(import.meta.dirname, "../migrations");

export class Db {
  readonly raw: DatabaseSync;
  private cache = new Map<string, StatementSync>();
  private depth = 0;

  constructor(path: string, migrationsDir = MIGRATIONS_DIR) {
    const memory = path === ":memory:";
    this.raw = new DatabaseSync(path);
    // WAL is required by Litestream; Litestream itself takes care of checkpointing.
    this.raw.exec(`PRAGMA journal_mode = ${memory ? "MEMORY" : "WAL"}; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;`);
    migrate(this, migrationsDir);
  }

  private stmt(sql: string): StatementSync {
    let s = this.cache.get(sql);
    if (!s) this.cache.set(sql, (s = this.raw.prepare(sql)));
    return s;
  }
  get<T = Row>(sql: string, ...params: Param[]): T | undefined {
    return this.stmt(sql).get(...params) as T | undefined;
  }
  all<T = Row>(sql: string, ...params: Param[]): T[] {
    return this.stmt(sql).all(...params) as T[];
  }
  run(sql: string, ...params: Param[]): { changes: number } {
    const r = this.stmt(sql).run(...params);
    return { changes: Number(r.changes) };
  }
  /** Runs `fn` in a transaction (nested calls join the outer one). */
  tx<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.raw.exec("BEGIN IMMEDIATE");
    this.depth++;
    try {
      const out = fn();
      this.raw.exec("COMMIT");
      return out;
    } catch (e) {
      this.raw.exec("ROLLBACK");
      throw e;
    } finally {
      this.depth--;
    }
  }
  close() {
    this.raw.close();
  }
}

export const now = () => Math.floor(Date.now() / 1000);

/** Applies missing migrations and records them exactly like sqlx does (version, description, SHA-384). */
function migrate(db: Db, dir: string) {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS _sqlx_migrations (
    version BIGINT PRIMARY KEY,
    description TEXT NOT NULL,
    installed_on TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    success BOOLEAN NOT NULL,
    checksum BLOB NOT NULL,
    execution_time BIGINT NOT NULL
)`);
  const applied = new Map(db.all<{ version: number; checksum: Uint8Array; success: number }>("SELECT version, checksum, success FROM _sqlx_migrations").map((r) => [Number(r.version), r]));
  const files = readdirSync(dir)
    .filter((f) => /^\d+_.+\.sql$/.test(f))
    .sort();
  for (const f of files) {
    const version = Number(f.slice(0, f.indexOf("_")));
    const description = f.slice(f.indexOf("_") + 1, -4).replaceAll("_", " ");
    const sql = readFileSync(join(dir, f));
    const checksum = createHash("sha384").update(sql).digest();
    const done = applied.get(version);
    if (done) {
      if (!done.success) throw new Error(`Migration ${version} ist unvollständig (dirty)`);
      if (!Buffer.from(done.checksum).equals(checksum)) throw new Error(`Migration ${version} wurde nach dem Anwenden verändert`);
      continue;
    }
    const start = process.hrtime.bigint();
    db.tx(() => {
      db.raw.exec(sql.toString("utf8"));
      db.run(
        "INSERT INTO _sqlx_migrations (version, description, success, checksum, execution_time) VALUES (?, ?, 1, ?, ?)",
        version,
        description,
        checksum,
        Number(process.hrtime.bigint() - start),
      );
    });
  }
}
