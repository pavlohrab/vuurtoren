import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LessonFrame, Sheet } from "@app/ui";
import { App } from "../App.js";
import { createMockServices } from "../services/mock.js";
import { recordError } from "./feedback.js";
import { setReadingFacts } from "./readingFacts.js";

/** jsdom takes no picture of the screen: a test that needs one puts it here. */
const camera = vi.hoisted(() => ({ shot: null as Blob | null }));
vi.mock("./capture.js", async (original) => ({
  ...(await original<typeof import("./capture.js")>()),
  screenshot: async () => camera.shot,
}));

afterEach(() => {
  camera.shot = null;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function setup(url: string) {
  const sent: FormData[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (u: string, init?: RequestInit) => {
      if (String(u).endsWith("/v1/report")) sent.push(init!.body as FormData);
      return new Response(JSON.stringify({ ok: true, replies: [] }), { status: 200 });
    }),
  );
  const history = createMemoryHistory({ initialEntries: [url] });
  render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
  return { sent, user: userEvent.setup() };
}

/** Open the sheet on a page, send a message, and give back what left the app. */
async function sendFrom(url: string, { uncheck }: { uncheck?: string } = {}) {
  vi.stubEnv("VITE_FEEDBACK_KEY", "k");
  localStorage.clear();
  const { sent, user } = setup(url);
  await user.click((await screen.findAllByRole("button", { name: "Send feedback" }))[0]!);
  const panel = await screen.findByRole("dialog", { name: /feedback/i });
  await user.type(within(panel).getByRole("textbox", { name: "What happened?" }), "Hi");
  if (uncheck) await user.click(within(panel).getByRole("button", { name: uncheck }));
  await user.click(within(panel).getByRole("button", { name: "Send" }));
  await waitFor(() => expect(sent).toHaveLength(1), { timeout: 6000 });
  return {
    log: sent[0]!.get("log") as Blob | null,
    report: JSON.parse(String(sent[0]!.get("report"))) as { screen: string },
  };
}

async function openSheet() {
  vi.stubEnv("VITE_FEEDBACK_KEY", "k");
  localStorage.clear();
  URL.createObjectURL = () => "blob:shot";
  URL.revokeObjectURL = () => undefined;
  const { user, sent } = setup("/settings?section=data");
  const section = await screen.findByRole("region", { name: "This app" });
  await user.click(within(section).getByRole("button", { name: "Send feedback" }));
  return { user, sent, panel: await screen.findByRole("dialog", { name: /feedback/i }) };
}

describe("the feedback button", () => {
  it("without the facts about the text the report has none of them", async () => {
    setReadingFacts({ text: "t42", page: "1 of 3" });
    const sent = await sendFrom("/settings?section=data", {
      uncheck: "Facts about the text you are reading",
    });
    setReadingFacts(null);
    expect((await sent.log?.text()) ?? "").not.toMatch(/Reading|t42/);
  }, 15_000);

  it("no choice about the text where no text is open", async () => {
    const { panel } = await openSheet();
    expect(
      within(panel).queryByRole("button", { name: "Facts about the text you are reading" }),
    ).toBeNull();
  });

  it("says where the message goes, and takes the name under it", async () => {
    const { panel, user } = await openSheet();
    expect(
      within(panel).getByText(
        "Write what happened, or record it. Your message and a picture of this screen go to Pavlo.",
      ),
    ).toBeVisible();
    await user.type(within(panel).getByRole("textbox", { name: "Your name (optional)" }), "Anna");
    expect(localStorage.getItem("vuurtoren.feedback.name")).toBe("Anna");
    expect(await within(panel).findByText("The screen is left out.")).toBeVisible();
  });

  it("a report never holds the address", async () => {
    const { report } = await sendFrom("/words?word=huis");
    expect(JSON.stringify(report)).not.toContain("huis");
    expect(report.screen).toBe("Words");
  }, 15_000);

  it("is not there without a key in the build", async () => {
    vi.stubEnv("VITE_FEEDBACK_KEY", "");
    setup("/settings?section=data");
    await screen.findByRole("heading", { name: /Data/ });
    expect(screen.queryByRole("button", { name: "Send feedback" })).toBeNull();
  });

  it("Settings → This app → Send feedback opens the panel; Send goes to Pavlo after the Undo time", async () => {
    vi.stubEnv("VITE_FEEDBACK_KEY", "k");
    const { sent, user } = setup("/settings?section=data");
    const section = await screen.findByRole("region", { name: "This app" });
    await user.click(within(section).getByRole("button", { name: "Send feedback" }));
    const panel = await screen.findByRole("dialog", { name: /feedback/i });
    await user.type(
      within(panel).getByRole("textbox", { name: "What happened?" }),
      "The plural says Verb.",
    );
    await user.click(within(panel).getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Sending…")).toBeVisible();
    await waitFor(() => expect(sent).toHaveLength(1), { timeout: 6000 });
    const report = JSON.parse(String(sent[0]!.get("report"))) as { text: string; screen: string };
    expect(report.text).toBe("The plural says Verb.");
    expect(report.screen).toBe("Settings");
  }, 10_000);

  it("a message sent from Today says Today", async () => {
    vi.stubEnv("VITE_FEEDBACK_KEY", "k");
    localStorage.clear();
    const { sent, user } = setup("/");
    await user.click((await screen.findAllByRole("button", { name: "Send feedback" }))[0]!);
    const panel = await screen.findByRole("dialog", { name: /feedback/i });
    await user.type(within(panel).getByRole("textbox", { name: "What happened?" }), "Hi");
    await user.click(within(panel).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(sent).toHaveLength(1), { timeout: 6000 });
    const mine = JSON.parse(localStorage.getItem("vuurtoren.feedback.mine")!) as {
      facts: string;
    }[];
    expect(mine[0]!.facts).toMatch(/ · Today$/);
  }, 15_000);

  it("a report from a text carries what the reader showed, in its log", async () => {
    vi.stubEnv("VITE_FEEDBACK_KEY", "k");
    const { sent, user } = setup("/settings?section=data");
    setReadingFacts({ text: "t1", analyzer: "3.8.0+x", highlighted: 4 });
    const section = await screen.findByRole("region", { name: "This app" });
    await user.click(within(section).getByRole("button", { name: "Send feedback" }));
    const panel = await screen.findByRole("dialog", { name: /feedback/i });
    await user.type(within(panel).getByRole("textbox", { name: "What happened?" }), "Odd marks.");
    await user.click(within(panel).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(sent).toHaveLength(1), { timeout: 6000 });
    const log = sent[0]!.get("log") as Blob;
    expect(await log.text()).toMatch(/^Reading\ntext: t1\nanalyzer: 3\.8\.0\+x\nhighlighted: 4/);
    setReadingFacts(null);
  }, 10_000);

  it("Esc closes the panel and nothing under it, and a sheet over the panel first", async () => {
    vi.stubEnv("VITE_FEEDBACK_KEY", "k");
    const leave = vi.fn();
    const { user } = setup("/settings?section=data");
    render(
      <LessonFrame label="A lesson" top={null} onLeave={leave}>
        <p>The task</p>
      </LessonFrame>,
    );
    const section = await screen.findByRole("region", { name: "This app" });
    await user.click(within(section).getByRole("button", { name: "Send feedback" }));
    await screen.findByRole("dialog", { name: /feedback/i });
    const panel = () => document.querySelector("[data-feedback-skip][role=dialog], .fb-sheet");
    const close = vi.fn();
    const over = render(
      <Sheet kind="menu" open onOpenChange={close} label="A word">
        <button type="button">One</button>
      </Sheet>,
    );
    await user.keyboard("{Escape}");
    expect(close).toHaveBeenCalledWith(false);
    expect(panel()).not.toBeNull();
    over.unmount();
    await user.keyboard("{Escape}");
    expect(panel()).toBeNull();
    expect(leave).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(leave).toHaveBeenCalledOnce();
  });

  it("says what's missing when there's nothing to send", async () => {
    vi.stubEnv("VITE_FEEDBACK_KEY", "k");
    const { user } = setup("/settings?section=data");
    const section = await screen.findByRole("region", { name: "This app" });
    await user.click(within(section).getByRole("button", { name: "Send feedback" }));
    const panel = await screen.findByRole("dialog", { name: /feedback/i });
    await user.click(within(panel).getByRole("button", { name: "Send" }));
    expect(within(panel).getByRole("alert")).toHaveTextContent("Say what went wrong first.");
  });

  it("shows the count near the limit and keeps an over-limit draft", async () => {
    vi.stubEnv("VITE_FEEDBACK_KEY", "k");
    const { user, sent } = setup("/settings?section=data");
    const section = await screen.findByRole("region", { name: "This app" });
    await user.click(within(section).getByRole("button", { name: "Send feedback" }));
    const panel = await screen.findByRole("dialog", { name: /feedback/i });
    const message = within(panel).getByRole("textbox", { name: "What happened?" });
    expect(message).not.toHaveAccessibleDescription();
    fireEvent.change(message, { target: { value: "a".repeat(7500) } });
    expect(message).toHaveAccessibleDescription("7,500 / 8,000 characters");
    const draft = "a".repeat(8001);
    fireEvent.change(message, { target: { value: draft } });
    await user.click(within(panel).getByRole("button", { name: "Send" }));
    expect(within(panel).getByRole("alert")).toHaveTextContent("up to 8,000 characters");
    expect(message).toHaveValue(draft);
    expect(sent).toHaveLength(0);
  });

  it("is one conversation: what was sent, then Pavlo's answer under it", async () => {
    vi.stubEnv("VITE_FEEDBACK_KEY", "k");
    localStorage.clear();
    const { sent, user } = setup("/settings?section=data");
    const section = await screen.findByRole("region", { name: "This app" });
    await user.click(within(section).getByRole("button", { name: /Send feedback/ }));
    let panel = await screen.findByRole("dialog", { name: /feedback/i });
    // Nothing was said yet: the sheet's first line is all it needs to say.
    expect(within(panel).queryByText(/He answers here\./)).toBeNull();
    expect(within(panel).queryByRole("log")).toBeNull();
    await user.type(
      within(panel).getByRole("textbox", { name: "What happened?" }),
      "Tour skips a step",
    );
    await user.click(within(panel).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(sent).toHaveLength(1), { timeout: 6000 });
    const report = JSON.parse(String(sent[0]!.get("report"))) as { id: string; replyTo?: string };
    expect(report.replyTo).toMatch(/^d-/);
    localStorage.setItem(
      "vuurtoren.feedback.replies",
      JSON.stringify([
        { report: report.id, text: "An older one.", at: new Date(2026, 8, 28).getTime() },
        { report: report.id, text: "Looking at it today.", at: Date.now() + 1000 },
      ]),
    );
    await waitFor(() => expect(screen.queryByText("Sending…")).toBeNull(), { timeout: 6000 });
    await user.click(within(section).getByRole("button", { name: /Send feedback/ }));
    panel = await screen.findByRole("dialog", { name: /feedback/i });
    const log = within(panel).getByRole("log", { name: "Your messages with Pavlo" });
    expect(log).toHaveTextContent(/Tour skips a step.*Pavlo.*Looking at it today\./s);
    expect(within(log).getByText("28 Sep")).toBeInTheDocument();
  }, 15_000);

  it("the picture can be left out and added again", async () => {
    camera.shot = new Blob(["x"], { type: "image/jpeg" });
    const { user, panel } = await openSheet();
    const picture = () => within(panel).queryByRole("img");
    await waitFor(() => expect(picture()).not.toBeNull());
    await user.click(within(panel).getAllByRole("button", { name: "Leave the screen out" })[0]!);
    expect(picture()).toBeNull();
    await user.click(within(panel).getByRole("button", { name: "Add the screen" }));
    await waitFor(() => expect(picture()).not.toBeNull());
  });

  it("says why when the microphone is refused", async () => {
    vi.stubGlobal("MediaRecorder", class {});
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => {
          throw new DOMException("no", "NotAllowedError");
        },
      },
    });
    const { user, panel } = await openSheet();
    await user.click(within(panel).getByRole("button", { name: /^Record/ }));
    expect(
      await within(panel).findByText("The microphone isn't allowed. You can type instead."),
    ).toBeVisible();
    Reflect.deleteProperty(navigator, "mediaDevices");
  });

  it("Esc closes the drawing before the sheet", async () => {
    camera.shot = new Blob(["x"], { type: "image/jpeg" });
    vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1 }));
    HTMLCanvasElement.prototype.getContext = () => null;
    HTMLCanvasElement.prototype.toBlob = (done: BlobCallback) => done(camera.shot);
    const { user, panel } = await openSheet();
    await user.click(await within(panel).findByRole("button", { name: "Draw on it" }));
    await screen.findByRole("dialog", { name: "Draw on the picture" });
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Draw on the picture" })).toBeNull();
    expect(panel).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(panel).not.toBeInTheDocument();
  });

  it("Esc twice at once closes the drawing and then the sheet, and the drawing still goes", async () => {
    camera.shot = new Blob(["x"], { type: "image/jpeg" });
    vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1 }));
    HTMLCanvasElement.prototype.getContext = () => null;
    // A browser makes the picture later, not at once.
    let made: BlobCallback = () => undefined;
    HTMLCanvasElement.prototype.toBlob = (done: BlobCallback) => (made = done);
    const { user, panel, sent } = await openSheet();
    await user.type(messageBox(panel), "Hi");
    const draw = await within(panel).findByRole("button", { name: "Draw on it" });
    await user.click(draw);
    await user.click(await screen.findByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog", { name: "Draw on the picture" })).toBeNull();
    expect(draw).toHaveFocus();
    await user.click(within(panel).getByRole("button", { name: "Send" }));
    made(new Blob(["a drawing"], { type: "image/jpeg" }));
    await waitFor(() => expect(sent).toHaveLength(1), { timeout: 6000 });
    expect((sent[0]!.get("screenshot") as Blob).size).toBe("a drawing".length);

    const again = await reopen(user);
    await user.click(await within(again).findByRole("button", { name: "Draw on it" }));
    await user.keyboard("{Escape}{Escape}");
    expect(again).not.toBeInTheDocument();
  }, 15_000);

  const messageBox = (panel: HTMLElement) =>
    within(panel).getByRole("textbox", { name: "What happened?" });
  it("an error that came after the sheet was drawn does not go unshown", async () => {
    const { user, panel, sent } = await openSheet();
    await user.type(messageBox(panel), "Hi");
    // The picture draws the sheet again when it comes: after that nothing does.
    await waitFor(() => expect(within(panel).queryByText(/Taking a picture/)).toBeNull());
    expect(within(panel).queryByRole("button", { name: "Last errors" })).toBeNull();
    recordError("An error nobody was shown.");
    await user.click(within(panel).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(sent).toHaveLength(1), { timeout: 6000 });
    expect(JSON.parse(String(sent[0]!.get("report"))).errors).toEqual([]);
  }, 15_000);

  const reopen = async (user: ReturnType<typeof userEvent.setup>) => {
    const section = screen.getByRole("region", { name: "This app" });
    await user.click(within(section).getByRole("button", { name: /Send feedback/ }));
    return screen.findByRole("dialog", { name: /feedback/i });
  };

  it("a typed message is still there after the sheet was closed, with its choices", async () => {
    recordError("An error seen.");
    const { user, panel } = await openSheet();
    await user.type(messageBox(panel), "Half a message");
    await user.click(within(panel).getByRole("button", { name: "Last errors" }));
    await user.click(within(panel).getByRole("button", { name: "Close" }));
    const again = await reopen(user);
    expect(messageBox(again)).toHaveValue("Half a message");
    expect(within(again).getByRole("button", { name: "Last errors" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("Undo gives the message back, and a message that went leaves an empty sheet", async () => {
    const { user, panel, sent } = await openSheet();
    await user.type(messageBox(panel), "Wait");
    await user.click(within(panel).getByRole("button", { name: "Send" }));
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    const again = await reopen(user);
    expect(messageBox(again)).toHaveValue("Wait");
    await user.click(within(again).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(sent).toHaveLength(1), { timeout: 6000 });
    await screen.findByText("Sent. Thank you.");
    expect(messageBox(await reopen(user))).toHaveValue("");
  }, 15_000);

  it("a message taken back while another is typed waits until that one has gone", async () => {
    const { user, panel, sent } = await openSheet();
    await user.type(messageBox(panel), "First");
    await user.click(within(panel).getByRole("button", { name: "Send" }));
    const second = await reopen(user);
    await user.type(messageBox(second), "Second");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(messageBox(second)).toHaveValue("Second");
    await user.click(within(second).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(sent).toHaveLength(1), { timeout: 6000 });
    expect(JSON.parse(String(sent[0]!.get("report"))).text).toBe("Second");
    expect(messageBox(await reopen(user))).toHaveValue("First");
  }, 15_000);

  it("a message taken back over an empty sheet stands in it", async () => {
    const { user, panel } = await openSheet();
    await user.type(messageBox(panel), "First");
    await user.click(within(panel).getByRole("button", { name: "Send" }));
    await reopen(user);
    await user.click(screen.getByRole("button", { name: "Undo" }));
    const now = screen.getByRole("dialog", { name: /feedback/i });
    expect(messageBox(now)).toHaveValue("First");
    await user.click(within(now).getByRole("button", { name: "Close" }));
    expect(messageBox(await reopen(user))).toHaveValue("First");
  }, 15_000);

  it("a send that was refused keeps the message", async () => {
    const { user, panel } = await openSheet();
    vi.stubGlobal("fetch", async (u: string) =>
      String(u).endsWith("/v1/report")
        ? new Response(JSON.stringify({ error: "The picture is too big." }), { status: 413 })
        : new Response("{}"),
    );
    await user.type(messageBox(panel), "Long story");
    await user.click(within(panel).getByRole("button", { name: "Send" }));
    await screen.findByText("Feedback not sent", undefined, { timeout: 6000 });
    expect(messageBox(await reopen(user))).toHaveValue("Long story");
  }, 15_000);

  it("the facts are those of the moment of Send, not of the text opened after it", async () => {
    setReadingFacts({ text: "t42" });
    const { user, panel, sent } = await openSheet();
    await user.type(messageBox(panel), "Hi");
    await user.click(within(panel).getByRole("button", { name: "Send" }));
    setReadingFacts({ text: "t43" });
    await waitFor(() => expect(sent).toHaveLength(1), { timeout: 6000 });
    setReadingFacts(null);
    const log = await (sent[0]!.get("log") as Blob).text();
    expect(log).toContain("t42");
    expect(log).not.toContain("t43");
  }, 15_000);

  it("a Send with nothing to send makes no number for this device", async () => {
    const { user, panel } = await openSheet();
    await user.click(within(panel).getByRole("button", { name: "Send" }));
    expect(within(panel).getByRole("alert")).toBeVisible();
    expect(localStorage.getItem("vuurtoren.feedback.replyId")).toBeNull();
  });

  it("takes the focus when it opens and gives it back", async () => {
    const { user, panel } = await openSheet();
    expect(panel).toHaveFocus();
    await user.keyboard("{Escape}");
    const section = screen.getByRole("region", { name: "This app" });
    expect(within(section).getByRole("button", { name: /Send feedback/ })).toHaveFocus();
  });

  it("pointing shows the whole name that goes, and leaving it out takes it away", async () => {
    camera.shot = new Blob(["x"], { type: "image/jpeg" });
    const word = document.createElement("button");
    word.setAttribute("aria-label", "Een heel lange titel van een tekst ".repeat(3).trim());
    document.body.append(word);
    document.elementsFromPoint = () => [word];
    const point = async (leaveOut: boolean) => {
      const { user, panel, sent } = await openSheet();
      await user.type(messageBox(panel), "Hi");
      await user.click(await within(panel).findByRole("button", { name: "Point at it instead" }));
      await user.click(document.querySelector(".fb-point")!);
      const shown = (await within(panel).findByText(/Een heel lange titel/)).textContent;
      if (leaveOut)
        await user.click(within(panel).getByRole("button", { name: "Leave the screen out" }));
      await user.click(within(panel).getByRole("button", { name: "Send" }));
      await waitFor(() => expect(sent).toHaveLength(1), { timeout: 6000 });
      const report = JSON.parse(String(sent[0]!.get("report"))) as { picked?: string };
      cleanup();
      return { shown, picked: report.picked, picture: sent[0]!.get("screenshot") };
    };
    const kept = await point(false);
    expect(kept.picked).toBe(kept.shown);
    expect(kept.picked).toContain(word.getAttribute("aria-label"));
    const without = await point(true);
    expect(without.picked).toBeUndefined();
    expect(without.picture).toBeNull();
    word.remove();
  }, 25_000);

  describe("each choice alone decides its own part of the report", () => {
    const choices = {
      "Leave the screen out": "screenshot",
      "Last errors": "errors",
      "Language server log": "server",
      "Facts about the text you are reading": "facts",
    } as const;
    it.each([null, ...(Object.keys(choices) as (keyof typeof choices)[])])(
      "switched off: %s",
      async (off) => {
        camera.shot = new Blob(["x"], { type: "image/jpeg" });
        vi.stubGlobal("__VUURTOREN_DESKTOP__", { nlpLog: async () => "SERVERLOG" });
        recordError("A last error.");
        setReadingFacts({ text: "t42" });
        const { user, panel, sent } = await openSheet();
        await within(panel).findByRole("img");
        await user.type(messageBox(panel), "Hi");
        if (off) await user.click(within(panel).getByRole("button", { name: off }));
        await user.click(within(panel).getByRole("button", { name: "Send" }));
        await waitFor(() => expect(sent).toHaveLength(1), { timeout: 6000 });
        setReadingFacts(null);
        const form = sent[0]!;
        const report = JSON.parse(String(form.get("report"))) as Record<string, unknown>;
        const log = (await (form.get("log") as Blob | null)?.text()) ?? "";
        const there = {
          screenshot: form.get("screenshot") !== null,
          errors: (report["errors"] as string[]).length > 0,
          server: log.includes("SERVERLOG"),
          facts: log.includes("t42"),
        };
        const all = { screenshot: true, errors: true, server: true, facts: true };
        expect(there).toEqual(off ? { ...all, [choices[off]]: false } : all);
        // Nothing else: these are all the parts there are.
        const parts = Object.keys(report).filter((k) => k !== "name");
        expect(parts.sort()).toEqual(
          ["device", "errors", "id", "kind", "replyTo", "screen", "text", "version"].sort(),
        );
        expect(report["screen"]).toBe("Settings");
        for (const k of [...form.keys()]) expect(["report", "screenshot", "log"]).toContain(k);
      },
      15_000,
    );
  });

  /** The window, narrow as a phone's or wide as a computer's; `set` changes it. */
  const windowWidth = (narrow: boolean) => {
    const now = { narrow };
    const told = new Set<() => void>();
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(max-width: 700px)" && now.narrow,
      media: query,
      addEventListener: (_: string, f: () => void) => told.add(f),
      removeEventListener: (_: string, f: () => void) => told.delete(f),
      addListener: () => undefined,
      removeListener: () => undefined,
    }));
    return {
      set: (to: boolean) =>
        act(() => {
          now.narrow = to;
          told.forEach((f) => f());
        }),
    };
  };

  it("a window made narrow keeps the pointed name shown and the sheet as it was", async () => {
    camera.shot = new Blob(["x"], { type: "image/jpeg" });
    const word = document.createElement("button");
    word.setAttribute("aria-label", "Opslaan");
    document.body.append(word);
    document.elementsFromPoint = () => [word];
    const size = windowWidth(false);
    const { user, panel } = await openSheet();
    await user.click(await within(panel).findByRole("button", { name: "Point at it instead" }));
    await user.click(document.querySelector(".fb-point")!);
    await within(panel).findByText(/Opslaan/);
    const box = messageBox(panel);
    const mic = panel.querySelector(".fb-acts")!.firstElementChild;
    size.set(true);
    const sheet = screen.getByRole("dialog", { name: /feedback/i });
    await waitFor(() => expect(sheet).toHaveAttribute("aria-modal", "true"));
    expect(within(sheet).getByText(/Opslaan/)).toBeVisible();
    // The same elements: a recording that runs in them goes on.
    expect(messageBox(sheet)).toBe(box);
    expect(sheet.querySelector(".fb-acts")!.firstElementChild).toBe(mic);
    word.remove();
  });

  it("on a phone Tab stays inside the sheet, and the page under it is inert", async () => {
    windowWidth(true);
    const { user, panel } = await openSheet();
    const section = screen.getByRole("region", { name: "This app", hidden: true });
    expect(section.closest("[inert]")).not.toBeNull();
    for (let i = 0; i < 20; i++) {
      await user.tab();
      expect(panel).toContainElement(document.activeElement as HTMLElement);
    }
    await user.tab({ shift: true });
    expect(panel).toContainElement(document.activeElement as HTMLElement);
    await user.keyboard("{Escape}");
    expect(section.closest("[inert]")).toBeNull();
    expect(within(section).getByRole("button", { name: /Send feedback/ })).toHaveFocus();
  });

  it('"Sent" of the first report does not close a second sheet', async () => {
    const { user, panel, sent } = await openSheet();
    await user.type(messageBox(panel), "One");
    await user.click(within(panel).getByRole("button", { name: "Send" }));
    const second = await reopen(user);
    await waitFor(() => expect(sent).toHaveLength(1), { timeout: 6000 });
    await screen.findByText("Sent. Thank you.");
    expect(second).toBeInTheDocument();
  }, 15_000);
});
