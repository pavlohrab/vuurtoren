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
async function sendFrom(url: string) {
  vi.stubEnv("VITE_FEEDBACK_KEY", "k");
  localStorage.clear();
  const { sent, user } = setup(url);
  await user.click((await screen.findAllByRole("button", { name: "Send feedback" }))[0]!);
  const panel = await screen.findByRole("dialog", { name: /feedback/i });
  await user.type(within(panel).getByRole("textbox", { name: "Write to Pavlo" }), "Hi");
  await user.click(within(panel).getByRole("button", { name: "Send" }));
  await waitFor(() => expect(sent).toHaveLength(1), { timeout: 6000 });
  return { report: JSON.parse(String(sent[0]!.get("report"))) as { screen: string } };
}

describe("the feedback button", () => {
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
    const panel = await screen.findByRole("dialog", { name: /Feedback/ });
    await user.type(
      within(panel).getByRole("textbox", { name: "Write to Pavlo" }),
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
    const panel = await screen.findByRole("dialog", { name: /Feedback/ });
    await user.type(within(panel).getByRole("textbox", { name: "Write to Pavlo" }), "Hi");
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
    const panel = await screen.findByRole("dialog", { name: /Feedback/ });
    await user.type(within(panel).getByRole("textbox", { name: "Write to Pavlo" }), "Odd marks.");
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
    await screen.findByRole("dialog", { name: /Feedback/ });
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
    const panel = await screen.findByRole("dialog", { name: /Feedback/ });
    await user.click(within(panel).getByRole("button", { name: "Send" }));
    expect(within(panel).getByRole("alert")).toHaveTextContent("Say what went wrong first.");
  });

  it("shows the count near the limit and keeps an over-limit draft", async () => {
    vi.stubEnv("VITE_FEEDBACK_KEY", "k");
    const { user, sent } = setup("/settings?section=data");
    const section = await screen.findByRole("region", { name: "This app" });
    await user.click(within(section).getByRole("button", { name: "Send feedback" }));
    const panel = await screen.findByRole("dialog", { name: /Feedback/ });
    const message = within(panel).getByRole("textbox", { name: "Write to Pavlo" });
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
    let panel = await screen.findByRole("dialog", { name: /Feedback/ });
    expect(within(panel).getByText(/He answers here\./)).toBeVisible();
    await user.type(
      within(panel).getByRole("textbox", { name: "Write to Pavlo" }),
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
    panel = await screen.findByRole("dialog", { name: /Feedback/ });
    const log = within(panel).getByRole("log", { name: "Your messages with Pavlo" });
    expect(log).toHaveTextContent(/Tour skips a step.*Pavlo.*Looking at it today\./s);
  }, 15_000);

  const openSheet = async () => {
    vi.stubEnv("VITE_FEEDBACK_KEY", "k");
    localStorage.clear();
    URL.createObjectURL = () => "blob:shot";
    URL.revokeObjectURL = () => undefined;
    const { user, sent } = setup("/settings?section=data");
    const section = await screen.findByRole("region", { name: "This app" });
    await user.click(within(section).getByRole("button", { name: "Send feedback" }));
    return { user, sent, panel: await screen.findByRole("dialog", { name: /feedback/i }) };
  };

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
});
