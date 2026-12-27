import { createMemoryHistory } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AIError } from "@app/ai";
import { App } from "../App.js";
import { MOCK_STORY } from "../services/mockAI.js";
import { createMockServices } from "../services/mock.js";
import type { AppServices } from "../services/types.js";

function setup(path = "/", patch: Partial<AppServices> = {}) {
  const base = createMockServices({ latencyMs: 0 });
  const services: AppServices = { ...base, createStory: vi.fn(base.createStory), ...patch };
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App services={services} history={history} />);
  return { services, history, user: userEvent.setup() };
}

const anyWindow = window.matchMedia;
/** The five tabs are a narrow window's; a computer has one sheet (import/addSheet.test.tsx). */
beforeEach(() => {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (q: string) => ({ ...anyWindow(q), matches: q.includes("max-width: 699px") }) as MediaQueryList,
  );
});

describe("Write a story", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    [
      new AIError("x", "timeout"),
      "The text couldn't be written. Your AI provider took too long to answer. Try again.",
    ],
    [
      new AIError("401: bad key", "auth", 401),
      "The text couldn't be written. Your AI provider did not accept your API key. Open Settings → AI settings, enter the key again or enter a new one, and press Save key.",
    ],
  ])(
    "says why the story wasn't written, with Try again, and keeps the form",
    async (error, said) => {
      const { user } = setup("/import?tab=story", {
        createStory: vi.fn(async () => {
          throw error;
        }),
      });
      await user.type(await screen.findByLabelText("Topic (optional)"), "de markt");
      await user.click(screen.getByRole("button", { name: "Write the story" }));
      expect(await screen.findByText(said)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
      expect(screen.getByLabelText("Topic (optional)")).toHaveValue("de markt");
    },
  );

  it("a story that finishes after you left the form stays there, the toast opens it", async () => {
    let done!: () => void;
    const gate = new Promise<void>((r) => (done = r));
    const base = createMockServices({ latencyMs: 0 });
    const { user, history } = setup("/import?tab=story", {
      createStory: vi.fn(async (input, onProgress) => {
        await gate;
        return base.createStory(input, onProgress);
      }),
    });
    await user.click(await screen.findByRole("button", { name: "Write the story" }));
    expect(await screen.findByText("Writing your story")).toBeInTheDocument();
    await history.push("/words");
    // Back on the form while it writes: still writing, no second story.
    await history.push("/import?tab=story");
    expect(await screen.findByRole("button", { name: /Write the story/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await history.push("/words");
    done();
    const toast = await screen.findByText(/^Story saved:/);
    expect(history.location.pathname).toBe("/words");
    await user.click(
      within(toast.closest("li") ?? document.body).getByRole("button", { name: "Open story" }),
    );
    await waitFor(() => expect(history.location.pathname).toMatch(/^\/read\//));
  });

  it("a story that fails after you left the form says so in a toast", async () => {
    let fail!: (e: Error) => void;
    const gate = new Promise<never>((_, reject) => (fail = reject));
    const { user, history } = setup("/import?tab=story", { createStory: vi.fn(() => gate) });
    await user.click(await screen.findByRole("button", { name: "Write the story" }));
    await history.push("/words");
    fail(new AIError("x", "timeout"));
    expect(await screen.findByText("The story wasn't written")).toBeInTheDocument();
    expect(history.location.pathname).toBe("/words");
  });

  it("the story's options keep their values when the fold closes", async () => {
    const { user } = setup("/import?tab=story");
    const fold = await screen.findByText("Story options");
    await user.click(fold);
    await user.type(screen.getByLabelText(/Notes \(optional\)/), "Maak het grappig");
    fireEvent.change(screen.getByRole("slider", { name: /Practice words/ }), {
      target: { value: "40" },
    });
    await user.click(fold);
    expect(fold.closest("details")).not.toHaveAttribute("open");
    await user.click(fold);
    expect(screen.getByLabelText(/Notes \(optional\)/)).toHaveValue("Maak het grappig");
    expect(screen.getByRole("slider", { name: /Practice words/ })).toHaveValue("40");
  });

  it("offline Write the story waits, and the topic stays", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const { services, user } = setup("/import?tab=story");
    await user.type(await screen.findByLabelText("Topic (optional)"), "de markt{Enter}");
    expect(
      screen.getByText(
        "Write with AI needs a connection to your AI provider. Your earlier stories are saved in Library.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Write the story" })).toBeDisabled();
    expect(services.createStory).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Topic (optional)")).toHaveValue("de markt");
  });

  it("writes a story from Add text, opens it in the reader, and marks it as an AI story", async () => {
    const { services, history, user } = setup("/import");
    await user.click(await screen.findByRole("tab", { name: "AI" }));
    const dialog = await screen.findByRole("main");
    expect(within(dialog).getByText(/tokens in/)).toBeInTheDocument();
    // The AI chooses the topic unless the learner gives one.
    await user.type(within(dialog).getByLabelText("Topic (optional)"), "de markt");
    // Length: five values, and the chosen one with its words under them.
    const length = within(dialog).getByRole("tablist", { name: "Length" });
    await user.click(within(length).getByRole("tab", { name: "Medium" }));
    expect(within(dialog).getByText("Medium, about 900 words")).toBeInTheDocument();
    // The long stops say they take a while.
    await user.click(within(length).getByRole("tab", { name: "Extended" }));
    expect(within(dialog).getByText(/Extended, about 2,400 words/)).toBeInTheDocument();
    expect(within(dialog).getByText(/takes a few minutes/)).toBeInTheDocument();
    await user.click(within(length).getByRole("tab", { name: "Medium" }));
    await user.click(within(dialog).getByRole("tab", { name: "Dialogue" }));
    await user.click(within(dialog).getByText("Story options"));
    // New words go up to 5%; above the suggested 3% the form says so.
    const learning = within(dialog).getByRole("slider", { name: /Practice words/ });
    const fresh = within(dialog).getByRole("slider", { name: /New words/ });
    expect(fresh).toHaveValue("3");
    expect(within(dialog).queryByText(/We suggest at most 3% new words/)).not.toBeInTheDocument();
    fireEvent.change(fresh, { target: { value: "20" } });
    expect(fresh).toHaveValue("5");
    expect(within(dialog).getByText(/We suggest at most 3% new words/)).toBeVisible();
    fireEvent.change(learning, { target: { value: "40" } });
    expect(within(dialog).getByRole("img", { name: /55% known words/ })).toBeInTheDocument();
    // The learning words it uses are shown, not edited.
    expect(await within(dialog).findByText(/It uses: gezellig/)).toBeVisible();
    await user.type(within(dialog).getByLabelText(/Notes \(optional\)/), "Maak het grappig");
    await user.click(within(dialog).getByRole("button", { name: "Write the dialogue" }));
    await waitFor(() => expect(history.location.pathname).toMatch(/^\/read\//));
    expect(services.createStory).toHaveBeenCalledWith(
      {
        topic: "de markt",
        length: "long",
        style: "dialogue",
        targetWords: ["gezellig", "kraam", "afspraak"],
        mix: { learning: 0.4, fresh: 0.05 },
        notes: "Maak het grappig",
        checkDutch: true,
      },
      expect.any(Function),
    );
    expect(await screen.findByText(/does not use: afspraak/)).toBeInTheDocument();

    await history.push("/library");
    await waitFor(() => {
      const card = screen
        .getAllByRole("listitem")
        .find((a) => within(a).queryByText(MOCK_STORY.title));
      // The story has a drawn cover: picture and title, the kind only in its data.
      expect(card?.querySelector('.k-cover[data-picture][data-kind="ai"]')).not.toBeNull();
    });
  });

  it("features a grammar topic from its page", async () => {
    const { services, user } = setup("/grammar/inversion");
    await user.click(await screen.findByRole("link", { name: /Write a story/ }));
    const dialog = await screen.findByRole("main");
    expect(await within(dialog).findByRole("button", { name: "A grammar topic" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(within(dialog).getByRole("button", { name: "Write the story" }));
    await waitFor(() => expect(services.createStory).toHaveBeenCalled());
    expect(vi.mocked(services.createStory).mock.calls[0]![0]).toMatchObject({
      grammarTopic: "inversion",
      topic: "",
    });
  });

  it("is hidden when no AI provider is configured", async () => {
    setup("/grammar/inversion", {
      aiStatus: async () => ({
        configured: false,
        locked: false,
        keySaved: false,
        encrypted: false,
        needsKey: true,
        label: "Anthropic",
      }),
    });
    await screen.findAllByRole("heading");
    // the status query has settled by now
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("link", { name: /Write a story/ })).not.toBeInTheDocument();
  });
});
