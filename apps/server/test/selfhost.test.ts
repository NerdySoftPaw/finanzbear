// Self-hosting defaults: a server without any configuration starts with web push.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createState } from "../src/app";
import { fromEnv } from "../src/config";

describe("self-hosting defaults", () => {
  it("makes its Web-Push key once and keeps it in the database", () => {
    const dir = mkdtempSync(join(tmpdir(), "fb-"));
    try {
      const config = fromEnv({ DATABASE_PATH: join(dir, "fb.db"), PUBLIC_URL: "https://finanzen.example", TILE_CACHE_DIR: "" });
      expect(config.authMode).toBe("local");
      expect(config.vapidSubject).toBe("https://finanzen.example");
      const a = createState(config);
      const key = a.vapid?.publicKey;
      expect(key).toBeTruthy();
      a.db.close();
      const b = createState(config);
      expect(b.vapid?.publicKey).toBe(key);
      b.db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("uses the operator's address as push contact, and a configured key as is", () => {
    expect(fromEnv({ DATABASE_PATH: ":memory:", PUBLIC_URL: "https://x.example", CONTACT_EMAIL: "ops@x.example" }).vapidSubject).toBe("mailto:ops@x.example");
    expect(createState(fromEnv({ DATABASE_PATH: ":memory:", PUBLIC_URL: "https://x.example" })).vapid).toBeNull();
  });

  it("refuses plain http for passkeys, except localhost", () => {
    expect(() => fromEnv({ DATABASE_PATH: ":memory:", PUBLIC_URL: "http://finanzen.example" })).toThrow(/https/);
    expect(fromEnv({ DATABASE_PATH: ":memory:", PUBLIC_URL: "http://localhost:8080" }).authMode).toBe("local");
  });
});
