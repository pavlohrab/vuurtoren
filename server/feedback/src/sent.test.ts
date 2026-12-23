import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buttonsOf, fakes } from "./fakes.js";
import worker, { type Env } from "./index.js";
import { confirmSender, deleteSent } from "./sent.js";

const DAY = 86_400_000;
const START = Date.UTC(2026, 11, 24, 9);
const ANNA = "dev-anna0001";
const BEN = "dev-ben00002";

let f: ReturnType<typeof fakes>;
let log: ReturnType<typeof vi.spyOn>;
let next = 0;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  f = fakes();
  log = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", f.fetch);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const day = (n: number) => vi.setSystemTime(START + n * DAY);
const all = <T = Record<string, unknown>>(sql: string, ...v: (string | number)[]) =>
  f.db.prepare(sql).all(...v) as T[];
const count = (table: string) => all<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)[0]!.n;

async function report(
  from: string | undefined,
  over: { name?: string; text?: string; files?: boolean } = {},
): Promise<string> {
  const id = `r-${String(++next).padStart(8, "0")}`;
  const form = new FormData();
  form.set(
    "report",
    JSON.stringify({
      id,
      text: over.text ?? `Report ${id}`,
      version: "0.4.9 (b7c1d68)",
      device: "Android 15, Pixel 8",
      kind: "phone",
      screen: "/words",
      errors: [],
      replyTo: from,
      name: over.name,
    }),
  );
  if (over.files) {
    form.set("screenshot", new File(["picture"], "s.png", { type: "image/png" }));
    form.set("voice", new File(["voice"], "v.ogg", { type: "audio/ogg" }));
    form.set("log", new File(["log"], "l.txt", { type: "text/plain" }));
  }
  const res = await worker.fetch(
    new Request("https://feedback.example/v1/report", {
      method: "POST",
      headers: { "x-vuurtoren-key": f.env.APP_KEY, "cf-connecting-ip": String(++next) },
      body: form,
    }),
    f.env,
  );
  expect(res.status).toBe(200);
  return id;
}

async function contact(email: string) {
  const res = await worker.fetch(
    new Request("https://feedback.example/v1/contact", {
      method: "POST",
      headers: { origin: "https://vuurtoren.app", "cf-connecting-ip": String(++next) },
      body: JSON.stringify({ name: "Sanne", email, message: "Hello there" }),
    }),
    f.env,
  );
  expect(res.status).toBe(200);
}

async function hook(update: unknown) {
  const res = await worker.fetch(
    new Request("https://feedback.example/tg/hook", {
      method: "POST",
      headers: { "x-telegram-bot-api-secret-token": f.env.TG_SECRET },
      body: JSON.stringify(update),
    }),
    f.env,
  );
  expect(res.status).toBe(200);
}

const topicOf = (device: string) =>
  all<{ topic: number }>("SELECT topic FROM topics WHERE device = ? AND closing IS NULL", device)[0]!.topic;

/** Pavlo writes in the chat: in a topic, as an answer, or loose. Without text it is a photo. */
async function pavlo(text: string | null, at: { topic?: number; answers?: number } = {}): Promise<number> {
  const id = f.telegram.write(at.topic, f.env.TG_CHAT_ID);
  await hook({
    message: {
      message_id: id,
      chat: { id: Number(f.env.TG_CHAT_ID) },
      ...(text === null ? { photo: [{}] } : { text }),
      ...(at.topic ? { message_thread_id: at.topic, is_topic_message: true } : {}),
      ...(at.answers ? { reply_to_message: { message_id: at.answers } } : {}),
    },
  });
  return id;
}

/** What the last button with this text sends. */
function dataOf(text: string): string {
  const found = f.telegram.calls.flatMap(buttonsOf).filter((b) => b.text === text);
  if (!found.length) throw new Error(`no button ${text}`);
  return found.at(-1)!.callback_data!;
}

/** Presses a button under the last message, which the bot wrote. */
async function press(text: string) {
  const data = dataOf(text);
  const { message } = all<{ message: number }>("SELECT MAX(message) AS message FROM sent")[0]!;
  return pressAt(data, message);
}
async function pressAt(data: string, message: number) {
  f.used.queries = 0;
  const calls = f.telegram.calls.length;
  await hook({
    callback_query: {
      id: "cb",
      data,
      message: { message_id: message, chat: { id: Number(f.env.TG_CHAT_ID) } },
    },
  });
  expect(f.used.queries).toBeLessThanOrEqual(40);
  expect(f.telegram.calls.length - calls).toBeLessThanOrEqual(40);
}

/** The hourly run, which never goes over 40 of the 50 calls or queries. */
async function run(n?: number) {
  if (n !== undefined) day(n);
  f.used.queries = 0;
  const calls = f.telegram.calls.length;
  await worker.scheduled(null, f.env);
  expect(f.used.queries).toBeLessThanOrEqual(40);
  expect(f.telegram.calls.length - calls).toBeLessThanOrEqual(40);
}
const texts = () => f.telegram.all("sendMessage").map((c) => String(c.body.text));
const lastText = () => texts().at(-1)!;
const toast = () => f.telegram.last("answerCallbackQuery").body.text;

const TABLES = ["reports", "replies", "contacts", "testers", "topics", "sent", "deleting"];
const DONE = "Everything is deleted.";
const NOT_YET = "Not everything is deleted yet. We try again every hour.";
const USAGE =
  "Write /delete in the topic of a sender, or as a reply to a report. For the form on the site, write /delete name@example.org.";

describe("what Pavlo sends that is no text", () => {
  const NOTICE = "The sender gets only text. Write your answer as text.";
  const notices = () => f.telegram.all("sendMessage").filter((c) => c.body.text === NOTICE);

  const media = async (kind: string, at: { topic?: number; answers?: number }) => {
    const id = f.telegram.write(at.topic, f.env.TG_CHAT_ID);
    await hook({
      message: {
        message_id: id,
        chat: { id: Number(f.env.TG_CHAT_ID) },
        [kind]: kind === "photo" ? [{}] : {},
        ...(at.topic ? { message_thread_id: at.topic, is_topic_message: true } : {}),
        ...(at.answers ? { reply_to_message: { message_id: at.answers } } : {}),
      },
    });
    return id;
  };

  it.each([
    "photo",
    "live_photo",
    "document",
    "video",
    "animation",
    "audio",
    "voice",
    "video_note",
    "sticker",
    "location",
    "venue",
    "contact",
    "poll",
    "checklist",
    "dice",
    "game",
    "story",
    "paid_media",
  ])(
    "in a topic, a %s gets one answer that says it stays there",
    async (kind) => {
      await report(ANNA);
      const id = await media(kind, { topic: topicOf(ANNA) });
      expect(notices()).toHaveLength(1);
      expect(notices()[0]!.body).toMatchObject({ reply_to_message_id: id, message_thread_id: topicOf(ANNA) });
      expect(count("replies")).toBe(0);
    },
  );

  it("says it for each message, also as a reply to a report without topics", async () => {
    f.env.TG_CHAT_ID = "555";
    await report(ANNA);
    await media("photo", { answers: 1 });
    await media("photo", { answers: 1 });
    expect(notices()).toHaveLength(2);
  });

  it("says nothing outside the topic of a sender, or about a new topic name", async () => {
    await report(ANNA);
    await media("photo", {});
    await media("forum_topic_edited", { topic: topicOf(ANNA) });
    expect(notices()).toEqual([]);
  });

  it("the answer goes with the sender after 90 days", async () => {
    await report(ANNA);
    await media("photo", { topic: topicOf(ANNA) });
    await run(91);
    expect(f.telegram.left()).toEqual([]);
  });
});

describe("after 90 days", () => {
  it("nothing of a sender is left", async () => {
    await report(ANNA, { name: "Anna", files: true });
    await pavlo("Dank je", { topic: topicOf(ANNA) });
    await pavlo(null, { topic: topicOf(ANNA) });
    await contact("sanne@example.org");
    expect(f.files.size).toBe(3);
    // The report as a picture, its voice note and log; two of Pavlo and an answer to each; the form.
    expect(count("sent")).toBe(8);
    await run(91);
    for (const t of TABLES) expect(count(t), t).toBe(0);
    expect(f.files.size).toBe(0);
    expect(f.telegram.left()).toEqual([]);
  });

  it("on day 88 nothing goes, on day 89 only the copy in Telegram", async () => {
    await report(ANNA, { files: true });
    const before = f.telegram.left();
    await run(88);
    expect(f.telegram.left()).toEqual(before);
    await run(89);
    expect(f.telegram.left()).toEqual([expect.stringContaining("topic")]);
    expect([count("reports"), count("testers"), f.files.size]).toEqual([1, 1, 3]);
  });

  it("a sender who wrote again last week keeps the topic and the name", async () => {
    await report(ANNA, { name: "Anna" });
    day(84);
    await report(ANNA, { name: "Anna" });
    await run(91);
    expect(all("SELECT name FROM testers")).toEqual([{ name: "Anna" }]);
    expect(count("reports")).toBe(1);
    expect(f.telegram.left()).toHaveLength(2);
  });

  it("a topic where Pavlo wrote last week stays, with his answer", async () => {
    await report(ANNA);
    day(84);
    await pavlo("Sorry for the wait", { topic: topicOf(ANNA) });
    await run(91);
    expect([count("reports"), count("replies"), count("testers")]).toEqual([0, 1, 1]);
    expect(f.telegram.left()).toHaveLength(2);
    await run(175);
    for (const t of TABLES) expect(count(t), t).toBe(0);
    expect(f.telegram.left()).toEqual([]);
  });

  it("a preview made on day 85 goes with its report", async () => {
    const id = await report(ANNA);
    day(85);
    await pressAt(`issue:${id}`, 2);
    expect(f.telegram.left()).toHaveLength(3);
    await run(89);
    expect(f.telegram.left()).toHaveLength(1);
  });

  it("an answer without a report goes too", async () => {
    f.db.prepare("INSERT INTO replies (report_id, reply_to, text, created) VALUES ('', ?, 'x', ?)").run(ANNA, START);
    await run(91);
    expect(count("replies")).toBe(0);
  });

  it("a report without a device leaves the others alone", async () => {
    await report(undefined);
    day(50);
    await report(undefined);
    await report(ANNA);
    await run(91);
    expect(count("reports")).toBe(2);
    expect(count("testers")).toBe(1);
    expect(f.telegram.left()).toHaveLength(3);
  });

  it("the same message id in another chat stays", async () => {
    const id = await report(ANNA);
    f.db.prepare("INSERT INTO sent (chat, message, created) SELECT '-100999', message, ? FROM sent WHERE report_id = ?").run(START + 80 * DAY, id);
    await run(91);
    expect(all("SELECT chat FROM sent")).toEqual([{ chat: "-100999" }]);
    expect(f.telegram.all("deleteMessages").map((c) => c.body.chat_id)).toEqual(["-100123"]);
  });

  it("after a move to another group, the topic with the same number stays", async () => {
    await report(ANNA);
    const old = topicOf(ANNA);
    f.env.TG_CHAT_ID = "-100777";
    f.telegram.admin.add("-100777");
    day(80);
    await report(BEN);
    f.db.prepare("UPDATE topics SET topic = ? WHERE device = ?").run(old, BEN);
    await run(91);
    expect(f.telegram.all("deleteForumTopic").map((c) => [c.body.chat_id, c.body.message_thread_id])).toEqual([
      ["-100123", old],
    ]);
  });

  it("after a move to another group, a sender gets a topic there", async () => {
    await report(ANNA);
    f.env.TG_CHAT_ID = "-100777";
    await report(ANNA);
    await report(ANNA);
    const chats = f.telegram.all("createForumTopic").map((c) => c.body.chat_id);
    expect(chats).toEqual(["-100123", "-100777"]);
  });

  it("300 old messages and 40 old senders take more than one hour", async () => {
    for (let i = 0; i < 40; i++) await report(`dev-many${String(i).padStart(4, "0")}`);
    const add = f.db.prepare("INSERT INTO sent (chat, message, created) VALUES (?, ?, ?)");
    for (let i = 0; i < 300; i++) add.run(f.env.TG_CHAT_ID, f.telegram.write(), START);
    day(91);
    await run();
    expect(count("topics")).toBeGreaterThan(0);
    for (let i = 0; i < 6; i++) await run();
    for (const t of TABLES) expect(count(t), t).toBe(0);
    expect(f.telegram.left()).toEqual([]);
    for (const c of f.telegram.all("deleteMessages"))
      expect((c.body.message_ids as number[]).length).toBeLessThanOrEqual(100);
  });
});

describe("what Telegram refuses", () => {
  it("is tried again, and the rest goes on", async () => {
    for (const d of [ANNA, BEN]) await report(d);
    const [stuck] = all<{ message: number }>("SELECT message FROM sent WHERE device = ?", ANNA);
    f.telegram.stuck.add(`-100123:${stuck!.message}`).add(`-100123:${topicOf(ANNA)}`);
    await run(91);
    expect(all("SELECT message, device FROM sent")).toEqual([{ message: stuck!.message, device: null }]);
    expect(f.telegram.left()).toHaveLength(2);
    // Cloudflare keeps nothing personal, also when Telegram refuses.
    expect([count("reports"), count("testers")]).toEqual([0, 0]);
    expect(all("SELECT device FROM topics")).toEqual([{ device: null }]);
    f.telegram.stuck.clear();
    await run(91.05);
    expect(f.telegram.left()).toEqual([]);
    expect(count("state")).toBe(1);
  });

  it("many that never go do not hold up the others", async () => {
    const add = f.db.prepare("INSERT INTO sent (chat, message, created) VALUES (?, ?, ?)");
    for (let i = 0; i < 150; i++) {
      const id = f.telegram.write();
      add.run(f.env.TG_CHAT_ID, id, START + i);
      if (i < 40) f.telegram.stuck.add(`-100123:${id}`);
    }
    for (let h = 0; h < 40; h++) await run(91 + h / 24);
    expect(count("sent")).toBe(40);
  });

  it("a chat full of messages that never go does not hold up the other chat", async () => {
    const add = f.db.prepare("INSERT INTO sent (chat, message, created) VALUES (?, ?, ?)");
    for (let i = 0; i < 40; i++) {
      const id = f.telegram.write();
      add.run("-100123", id, START);
      f.telegram.stuck.add(`-100123:${id}`);
    }
    for (let h = 0; h < 12; h++) await run(91 + h / 24);
    f.telegram.admin.add("-100777");
    for (let i = 0; i < 3; i++) add.run("-100777", f.telegram.write(undefined, "-100777"), START);
    await run(92);
    expect(all("SELECT DISTINCT chat FROM sent")).toEqual([{ chat: "-100123" }]);
  });

  it("the refused ones take turns, so one that can go again does go", async () => {
    const add = f.db.prepare("INSERT INTO sent (chat, message, created) VALUES (?, ?, ?)");
    const ids = Array.from({ length: 40 }, (_, i) => {
      const id = f.telegram.write();
      add.run("-100123", id, START + i);
      f.telegram.stuck.add(`-100123:${id}`);
      return id;
    });
    for (let h = 0; h < 12; h++) await run(91 + h / 24);
    f.telegram.stuck.delete(`-100123:${ids[39]!}`);
    for (let h = 12; h < 24; h++) await run(91 + h / 24);
    expect(count("sent")).toBe(39);
  });

  it("three days long: Pavlo is told once, with links", async () => {
    await contact("sanne@example.org");
    const [m] = all<{ message: number }>("SELECT message FROM sent");
    f.telegram.stuck.add(`-100123:${m!.message}`);
    for (let h = 0; h < 72; h += 6) await run(91 + h / 24);
    const told = () => texts().filter((t) => t.startsWith("For three days"));
    expect(told()).toEqual([]);
    for (let h = 72; h < 200; h += 8) await run(91 + h / 24);
    expect(told()).toEqual([
      `For three days we could not delete 1 message in Telegram. We try again every hour, or you can delete it yourself:\nhttps://t.me/c/123/${m!.message}`,
    ]);
    expect(count("sent")).toBe(2);
  });

  it("more than 20 links: Pavlo is told how many are not shown", async () => {
    const add = f.db.prepare("INSERT INTO state (what, since, tried) VALUES (?, ?, ?)");
    for (let i = 1; i <= 25; i++) add.run(`message:-100123:${i}`, START, START);
    await run(3);
    expect(lastText()).toMatch(/could not delete 25 messages/);
    expect(lastText().match(/https:/g)).toHaveLength(20);
    expect(lastText()).toMatch(/\nand 5 more$/);
  });

  it("a message or a topic that Pavlo deleted himself does not stop the others", async () => {
    for (const d of [ANNA, BEN]) await report(d);
    f.telegram.removes(topicOf(ANNA));
    await run(91);
    expect(f.telegram.left()).toEqual([]);
    expect([count("sent"), count("topics")]).toEqual([0, 0]);
  });

  it("a sender whose topic Pavlo deleted gets a new one in the next hour", async () => {
    await report(ANNA);
    f.telegram.removes(topicOf(ANNA));
    await report(ANNA, { text: "Second" });
    await run(0.05);
    expect(all("SELECT status FROM reports ORDER BY rowid")).toEqual([{ status: "new" }, { status: "new" }]);
    expect(f.telegram.left()).toHaveLength(2);
  });

  it("words that could mean the whole chat is gone do not count as deleted", async () => {
    await report(ANNA);
    const real = f.fetch;
    vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
      url.endsWith("/deleteForumTopic")
        ? Promise.resolve(Response.json({ ok: false, error_code: 400, description: "Bad Request: chat not found" }))
        : real(url, init),
    );
    await run(91);
    expect(count("topics")).toBe(1);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("chat not found"));
  });

  it.each([429, 500, 0])("an outage (%i) deletes nothing and marks no message", async (code) => {
    await report(ANNA);
    f.telegram.down.set("deleteMessages", code).set("deleteForumTopic", code);
    await run(91);
    expect(count("sent")).toBe(1);
    expect(all("SELECT what FROM state WHERE what LIKE 'message:%'")).toEqual([]);
    for (let h = 6; h < 100; h += 6) await run(91 + h / 24);
    expect(texts().filter((t) => t.startsWith("For three days"))).toHaveLength(1);
    f.telegram.down.clear();
    await run(96);
    expect(count("topics")).toBe(0);
    expect(all("SELECT what FROM state")).toEqual([{ what: "taken over" }]);
  });

  it("without the right to delete, nothing counts as deleted and Pavlo is told once", async () => {
    await report(ANNA);
    f.telegram.admin.clear();
    const before = f.telegram.left();
    await run(91);
    await run(92);
    expect(f.telegram.left()).toEqual(expect.arrayContaining(before));
    expect(f.telegram.all("deleteMessages")).toEqual([]);
    expect(f.telegram.all("deleteForumTopic")).toEqual([]);
    expect(count("topics")).toBe(1);
    expect(texts().slice(1)).toEqual([
      "The bot can't delete messages in this group, so the old ones stay. Open the admin rights of the bot and turn on \"Delete messages\".",
    ]);
    f.telegram.admin.add(f.env.TG_CHAT_ID);
    await run(93);
    expect(count("topics")).toBe(0);
  });

  it("an old private chat without the right does not hold up the group", async () => {
    await report(ANNA);
    const add = f.db.prepare("INSERT INTO sent (chat, message, created) VALUES ('555', ?, ?)");
    for (let i = 1; i <= 150; i++) add.run(i, START - DAY);
    await run(91);
    expect(all("SELECT DISTINCT chat FROM sent WHERE created < ?", START + DAY)).toEqual([{ chat: "555" }]);
    expect(lastText()).toBe(
      "The bot can't delete the old messages in a chat that it used before. Delete them there yourself.",
    );
  });

  it("files that can't be deleted keep their reports, and the rest goes on", async () => {
    await report(ANNA, { files: true });
    await contact("sanne@example.org");
    const real = f.env.FILES!.delete;
    f.env.FILES!.delete = () => Promise.reject(new Error("R2 is down"));
    for (let h = 0; h < 100; h += 6) await run(91 + h / 24);
    expect([count("reports"), count("contacts")]).toEqual([1, 0]);
    expect(texts().filter((t) => t.startsWith("For three days"))).toEqual([
      "For three days we could not delete the pictures, voice notes and logs of 1 report at Cloudflare. We try again every hour.",
    ]);
    f.env.FILES!.delete = real;
    await run(96);
    expect([count("reports"), f.files.size]).toEqual([0, 0]);
  });
});

describe("the reports that Telegram refused", () => {
  it("a picture and a voice note that Telegram refused: Pavlo reads where they are", async () => {
    f.telegram.refused.add("sendPhoto").add("sendVoice");
    const id = await report(ANNA, { files: true });
    expect(texts()[0]).toMatch(
      new RegExp(`\\n\\nWe could not send the picture to Telegram. It is at Cloudflare, in the R2 bucket, as ${id}/screenshot.$`),
    );
    expect(texts()[1]).toBe(
      `We could not send the voice note to Telegram (no). It is at Cloudflare, in the R2 bucket, as ${id}/voice.`,
    );
    expect([...f.files.keys()]).toEqual(expect.arrayContaining([`${id}/screenshot`, `${id}/voice`]));
    f.env.FILES = undefined;
    await report(ANNA, { files: true });
    expect(texts()[2]).toMatch(/\n\nWe could not send the picture to Telegram\. Ask the sender to send it again\.$/);
    expect(texts()[3]).toBe("We could not send the voice note to Telegram (no).");
  });

  const LOST = "We could not send the picture to Telegram.";
  const AGAIN = "Ask the sender to send it again.";
  /** What Pavlo reads about a lost picture, wherever it stands. */
  const notes = () => texts().filter((t) => t.includes(LOST));
  const photoBreaks = () => {
    const real = f.fetch;
    vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
      url.endsWith("/sendPhoto") ? Promise.reject(new Error("the connection broke")) : real(url, init),
    );
  };

  it.each([
    ["a broken connection", photoBreaks],
    ["a refusal", () => void f.telegram.refused.add("sendPhoto")],
  ])("%s: the report says that the picture is missing, and where it is", async (_, breaks) => {
    breaks();
    const short = await report(ANNA, { files: true });
    const long = await report(ANNA, { files: true, text: "a".repeat(2000) });
    const file = await report(ANNA, { files: true, text: "a".repeat(5000) });
    expect(all("SELECT status FROM reports")).toEqual(Array(3).fill({ status: "new" }));
    expect(notes()).toHaveLength(3);
    for (const [i, id] of [short, long, file].entries())
      expect(notes()[i]).toContain(`${LOST} It is at Cloudflare, in the R2 bucket, as ${id}/screenshot.`);
    expect(notes().join()).not.toContain(AGAIN);
  });

  it("a note that does not fit under the report comes as its own message", async () => {
    f.telegram.refused.add("sendPhoto");
    await report(ANNA, { files: true, text: "a".repeat(1000) });
    const whole = texts()[0]!.split(`\n\n${LOST}`)[0]!;
    const room = 4096 - whole.length + 1000;
    for (const length of [room - 50, room]) await report(ANNA, { files: true, text: "a".repeat(length) });
    expect(all("SELECT status FROM reports")).toEqual(Array(3).fill({ status: "new" }));
    expect(notes()).toHaveLength(3);
    for (const text of notes().slice(1)) expect(text.startsWith(LOST)).toBe(true);
  });

  it("a report without a device: Pavlo is not told to ask for the picture", async () => {
    f.env.FILES = undefined;
    f.telegram.refused.add("sendPhoto");
    await report(undefined, { files: true });
    expect(notes()).toEqual([expect.stringMatching(new RegExp(`\\n\\n${LOST.replaceAll(".", "\\.")}$`))]);
  });

  it("sent again without its picture, a long report gets the note as its own message", async () => {
    f.env.FILES = undefined;
    f.telegram.refused.add("sendMessage").add("sendPhoto");
    await report(ANNA, { files: true, text: "a".repeat(3950) });
    f.telegram.refused.clear();
    const before = f.telegram.calls.length;
    await run(0.05);
    expect(all("SELECT status FROM reports")).toEqual([{ status: "new" }]);
    const after = f.telegram.calls.slice(before).map((c) => String(c.body.text));
    expect(after).toContain(`${LOST} ${AGAIN}`);
  });

  it("a full store: the report arrives with its picture and voice note", async () => {
    f.env.FILES!.put = () => Promise.reject(new Error("R2 is full"));
    await report(ANNA, { files: true });
    expect(all("SELECT status FROM reports")).toEqual([{ status: "new" }]);
    expect(f.telegram.all("sendPhoto")).toHaveLength(1);
    expect(f.telegram.all("sendVoice")).toHaveLength(1);
    expect(notes()).toEqual([]);
  });

  it("a full store and a refusal: Pavlo reads that he has to ask for the picture", async () => {
    f.env.FILES!.put = () => Promise.reject(new Error("R2 is full"));
    f.telegram.refused.add("sendPhoto").add("sendVoice");
    await report(ANNA, { files: true });
    expect(notes()).toEqual([expect.stringMatching(new RegExp(`\\n\\n${LOST} ${AGAIN}$`))]);
    expect(texts()).toContain("We could not send the voice note to Telegram (no).");
  });

  it.each([
    ["no bucket", () => void (f.env.FILES = undefined)],
    ["a full store", () => void (f.env.FILES!.put = () => Promise.reject(new Error("R2 is full")))],
  ])("sent again in the next hour after %s, it says that the picture is missing", async (_, without) => {
    without();
    f.telegram.refused.add("sendMessage").add("sendPhoto");
    await report(ANNA, { files: true });
    f.telegram.refused.clear();
    const before = f.telegram.calls.length;
    await run(0.05);
    const sent = f.telegram.calls.slice(before).filter((c) => String(c.body.text).includes(LOST));
    expect(sent.map((c) => String(c.body.text))).toEqual([
      expect.stringMatching(new RegExp(`\\n\\n${LOST} ${AGAIN}$`)),
    ]);
  });

  it("sent again with the picture from the store, it says nothing", async () => {
    f.telegram.refused.add("sendMessage").add("sendPhoto");
    await report(ANNA, { files: true });
    f.telegram.refused.clear();
    const before = f.telegram.calls.length;
    await run(0.05);
    expect(f.telegram.calls.slice(before).filter((c) => c.method === "sendPhoto")).toHaveLength(1);
    expect(f.telegram.calls.slice(before).filter((c) => String(c.body.text).includes(LOST))).toEqual([]);
  });

  const VOICE_LOST = "We could not send the voice note to Telegram.";
  const LOG_LOST = "We could not send the log to Telegram.";

  it("a voice note that was not stored is missed when the report is sent again", async () => {
    f.env.FILES = undefined;
    f.telegram.refused.add("sendMessage").add("sendPhoto");
    await report(ANNA, { files: true });
    f.telegram.refused.clear();
    const before = f.telegram.calls.length;
    await run(0.05);
    const after = f.telegram.calls.slice(before).map((c) => String(c.body.text));
    expect(after).toContain(`${VOICE_LOST} Ask the sender to send it again.`);
  });

  it("sends the log with a report that goes again", async () => {
    f.telegram.refused.add("sendMessage").add("sendPhoto");
    const id = await report(ANNA, { files: true });
    f.telegram.refused.clear();
    await run(0.05);
    const logs = f.telegram.all("sendDocument").filter((c) => (c.body.document as File).name === `${id}-log.txt`);
    expect(logs).toHaveLength(1);
    expect(texts().filter((t) => t.startsWith(VOICE_LOST) || t.startsWith(LOG_LOST))).toEqual([]);
  });

  it.each([400, 0])("a log that does not arrive (%i) is mentioned, with its place", async (code) => {
    const real = f.fetch;
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      const file = init.body instanceof FormData ? init.body.get("document") : null;
      if (!(file instanceof File) || !file.name.endsWith("-log.txt")) return real(url, init);
      return code
        ? Promise.resolve(Response.json({ ok: false, error_code: code, description: "no" }))
        : Promise.reject(new Error("the connection broke"));
    });
    const id = await report(ANNA, { files: true });
    expect(texts()).toContain(`${LOG_LOST} It is at Cloudflare, in the R2 bucket, as ${id}/log.`);
    f.env.FILES = undefined;
    await report(ANNA, { files: true });
    expect(texts()).toContain(LOG_LOST);
  });

  it("one that keeps failing: Pavlo is told once, after three days", async () => {
    f.telegram.refused.add("sendMessage");
    const id = await report(ANNA);
    f.telegram.refused.clear();
    f.db.prepare("UPDATE reports SET body = 'broken' WHERE id = ?").run(id);
    const told = () => texts().filter((t) => t.startsWith("For three days"));
    for (let h = 1; h < 72; h += 6) await run(h / 24);
    expect(told()).toEqual([]);
    for (let h = 80; h < 200; h += 8) await run(h / 24);
    expect(told()).toEqual([
      `For three days we could not send 1 report to Telegram. We try again every hour. You can read it at Cloudflare, in the D1 database, in the table reports:\n${id}`,
    ]);
  });

  it("one that throws stops neither the deletion nor the others", async () => {
    f.telegram.refused.add("sendMessage");
    const bad = await report(ANNA);
    const good = await report(BEN);
    f.telegram.refused.clear();
    f.db.prepare("UPDATE reports SET body = 'broken', created = ? WHERE id = ?").run(START + 60 * DAY, bad);
    f.db.prepare("UPDATE reports SET created = ? WHERE id = ?").run(START + 60 * DAY, good);
    f.db.prepare("INSERT INTO contacts (created, ip, email, message) VALUES (?, '', 'a@b.nl', 'x')").run(START);
    await run(91);
    expect(count("contacts")).toBe(0);
    expect(all("SELECT id, status FROM reports ORDER BY id")).toEqual([
      { id: bad, status: "unsent" },
      { id: good, status: "new" },
    ]);
  });

  it("ones that keep failing let a newer one through", async () => {
    f.telegram.refused.add("sendMessage");
    const ids: string[] = [];
    for (let i = 0; i < 30; i++) ids.push(await report(undefined));
    f.telegram.refused.clear();
    for (const id of ids.slice(0, 29)) f.db.prepare("UPDATE reports SET body = '\"' WHERE id = ?").run(id);
    for (let h = 0; h < 4; h++) await run(h / 24);
    expect(all("SELECT status FROM reports WHERE id = ?", ids[29]!)).toEqual([{ status: "new" }]);
  });
});

describe("/delete", () => {
  it("asks first, and Cancel deletes nothing", async () => {
    for (let i = 0; i < 3; i++) await report(ANNA);
    const topic = topicOf(ANNA);
    const left = f.telegram.left();
    await pavlo("/delete", { topic });
    const asked = f.telegram.last("sendMessage");
    expect(asked.body.text).toBe(
      "This deletes all 3 reports from this sender in Telegram and at Cloudflare, with the pictures, voice notes and logs. It also deletes your answers and the sender's name. You can't undo it.",
    );
    expect(asked.body.message_thread_id).toBe(topic);
    expect(buttonsOf(asked).map((b) => b.text)).toEqual(["Delete everything", "Cancel"]);
    await press("Cancel");
    expect(buttonsOf(f.telegram.last("editMessageReplyMarkup"))).toEqual([]);
    expect(f.telegram.left()).toEqual([...left.slice(0, 3), expect.anything(), expect.anything(), left[3]]);
    expect([count("reports"), count("testers"), count("deleting")]).toEqual([3, 1, 0]);
  });

  it("names one public issue, and keeps its link in the General topic", async () => {
    await report(ANNA);
    f.db.prepare("UPDATE reports SET issue = 'https://github.com/test/test/issues/4'").run();
    await pavlo("/delete", { topic: topicOf(ANNA) });
    expect(lastText()).toBe(
      "This deletes the 1 report from this sender in Telegram and at Cloudflare, with the pictures, voice notes and logs. It also deletes your answers and the sender's name. You can't undo it.\n\nYou have to delete this public issue on GitHub yourself:\nhttps://github.com/test/test/issues/4",
    );
    await press("Delete everything");
    expect(toast()).toBe(DONE);
    expect(lastText()).toBe(
      "You have to delete this public issue on GitHub yourself:\nhttps://github.com/test/test/issues/4",
    );
    expect(f.telegram.last("sendMessage").body.message_thread_id).toBeUndefined();
    expect(f.telegram.left()).toHaveLength(1);
  });

  it("names more than one public issue", async () => {
    for (const n of [4, 5]) {
      const id = await report(ANNA);
      f.db.prepare("UPDATE reports SET issue = ? WHERE id = ?").run(`https://github.com/test/test/issues/${n}`, id);
    }
    const note =
      "You have to delete these public issues on GitHub yourself:\nhttps://github.com/test/test/issues/4\nhttps://github.com/test/test/issues/5";
    await pavlo("/delete", { topic: topicOf(ANNA) });
    expect(lastText()).toContain(`\n\n${note}`);
    await press("Delete everything");
    expect(toast()).toBe(DONE);
    expect(lastText()).toBe(note);
  });

  it("removes one sender and no other, also with the same name", async () => {
    for (const d of [ANNA, BEN]) {
      await report(d, { name: "Sanne", files: true });
      await pavlo("Hoi", { topic: topicOf(d) });
    }
    await report(undefined);
    await contact("sanne@example.org");
    const ben = topicOf(BEN);
    const others = all("SELECT * FROM sent WHERE device IS NOT ? ORDER BY message", ANNA);
    await pavlo("/delete@vuurtoren_bot", { topic: topicOf(ANNA) });
    await press("Delete everything");
    expect(toast()).toBe(DONE);
    expect(all("SELECT device FROM testers")).toEqual([{ device: BEN }]);
    expect(all("SELECT topic FROM topics")).toEqual([{ topic: ben }]);
    expect(all("SELECT reply_to FROM reports ORDER BY id")).toEqual([{ reply_to: BEN }, { reply_to: null }]);
    expect(all("SELECT reply_to FROM replies")).toEqual([{ reply_to: BEN }]);
    expect(f.files.size).toBe(3);
    expect(all("SELECT * FROM sent ORDER BY message")).toEqual(others);
    expect(f.telegram.left()).toHaveLength(others.length + 1);
    expect(count("deleting")).toBe(0);
  });

  it("two devices of one person are two senders", async () => {
    await report(ANNA, { name: "Anna" });
    await report(BEN, { name: "Anna" });
    await pavlo("/delete", { topic: topicOf(ANNA) });
    expect(lastText()).toContain("the 1 report");
    await press("Delete everything");
    expect(all("SELECT reply_to FROM reports")).toEqual([{ reply_to: BEN }]);
  });

  it("is never sent to the sender's app", async () => {
    await report(ANNA);
    for (const t of ["/delete", "/delete@bot", "/Delete now", "/deleteme", "/delete a b@c.nl"])
      await pavlo(t, { topic: topicOf(ANNA) });
    expect(count("replies")).toBe(0);
  });

  it("without a sender it says how to use it, and deletes nothing", async () => {
    await report(undefined);
    const [m] = all<{ message: number }>("SELECT message FROM sent");
    const topic = f.telegram.write();
    for (const at of [{}, { answers: m!.message }, { topic: 999 }, { answers: topic }]) {
      await pavlo("/delete", at);
      expect(lastText()).toBe(USAGE);
      expect(buttonsOf(f.telegram.last("sendMessage"))).toEqual([]);
    }
    await pavlo("/delete Sanne");
    expect(lastText()).toBe(USAGE);
    await pavlo("/delete nobody@example.org");
    expect(lastText()).toBe("We have no messages from nobody@example.org.");
    expect([count("reports"), count("deleting")]).toEqual([1, 0]);
  });

  it("finds an address of 200 characters, written with other capitals", async () => {
    const long = `Sanne.${"a".repeat(50)}@${"b".repeat(136)}.Example`;
    expect(long).toHaveLength(201);
    await contact(long);
    await contact(long.toLowerCase());
    await contact(`x${long}`.slice(0, 20) + "@example.org");
    await pavlo(`/delete ${long.toUpperCase()}`);
    expect(lastText()).toBe(
      `This deletes all 2 messages from ${long.toUpperCase()}, in Telegram and at Cloudflare. You can't undo it.`,
    );
    await press("Delete everything");
    expect(toast()).toBe(DONE);
    expect(count("contacts")).toBe(1);
    expect(f.telegram.left()).toHaveLength(1);
    expect(JSON.stringify(all("SELECT * FROM contacts")).toLowerCase()).not.toContain(long.toLowerCase());
  });

  it("in a chat without topics, as an answer to any message of a report", async () => {
    f.env.TG_CHAT_ID = "-200";
    f.telegram.admin.add("-200");
    await report(ANNA, { files: true });
    await report(BEN);
    const ids = all<{ message: number }>("SELECT message FROM sent WHERE device = ?", ANNA);
    await pavlo("/delete", { answers: ids.at(-1)!.message });
    await press("Delete everything");
    expect(all("SELECT reply_to FROM reports")).toEqual([{ reply_to: BEN }]);
    expect(f.telegram.left()).toHaveLength(1);
  });

  it("in a private chat Cloudflare is cleared, and Pavlo is told that Telegram is not", async () => {
    f.env.TG_CHAT_ID = "555";
    await report(ANNA);
    await pavlo("/delete", { answers: 1 });
    await press("Delete everything");
    expect(toast()).toBe(NOT_YET);
    expect([count("reports"), count("testers"), count("deleting")]).toEqual([0, 0, 1]);
    await run();
    expect(lastText()).toBe(
      "The bot can't delete old messages in a private chat, so they stay here until you delete them. In a group it can.",
    );
    await run(91);
    await run();
    expect(count("deleting")).toBe(0);
    expect(all("SELECT DISTINCT device FROM sent")).toEqual([{ device: null }]);
  });

  it("asks again when the sender wrote after the question", async () => {
    await report(ANNA);
    await pavlo("/delete", { topic: topicOf(ANNA) });
    day(1);
    await report(ANNA);
    await pressAt(dataOf("Delete everything"), 4);
    expect(count("reports")).toBe(2);
    expect(lastText()).toContain("all 2 reports");
    await press("Delete everything");
    expect(toast()).toBe(DONE);
    expect(f.telegram.left()).toEqual([]);
  });

  it("says to read the new question only when Telegram showed one", async () => {
    await report(ANNA);
    await pavlo("/delete", { topic: topicOf(ANNA) });
    // The old button. The one of a question that Telegram refused is never on Pavlo's screen.
    const old = dataOf("Delete everything");
    day(1);
    await report(ANNA);
    f.telegram.refused.add("sendMessage");
    await pressAt(old, 4);
    expect(toast()).toBe("The sender wrote again, but Telegram did not show the new question. Press Delete everything again.");
    expect(f.telegram.all("editMessageReplyMarkup")).toEqual([]);
    f.telegram.refused.clear();
    await pressAt(old, 4);
    expect(toast()).toBe("The sender wrote again. Read the new question.");
    expect(count("reports")).toBe(2);
  });

  it("a new question works while Telegram still refuses the first deletion", async () => {
    await report(ANNA);
    await pavlo("/delete", { topic: topicOf(ANNA) });
    f.telegram.down.set("deleteMessages", 500).set("deleteForumTopic", 500);
    await press("Delete everything");
    day(1);
    await report(ANNA);
    await pavlo("/delete", { topic: topicOf(ANNA) });
    f.telegram.down.clear();
    await press("Delete everything");
    expect(toast()).toBe(DONE);
    for (const t of TABLES) expect(count(t), t).toBe(0);
    expect(f.telegram.left()).toEqual([]);
  });

  it("a second /delete takes the answers that came after a refused first one, and an old button does not", async () => {
    for (const files of [true, false]) {
      f = fakes();
      vi.stubGlobal("fetch", f.fetch);
      day(0);
      await report(ANNA);
      const topic = topicOf(ANNA);
      await pavlo("/delete", { topic });
      const first = dataOf("Delete everything");
      const { message } = all<{ message: number }>("SELECT MAX(message) AS message FROM sent")[0]!;
      f.telegram.down.set("deleteMessages", 500).set("deleteForumTopic", 500);
      const { delete: remove } = f.env.FILES!;
      // Without its files the report is still at Cloudflare when Pavlo asks again.
      if (files) f.env.FILES!.delete = () => Promise.reject(new Error("R2 is down"));
      await press("Delete everything");
      await pavlo("One more thing", { topic });
      await pressAt(first, message);
      expect(toast()).toBe(NOT_YET);
      expect(all("SELECT text FROM replies")).toEqual([{ text: "One more thing" }]);
      await pavlo("/delete", { topic });
      expect(lastText()).toContain("your answers");
      await run(0.04);
      expect(count("replies")).toBe(1);
      await pressAt(dataOf("Delete everything"), all<{ message: number }>("SELECT MAX(message) AS message FROM sent")[0]!.message);
      expect(count("replies")).toBe(0);
      f.telegram.down.clear();
      f.env.FILES!.delete = remove;
      await run(0.08);
      for (const t of TABLES) expect(count(t), t).toBe(0);
      expect(f.telegram.left()).toEqual([]);
    }
  });

  it("pressed twice, or long after, it deletes no more than was asked", async () => {
    await report(ANNA);
    const topic = topicOf(ANNA);
    await pavlo("/delete", { topic });
    const data = buttonsOf(f.telegram.last("sendMessage"))[0]!.callback_data!;
    const { message } = all<{ message: number }>("SELECT MAX(message) AS message FROM sent")[0]!;
    await Promise.all([pressAt(data, message), pressAt(data, message)].map((p) => p.catch(() => null)));
    expect(count("reports")).toBe(0);
    day(1);
    await report(ANNA, { name: "Anna" });
    await pressAt(data, message);
    expect(toast()).toBe("This button no longer works. If something is left, write /delete again.");
    expect([count("reports"), count("testers"), count("deleting")]).toEqual([1, 1, 0]);
    expect(f.telegram.left()).toHaveLength(2);
  });

  it("an old button for an address does not touch what came later", async () => {
    await contact("a@example.org");
    await pavlo("/delete a@example.org");
    const data = buttonsOf(f.telegram.last("sendMessage"))[0]!.callback_data!;
    await press("Delete everything");
    await contact("a@example.org");
    await pressAt(data, 3);
    expect(count("contacts")).toBe(1);
  });

  it("a deletion that was cut short goes on in the next hour, and spares what came after it", async () => {
    await report(ANNA, { name: "Anna", files: true });
    await pavlo("Hoi", { topic: topicOf(ANNA) });
    await pavlo("/delete", { topic: topicOf(ANNA) });
    f.telegram.down.set("deleteMessages", 500).set("deleteForumTopic", 500);
    await press("Delete everything");
    expect(toast()).toBe(NOT_YET);
    expect(all("SELECT who FROM deleting")).toEqual([{ who: `device:${ANNA}` }]);
    expect([count("reports"), f.files.size]).toEqual([0, 0]);
    day(0.01);
    const id = await report(ANNA, { name: "Anna" });
    f.telegram.down.clear();
    await run(0.04);
    expect(count("deleting")).toBe(0);
    expect(all("SELECT report_id FROM sent")).toEqual([{ report_id: id }]);
    expect(all("SELECT name FROM testers")).toEqual([{ name: "Anna" }]);
    expect(f.telegram.left()).toHaveLength(2);
  });

  it("a deletion that Telegram refuses for months never takes what came after it", async () => {
    await report(ANNA);
    const topic = topicOf(ANNA);
    await pavlo("/delete", { topic });
    const [m] = all<{ message: number }>("SELECT message FROM sent");
    f.telegram.stuck.add(`-100123:${m!.message}`);
    const ask = f.env.DB.batch;
    // A new report comes in just before Pavlo's confirmation is written down.
    f.env.DB.batch = async (statements) => {
      if (count("deleting") === 0 && count("reports") === 1 && f.telegram.calls.at(-1)?.method !== "editMessageReplyMarkup") {
        f.env.DB.batch = ask;
        const reading = await ask(statements);
        day(0.01);
        await report(ANNA, { name: "Anna" });
        return reading as never;
      }
      return ask(statements);
    };
    await press("Delete everything");
    expect(all("SELECT closing FROM topics")).toEqual([{ closing: null }]);
    expect([count("reports"), count("deleting")]).toEqual([1, 1]);
    day(85);
    await pavlo("Sorry for the wait", { topic });
    for (const d of [89, 90.5, 91, 92]) await run(d);
    // The new report is old now, but Pavlo's answer is not.
    expect([count("reports"), count("replies"), count("testers"), count("topics")]).toEqual([0, 1, 1, 1]);
    expect(f.telegram.all("deleteForumTopic")).toEqual([]);
  });

  it("while the old topic waits to be deleted, new reports share a new one", async () => {
    await report(ANNA);
    const old = topicOf(ANNA);
    await pavlo("/delete", { topic: old });
    f.telegram.stuck.add(`-100123:${old}`);
    await press("Delete everything");
    day(0.01);
    for (let i = 0; i < 3; i++) await report(ANNA);
    expect(f.telegram.all("createForumTopic")).toHaveLength(2);
    const used = f.telegram.all("sendMessage").slice(-3).map((c) => c.body.message_thread_id);
    expect(used).toEqual([topicOf(ANNA), topicOf(ANNA), topicOf(ANNA)]);
    expect(topicOf(ANNA)).not.toBe(old);
  });

  it("a report that is on its way when Pavlo confirms goes too", async () => {
    const real = f.fetch;
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      if (url.endsWith("/sendMessage"))
        f.db.prepare("INSERT OR IGNORE INTO deleting VALUES (?, ?)").run(`device:${ANNA}`, START);
      return real(url, init);
    });
    await report(ANNA);
    expect(all("SELECT created FROM sent")).toEqual([{ created: 0 }]);
  });

  it("a refused report of a sender who is being deleted is not sent again", async () => {
    await report(ANNA);
    f.telegram.refused.add("sendMessage");
    const id = await report(ANNA);
    f.telegram.refused.clear();
    f.env.FILES!.delete = () => Promise.reject(new Error("R2 is down"));
    await pavlo("/delete", { topic: topicOf(ANNA) });
    await press("Delete everything");
    await run(0.04);
    expect(all("SELECT status FROM reports WHERE id = ?", id)).toEqual([{ status: "unsent" }]);
    expect(f.telegram.left()).toEqual([]);
  });

  it("a report that is being sent while its sender is deleted does not stay in Telegram", async () => {
    await report(ANNA);
    const real = f.fetch;
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      if (url.endsWith("/sendMessage")) f.db.exec("DELETE FROM reports; DELETE FROM testers");
      return real(url, init);
    });
    await report(ANNA);
    vi.stubGlobal("fetch", real);
    expect(all("SELECT created FROM sent WHERE message = 3")).toEqual([{ created: 0 }]);
    await run();
    expect(f.telegram.left()).toHaveLength(2);
  });

  it("1,200 messages of one sender take more than one hour", async () => {
    await report(ANNA);
    const add = f.db.prepare("INSERT INTO sent (chat, message, created, device) VALUES (?, ?, ?, ?)");
    for (let i = 0; i < 1200; i++) add.run(f.env.TG_CHAT_ID, f.telegram.write(), START, ANNA);
    const old = f.db.prepare("INSERT INTO reports (id, created, ip, body, status, reply_to) VALUES (?, ?, '', '{}', 'new', ?)");
    for (let i = 0; i < 700; i++) old.run(`r-old${String(i).padStart(6, "0")}`, START, ANNA);
    await pavlo("/delete", { topic: topicOf(ANNA) });
    expect(lastText()).toContain("all 701 reports");
    await press("Delete everything");
    expect(toast()).toBe(NOT_YET);
    for (let h = 1; h < 8; h++) await run(h / 24);
    for (const t of TABLES) expect(count(t), t).toBe(0);
    expect(f.telegram.left()).toEqual([]);
  });

  it("an answer to a preview reaches the sender in a chat without topics", async () => {
    f.env.TG_CHAT_ID = "555";
    const id = await report(ANNA);
    await pressAt(`issue:${id}`, 1);
    await pavlo("Thanks", { answers: 2 });
    expect(all("SELECT report_id, reply_to, text FROM replies")).toEqual([
      { report_id: id, reply_to: ANNA, text: "Thanks" },
    ]);
  });
});

/** The tables of 23 December 2026, before `sent`. */
const OLD_SCHEMA = `
CREATE TABLE reports (id TEXT PRIMARY KEY, created INTEGER NOT NULL, ip TEXT NOT NULL, body TEXT NOT NULL,
  transcript TEXT, status TEXT NOT NULL, issue TEXT, tg_message INTEGER, reply_to TEXT);
CREATE INDEX reports_ip ON reports (ip, created);
CREATE INDEX reports_tg ON reports (tg_message);
CREATE TABLE replies (id INTEGER PRIMARY KEY AUTOINCREMENT, report_id TEXT NOT NULL, reply_to TEXT NOT NULL,
  text TEXT NOT NULL, created INTEGER NOT NULL, delivered INTEGER);
CREATE INDEX replies_to ON replies (reply_to, delivered);
CREATE TABLE contacts (id INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER NOT NULL, ip TEXT NOT NULL,
  name TEXT, email TEXT NOT NULL, message TEXT NOT NULL);
CREATE INDEX contacts_ip ON contacts (ip, created);
CREATE TABLE testers (device TEXT PRIMARY KEY, name TEXT, topic INTEGER, created INTEGER NOT NULL);
CREATE INDEX testers_topic ON testers (topic);
INSERT INTO reports VALUES ('r-old00001', 1, 'ip', '{}', NULL, 'new', NULL, 12, 'dev-old00001');
INSERT INTO replies VALUES (1, 'r-old00001', 'dev-old00001', 'Hoi', 2, NULL);
INSERT INTO contacts VALUES (1, 3, 'ip', NULL, 'a@example.org', 'Hello');
INSERT INTO testers VALUES ('dev-old00001', 'Anna', 5, 1);`;

describe("a server that runs since November", () => {
  /** A database as it is before the first run of this version. */
  const old = (rows: [id: string, message: number | null, device: string, day: number][]) => {
    const add = f.db.prepare(
      "INSERT INTO reports (id, created, ip, body, status, tg_message, reply_to) VALUES (?, ?, '', '{}', 'new', ?, ?)",
    );
    for (const [id, message, device, d] of rows) add.run(id, START + d * DAY, message, device);
  };

  it("the old tables take the new schema and keep their rows", () => {
    const db = new DatabaseSync(":memory:");
    db.exec(OLD_SCHEMA);
    const tables = ["reports", "replies", "contacts", "testers"];
    const rows = () => tables.map((t) => db.prepare(`SELECT * FROM ${t}`).all());
    const before = rows();
    const schema = readFileSync(new URL("../schema.sql", import.meta.url), "utf8");
    db.exec(schema);
    db.exec(schema);
    expect(rows()).toEqual(before);
    for (const t of ["sent", "deleting", "topics", "state"])
      expect(db.prepare(`SELECT * FROM ${t}`).all()).toEqual([]);
  });

  it("takes over the messages and topics it knows, once and in this chat", async () => {
    old([["r-old00001", 12, ANNA, -20], ["r-old00002", null, ANNA, -10], ["r-old00003", 14, BEN, -5]]);
    f.db.prepare("INSERT INTO testers VALUES (?, 'Anna', 5, ?)").run(ANNA, START - 20 * DAY);
    await run();
    const known = [
      { chat: "-100123", message: 12, report_id: "r-old00001", device: ANNA, created: START - 20 * DAY },
      { chat: "-100123", message: 14, report_id: "r-old00003", device: BEN, created: START - 5 * DAY },
    ];
    const rows = () => all("SELECT chat, message, report_id, device, created FROM sent ORDER BY chat, message");
    expect(rows()).toEqual(known);
    expect(all("SELECT chat, topic, device FROM topics")).toEqual([{ chat: "-100123", topic: 5, device: ANNA }]);
    f.env.TG_CHAT_ID = "-100777";
    await run(1);
    expect(rows()).toEqual(known);
    expect(count("topics")).toBe(1);
  });

  it("does not take over numbers that fell back: they are from another chat", async () => {
    old([["r-old00001", 80, ANNA, -20], ["r-old00002", 4, ANNA, -10], ["r-old00003", 6, BEN, -5]]);
    await run();
    expect(all("SELECT message FROM sent ORDER BY message")).toEqual([{ message: 4 }, { message: 6 }]);
  });

  it("a report before the first run finds the topic that is there", async () => {
    f.db.prepare("INSERT INTO testers VALUES (?, 'Anna', 5, ?)").run(ANNA, START - DAY);
    await report(ANNA, { name: "Anna" });
    expect(f.telegram.all("createForumTopic")).toEqual([]);
    expect(f.telegram.last("sendMessage").body.message_thread_id).toBe(5);
  });

  it("the General topic is never deleted", async () => {
    for (const topic of [0, 1]) {
      f.db.prepare("INSERT INTO testers VALUES (?, NULL, ?, ?)").run(`dev-gen0000${topic}`, topic, START - DAY);
      f.db.prepare("INSERT INTO topics (chat, topic, device) VALUES (?, ?, ?)").run("-100123", topic, `dev-gen0000${topic}`);
    }
    await run(91);
    expect(f.telegram.all("deleteForumTopic")).toEqual([]);
    expect([count("testers"), count("topics")]).toEqual([0, 0]);
  });

  it("/delete says which messages in Telegram it does not know", async () => {
    f.db.prepare("INSERT INTO contacts (created, ip, email, message) VALUES (?, '', 'a@example.org', 'x')").run(START - DAY);
    await run();
    day(0.5);
    await contact("a@example.org");
    await pavlo("/delete a@example.org");
    const note =
      "We don't know all messages in Telegram from before 24 December 2026, 10:00. Look for the ones that are left and delete them yourself.";
    expect(lastText()).toBe(
      `This deletes all 2 messages from a@example.org, in Telegram and at Cloudflare. You can't undo it.\n\n${note}`,
    );
    await press("Delete everything");
    expect(toast()).toBe("Everything that we know about is deleted.");
    expect(lastText()).toBe(note);
  });
});

/** Holds the first one that comes here until `open`, and tells when it has come. */
function gate() {
  let open!: () => void;
  let reached!: () => void;
  const shut = new Promise<void>((done) => (open = done));
  const held = new Promise<void>((done) => (reached = done));
  let first = true;
  const wait = async () => {
    if (!first) return;
    first = false;
    reached();
    await shut;
  };
  return { held, open, wait };
}

describe("two runs at the same moment", () => {
  /** A deletion that Pavlo confirmed and that Telegram did not answer to. */
  async function cutShort() {
    await report(ANNA);
    await pavlo("/delete", { topic: topicOf(ANNA) });
    f.telegram.down.set("deleteMessages", 500).set("deleteForumTopic", 500);
    await press("Delete everything");
    f.telegram.down.clear();
    day(0.01);
  }

  /** The new report is at Cloudflare and in Telegram, in its topic. */
  async function stays(id: string) {
    expect(all("SELECT id, status FROM reports")).toEqual([{ id, status: "new" }]);
    expect(all("SELECT report_id FROM sent")).toEqual([{ report_id: id }]);
    expect(f.telegram.left()).toEqual([expect.any(String), `topic -100123:${topicOf(ANNA)}`]);
    expect(all("SELECT device FROM testers")).toEqual([{ device: ANNA }]);
  }

  it("one held at a query takes nothing of what the sender wrote after the other finished", async () => {
    await cutShort();
    const query = gate();
    const prepare = f.env.DB.prepare;
    // The first run has read what it has to delete, and waits.
    f.env.DB.prepare = (sql) => {
      const statement = prepare(sql);
      if (!sql.startsWith("SELECT who FROM deleting")) return statement;
      return {
        ...statement,
        all: async <T>() => {
          const read = await statement.all<T>();
          await query.wait();
          return read;
        },
      };
    };
    const first = worker.scheduled(null, f.env);
    await query.held;
    await worker.scheduled(null, f.env);
    expect(count("deleting")).toBe(0);
    const id = await report(ANNA);
    query.open();
    await first;
    await stays(id);
  });

  it("one held at Telegram takes nothing of what the sender wrote after the other finished", async () => {
    await cutShort();
    const call = gate();
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url.endsWith("/getChatMember")) await call.wait();
      return f.fetch(url, init);
    });
    const first = worker.scheduled(null, f.env);
    await call.held;
    await worker.scheduled(null, f.env);
    expect(count("deleting")).toBe(0);
    const id = await report(ANNA);
    call.open();
    await first;
    await stays(id);
  });

  it("an old button held until its deletion is over takes no answer that came after it", async () => {
    await report(ANNA);
    const topic = topicOf(ANNA);
    await pavlo("/delete", { topic });
    f.telegram.down.set("deleteMessages", 500).set("deleteForumTopic", 500);
    await press("Delete everything");
    const { message } = all<{ message: number }>("SELECT MAX(message) AS message FROM sent")[0]!;
    await pavlo("One more thing", { topic });
    f.telegram.down.clear();
    const query = gate();
    const prepare = f.env.DB.prepare;
    f.env.DB.prepare = (sql) => {
      const statement = prepare(sql);
      if (!sql.startsWith("SELECT created FROM deleting")) return statement;
      return {
        ...statement,
        bind: (...v) => {
          const bound = statement.bind(...v);
          return { ...bound, first: async <T>() => (await query.wait(), bound.first<T>()) };
        },
      };
    };
    const old = hook({
      callback_query: {
        id: "cb",
        data: dataOf("Delete everything"),
        message: { message_id: message, chat: { id: Number(f.env.TG_CHAT_ID) } },
      },
    });
    await query.held;
    await worker.scheduled(null, f.env);
    expect(count("deleting")).toBe(0);
    query.open();
    await old;
    expect(all("SELECT text FROM replies")).toEqual([{ text: "One more thing" }]);
  });

  it("a slow first press leaves nothing of what a later press confirmed", async () => {
    await report(ANNA);
    day(1);
    await report(ANNA);
    await confirmSender(f.env, ANNA, START + DAY);
    // The first press asked about the first report only, and is written down last.
    await confirmSender(f.env, ANNA, START);
    await run(1.04);
    expect([count("reports"), count("sent"), count("deleting")]).toEqual([0, 0, 0]);
  });

  it("one that is finishing does not take away what Pavlo confirms at that moment", async () => {
    await cutShort();
    const finishing = gate();
    const pressed = gate();
    const { batch, prepare } = f.env.DB;
    // The hourly run has counted nothing left, and waits before it removes its row.
    f.env.DB.batch = async (statements) => {
      if ((statements[0] as unknown as { sql: string }).sql.startsWith("DELETE FROM deleting"))
        await finishing.wait();
      return batch(statements);
    };
    const first = worker.scheduled(null, f.env);
    await finishing.held;
    await report(ANNA);
    await pavlo("/delete", { topic: topicOf(ANNA) });
    // The press has written down the new confirmation, and waits before it reads it.
    f.env.DB.prepare = (sql) => {
      const statement = prepare(sql);
      if (!sql.startsWith("SELECT created AS confirmed FROM deleting")) return statement;
      return {
        ...statement,
        bind: (...v) => {
          const bound = statement.bind(...v);
          return { ...bound, first: async <T>() => (await pressed.wait(), bound.first<T>()) };
        },
      };
    };
    const second = press("Delete everything");
    await pressed.held;
    finishing.open();
    await first;
    pressed.open();
    await second;
    expect(toast()).toBe(DONE);
    expect([count("reports"), count("testers"), count("deleting")]).toEqual([0, 0, 0]);
  });
});

describe("deleteSent", () => {
  it("counts what is gone and what is left", async () => {
    const env: Env = f.env;
    await report(ANNA, { files: true });
    await report(BEN);
    const ids = all<{ message: number }>("SELECT message FROM sent WHERE device = ?", ANNA);
    f.telegram.stuck.add(`-100123:${ids[1]!.message}`);
    await confirmSender(env, ANNA, START);
    expect(await deleteSent(env, { device: ANNA })).toEqual({ deleted: ids.length - 1, left: 1 });
    expect(all("SELECT device FROM sent ORDER BY message")).toEqual([{ device: ANNA }, { device: BEN }]);
  });

  it("a message that can't be written down is tried twice and then logged", async () => {
    const prepare = f.env.DB.prepare.bind(f.env.DB);
    vi.spyOn(f.env.DB, "prepare").mockImplementation((sql) => {
      if (sql.startsWith("INSERT OR IGNORE INTO sent")) throw new Error("D1 is down");
      return prepare(sql);
    });
    await report(undefined);
    expect(all("SELECT status FROM reports")).toEqual([{ status: "new" }]);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("message 1 in -100123"), expect.any(Error));
  });
});
