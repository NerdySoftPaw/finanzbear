// API errors: `{ "error": "…" }` with the matching status, like the Rust server.
// The text is resolved when the answer is written (app.ts: the user's language, else
// Accept-Language); `message` is the German text (logs, tests).
import type { Lang } from "@finanzbear/core";
import { text, type Key, type Text } from "./messages";

export class AppError extends Error {
  readonly text: Text;
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 500,
    /** A text per language, or a fixed string (e.g. passed on from another service). */
    message: Text | string,
    readonly detail?: string,
  ) {
    super(typeof message === "string" ? message : message("de"));
    this.text = typeof message === "string" ? () => message : message;
  }
}

type Params = Parameters<typeof text>[1];

export const unauthorized = () => new AppError(401, text("err.unauthorized"));
export const forbidden = () => new AppError(403, text("err.forbidden"));
export const notFound = () => new AppError(404, text("err.notFound"));
export const badRequest = (key: Key, params?: Params) => new AppError(400, text(key, params));
export const internal = (detail: string) => new AppError(500, text("err.internal"), detail);

/** The text of any error in `lang` (AppError translated, others as they are). */
export const errorText = (e: unknown, lang: Lang): string => (e instanceof AppError ? e.text(lang) : typeof e === "string" ? e : String((e as Error)?.message ?? e));
