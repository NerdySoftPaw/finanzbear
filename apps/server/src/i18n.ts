// Language on the server: answers follow the request (the user's stored language, else
// Accept-Language); push notifications and reminders follow the recipient's stored language.
// Messages: i18n.t from @finanzbear/core with catalogs registered by the server modules.
import { i18n, langFromHeader, normLang, type Lang } from "@finanzbear/core";
import type { Context } from "hono";
import type { State } from "./state";

export type { Lang };

/** Stored language of a user (German when not set). */
export function userLang(s: State, userId: string): Lang {
  const r = s.db.get<{ lang: string | null }>("SELECT lang FROM users WHERE id = ?", userId);
  return normLang(r?.lang ?? "de");
}

// The user authUser found for a request (so errors thrown later answer in their language).
const signedIn = new WeakMap<Request, string>();
export const rememberUser = (c: Context, userId: string) => void signedIn.set(c.req.raw, userId);

/** Language for an answer: the signed-in user's (given, or found by authUser), else the browser's. */
export function reqLang(s: State, c: Context, userId?: string | null): Lang {
  userId ??= signedIn.get(c.req.raw);
  if (userId) {
    const r = s.db.get<{ lang: string | null }>("SELECT lang FROM users WHERE id = ?", userId);
    if (r?.lang) return normLang(r.lang);
  }
  return langFromHeader(c.req.header("accept-language"));
}

export const t = i18n.t;
