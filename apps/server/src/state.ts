import type { Config } from "./config";
import type { Db } from "./db";
import type { AccessVerifier } from "./auth";
import type { Hub } from "./sync";
import type { Apns } from "./apns";
import type { Vapid } from "./push";

export interface State {
  db: Db;
  config: Config;
  access: AccessVerifier;
  hub: Hub;
  vapid: Vapid | null;
  apns: Apns | null;
  /** Outgoing HTTP (replaceable in tests). */
  fetch: typeof fetch;
}

/** `fetch` with the Rust client's 15 s timeout. */
export const httpFetch: typeof fetch = (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(15_000) });
