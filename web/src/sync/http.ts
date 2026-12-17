// HTTP access to the finanzbear server: the web app is served by the server itself
// (same origin, session cookie).

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Network failure (offline, server unreachable) – as opposed to an HTTP error. */
export class NetworkError extends Error {}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = { "x-finanzbear": "1" };
  if (init.body !== undefined) headers["content-type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      credentials: "same-origin",
    });
  } catch (e) {
    throw new NetworkError(String(e));
  }
  if (!res.ok) {
    let message = res.statusText;
    try {
      message = (await res.json()).error ?? message;
    } catch {
      /* not JSON */
    }
    throw new HttpError(res.status, message);
  }
  return res.json() as Promise<T>;
}

/** Raw request (binary upload or download) with the same auth as `api`. */
export async function apiRaw(path: string, init: { method?: string; body?: Blob; contentType?: string } = {}): Promise<Response> {
  const headers: Record<string, string> = { "x-finanzbear": "1" };
  if (init.contentType) headers["content-type"] = init.contentType;
  let res: Response;
  try {
    res = await fetch(path, { method: init.method ?? "GET", headers, body: init.body, credentials: "same-origin" });
  } catch (e) {
    throw new NetworkError(String(e));
  }
  if (!res.ok) {
    let message = res.statusText;
    try {
      message = (await res.json()).error ?? message;
    } catch {
      /* not JSON */
    }
    throw new HttpError(res.status, message);
  }
  return res;
}

export function wsUrl(path: string): string {
  return window.location.origin.replace(/^http/, "ws") + path;
}

/** Browser: full page redirect through Cloudflare Access to the login endpoint. */
export function webLoginUrl(): string {
  const next = encodeURIComponent(window.location.pathname + window.location.search);
  return `/auth/login?next=${next}`;
}
