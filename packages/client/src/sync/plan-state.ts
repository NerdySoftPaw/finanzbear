// Headless state of one plan: server entities + pending ops (outbox), what-if overlay and
// edit routing. No I/O: the host (the native app) does HTTP/WebSocket and persistence and
// feeds the results in. Mirrors web/src/sync/store.ts + the project logic of PlanView.tsx.
import { assemble, explode } from "../core";
import { autoAssignChain } from "../import/chain";
import type { Project } from "../types";
import { diff, enqueue, lostFields, mergeServer, viewOf } from "./logic";
import {
  applyScenario,
  applySelected,
  deleteScenarioOp,
  entryField,
  listChanges,
  newScenarioFields,
  routeEdit,
  scenarioChangesFor,
  scenarioOp,
  scenariosOf,
  type Scenario,
} from "./scenario";
import { entityKey, type Entity, type Op, type OpsResult } from "./types";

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

const toMap = (entities: Entity[]) => new Map(entities.map((e) => [entityKey(e.kind, e.id), e]));

export interface PersistedPlan {
  seq: number;
  entities: Entity[];
  outbox: Op[];
}

export interface ScenarioInfo {
  id: string;
  name: string;
  note: string;
  changes: number;
}

export class PlanState {
  private server = new Map<string, Entity>();
  seq = 0;
  outbox: Op[] = [];
  private inFlight = new Set<string>();
  /** Active what-if scenario (per device). */
  scenarioId: string | null = null;
  year: number;
  referenceMonth: string;

  constructor(year: number, referenceMonth: string) {
    this.year = year;
    this.referenceMonth = referenceMonth;
  }

  // ---------- persistence ----------

  load(p: PersistedPlan) {
    this.server.clear();
    mergeServer(this.server, p.entities);
    this.seq = p.seq;
    this.outbox = p.outbox ?? [];
  }

  persisted(): PersistedPlan {
    return { seq: this.seq, entities: [...this.server.values()], outbox: this.outbox };
  }

  // ---------- derived state ----------

  /** Server state with pending ops applied (deleted entities included). */
  entities(): Entity[] {
    return [...viewOf(this.server, this.outbox).values()];
  }

  scenarios(): ScenarioInfo[] {
    const real = toMap(this.entities());
    return scenariosOf(this.entities()).map((s) => ({ id: s.id, name: s.name, note: s.note, changes: listChanges(real, s).length }));
  }

  private activeScenario(entities = this.entities()): Scenario | undefined {
    return this.scenarioId ? scenariosOf(entities).find((s) => s.id === this.scenarioId) : undefined;
  }

  /** Deleted elsewhere: back to the real data – only when the deletion is known. */
  private dropDeletedScenario(entities: Entity[]) {
    if (this.scenarioId && entities.some((e) => e.kind === "scenario" && e.id === this.scenarioId && e.deleted)) this.scenarioId = null;
  }

  realProject(): Project {
    return assemble(this.entities(), this.year, this.referenceMonth);
  }

  /** The project shown: the real one, or the active what-if scenario on top. */
  project(): Project {
    const entities = this.entities();
    this.dropDeletedScenario(entities);
    const sc = this.activeScenario(entities);
    return sc ? assemble([...applyScenario(toMap(entities), sc).values()], this.year, this.referenceMonth) : assemble(entities, this.year, this.referenceMonth);
  }

  /** Another scenario as project (forecast comparison). */
  scenarioProject(id: string): Project | null {
    const entities = this.entities();
    const sc = scenariosOf(entities).find((s) => s.id === id);
    return sc ? assemble([...applyScenario(toMap(entities), sc).values()], this.year, this.referenceMonth) : null;
  }

  scenarioChanges() {
    const entities = this.entities();
    const sc = this.activeScenario(entities);
    return sc ? listChanges(toMap(entities), sc) : [];
  }

  // ---------- local changes ----------

  write(ops: Op[]): number {
    if (ops.length) this.outbox = enqueue(this.outbox, ops, this.inFlight);
    return ops.length;
  }

  /**
   * Records `next` (the edited project). In what-if mode facts stay real and plan edits
   * go into the scenario. Returns an error text when nothing could be saved.
   */
  update(next: Project): string | null {
    this.year = next.year;
    this.referenceMonth = next.referenceMonth;
    const entities = explode(next);
    if (!this.scenarioId) {
      this.write(diff(viewOf(this.server, this.outbox), entities));
      return null;
    }
    const live = this.entities();
    const sc = this.activeScenario(live);
    // Planning mode, but the scenario is not loaded (yet): never fall back to real data.
    if (!sc) return "Planspiel wird noch geladen – Änderung nicht gespeichert";
    const { realOps, scenarioFields } = routeEdit(toMap(live), sc, entities);
    this.write(realOps);
    if (Object.keys(scenarioFields).length) this.write([scenarioOp(sc.id, scenarioFields)]);
    return null;
  }

  /** Bank bookings fetched by the server: rules, returned debits, transfers and sure matches (on real data). */
  autoAssign(today: string): boolean {
    const real = this.realProject();
    const pending = real.bookings.some((b) => b.source !== "manual" && (!b.matched || b.matched.startsWith("transfer:")));
    if (!pending) return false;
    const next = autoAssignChain(real, today);
    if (!next) return false;
    return this.write(diff(viewOf(this.server, this.outbox), explode(next))) > 0;
  }

  // ---------- what-if scenarios ----------

  createScenario(id: string, name: string, me: string, copyOf?: string): void {
    const copy = copyOf ? scenariosOf(this.entities()).find((s) => s.id === copyOf) : undefined;
    this.write([scenarioOp(id, newScenarioFields(name, me, copy))]);
    this.scenarioId = id;
  }

  /** A scenario straight from a computed project (rescheduling, payoff strategy). */
  createScenarioFrom(id: string, name: string, me: string, next: Project): void {
    const empty: Scenario = { id, name, note: "", entries: new Map() };
    const changes = scenarioChangesFor(toMap(this.entities()), empty, explode(next));
    this.write([scenarioOp(id, { ...newScenarioFields(name, me), ...changes })]);
    this.scenarioId = id;
  }

  renameScenario(id: string, name: string) {
    this.write([scenarioOp(id, { name })]);
  }

  deleteScenario(id: string) {
    this.write([deleteScenarioOp(id)]);
    if (this.scenarioId === id) this.scenarioId = null;
  }

  /** Applies the selected changes of the active scenario to the real data. */
  applyScenarioChanges(keys: string[]): number {
    const entities = this.entities();
    const sc = this.activeScenario(entities);
    if (!sc) return 0;
    const { next, scenarioFields } = applySelected(toMap(entities), sc, new Set(keys));
    this.write(diff(viewOf(this.server, this.outbox), next));
    this.write([scenarioOp(sc.id, scenarioFields)]);
    return keys.length;
  }

  /** Removes entries of the active scenario whose real counterpart is gone. */
  dropStale(): void {
    const sc = this.activeScenario();
    if (!sc) return;
    const stale = this.scenarioChanges().filter((c) => c.type === "stale");
    if (stale.length) this.write([scenarioOp(sc.id, Object.fromEntries(stale.map((c) => [entryField(c.kind, c.id), null])))]);
  }

  // ---------- local mode (no server) ----------

  /** Without a server nobody acknowledges the ops: they become the state themselves.
   *  Returns how many ops were committed. */
  commitLocal(): number {
    const n = this.outbox.length;
    if (n === 0) return 0;
    this.server = viewOf(this.server, this.outbox);
    this.outbox = [];
    this.inFlight.clear();
    return n;
  }

  // ---------- server sync (host does the I/O) ----------

  /** Merges entities from the change feed or the WebSocket; true when something changed. */
  applyServer(entities: Entity[], seq?: number): boolean {
    const changed = mergeServer(this.server, entities);
    if (seq !== undefined && seq > this.seq) this.seq = seq;
    return changed;
  }

  /** The next batch to POST to /ops (marked in flight). */
  takeBatch(): Op[] {
    const batch = this.outbox.filter((o) => !this.inFlight.has(o.opId)).slice(0, MAX_BATCH);
    batch.forEach((o) => this.inFlight.add(o.opId));
    return batch;
  }

  /** The batch failed (offline …): it stays in the outbox. */
  releaseBatch(batch: Op[]) {
    batch.forEach((o) => this.inFlight.delete(o.opId));
  }

  /** Server answer to a batch; returns notices for the user. */
  ackBatch(batch: Op[], r: OpsResult): string[] {
    const notices: string[] = [];
    this.applyServer(r.entities);
    const sent = new Set(batch.map((o) => o.opId));
    this.outbox = this.outbox.filter((o) => !sent.has(o.opId));
    batch.forEach((o) => this.inFlight.delete(o.opId));
    for (const rej of r.rejected) notices.push(`Eine Änderung wurde vom Server abgelehnt: ${rej.reason}`);
    for (const op of batch) {
      const lost = lostFields(op, this.server, this.outbox);
      if (lost.length) {
        const name = String(this.server.get(entityKey(op.kind, op.id))?.data.name ?? "");
        notices.push(`„${name}“ (${lost.map((f) => FIELD_LABELS[f] ?? f).join(", ")}) wurde inzwischen von jemand anderem geändert – die neuere Änderung gilt.`);
      }
    }
    return notices;
  }
}
