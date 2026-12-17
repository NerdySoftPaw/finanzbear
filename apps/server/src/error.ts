// API errors: `{ "error": "…" }` with the matching status, like the Rust server.
export class AppError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 500,
    message: string,
    readonly detail?: string,
  ) {
    super(message);
  }
}

export const unauthorized = () => new AppError(401, "Nicht angemeldet");
export const forbidden = () => new AppError(403, "Keine Berechtigung");
export const notFound = () => new AppError(404, "Nicht gefunden");
export const badRequest = (msg: string) => new AppError(400, msg);
export const internal = (detail: string) => new AppError(500, "Interner Fehler", detail);
