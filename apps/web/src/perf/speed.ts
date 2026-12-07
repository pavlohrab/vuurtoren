/**
 * A speed report (SPEED, before RL0): how long the start took, step by step, and which data calls
 * are slow. Every call of the app's services and, in the computer app, every database call is
 * timed in memory (count, total, slowest); nothing is sent anywhere. Settings → Data → Advanced
 * shows it with a Copy button, to paste into feedback.
 *
 * Also counted, for what the database layer cannot say itself: full replays of the event log,
 * how long each repository call waited in the database queue, and how many database calls each
 * kind of event cost in the replays. Plain counters, a few numbers per call.
 */
import type { RepositoryProbe } from "@app/db";

interface Stat {
  n: number;
  total: number;
  max: number;
}

const stats = new Map<string, Stat>();
const marks: [string, number][] = [];
// The service call being made, for the moment its synchronous part runs. Overlapping service
// calls make this approximate: a repository call is tagged with the service call that was
// being started when it joined the queue.
let service: string | undefined;
const waits = new Map<string, Stat>();
const perEvent = new Map<string, { events: number; execs: number }>();
let replays = { n: 0, total: 0 };

function bump(map: Map<string, Stat>, name: string, ms: number): void {
  const s = map.get(name);
  if (s) {
    s.n += 1;
    s.total += ms;
    if (ms > s.max) s.max = ms;
  } else map.set(name, { n: 1, total: ms, max: ms });
}

/** Handed to `createRepository`: the repository reports its waits and replays here. */
export const probe: RepositoryProbe = {
  waited(caller, ms, behind) {
    bump(waits, `${caller ?? "(other)"}${behind ? ` <- ${behind}` : ""}`, ms);
  },
  replayed(ms) {
    replays = { n: replays.n + 1, total: replays.total + ms };
  },
  applied(type, execs) {
    const e = perEvent.get(type);
    if (e) {
      e.events += 1;
      e.execs += execs;
    } else perEvent.set(type, { events: 1, execs });
  },
};

/**
 * The same object, with the calls of its functions named (`prefix.name`) in `probe.caller` for
 * the moment they are made, so the repository can say who waited. Nothing else changes.
 */
export function named<T extends object>(obj: T, prefix: string): T {
  const made = new WeakMap<object, unknown>();
  return new Proxy(obj, {
    get(target, key, receiver) {
      const value: unknown = Reflect.get(target, key, receiver);
      if (typeof value !== "function" || typeof key !== "string") return value;
      const known = made.get(value);
      if (known) return known;
      const name = `${prefix}.${key}`;
      const wrapped = function (this: unknown, ...args: unknown[]) {
        probe.caller = service ? `${service} · ${name}` : name;
        try {
          return (value as (...a: unknown[]) => unknown).apply(
            this === receiver ? target : this,
            args,
          );
        } finally {
          probe.caller = undefined;
        }
      };
      made.set(value, wrapped);
      return wrapped;
    },
  });
}

function add(name: string, ms: number): void {
  const s = stats.get(name) ?? { n: 0, total: 0, max: 0 };
  s.n += 1;
  s.total += ms;
  if (ms > s.max) s.max = ms;
  stats.set(name, s);
}

/** A step of the start, in ms since the page began loading. */
export function mark(step: string): void {
  marks.push([step, Math.round(performance.now())]);
}

/**
 * The same object, with every function timed under `prefix.name` (async ones until they
 * settle). Anything else passes through untouched.
 */
export function timed<T extends object>(obj: T, prefix: string): T {
  // A Proxy may not hand back something else for a frozen object's properties (it throws):
  // the computer app's bridge (`db`) is frozen, so wrap a plain copy of it instead.
  if (Object.isFrozen(obj) || !Object.isExtensible(obj)) obj = { ...obj };
  // One timed function per original, so each looks the same on every read (React compares them).
  const made = new WeakMap<object, unknown>();
  return new Proxy(obj, {
    get(target, key, receiver) {
      const value: unknown = Reflect.get(target, key, receiver);
      if (typeof value !== "function" || typeof key !== "string") return value;
      const known = made.get(value);
      if (known) return known;
      const name = `${prefix}.${key}`;
      const wrapped = function (this: unknown, ...args: unknown[]) {
        const t0 = performance.now();
        const outer = service;
        if (prefix === "services") service = name;
        let out: unknown;
        try {
          out = (value as (...a: unknown[]) => unknown).apply(
            this === receiver ? target : this,
            args,
          );
        } finally {
          service = outer;
        }
        if (out instanceof Promise) return out.finally(() => add(name, performance.now() - t0));
        add(name, performance.now() - t0);
        return out;
      };
      made.set(value, wrapped);
      return wrapped;
    },
  });
}

/** The report: the start, then the calls that took the most time in all. */
export function speedReport(top = 25): string {
  const lines = [
    `Speed report, ${new Date().toISOString()}`,
    `${navigator.userAgent}`,
    "",
    "Start (ms since load):",
  ];
  for (const [step, at] of marks) lines.push(`  ${String(at).padStart(6)}  ${step}`);
  lines.push("", "Calls (total ms · count · slowest ms · name):");
  const rows = [...stats.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, top);
  for (const [name, s] of rows)
    lines.push(
      `  ${String(Math.round(s.total)).padStart(7)} · ${String(s.n).padStart(5)} · ${String(Math.round(s.max)).padStart(5)} · ${name}`,
    );
  lines.push("", `Replays: ${replays.n}, ${Math.round(replays.total)} ms in all`);
  lines.push(
    "",
    "Waiting on the db queue (total ms · count · longest ms · service · repo call <- what it queued behind):",
    "  (other) = a call that did not come through a service",
  );
  for (const [name, s] of [...waits.entries()]
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, top))
    lines.push(
      `  ${String(Math.round(s.total)).padStart(7)} · ${String(s.n).padStart(5)} · ${String(Math.round(s.max)).padStart(5)} · ${name}`,
    );
  lines.push("", "Db calls per event type in replays (calls · events · event type):");
  for (const [type, e] of [...perEvent.entries()]
    .sort((a, b) => b[1].execs - a[1].execs)
    .slice(0, top))
    lines.push(`  ${String(e.execs).padStart(7)} · ${String(e.events).padStart(6)} · ${type}`);
  return lines.join("\n");
}

/**
 * About once a week, after the start: compaction (drops what later events made useless, and the
 * starter words other devices added again) also on a device that never syncs. In the
 * background; a failure just waits for next week.
 */
export function compactNowAndThen(repo: { compact(): Promise<unknown> }): void {
  const KEY = "vuurtoren.compacted";
  const WEEK = 7 * 86_400_000;
  try {
    const last = Number(localStorage.getItem(KEY) ?? 0);
    if (Date.now() - last < WEEK) return;
    setTimeout(() => {
      void repo
        .compact()
        .then(() => localStorage.setItem(KEY, String(Date.now())))
        .catch(() => {});
    }, 20_000);
  } catch {
    // No storage: skip.
  }
}
