/** The exercises of due words that are ready now. */
import type { Skill } from "@app/core";
import type { CountedOverview } from "../../services/types.js";

const sumOf = (bySkill: Partial<Record<Skill, number>>, skills: Skill[]) =>
  skills.reduce((n, skill) => n + (bySkill[skill] ?? 0), 0);

/** Exercises in the lesson of due words; undefined until it is counted. */
export function dueFor(overview: CountedOverview | undefined, skills: Skill[]): number | undefined {
  if (overview?.due === undefined) return undefined;
  return overview.dueBySkill ? sumOf(overview.dueBySkill, skills) : overview.due;
}
/** Is there a lesson of due words? Before it is counted: is anything due? */
export function hasDue(overview: CountedOverview | undefined, skills: Skill[]): boolean {
  return (dueFor(overview, skills) ?? sumOf(overview?.waitingBySkill ?? {}, skills)) > 0;
}
