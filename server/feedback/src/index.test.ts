import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buttonsOf, fakes } from "./fakes.js";
import worker from "./index.js";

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
    await worker.scheduled(null, f.env);
    expect(row().status).toBe("new");
    expect(f.telegram.last("sendMessage").body.text).toContain(sent.text);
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
