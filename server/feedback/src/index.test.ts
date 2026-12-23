import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buttonsOf, fakes } from "./fakes.js";
import worker from "./index.js";
import { issueBody, issuePreview, readReport, type Report } from "./logic.js";

const sent = {
  id: "r-1234abcd",
  text: "The card says verb, but it is a noun.",
  version: "0.4.9 (b7c1d68)",
  device: "Android 15, Pixel 8",
  kind: "phone",
  screen: "/read/t42",
  errors: [] as string[],
  replyTo: "dev-5678efgh",
};

let f: ReturnType<typeof fakes>;

beforeEach(() => {
  f = fakes();
  vi.stubGlobal("fetch", f.fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

async function report(over: Partial<typeof sent> & { picked?: string } = {}) {
  const form = new FormData();
  form.set("report", JSON.stringify({ ...sent, ...over }));
  const res = await worker.fetch(
    new Request("https://feedback.example/v1/report", {
      method: "POST",
      headers: { "x-vuurtoren-key": f.env.APP_KEY },
      body: form,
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

/** A press on a button under a message in the chat. */
async function press(data: string, chat = f.env.TG_CHAT_ID, message = 50) {
  await hook({
    callback_query: {
      id: "cb",
      data,
      message: {
        message_id: message,
        chat: { id: Number(chat) },
        message_thread_id: 7,
        is_topic_message: true,
      },
    },
  });
}

const row = () =>
  f.db.prepare("SELECT status, issue FROM reports WHERE id = ?").get(sent.id) as {
    status: string;
    issue: string | null;
  };

describe("reports and answers", () => {
  it("stores a report once when it is sent twice", async () => {
    await report();
    await report();
    expect(f.db.prepare("SELECT COUNT(*) AS n FROM reports").get()).toEqual({ n: 1 });
    expect(f.telegram.all("sendMessage")).toHaveLength(1);
  });

  it("sends a report that Telegram refused in the next hour", async () => {
    f.telegram.refused.add("sendMessage");
    await report();
    expect(row().status).toBe("unsent");
    f.telegram.refused.clear();
    f.db.prepare("UPDATE reports SET created = created - 3600000").run();
    await worker.scheduled(null, f.env);
    expect(row().status).toBe("new");
    expect(f.telegram.last("sendMessage").body.text).toContain(sent.text);
  });

  it("leaves a report that is being sent at this moment to the next hour", async () => {
    f.telegram.refused.add("sendMessage");
    await report();
    f.telegram.refused.clear();
    f.db.prepare("UPDATE reports SET created = created - 4 * 60000").run();
    await worker.scheduled(null, f.env);
    expect(row().status).toBe("unsent");
    f.db.prepare("UPDATE reports SET created = created - 2 * 60000").run();
    await worker.scheduled(null, f.env);
    expect(row().status).toBe("new");
  });

  it("gives an answer in a topic to /v1/replies once", async () => {
    await report();
    const topic = (f.db.prepare("SELECT topic FROM testers").get() as { topic: number }).topic;
    await hook({
      message: {
        message_id: 90,
        chat: { id: Number(f.env.TG_CHAT_ID) },
        text: "Thank you.",
        message_thread_id: topic,
        is_topic_message: true,
      },
    });
    const ask = async () => {
      const res = await worker.fetch(
        new Request(`https://feedback.example/v1/replies?to=${sent.replyTo}`, {
          headers: { "x-vuurtoren-key": f.env.APP_KEY },
        }),
        f.env,
      );
      return ((await res.json()) as { replies: { text: string }[] }).replies.map((r) => r.text);
    };
    expect(await ask()).toEqual(["Thank you."]);
    expect(await ask()).toEqual([]);
  });

  it("answers no button pressed in another chat", async () => {
    await report();
    const before = f.telegram.calls.length;
    await press(`issue:${sent.id}`, "999");
    await press(`done:${sent.id}`, "999");
    expect(f.github.calls).toEqual([]);
    expect(f.telegram.calls).toHaveLength(before);
    expect(row().status).toBe("new");
    expect(buttonsOf(f.telegram.last("sendMessage")).map((b) => b.text)).toEqual([
      "Make issue",
      "Done",
    ]);
  });
});

describe("the fake Telegram is no kinder than Telegram", () => {
  const send = async (body: object) => {
    const res = await f.fetch("https://api.telegram.org/bot1:token/sendMessage", {
      method: "POST",
      body: JSON.stringify(body),
    });
    return ((await res.json()) as { ok: boolean }).ok;
  };
  const withButton = (callback_data: string) => ({
    text: "a",
    reply_markup: { inline_keyboard: [[{ text: "b", callback_data }]] },
  });

  it("refuses a button over 64 bytes", async () => {
    expect(await send(withButton("é".repeat(32)))).toBe(true);
    expect(await send(withButton(`${"é".repeat(32)}a`))).toBe(false);
  });

  it("refuses a text over 4096 characters", async () => {
    expect(await send({ text: "a".repeat(4096) })).toBe(true);
    expect(await send({ text: "a".repeat(4097) })).toBe(false);
  });

  it("refuses broken text", async () => {
    expect(await send({ text: "😀" })).toBe(true);
    expect(await send({ text: "😀".slice(0, 1) })).toBe(false);
  });
});

describe("a long message from the form on the site", () => {
  async function contact(message: string) {
    const res = await worker.fetch(
      new Request("https://feedback.example/v1/contact", {
        method: "POST",
        headers: { origin: "https://vuurtoren.app" },
        body: JSON.stringify({ name: "Sanne", email: "a@b.nl", message }),
      }),
      f.env,
    );
    expect(res.status).toBe(200);
  }

  it("comes whole, as a file, when it does not fit in one message", async () => {
    // 4,000 units, as many as the form takes, with an emoji over the place of the old cut.
    const message = `${"a".repeat(3950)}${"👨‍👩‍👧".repeat(5)}Tail`.padEnd(4000, "b");
    const long = "n".repeat(100);
    const res = await worker.fetch(
      new Request("https://feedback.example/v1/contact", {
        method: "POST",
        headers: { origin: "https://vuurtoren.app" },
        body: JSON.stringify({ name: long, email: "a@b.nl", message }),
      }),
      f.env,
    );
    expect(res.status).toBe(200);
    expect(f.telegram.all("sendMessage")).toEqual([]);
    const file = f.telegram.last("sendDocument");
    expect(file.body.caption).toBe(
      `✉️ From the website: ${long} <a@b.nl>\n\nThe full message is in the file.\n\nAnswer by email.`,
    );
    expect(await (file.body.document as File).text()).toContain(`\n\n${message}\n\n`);
    expect(f.db.prepare("SELECT COUNT(*) AS n FROM sent WHERE contact IS NOT NULL").get()).toEqual({ n: 1 });
  });

  it("comes as one message when it fits", async () => {
    await contact("Hoi 👨‍👩‍👧");
    expect(f.telegram.last("sendMessage").body.text).toContain("Hoi 👨‍👩‍👧");
    expect(f.telegram.all("sendDocument")).toEqual([]);
  });
});

const WARNING =
  "If you press Make it public, everyone can read this issue. Check first that nothing in it is personal.";

const NOT_SHOWN = "Telegram did not show the issue. Try again.";
const UNKNOWN = "We don't know if GitHub made the issue. Look on GitHub before you press again.";
const UNFINISHED = "We already asked GitHub to make this issue. If it is not on GitHub, try again in an hour.";

const stored = (): Report => {
  const read = readReport(sent);
  if (!("report" in read)) throw new Error("refused");
  return read.report;
};

/** What a button under the last preview sends. */
function button(text: string, method = "sendMessage"): string {
  const found = buttonsOf(f.telegram.last(method)).find((b) => b.text === text);
  if (!found?.callback_data) throw new Error(`no button ${text}`);
  return found.callback_data;
}

async function shown(): Promise<string> {
  await report();
  await press(`issue:${sent.id}`);
  return button("Make it public");
}

describe("Pavlo reads the issue before it is public", () => {
  it("Make issue shows the issue and makes none", async () => {
    await shown();
    expect(f.github.calls).toEqual([]);
    const preview = f.telegram.last("sendMessage");
    expect(preview.body.text).toBe(`${issuePreview(stored(), null)}\n\n${WARNING}`);
    expect(preview.body.text).toContain(issueBody(stored(), null));
    expect(preview.body.message_thread_id).toBe(7);
    expect(preview.body.parse_mode).toBeUndefined();
    expect(buttonsOf(preview).map((b) => [b.text, b.url])).toEqual([
      ["Make it public", undefined],
      ["Write it myself", "https://github.com/test/test/issues/new"],
      ["Cancel", undefined],
    ]);
    expect(row()).toEqual({ status: "new", issue: null });
  });

  it("GitHub gets exactly the title and body that were shown", async () => {
    await press(await shown());
    const [issue] = f.github.calls;
    expect(f.telegram.last("sendMessage").body.text).toBe(
      `${issue!.title}\n\n${issue!.body}\n\n${WARNING}`,
    );
    expect(row()).toEqual({ status: "issue", issue: "https://github.com/test/test/issues/1" });
    for (const edit of f.telegram.all("editMessageReplyMarkup"))
      expect(buttonsOf(edit).map((b) => b.text)).toEqual(["Issue 1", "Done"]);
    // The preview and the report's own message.
    expect(f.telegram.all("editMessageReplyMarkup").map((c) => c.body.message_id)).toEqual([50, 2]);
  });

  it("Make it public twice makes one issue", async () => {
    const data = await shown();
    await Promise.all([press(data), press(data)]);
    await press(data);
    expect(f.github.calls).toHaveLength(1);
  });

  it("an old Make issue button makes no issue, also when pressed twice", async () => {
    await report();
    await Promise.all([press(`issue:${sent.id}`), press(`issue:${sent.id}`)]);
    await worker.scheduled(null, f.env);
    expect(f.github.calls).toEqual([]);
  });

  it("shows the issue again when it is not the one that was read", async () => {
    const data = await shown();
    f.db.prepare("UPDATE reports SET transcript = ?").run("Written out later.");
    await press(data);
    expect(f.github.calls).toEqual([]);
    expect(f.telegram.last("sendMessage").body.text).toContain("Written out later.");
    expect(buttonsOf(f.telegram.last("editMessageReplyMarkup"))).toEqual([]);
    await press(button("Make it public"));
    expect(f.github.calls).toHaveLength(1);
    expect(f.github.calls[0]!.body).toContain("Written out later.");
  });

  it("shows the issue for a press that names no preview", async () => {
    await report();
    await press(`public:${sent.id}`);
    expect(f.github.calls).toEqual([]);
    expect(f.telegram.last("sendMessage").body.text).toContain(WARNING);
  });

  it("says so when Telegram refuses the preview", async () => {
    await report();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    f.telegram.refused.add("sendMessage");
    await press(`issue:${sent.id}`);
    expect(f.telegram.last("answerCallbackQuery").body.text).toBe(NOT_SHOWN);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("no"));
    vi.restoreAllMocks();
  });

  it("keeps the old buttons when the new preview is refused", async () => {
    const data = await shown();
    f.db.prepare("UPDATE reports SET transcript = ?").run("Written out later.");
    vi.spyOn(console, "error").mockImplementation(() => {});
    f.telegram.refused.add("sendMessage");
    await press(data);
    expect(f.telegram.all("editMessageReplyMarkup")).toEqual([]);
    expect(f.telegram.last("answerCallbackQuery").body.text).toBe(NOT_SHOWN);
    f.telegram.refused.clear();
    await press(data);
    expect(buttonsOf(f.telegram.last("editMessageReplyMarkup"))).toEqual([]);
    vi.restoreAllMocks();
  });

  it("GitHub refuses: the report can be made public again", async () => {
    const data = await shown();
    f.github.refuses = true;
    await press(data);
    expect(row()).toEqual({ status: "new", issue: null });
    expect(f.telegram.last("answerCallbackQuery").body.text).toBe("GitHub refused the issue. Check if the GitHub token is still valid, and then press Make it public again.");
    f.github.refuses = false;
    await press(data);
    expect(row().status).toBe("issue");
    expect(f.github.calls).toHaveLength(2);
  });

  it.each([
    ["GitHub answers 502", () => Promise.resolve(new Response("Bad gateway", { status: 502 }))],
    ["the connection to GitHub breaks", () => Promise.reject(new Error("the connection broke"))],
    ["GitHub answers 201 without an address", () => Promise.resolve(Response.json({}, { status: 201 }))],
  ])("%s: nobody knows, so no second issue", async (_, answers) => {
    const data = await shown();
    const calls: string[] = [];
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      if (!url.startsWith("https://api.github.com/")) return f.fetch(url, init);
      calls.push(url);
      return answers();
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await press(data);
    expect(f.telegram.last("answerCallbackQuery").body).toMatchObject({ text: UNKNOWN, show_alert: true });
    expect(log).toHaveBeenCalled();
    await press(data);
    expect(f.telegram.last("answerCallbackQuery").body.text).toBe(UNFINISHED);
    expect(calls).toHaveLength(1);
    expect(row()).toEqual({ status: "making", issue: null });
    vi.restoreAllMocks();
  });

  it("an issue that can't be saved: Pavlo is told, and no second one is made", async () => {
    const data = await shown();
    const prepare = f.env.DB.prepare.bind(f.env.DB);
    vi.spyOn(f.env.DB, "prepare").mockImplementation((sql) => {
      if (sql.startsWith("UPDATE reports SET issue")) throw new Error("D1 is down");
      return prepare(sql);
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await press(data);
    expect(f.telegram.last("answerCallbackQuery").body.text).toBe(UNKNOWN);
    // The address is known, so the log has it.
    expect(log).toHaveBeenCalledWith("https://github.com/test/test/issues/1", expect.any(Error));
    await press(data);
    expect(f.telegram.last("answerCallbackQuery").body.text).toBe(UNFINISHED);
    expect(f.github.calls).toHaveLength(1);
    expect(row()).toEqual({ status: "making", issue: null });
    vi.restoreAllMocks();
  });

  it("GitHub hangs: we stop after ten seconds, and nobody knows", async () => {
    const data = await shown();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      if (!url.startsWith("https://api.github.com/")) return f.fetch(url, init);
      if (init.signal?.aborted) return Promise.reject(new Error("took too long"));
      return f.fetch(url, init);
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await press(data);
    expect(timeout).toHaveBeenCalledWith(10_000);
    expect(f.telegram.last("answerCallbackQuery").body.text).toBe(UNKNOWN);
    expect(row().status).toBe("making");
    vi.restoreAllMocks();
  });

  it("Telegram breaks while we say that nobody knows: the press does not come again", async () => {
    const data = await shown();
    vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
      url.startsWith("https://api.github.com/") || url.endsWith("/answerCallbackQuery")
        ? Promise.reject(new Error("the connection broke"))
        : f.fetch(url, init),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    // A 500 here would make Telegram send the press again.
    await press(data);
    expect(row().status).toBe("making");
    vi.restoreAllMocks();
  });

  it("Done while GitHub is asked does not open a second issue", async () => {
    const data = await shown();
    f.db.prepare("UPDATE reports SET status = 'making'").run();
    await press(`done:${sent.id}`);
    await press(data);
    expect(f.github.calls).toEqual([]);
    expect(row().status).toBe("making");
  });

  it("the hourly run frees a report that is still being made, and makes nothing", async () => {
    await shown();
    f.db.prepare("UPDATE reports SET status = 'making'").run();
    await worker.scheduled(null, f.env);
    expect(row().status).toBe("new");
    expect(f.github.calls).toEqual([]);
  });

  it("Cancel takes the buttons away and leaves the report", async () => {
    await shown();
    await press(button("Cancel"), f.env.TG_CHAT_ID, 60);
    const edit = f.telegram.last("editMessageReplyMarkup");
    expect(edit.body.message_id).toBe(60);
    expect(buttonsOf(edit)).toEqual([]);
    expect(row()).toEqual({ status: "new", issue: null });
    expect(f.github.calls).toEqual([]);
  });

  it("only Pavlo's chat can make it public", async () => {
    await press(await shown(), "999");
    expect(f.github.calls).toEqual([]);
  });

  it("an issue longer than one message comes as a file with the same buttons", async () => {
    const text = `${"a".repeat(5000)} Tail`;
    await report({ text });
    await press(`issue:${sent.id}`);
    const file = f.telegram.all("sendDocument").at(-1)!;
    expect(file.body.caption).toBe(WARNING);
    expect(buttonsOf(file).map((b) => b.text)).toEqual([
      "Make it public",
      "Write it myself",
      "Cancel",
    ]);
    await press(button("Make it public", "sendDocument"));
    const [issue] = f.github.calls;
    expect(await (file.body.document as File).text()).toBe(`${issue!.title}\n\n${issue!.body}`);
    expect(issue!.body).toContain(text);
  });
});

describe("an answer that Telegram brings twice", () => {
  const answer = async (more: object) => {
    await report();
    const topic = (f.db.prepare("SELECT topic FROM testers").get() as { topic: number }).topic;
    return {
      message: {
        message_id: 90,
        chat: { id: Number(f.env.TG_CHAT_ID) },
        message_thread_id: topic,
        is_topic_message: true,
        ...more,
      },
    };
  };
  const replies = () => f.db.prepare("SELECT text FROM replies").all();

  it("reaches the sender once", async () => {
    const update = await answer({ text: "Thank you." });
    await hook(update);
    await hook(update);
    expect(replies()).toEqual([{ text: "Thank you." }]);
  });

  it.each([{ text: "Thank you." }, { photo: [{}] }])(
    "a broken confirmation does not make Telegram bring %o again",
    async (more) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const update = await answer(more);
      f.telegram.down.set("sendMessage", 0);
      await hook(update);
      f.telegram.down.clear();
      await hook(update);
      expect(replies()).toEqual("text" in more ? [more] : []);
    },
  );
});

describe("a form message that Telegram refuses", () => {
  const post = (message: string) =>
    worker.fetch(
      new Request("https://feedback.example/v1/contact", {
        method: "POST",
        headers: { origin: "https://vuurtoren.app" },
        body: JSON.stringify({ name: "n".repeat(100), email: "a@b.nl", message }),
      }),
      f.env,
    );

  it.each([400, 429, 500, 0])("%i: the visitor reads that it was not sent, and nothing stays", async (code) => {
    for (const method of ["sendMessage", "sendDocument"]) f.telegram.down.set(method, code);
    for (const message of ["Hello", "a".repeat(4000)]) {
      // The second one is over 4096 characters with its frame, and goes as a file.
      const res = await post(message);
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "We could not send your message. Try again later." });
    }
    expect(f.telegram.calls.map((c) => c.method)).toEqual(expect.arrayContaining(["sendMessage", "sendDocument"]));
    expect(f.db.prepare("SELECT COUNT(*) AS n FROM contacts").get()).toEqual({ n: 0 });
  });
});
