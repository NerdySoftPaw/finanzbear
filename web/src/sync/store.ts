// Live state of one plan: server state + pending changes, WebSocket push,
// offline cache and automatic resync. Components read it via `usePlan`.
import { cache } from "./cache";
import { api, HttpError, NetworkError, wsUrl } from "./http";
import { diff, enqueue, lostFields, mergeServer, viewOf } from "./logic";
import type { Entity, EntityFields, EntityKind, Op, OpsResult, Presence } from "./types";

export type SyncStatus = "connecting" | "online" | "offline" | "unauthorized" | "gone";

export interface Notice {
  id: number;
  text: string;
}

export interface PlanSnapshot {
  /** Server state with pending changes applied (deleted entities included). */
  entities: Entity[];
  status: SyncStatus;
  pending: number;
  presence: Presence[];
  notices: Notice[];
  /** Set when the plan was renamed by someone else. */
  name?: string;
  /** False until the cache or the server delivered data. */
  loaded: boolean;
}

const MAX_BATCH = 200;
const FIELD_LABELS: Record<string, string> = {
  name: "Bezeichnung",
  amount: "Betrag",
  interval: "Intervall",
  startDate: "Datum",
  endDate: "Ende",
  owner: "Zuordnung",
  category: "Kategorie",
  note: "Notiz",
};

export class PlanStore {
  private server = new Map<string, Entity>();
  private seq = 0;
  private outbox: Op[] = [];
  private inFlight = new Set<string>();
  private ws: WebSocket | null = null;
  private retry = 0;
  private retryTimer: number | undefined;
  private flushTimer: number | undefined;
  private saveTimer: number | undefined;
  private flushing = false;
  private disposed = false;
  private where = "";
  private noticeId = 0;
  private listeners = new Set<() => void>();
  private snapshot: PlanSnapshot = {
    entities: [],
    status: "connecting",
    pending: 0,
    presence: [],
    notices: [],
    loaded: false,
  };

  constructor(
    public readonly planId: string,
    private myUserId: string,
  ) {
    void this.start();
    window.addEventListener("online", this.onOnline);
  }

  // ---------- React integration ----------

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getSnapshot = () => this.snapshot;

  private emit(patch: Partial<PlanSnapshot> = {}) {
    const view = viewOf(this.server, this.outbox);
    this.snapshot = { ...this.snapshot, ...patch, entities: [...view.values()], pending: this.outbox.length };
    for (const l of this.listeners) l();
  }

  private notify(text: string) {
    const id = ++this.noticeId;
    this.emit({ notices: [...this.snapshot.notices, { id, text }] });
    window.setTimeout(() => this.emit({ notices: this.snapshot.notices.filter((n) => n.id !== id) }), 8000);
  }

  // ---------- local changes ----------

  /** Records the difference between the current view and `next` as ops. */
  update(next: { kind: EntityKind; id: string; data: EntityFields }[]) {
    this.write(diff(viewOf(this.server, this.outbox), next));
  }

  /** Records ready-made ops (e.g. changes of a scenario entity). */
  write(ops: Op[]) {
    if (ops.length === 0) return;
    this.outbox = enqueue(this.outbox, ops, this.inFlight);
    void cache.setOutbox(this.planId, this.outbox);
    this.emit();
    window.clearTimeout(this.flushTimer);
    this.flushTimer = window.setTimeout(() => void this.flush(), 300);
  }

  setPresence(where: string) {
    this.where = where;
    this.sendPresence();
  }

  private sendPresence() {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: "presence", where: this.where }));
  }

  // ---------- server sync ----------

  private async start() {
    const [cached, outbox] = await Promise.all([cache.getPlan(this.planId), cache.getOutbox(this.planId)]);
    if (this.disposed) return;
    if (cached) {
      mergeServer(this.server, cached.entities);
      this.seq = cached.seq;
    }
    this.outbox = outbox ?? [];
    this.emit({ loaded: !!cached });
    this.connect();
  }

  private persist() {
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      void cache.setPlan(this.planId, { seq: this.seq, entities: [...this.server.values()] });
    }, 300);
  }

  private applyServer(entities: Entity[], seq?: number) {
    const changed = mergeServer(this.server, entities);
    if (seq !== undefined && seq > this.seq) this.seq = seq;
    if (changed || seq !== undefined) this.persist();
    return changed;
  }

  private handleError(e: unknown) {
    if (e instanceof HttpError && e.status === 401) {
      this.emit({ status: "unauthorized" });
    } else if (e instanceof HttpError && e.status === 404) {
      this.emit({ status: "gone" });
    } else {
      if (!(e instanceof NetworkError)) console.error(e);
      this.ws?.close();
      this.emit({ status: "offline", presence: [] });
      this.scheduleReconnect();
    }
  }

  private async catchUp() {
    const r = await api<{ seq: number; entities: Entity[] }>(`/api/plans/${this.planId}/changes?since=${this.seq}`);
    this.applyServer(r.entities, r.seq);
    this.emit({ loaded: true });
  }

  async flush(): Promise<void> {
    if (this.flushing || this.disposed || this.snapshot.status !== "online") return;
    const batch = this.outbox.slice(0, MAX_BATCH);
    if (batch.length === 0) return;
    this.flushing = true;
    batch.forEach((op) => this.inFlight.add(op.opId));
    try {
      const r = await api<OpsResult>(`/api/plans/${this.planId}/ops`, { method: "POST", body: { ops: batch } });
      this.applyServer(r.entities);
      const sent = new Set(batch.map((o) => o.opId));
      this.outbox = this.outbox.filter((o) => !sent.has(o.opId));
      await cache.setOutbox(this.planId, this.outbox);
      for (const rej of r.rejected) this.notify(`Eine Änderung wurde vom Server abgelehnt: ${rej.reason}`);
      for (const op of batch) {
        const lost = lostFields(op, this.server, this.outbox);
        if (lost.length > 0) {
          const name = String(this.server.get(`${op.kind}:${op.id}`)?.data.name ?? "");
          const fields = lost.map((f) => FIELD_LABELS[f] ?? f).join(", ");
          this.notify(`„${name}“ (${fields}) wurde inzwischen von jemand anderem geändert – die neuere Änderung gilt.`);
        }
      }
      this.emit();
    } catch (e) {
      this.handleError(e);
    } finally {
      batch.forEach((op) => this.inFlight.delete(op.opId));
      this.flushing = false;
    }
    if (this.outbox.length > 0 && this.snapshot.status === "online") void this.flush();
  }

  private connect() {
    if (this.disposed) return;
    window.clearTimeout(this.retryTimer);
    this.emit({ status: this.snapshot.status === "online" ? "online" : "connecting" });
    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl(`/api/plans/${this.planId}/ws`));
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onmessage = (ev) => this.onMessage(JSON.parse(String(ev.data)));
    ws.onclose = () => {
      if (this.ws !== ws || this.disposed) return;
      this.ws = null;
      if (this.snapshot.status === "online" || this.snapshot.status === "connecting") {
        // The upgrade fails without a valid session: check why before retrying.
        api("/api/me")
          .then(() => {
            this.emit({ status: "offline", presence: [] });
            this.scheduleReconnect();
          })
          .catch((e) => this.handleError(e));
      }
    };
  }

  private async onMessage(msg: { type: string; [k: string]: unknown }) {
    switch (msg.type) {
      case "hello":
        this.retry = 0;
        this.emit({ status: "online" });
        this.sendPresence();
        try {
          await this.catchUp();
          await this.flush();
        } catch (e) {
          this.handleError(e);
        }
        break;
      case "changes":
        if (this.applyServer(msg.entities as Entity[], msg.seq as number)) this.emit();
        break;
      case "resync":
        void this.catchUp().catch((e) => this.handleError(e));
        break;
      case "presence":
        this.emit({ presence: (msg.users as Presence[]).filter((p) => p.userId !== this.myUserId) });
        break;
      case "plan":
        this.emit({ name: msg.name as string });
        break;
      case "deleted":
        this.emit({ status: "gone" });
        break;
    }
  }

  private scheduleReconnect() {
    if (this.disposed) return;
    window.clearTimeout(this.retryTimer);
    const delay = Math.min(30_000, 1000 * 2 ** this.retry);
    this.retry += 1;
    this.retryTimer = window.setTimeout(() => this.connect(), delay);
  }

  private onOnline = () => {
    this.retry = 0;
    if (!this.ws) this.connect();
  };

  /** Forces a reconnect (e.g. after re-login). */
  reconnect() {
    this.retry = 0;
    this.ws?.close();
    this.ws = null;
    this.connect();
  }

  dispose() {
    this.disposed = true;
    window.removeEventListener("online", this.onOnline);
    window.clearTimeout(this.retryTimer);
    window.clearTimeout(this.flushTimer);
    window.clearTimeout(this.saveTimer);
    void cache.setPlan(this.planId, { seq: this.seq, entities: [...this.server.values()] });
    this.ws?.close();
  }
}
