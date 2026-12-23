/**
 * The Worker's surroundings for the tests: D1 over node:sqlite with schema.sql, R2 in a map, and a
 * fetch that records the calls to Telegram and GitHub. Nothing here reaches the network.
 */
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { Env } from "./index.js";

function d1() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
  const statement = (sql: string, values: SQLInputValue[]) => {
    // A real query takes a turn of the event loop, so two requests can overtake each other.
    const soon = () => new Promise<void>((done) => setTimeout(done, 0));
    return {
      bind: (...v: unknown[]) => statement(sql, v as SQLInputValue[]),
      async first<T>() {
        await soon();
        return (db.prepare(sql).get(...values) ?? null) as T | null;
      },
      async all<T>() {
        await soon();
        return { results: db.prepare(sql).all(...values) as T[] };
      },
      async run() {
        await soon();
        db.prepare(sql).run(...values);
      },
    };
  };
  return { db, DB: { prepare: (sql: string) => statement(sql, []) } };
}

function r2() {
  const files = new Map<string, ArrayBuffer>();
  const FILES: NonNullable<Env["FILES"]> = {
    async put(key, value) {
      files.set(key, value);
    },
    async get(key) {
      const value = files.get(key);
      return value ? { arrayBuffer: async () => value } : null;
    },
    async delete(keys) {
      for (const key of [keys].flat()) files.delete(key);
    },
  };
  return { files, FILES };
}

export interface TelegramCall {
  method: string;
  /** The JSON body, or the fields of a form (a file stays a File). */
  body: Record<string, unknown>;
}

export interface Button {
  text: string;
  callback_data?: string;
  url?: string;
}

/** The buttons under a message, in one list. */
export function buttonsOf(call: TelegramCall): Button[] {
  const markup = call.body.reply_markup;
  const parsed = typeof markup === "string" ? (JSON.parse(markup) as unknown) : markup;
  return (parsed as { inline_keyboard?: Button[][] } | undefined)?.inline_keyboard?.flat() ?? [];
}

/** Why the real Telegram would not take a call, or null. */
function unfit(method: string, body: Record<string, unknown>): string | null {
  const strings = (value: unknown): string[] =>
    typeof value === "string"
      ? [value]
      : value && typeof value === "object"
        ? Object.values(value).flatMap(strings)
        : [];
  if (strings(body).some((s) => /\p{Surrogate}/u.test(s))) return "text must be encoded in UTF-8";
  if (typeof body.text === "string" && body.text.length > 4096) return "message is too long";
  const long = buttonsOf({ method, body }).some(
    (b) => new TextEncoder().encode(b.callback_data ?? "").length > 64,
  );
  return long ? "BUTTON_DATA_INVALID" : null;
}

export function fakes() {
  const database = d1();
  const storage = r2();
  let message = 0;
  let issue = 0;

  const telegram = {
    calls: [] as TelegramCall[],
    /** Methods Telegram answers with ok: false. */
    refused: new Set<string>(),
    all(method: string) {
      return this.calls.filter((c) => c.method === method);
    },
    last(method: string) {
      const call = this.all(method).at(-1);
      if (!call) throw new Error(`no ${method}`);
      return call;
    },
  };
  const github = {
    calls: [] as { url: string; title: string; body: string; labels: string[] }[],
    refuses: false,
  };

  const fetch = async (url: string, init: RequestInit): Promise<Response> => {
    if (url.startsWith("https://api.github.com/")) {
      github.calls.push({ url, ...(JSON.parse(String(init.body)) as object) } as never);
      if (github.refuses) return Response.json({ message: "Bad credentials" }, { status: 401 });
      return Response.json(
        { html_url: `https://github.com/test/test/issues/${++issue}` },
        { status: 201 },
      );
    }
    if (!url.startsWith("https://api.telegram.org/")) throw new Error(`no fake for ${url}`);
    const method = url.split("/").pop()!;
    const body =
      init.body instanceof FormData
        ? Object.fromEntries(init.body.entries())
        : (JSON.parse(String(init.body)) as Record<string, unknown>);
    telegram.calls.push({ method, body });
    const why = telegram.refused.has(method) ? "no" : unfit(method, body);
    if (why) return Response.json({ ok: false, description: why });
    message += 1;
    return Response.json({
      ok: true,
      result: { message_id: message, message_thread_id: message },
    });
  };

  const env: Env = {
    DB: database.DB,
    FILES: storage.FILES,
    APP_KEY: "key",
    TG_TOKEN: "1:token",
    TG_CHAT_ID: "-100123",
    TG_SECRET: "secret",
    GITHUB_TOKEN: "github",
    GITHUB_REPO: "test/test",
    SALT: "salt",
  };

  return { env, db: database.db, files: storage.files, telegram, github, fetch };
}
