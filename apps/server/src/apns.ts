// Apple Push Notification service for the native iOS app: token-based auth (ES256 JWT from
// the .p8 key), HTTP/2 to api.push.apple.com. Devices live in push_subscriptions with the
// endpoint `apns:<env>:<device token>` – the reminder job treats them like web push.
import { createPrivateKey, sign, type KeyObject } from "node:crypto";
import { connect } from "node:http2";

export type ApnsEnv = "sandbox" | "production";
export type SendResult = "ok" | "gone" | { failed: string };

/** One HTTP/2 request: status and body. Replaceable in tests. */
export type ApnsTransport = (host: string, path: string, headers: Record<string, string>, body: string) => Promise<{ status: number; body: string }>;

const HOSTS: Record<ApnsEnv, string> = { sandbox: "https://api.sandbox.push.apple.com", production: "https://api.push.apple.com" };
/** Apple accepts a provider token for up to an hour and rejects refreshes more often than every 20 min. */
const TOKEN_TTL = 45 * 60;

export const APNS_PREFIX = "apns:";

export function apnsEndpoint(env: ApnsEnv, token: string): string {
  return `${APNS_PREFIX}${env}:${token}`;
}

export function parseApnsEndpoint(endpoint: string): { env: ApnsEnv; token: string } | null {
  const m = /^apns:(sandbox|production):([0-9a-f]{32,200})$/.exec(endpoint);
  return m ? { env: m[1] as ApnsEnv, token: m[2] } : null;
}

const http2Transport: ApnsTransport = (host, path, headers, body) =>
  new Promise((resolve, reject) => {
    const client = connect(host);
    client.on("error", reject);
    const req = client.request({ ":method": "POST", ":path": path, ...headers });
    req.setTimeout(15_000, () => req.close());
    let status = 0;
    let data = "";
    req.on("response", (h) => (status = Number(h[":status"] ?? 0)));
    req.setEncoding("utf8");
    req.on("data", (d: string) => (data += d));
    req.on("end", () => {
      client.close();
      resolve({ status, body: data });
    });
    req.on("error", (e) => {
      client.close();
      reject(e);
    });
    req.end(body);
  });

export class Apns {
  private key: KeyObject;
  private cached: { jwt: string; at: number } | null = null;

  constructor(
    pem: string,
    readonly keyId: string,
    readonly teamId: string,
    readonly topic: string,
    private transport: ApnsTransport = http2Transport,
    private clock: () => number = () => Math.floor(Date.now() / 1000),
  ) {
    // Env files often carry the .p8 with literal "\n".
    this.key = createPrivateKey(pem.includes("\\n") ? pem.replace(/\\n/g, "\n") : pem);
    if (this.key.asymmetricKeyType !== "ec") throw new Error("APNS_KEY: erwartet einen EC-Schlüssel (.p8)");
    if (!/^[A-Z0-9]{10}$/.test(keyId)) throw new Error("APNS_KEY_ID: 10 Zeichen erwartet");
    if (!/^[A-Z0-9]{10}$/.test(teamId)) throw new Error("APNS_TEAM_ID: 10 Zeichen erwartet");
  }

  /** Provider token (JWT, ES256), reused for 45 minutes. */
  jwt(): string {
    const t = this.clock();
    if (this.cached && t - this.cached.at < TOKEN_TTL) return this.cached.jwt;
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const input = `${b64({ alg: "ES256", kid: this.keyId })}.${b64({ iss: this.teamId, iat: t })}`;
    const sig = sign("sha256", Buffer.from(input), { key: this.key, dsaEncoding: "ieee-p1363" }).toString("base64url");
    this.cached = { jwt: `${input}.${sig}`, at: t };
    return this.cached.jwt;
  }

  /** Web push payload ({title, body, tag, url}) as an APNs alert. */
  static payload(p: { title?: string; body?: string; tag?: string; url?: string }): string {
    return JSON.stringify({
      aps: { alert: { title: p.title ?? "finanzbear", body: p.body ?? "" }, sound: "default", ...(p.tag ? { "thread-id": p.tag } : {}) },
      ...(p.url ? { url: p.url } : {}),
    });
  }

  async send(env: ApnsEnv, token: string, payload: unknown): Promise<SendResult> {
    const p = (payload ?? {}) as { title?: string; body?: string; tag?: string; url?: string };
    const headers: Record<string, string> = {
      authorization: `bearer ${this.jwt()}`,
      "apns-topic": this.topic,
      "apns-push-type": "alert",
      "apns-priority": "10",
      "apns-expiration": String(this.clock() + 24 * 3600),
      ...(p.tag ? { "apns-collapse-id": p.tag.slice(0, 64) } : {}),
    };
    try {
      const r = await this.transport(HOSTS[env], `/3/device/${token}`, headers, Apns.payload(p));
      if (r.status === 200) return "ok";
      const reason = (() => {
        try {
          return String((JSON.parse(r.body) as { reason?: string }).reason ?? "");
        } catch {
          return r.body;
        }
      })();
      // Uninstalled app / token of the other environment: drop the device.
      if (r.status === 410 || reason === "BadDeviceToken" || reason === "Unregistered" || reason === "DeviceTokenNotForTopic") return "gone";
      if (reason === "ExpiredProviderToken") this.cached = null;
      return { failed: `APNs ${r.status} ${reason}` };
    } catch (e) {
      return { failed: `APNs: ${(e as Error).message}` };
    }
  }
}
