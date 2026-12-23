/** The options of a practice lesson, as last used on this device. */
import { useSyncExternalStore } from "react";
import type { Skill } from "@app/core";
import { readLocal, readLocalJSON, writeLocalJSON } from "../storage/local.js";

export const SKILLS: { skill: Skill; label: string; long: string }[] = [
  { skill: "recognition", label: "Recognition", long: "Recognize a word" },
  { skill: "recall", label: "Recall", long: "Recall a word" },
  { skill: "form", label: "Forms", long: "Verb and word forms" },
  { skill: "gender", label: "Gender", long: "de or het" },
  { skill: "listening", label: "Listening", long: "Listening" },
];
/** Words in a lesson: Short, Normal, Long (algorithms.md 5.7.8). */
export const SIZES = [5, 10, 15];

const OPTIONS_KEY = "vuurtoren.practice.options";

interface StartOptions {
  skills: Skill[];
  size: number;
  ai: boolean;
}

/** The options last used on this device (all skills, 20 exercises, AI sentences on). */
export function readStartOptions(): StartOptions {
  const fallback: StartOptions = { skills: SKILLS.map((s) => s.skill), size: 10, ai: true };
  const raw = readLocalJSON(OPTIONS_KEY);
  if (!raw || typeof raw !== "object") return fallback;
  const r = raw as Partial<Record<keyof StartOptions, unknown>>;
  const known = new Set<string>(SKILLS.map((s) => s.skill));
  const skills = Array.isArray(r.skills)
    ? r.skills.filter((x): x is Skill => typeof x === "string" && known.has(x))
    : [];
  return {
    skills: skills.length ? skills : fallback.skills,
    size: typeof r.size === "number" && SIZES.includes(r.size) ? r.size : fallback.size,
    ai: typeof r.ai === "boolean" ? r.ai : fallback.ai,
  };
}

const listeners = new Set<() => void>();

/** Remembers the options, and tells every place that counts with them. */
export function saveStartOptions(options: StartOptions): void {
  writeLocalJSON(OPTIONS_KEY, options);
  for (const tell of listeners) tell();
}

/** The options last used, also when Practice changes them while this place is on screen. */
export function useStartOptions(): StartOptions {
  useSyncExternalStore(
    (tell) => {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
    () => readLocal(OPTIONS_KEY),
  );
  return readStartOptions();
}
