import { describe, expect, it, vi } from "vitest";
import worker, { type Env } from "./index.js";
import {
  hasContent,
  headline,
  issueBody,
  issueLabels,
  contactMessage,
  readContact,
  issueTitle,
  message,
  readReport,
  screenName,
  topicTitle,
} from "./logic.js";

const sent = {
  id: "r-1234abcd",
  text: '"aardbeien" opens the card for "aardbei" but says it\'s a verb',
  version: "26e (b7c1d68)",
  device: "Android 15, Pixel 8",
  kind: "phone",
  screen: "/read/t42",
  errors: [],
  replyTo: "dev-5678efgh",
};

describe("the feedback Worker's logic", () => {
  it("takes a report as sent, and refuses one without an id", () => {
    const r = readReport(sent);
    expect("report" in r && r.report.replyTo).toBe("dev-5678efgh");
    expect(readReport({ ...sent, id: "x" })).toEqual({ error: "No report id." });
    expect(readReport(null)).toEqual({ error: "No report." });
  });

  it("keeps long reports intact and rejects text beyond the limit", () => {
    const r = readReport({ ...sent, text: "a".repeat(5000), errors: ["e", 3, "f".repeat(400)] });
    if (!("report" in r)) throw new Error("refused");
    expect(r.report.text).toHaveLength(5000);
    expect(r.report.errors).toEqual(["e", "f".repeat(300)]);
    expect(message(r.report, null)).toContain(r.report.text);
    expect(readReport({ ...sent, text: "a".repeat(8001) })).toEqual({ error: "Feedback can contain up to 8,000 characters." });
  });

  it("needs words, a voice note or a picture", () => {
    const r = readReport({ ...sent, text: "" });
    if (!("report" in r)) throw new Error("refused");
    expect(hasContent(r.report, { screenshot: false, voice: false })).toBe(false);
    expect(hasContent(r.report, { screenshot: false, voice: true })).toBe(true);
  });

  it("writes Pavlo's message and the issue, with no name and no picture", () => {
    const r = readReport(sent);
    if (!("report" in r)) throw new Error("refused");
    expect(screenName("/words/all?state=decide")).toBe("Words");
    expect(headline(r.report)).toBe("Phone · 26e · Read");
    const m = message(r.report, "it says verb");
    expect(m).toContain("🎙 it says verb");
    expect(m).toContain("Write in this topic");
    expect(issueTitle(r.report, null)).toBe(sent.text);
    const body = issueBody(r.report, null);
    expect(body).toContain("Version: 26e (b7c1d68)");
    expect(body).not.toContain("dev-5678efgh");
  });

  it("labels the issue: from a tester, desktop or phone, and the platform", () => {
    const phone = readReport(sent);
    const desk = readReport({ ...sent, kind: "computer", device: "Linux, desktop app" });
    const mac = readReport({ ...sent, kind: "computer", device: "Safari on macOS" });
    if (!("report" in phone) || !("report" in desk) || !("report" in mac)) throw new Error("refused");
    expect(issueLabels(phone.report)).toEqual(["from a tester", "phone", "android"]);
    expect(issueLabels(desk.report)).toEqual(["from a tester", "desktop", "linux"]);
    expect(issueLabels(mac.report)).toEqual(["from a tester", "desktop", "macos"]);
  });

  it("takes the contact form, quietly drops a bot, and needs an email and a message", () => {
    expect(readContact({ email: "a@b.nl", message: "Hoi Pavlo!", name: " Sanne " })).toEqual({
      contact: { name: "Sanne", email: "a@b.nl", message: "Hoi Pavlo!" },
    });
    expect(readContact({ email: "a@b.nl", message: "spam", website: "http://x" })).toEqual({
      bot: true,
    });
    expect(readContact({ email: "nope", message: "hi there" })).toHaveProperty("error");
    expect(readContact({ email: "a@b.nl", message: "" })).toHaveProperty("error");
    expect(contactMessage({ name: "Sanne", email: "a@b.nl", message: "Hoi" })).toContain(
      "Sanne <a@b.nl>",
    );
  });

  it("names a tester's topic by their name, else Tester, and the device", () => {
    const r = readReport({ ...sent, name: "Sanne" });
    const anon = readReport(sent);
    if (!("report" in r) || !("report" in anon)) throw new Error("refused");
    expect(topicTitle(r.report)).toBe("Sanne · Android 15, Pixel 8");
    expect(topicTitle(anon.report)).toBe("Tester · Android 15, Pixel 8");
  });
});

describe("feedback delivery", () => {
  it.each([2500, 5000])("sends all %i characters along with a screenshot", async (length) => {
    const stmt = {
      bind: () => stmt,
      first: async () => null,
      all: async () => ({ results: [] }),
      run: async () => undefined,
    };
    const env: Env = {
      DB: { prepare: () => stmt }, APP_KEY: "test", TG_TOKEN: "test", TG_CHAT_ID: "123",
      TG_SECRET: "test", GITHUB_TOKEN: "test", GITHUB_REPO: "test/test", SALT: "test",
    };
    const telegram = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () =>
      Response.json({ ok: true, result: { message_id: 1 } }));
    vi.stubGlobal("fetch", telegram);
    try {
      const opening = "The review counter goes up after I rate the last card.";
      const text = `${opening}\n\n${"a".repeat(length - opening.length - 6)}Tail`;
      const form = new FormData();
      form.set("report", JSON.stringify({ ...sent, text, replyTo: undefined }));
      form.set("screenshot", new File(["picture"], "screen.png", { type: "image/png" }));
      const response = await worker.fetch(new Request("https://feedback.example/v1/report", {
        method: "POST", headers: { "x-vuurtoren-key": env.APP_KEY }, body: form,
      }), env);
      expect(response.status).toBe(200);
      expect(telegram).toHaveBeenCalledTimes(2);
      const [url, message] = telegram.mock.calls[0]!;
      const [photoUrl, photo] = telegram.mock.calls[1]!;
      if (length <= 4096) {
        expect(url).toMatch(/sendMessage$/);
        expect(JSON.parse(String(message.body)).text).toContain(text);
      } else {
        expect(url).toMatch(/sendDocument$/);
        const upload = message.body as FormData;
        expect(upload.get("caption")).toContain(`${opening}\n\nFull report attached.`);
        expect(upload.get("caption")).not.toContain("aaaa");
        const attachment = upload.get("document") as File;
        expect(await attachment.text()).toContain(text);
      }
      expect(photoUrl).toMatch(/sendPhoto$/);
      expect((photo.body as FormData).get("reply_to_message_id")).toBe("1");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

