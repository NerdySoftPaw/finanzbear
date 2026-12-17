// Mirrors packages/core/src/sync.ts and apps/server/src/{sync,plans,auth}.ts.

export type EntityKind = "person" | "cost" | "income" | "debt" | "saving" | "transfer" | "budget" | "expense" | "match" | "fuelcard" | "vehicle" | "fuelup" | "account" | "booking" | "rule" | "scenario";
export type EntityFields = Record<string, unknown>;

export interface Entity {
  kind: EntityKind;
  id: string;
  data: EntityFields;
  /** Server sequence of the creation; `Number.MAX_SAFE_INTEGER` while pending. */
  createdSeq: number;
  deleted: boolean;
  /** Server sequence of the last change (0 while pending). */
  seq: number;
  updatedBy?: string | null;
}

export interface Op {
  opId: string;
  kind: EntityKind;
  id: string;
  /** Sortable timestamp `<millis>-<counter>-<clientId>`; per field the greater one wins. */
  ts: string;
  set?: EntityFields;
  delete?: boolean;
}

export interface OpsResult {
  seq: number;
  entities: Entity[];
  rejected: { opId: string; reason: string }[];
}

export interface User {
  id: string;
  email: string;
  name: string;
}

export interface PlanInfo {
  id: string;
  name: string;
  role: "owner" | "member";
  seq: number;
}

export interface Member {
  userId: string;
  email: string;
  name: string;
  role: "owner" | "member";
  personId?: string | null;
}

export interface Presence {
  connId: string;
  userId: string;
  name: string;
  where: string;
}

export const entityKey = (kind: EntityKind, id: string) => `${kind}:${id}`;
