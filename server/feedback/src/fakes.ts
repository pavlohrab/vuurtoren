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
  const used = { queries: 0 };
  const run = (sql: string, values: SQLInputValue[]) => {
    if (values.length > 100) throw new Error("D1_ERROR: too many SQL variables");
    return db.prepare(sql).all(...values);
  };
  const statement = (sql: string, values: SQLInputValue[]) => {
    // A real query takes a turn of the event loop, so two requests can overtake each other.
    const soon = () => new Promise<void>((done) => setTimeout(done, 0));
    const query = async () => {
      used.queries += 1;
      await soon();
      return run(sql, values);
    };
    return {
      sql,
      values,
      bind: (...v: unknown[]) => statement(sql, v as SQLInputValue[]),
      first: async <T>() => ((await query())[0] ?? null) as T | null,
      all: async <T>() => ({ results: (await query()) as T[] }),
      run: async () => void (await query()),
    };
  };
  /** One query for the limit, and one transaction: all of it or nothing. */
  const batch = async <T>(statements: unknown[]) => {
    used.queries += 1;
    await new Promise<void>((done) => setTimeout(done, 0));
    db.exec("BEGIN");
    try {
      const out = (statements as { sql: string; values: SQLInputValue[] }[]).map((s) => ({
        results: run(s.sql, s.values) as T[],
      }));
      db.exec("COMMIT");
      return out;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  };
  return { db, used, DB: { prepare: (sql: string) => statement(sql, []), batch } };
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
  const TOPIC = 1_000_000;
  const chatId = "-100123";
  /** What stands in Telegram, by "chat:message". */
  const messages = new Map<string, { at: number; topic?: number }>();
  const topics = new Set<string>();
  const removed = new Set<string>();
  const key = (chat: unknown, id: unknown) => `${String(chat)}:${String(id)}`;

  const telegram = {
    calls: [] as TelegramCall[],
    /** Methods Telegram answers with ok: false. */
    refused: new Set<string>(),
    /** Methods Telegram does not answer now: 429, 500, or a broken connection (0). */
    down: new Map<string, number>(),
    /** Messages and topics ("chat:id") that Telegram won't delete. */
    stuck: new Set<string>(),
    /** The chats where the bot is an admin with "Delete messages". */
    admin: new Set([chatId]),
    /** Pavlo writes, or something from before this server knew it. */
    write(topic?: number, chat = chatId): number {
      messages.set(key(chat, ++message), { at: Date.now(), topic });
      return message;
    },
    left: () => [...messages.keys(), ...[...topics].map((t) => `topic ${t}`)],
    /** Pavlo deletes a message or a topic himself. */
    removes(id: number, chat = chatId) {
      remove(chat, id);
    },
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

  const remove = (chat: unknown, id: number) => {
    const k = key(chat, id);
    if (messages.delete(k) || topics.delete(k)) removed.add(k);
    if (id > TOPIC)
      for (const [m, { topic }] of messages)
        if (topic === id && m.startsWith(`${String(chat)}:`)) remove(chat, Number(m.split(":")[1]));
  };

  /** What Telegram does with a call: its result, or why not (a 400). */
  const act = (method: string, body: Record<string, unknown>): { result: unknown } | { why: string } => {
    const chat = String(body.chat_id);
    const topic = body.message_thread_id === undefined ? undefined : Number(body.message_thread_id);
    if (method === "getChatMember") {
      if (body.user_id !== 1) return { why: "user not found" };
      return {
        result: telegram.admin.has(chat)
          ? { status: "administrator", can_delete_messages: true }
          : { status: "member" },
      };
    }
    if (method === "deleteMessages") {
      const ids = body.message_ids as number[];
      if (ids.length < 1 || ids.length > 100) return { why: "too many messages" };
      const found = ids.filter((id) => messages.has(key(chat, id)));
      // One that can't go stops all of them. One that is not there is passed over.
      for (const id of found)
        if (
          telegram.stuck.has(key(chat, id)) ||
          (!telegram.admin.has(chat) && Date.now() - messages.get(key(chat, id))!.at > 2 * 86_400_000)
        )
          return { why: "Bad Request: message can't be deleted" };
      for (const id of found) remove(chat, id);
      return { result: true };
    }
    if (method === "deleteForumTopic") {
      if (!telegram.admin.has(chat)) return { why: "Bad Request: not enough rights" };
      if (telegram.stuck.has(key(chat, topic))) return { why: "Bad Request: TOPIC_DELETE_FAILED" };
      if (!topics.has(key(chat, topic))) return { why: "Bad Request: message thread not found" };
      remove(chat, topic!);
      return { result: true };
    }
    if (method === "createForumTopic") {
      if (!chat.startsWith("-100")) return { why: "Bad Request: the chat is not a forum" };
      message += 1;
      // The number 1 is the General topic, so a new topic never has it.
      topics.add(key(chat, TOPIC + message));
      return { result: { message_thread_id: TOPIC + message } };
    }
    if (method.startsWith("send")) {
      if (topic && removed.has(key(chat, topic))) return { why: "Bad Request: message thread not found" };
      if (removed.has(key(chat, body.reply_to_message_id)))
        return { why: "Bad Request: message to be replied not found" };
      return { result: { message_id: telegram.write(topic, chat) } };
    }
    return { result: true };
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
    const no = (error_code: number, description: string) =>
      Response.json({ ok: false, error_code, description }, { status: error_code });
    const down = telegram.down.get(method);
    if (down === 0) throw new Error("the connection broke");
    if (down) return no(down, down === 429 ? "Too Many Requests: retry after 9" : "Internal Server Error");
    const why = telegram.refused.has(method) ? "no" : unfit(method, body);
    if (why) return no(400, why);
    const did = act(method, body);
    return "why" in did ? no(400, did.why) : Response.json({ ok: true, result: did.result });
  };

  const env: Env = {
    DB: database.DB,
    FILES: storage.FILES,
    APP_KEY: "key",
    TG_TOKEN: "1:token",
    TG_CHAT_ID: chatId,
    TG_SECRET: "secret",
    GITHUB_TOKEN: "github",
    GITHUB_REPO: "test/test",
    SALT: "salt",
  };

  return { env, db: database.db, used: database.used, files: storage.files, telegram, github, fetch };
}
