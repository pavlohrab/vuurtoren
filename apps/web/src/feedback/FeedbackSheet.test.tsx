import { createMemoryHistory } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LessonFrame, Sheet } from "@app/ui";
import { App } from "../App.js";
import { createMockServices } from "../services/mock.js";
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
      JSON.stringify([{ report: report.id, text: "Looking at it today.", at: Date.now() + 1000 }]),
    );
    await waitFor(() => expect(screen.queryByText("Sending…")).toBeNull(), { timeout: 6000 });
    await user.click(within(section).getByRole("button", { name: /Send feedback/ }));
    panel = await screen.findByRole("dialog", { name: /feedback/i });
    const log = within(panel).getByRole("log", { name: "Your messages with Pavlo" });
    expect(log).toHaveTextContent(/Tour skips a step.*Pavlo.*Looking at it today\./s);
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

  const messageBox = (panel: HTMLElement) =>
    within(panel).getByRole("textbox", { name: "What happened?" });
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
});
