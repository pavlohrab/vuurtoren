import { describe, expect, it, vi } from "vitest";
import worker, { type Env } from "./index.js";
import {
  hasContent,
  headline,
  issueBody,
  issueLabels,
  issuePreview,
  issueScreen,
  withoutQuoted,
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
    expect(m).toContain("Reply to this message to answer the sender.");
    expect(issueTitle(r.report, null)).toBe(sent.text);
    const body = issueBody(r.report, null);
    expect(body).toContain("Version: 26e (b7c1d68)");
    expect(body).not.toContain("dev-5678efgh");
  });

  it("labels the issue: from a sender, desktop or phone, and the platform", () => {
    const phone = readReport(sent);
    const desk = readReport({ ...sent, kind: "computer", device: "Linux, desktop app" });
    const mac = readReport({ ...sent, kind: "computer", device: "Safari on macOS" });
    if (!("report" in phone) || !("report" in desk) || !("report" in mac)) throw new Error("refused");
    expect(issueLabels(phone.report)).toEqual(["from a sender", "phone", "android"]);
    expect(issueLabels(desk.report)).toEqual(["from a sender", "desktop", "linux"]);
    expect(issueLabels(mac.report)).toEqual(["from a sender", "desktop", "macos"]);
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

  it("names a sender's topic by their name, else Sender, and the device", () => {
    const r = readReport({ ...sent, name: "Sanne" });
    const anon = readReport(sent);
    if (!("report" in r) || !("report" in anon)) throw new Error("refused");
    expect(topicTitle(r.report)).toBe("Sanne · Android 15, Pixel 8");
    expect(topicTitle(anon.report)).toBe("Sender · Android 15, Pixel 8");
  });
});

/** The lines of an issue that GitHub reads as Markdown: everything outside the code blocks. */
function markdown(body: string): string {
  let fence = "";
  return body
    .split("\n")
    .filter((line) => {
      const ticks = /^`{3,}/.exec(line)?.[0] ?? "";
      if (!fence && ticks) fence = ticks;
      else if (fence && ticks.length >= fence.length && line === ticks) fence = "";
      else return !fence;
      return false;
    })
    .join("\n");
}

describe("the public issue", () => {
  const read = readReport(sent);
  if (!("report" in read)) throw new Error("refused");
  const report = read.report;

  it.each([
    ["/words?word=huis", "Words"],
    ["Words", "Words"],
    ["huis", "Other"],
    ["/read/t42", "Reader"],
    ["/", "Today"],
    ["/home", "Today"],
    ["/library", "Today"],
    ["/?word=huis", "Today"],
    ["/read/t42/words", "Words"],
    ["/words/all?q=huis", "Words"],
    ["/practice?words=huis,boom", "Practice"],
    ["/review", "Review"],
    ["/progress", "Progress"],
    ["/import?url=huis", "Add text"],
    ["Add text", "Add text"],
    ["/grammar/er", "Grammar"],
    ["/exam/reading", "Exam"],
    ["/courses/c1/2", "Courses"],
    ["/talk?topic=huis", "Talk"],
    ["/converse", "Talk"],
    ["/settings?section=ai", "Settings"],
    ["/welcome", "First visit"],
    ["/intro", "First visit"],
    ["Your route", "Your route"],
    ["/iets/geheim", "Other"],
    ["/constructor", "Other"],
    ["constructor", "Other"],
  ])("%s in an issue is %s", (s, n) => expect(issueScreen(s)).toBe(n));

  it.each([
    ['No meaning for "huis"', 'No meaning for "…"'],
    ["“huis”, ‘huis’ and `huis`", "“…”, ‘…’ and `…`"],
    ['"een \\"mooi\\" huis" is not a word', '"…" is not a word'],
    ["‘ik ben ’s avonds thuis’ failed", "‘…’ failed"],
    ['No meaning for "Ik woon in een', 'No meaning for "…'],
    ["can't read it", "can't read it"],
    [
      "GET https://api.example.com/words/huis?q=huis failed (404)",
      "GET api.example.com failed (404)",
    ],
    ["at file:///home/sanne/app.js:1:2", "at …"],
  ])("leaves out the quoted words in %s", (error, out) => expect(withoutQuoted(error)).toBe(out));

  it.each([
    ["Could not read /home/sanne/book.epub: denied", "Could not read /home/…: denied"],
    ["Could not open /Users/Sanne/Library/x.db", "Could not open /Users/…"],
    ["Could not write C:\\Users\\Sanne\\x.db: full", "Could not write C:\\…: full"],
    ["Could not write d:/Sanne/x.db", "Could not write d:/…"],
    ["Could not read /home/sanne/My Books/De aanslag.epub: denied", "Could not read /home/…: denied"],
    ["open /home/sanne/a: link to /Users/sanne/b: no", "open /home/…: link to /Users/…: no"],
    ["at file:///home/sanne/My Books/x.js", "at …"],
    ["GET https://example.com/home/sanne failed (404)", "GET example.com failed (404)"],
    ["„huis” and «huis»", "„…” and «…»"],
    ["„huis“ failed", "„…“ failed"],
    ["No meaning for «Ik woon", "No meaning for «…"],
    ["GET /words?word=huis failed", "GET /words failed"],
    ["www.site.nl/words?word=huis: not found", "www.site.nl/words: not found"],
    ["(site.nl?word=huis)", "(site.nl)"],
    ['5" screen, word "huis"', '5"…"'],
    ['5" screen, word "huis', '5"…'],
    ['5" screen, word "(huis)"', '5"…"'],
    ['"a" and "b" and c', '"…" and "…" and c'],
    ["'s avonds, can't", "'s avonds, can't"],
    ["’s avonds, can’t", "’s avonds, can’t"],
    ["Where is it? Not here.", "Where is it? Not here."],
    [
      `Unexpected token '<', "<!DOCTYPE "... is not valid JSON`,
      `Unexpected token '<', "…"... is not valid JSON`,
    ],
    ["undefined (evaluating 'e.words?.length')", "undefined (evaluating 'e.words?.length')"],
    ["open /run/media/sanne/My stick/x.db: denied", "open /run/media/…: denied"],
    ["open /Volumes/Sanne/x.db: denied", "open /Volumes/…: denied"],
  ])("keeps what is private out of %s", (error, out) => expect(withoutQuoted(error)).toBe(out));

  it.each([
    ["a family", "👨‍👩‍👧"],
    ["a flag", "🇳🇱"],
    ["a skin color", "👍🏽"],
    ["a letter with its mark", "e\u0301"],
  ])("cuts no %s apart", (_, whole) => {
    const before = (max: number) => "a".repeat(max - 1);
    const read = readReport({ ...sent, errors: [`${before(300)}${whole}`], name: `${before(60)}${whole}` });
    if (!("report" in read)) throw new Error("refused");
    expect(read.report.errors[0]).toBe(before(300));
    expect(read.report.name).toBe(before(60));
    expect(issueTitle({ ...report, text: `${before(77)}${whole}${"b".repeat(9)}` }, null)).toBe(`${before(77)}…`);
    const contact = readContact({ email: "a@b.nl", message: `${before(4000)}${whole}` });
    if (!("contact" in contact)) throw new Error("refused");
    expect(contact.contact.message).toBe(before(4000));
  });

  it("cuts no emoji in half", () => {
    const broken = /\p{Surrogate}/u;
    const title = issueTitle({ ...report, text: `${"a".repeat(76)}😀${"b".repeat(9)}` }, null);
    expect(title).toBe(`${"a".repeat(76)}😀…`);
    const long = readReport({
      ...sent,
      errors: [`${"a".repeat(299)}😀x`],
      name: `${"n".repeat(59)}😀x`,
    });
    if (!("report" in long)) throw new Error("refused");
    expect(long.report.errors[0]).toBe(`${"a".repeat(299)}😀`);
    expect(long.report.name).not.toMatch(broken);
    // The app cuts by UTF-16 unit, so half an emoji can arrive.
    const half = readReport({ ...sent, errors: [`${"a".repeat(299)}\ud83d`], name: "Sanne \ud83d" });
    if (!("report" in half)) throw new Error("refused");
    expect(half.report.errors[0]).toBe("a".repeat(299));
    expect(half.report.name).not.toMatch(broken);
    expect(topicTitle({ ...report, name: "n".repeat(119), device: "😀" })).not.toMatch(broken);
  });

  it("a report with only a picture has no word of the address in its title", () => {
    for (const screen of ["/huis/boom", "/words?word=huis"])
      expect(issueTitle({ ...report, text: "", screen }, null)).not.toMatch(/huis|boom/);
    expect(issueTitle({ ...report, text: "", screen: "/words?word=huis" }, null)).toBe(
      "Feedback from Phone · 26e · Words",
    );
  });

  it("an issue holds no address, no thing pointed at and no quoted text", () => {
    const b = issueBody(
      {
        ...report,
        screen: "/words?word=huis",
        picked: "Ik woon in een huis",
        errors: ['No meaning for "huis"'],
      },
      null,
    );
    expect(b).not.toMatch(/huis/);
    expect(b).toContain("Screen: Words");
  });

  it("is the title, an empty line and the body", () => {
    expect(issuePreview(report, "spoken")).toBe(
      `${issueTitle(report, "spoken")}\n\n${issueBody(report, "spoken")}`,
    );
  });

  it("keeps a person's words in code blocks, where GitHub notifies and links nobody", () => {
    const text = "@octocat <img src=x> #1\n```\n@hubot [a](https://example.com)\n````\n@more";
    const body = issueBody({ ...report, text, device: "@device", errors: ["```\n@error"] }, text);
    expect(body).toContain(text);
    expect(markdown(body)).not.toMatch(/@|<|#|\[|http/);
    expect(markdown(body)).toContain("_From a sender, through the feedback button._");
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
      DB: { prepare: () => stmt, batch: async () => [] }, APP_KEY: "test", TG_TOKEN: "test", TG_CHAT_ID: "123",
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
        expect(upload.get("caption")).toContain(`${opening}\n\nThe full report is in the file.`);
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


describe("half an emoji in the text", () => {
  it("is left out, because Telegram refuses it", () => {
    const read = readReport({ id: "r-1234abcd", text: "Broken \ud83d here\udc00" });
    expect("report" in read && read.report.text).toBe("Broken  here");
  });
});
