export { fmtDate, money, newId, ownerOptions } from "../util";
import { JOINT, type Project } from "../types";

/** Default owner for new fuel cards: the household if there are several persons. */
export const JOINT_OR = (p: Project) => (p.persons.length === 1 ? p.persons[0].id : JOINT);
