// Offline cache in IndexedDB: last known server state and pending changes per plan.
import { clear, createStore, del, get, set } from "idb-keyval";
import type { Entity, Op, PlanInfo, User } from "./types";

const store = createStore("finanzbear", "cache");

export interface PlanCache {
  seq: number;
  entities: Entity[];
}

export const cache = {
  getMe: () => get<User>("me", store),
  setMe: (u: User) => set("me", u, store),
  getPlans: () => get<PlanInfo[]>("plans", store),
  setPlans: (p: PlanInfo[]) => set("plans", p, store),
  getPlan: (id: string) => get<PlanCache>(`plan:${id}`, store),
  setPlan: (id: string, p: PlanCache) => set(`plan:${id}`, p, store),
  getOutbox: (id: string) => get<Op[]>(`outbox:${id}`, store),
  setOutbox: (id: string, ops: Op[]) => set(`outbox:${id}`, ops, store),
  dropPlan: async (id: string) => {
    await del(`plan:${id}`, store);
    await del(`outbox:${id}`, store);
  },
  clear: () => clear(store),
};
