/** The options of a practice lesson, as last used on this device. */
import type { Skill } from "@app/core";
import { readLocalJSON, writeLocalJSON } from "../storage/local.js";

export const SKILLS: { skill: Skill; label: string; long: string }[] = [
  { skill: "recognition", label: "Recognition", long: "Recognize a word" },
  { skill: "recall", label: "Recall", long: "Recall a word" },
  { skill: "form", label: "Forms", long: "Verb and word forms" },
  { skill: "gender", label: "Gender", long: "de or het" },
  { skill: "listening", label: "Listening", long: "Listening" },
];
export const OPTIONS_KEY = "vuurtoren.practice.options";

export interface StartOptions {
  skills: Skill[];
  ai: boolean;
}

/** The options last used on this device (all skills, AI sentences on). */
export function readStartOptions(): StartOptions {
  const fallback: StartOptions = { skills: SKILLS.map((s) => s.skill), ai: true };
  const raw = readLocalJSON(OPTIONS_KEY);
  if (!raw || typeof raw !== "object") return fallback;
  const r = raw as Partial<Record<keyof StartOptions, unknown>>;
  const known = new Set<string>(SKILLS.map((s) => s.skill));
  const skills = Array.isArray(r.skills)
    ? r.skills.filter((x): x is Skill => typeof x === "string" && known.has(x))
    : [];
  return {
    skills: skills.length ? skills : fallback.skills,
    ai: typeof r.ai === "boolean" ? r.ai : fallback.ai,
  };
}

/**
 * Remembers the options. An older version's `size` stays beside them: services/carryOver.ts moves
 * it to the settings, and tries again at the next start when it could not.
 */
export function saveStartOptions(options: StartOptions): void {
  const { size } = (readLocalJSON(OPTIONS_KEY) ?? {}) as { size?: unknown };
  writeLocalJSON(OPTIONS_KEY, { ...options, ...(typeof size === "number" ? { size } : {}) });
}
