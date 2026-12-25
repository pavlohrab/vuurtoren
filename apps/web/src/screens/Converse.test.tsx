import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.js";
import { createMockAI, MOCK_NEW_WORD } from "../services/mockAI.js";
import { createMockServices } from "../services/mock.js";
import type { AppServices } from "../services/types.js";

/** A message bubble by its whole text (its words are separate, clickable spans). */
const bubble = (text: string) =>
  screen.findByText(
    (_, el) => el?.classList.contains("cv-bubble") === true && el.textContent === text,
  );

function setup(path: string, configured = true, patch: Partial<AppServices> = {}) {
  const ai = createMockAI(() => Promise.resolve(), { configured });
  const services: AppServices = { ...createMockServices({ latencyMs: 0 }), ...ai, ...patch };
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App services={services} history={history} />);
  return { ai, user: userEvent.setup() };
}

afterEach(() => vi.restoreAllMocks());
const offline = () => vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);

describe("Converse", () => {
  it("is the part used last when it opens", async () => {
    localStorage.removeItem("vuurtoren.lastPart");
    setup("/talk");
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem("vuurtoren.lastPart") ?? "null")).toMatchObject({
        kind: "talk",
      }),
    );
  });

  it("asks for a provider when none is configured", async () => {
    setup("/converse", false);
    expect(await screen.findByText(/Add an AI provider/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "AI settings →" })).toBeInTheDocument();
  });

  it("I know it on a word from a message: the card says it, with no toast", async () => {
    const { user } = setup("/converse");
    await user.click(await screen.findByText("Your own topic"));
    await user.type(await screen.findByLabelText("Topic"), "koffie");
    await user.click(screen.getByRole("button", { name: "Start conversation" }));
    const hoi = await bubble("Hoi! Drink je graag koffie?");
    await user.click(within(hoi).getByRole("button", { name: "koffie" }));
    const panel = await screen.findByRole("complementary", { name: "Inspector" });
    await user.click(await within(panel).findByRole("button", { name: "I know it" }));
    // The new card, which says its new state itself.
    expect(await within(panel).findByText("Known")).toBeInTheDocument();
    expect(within(panel).getByRole("tab", { name: "Your card" })).toBeInTheDocument();
    expect(screen.queryByText(/^Marked as known/)).toBeNull();
  });

  it("starts a chat, shows coverage and shows corrections", async () => {
    const { user } = setup("/converse");
    await user.click(await screen.findByText("Your own topic"));
    await user.type(await screen.findByLabelText("Topic"), "koffie");
    // Suggested target words are prefilled.
    expect(screen.getByLabelText("Words to practice")).toHaveValue("gezellig, afspraak");
    await user.click(screen.getByRole("button", { name: "Start conversation" }));

    const hoi = await bubble("Hoi! Drink je graag koffie?");
    expect(screen.getByText("You know 98% of the words in this talk.")).toBeInTheDocument();
    // Every word opens the inspector, as in the reader.
    await user.click(within(hoi).getByRole("button", { name: "koffie" }));
    const panel = await screen.findByRole("complementary", { name: "Inspector" });
    // The word with its sentence from the message as the context.
    await waitFor(() => expect(panel).toHaveTextContent(/Drink je graag koffie\?/));

    await user.type(screen.getByLabelText("Your message"), "Ik is blij");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(await bubble("Wat leuk. Waar drink je koffie?")).toBeInTheDocument();
    // inline correction of the learner's message
    expect(screen.getByText("ik is")).toBeInTheDocument();
    expect(screen.getByText("ik ben")).toBeInTheDocument();
    // a rewritten reply says so and shows the gloss of what is left
    expect(screen.getByText(/Simplified once/)).toBeInTheDocument();
    expect(screen.getByText("coffee shop", { exact: false })).toBeInTheDocument();
    // One line for the whole talk, weighted by the words of each reply.
    expect(screen.getByText("You know 95% of the words in this talk.")).toBeInTheDocument();
  });
});

describe.each([
  { words: "in Anki", native: false, status: "Not in Anki", add: "Add to Anki" },
  { words: "in Vuurtoren", native: true, status: "Not in your words", add: "Learn “snug”" },
])("A new word in an answer, words $words", ({ native, status, add }) => {
  const NEW = { lemma: "knus", gloss: "snug", example: "De kamer is knus." };
  async function talk(text: string) {
    const ai = createMockAI(() => Promise.resolve(), { configured: true });
    const base = createMockServices({ latencyMs: 0, native });
    const addToAnki = vi.fn(base.addToAnki.bind(base));
    const addConversationWord = vi.fn(ai.addConversationWord);
    const { user } = setup("/talk", true, {
      ...base,
      ...ai,
      // A word with no card and no meaning of its own (the demo knows every word it is asked).
      inspectForm: async (...a) => ({
        ...(await base.inspectForm(...a)),
        glosses: [],
        state: "unknown" as const,
        anki: {
          status: "absent" as const,
          prioritized: false,
          markedKnown: false,
          overridden: false,
          noteIds: [],
          cardIds: [],
          ...(native ? { native } : {}),
        },
      }),
      wordRungs: async () => (await base.wordRungs()).filter((r) => r.key !== NEW.lemma),
      addToAnki,
      addConversationWord,
      // Own words only: the card can take an added one out again.
      removeWord: () => Promise.resolve(),
      startConversation: async (input) => {
        const c = await ai.startConversation(input);
        return { ...c, messages: [{ ...c.messages[0]!, text, newWords: [NEW] }] };
      },
    });
    await user.click(await screen.findByRole("button", { name: /At the bakery/ }));
    return { user, addToAnki, addConversationWord, said: await bubble(text) };
  }

  it("is underlined and its card has the meaning, the sentence and the add button", async () => {
    const { user, addToAnki, said } = await talk("Hoi! Het is hier knus.");
    const word = within(said).getByRole("button", { name: "knus" });
    expect(word).toHaveAttribute("data-new", "true");
    expect(within(said).getByRole("button", { name: "Hoi" })).not.toHaveAttribute("data-new");
    // Nothing under the bubble for it.
    expect(screen.queryByText("snug")).toBeNull();
    expect(screen.queryByRole("button", { name: /knus to Anki|Add to Anki: knus/ })).toBeNull();

    word.focus();
    await user.keyboard("{Enter}");
    const panel = await screen.findByRole("complementary", { name: "Inspector" });
    expect(await within(panel).findByText("snug")).toBeInTheDocument();
    await waitFor(() => expect(panel).toHaveTextContent("Het is hier knus."));
    expect(await within(panel).findByText(status)).toBeInTheDocument();
    await user.click(await within(panel).findByRole("button", { name: add }));
    await waitFor(() => expect(addToAnki).toHaveBeenCalledOnce());
    const [entry, opts] = addToAnki.mock.calls[0]!;
    expect(entry).toMatchObject({ glosses: ["snug"], sentence: "Het is hier knus." });
    // Talk's deck, as the button under the bubble had it.
    expect(opts?.deck).toBeTruthy();
    expect(opts?.from).toBe("converse");
    // It is added: "Add the new words" does not add it again.
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Add the new words" })).toBeNull(),
    );
  });

  it.runIf(native)("is one of the new words again after Undo on its card", async () => {
    const { user } = await talk("Hoi! Het is hier knus.");
    await user.click(screen.getByRole("button", { name: "knus" }));
    const panel = await screen.findByRole("complementary", { name: "Inspector" });
    await user.click(await within(panel).findByRole("button", { name: add }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Add the new words" })).toBeNull(),
    );
    const undo = await within(panel).findByRole("button", { name: "Undo" });
    // A second press right after the first one counts as a double tap.
    await new Promise((r) => setTimeout(r, 700));
    await user.click(undo);
    expect(await screen.findByRole("button", { name: "Add the new words" })).toBeInTheDocument();
  });

  it("stands under the bubble when the answer has another form of it", async () => {
    const { user, said } = await talk("Wat een knusse kamer!");
    expect(said.querySelector("[data-new]")).toBeNull();
    await user.click(within(said.parentElement!).getByRole("button", { name: "knus" }));
    const panel = await screen.findByRole("complementary", { name: "Inspector" });
    expect(await within(panel).findByText("snug")).toBeInTheDocument();
    await waitFor(() => expect(panel).toHaveTextContent("De kamer is knus."));
  });
});

describe("Talk entry points and Your texts", () => {
  it("offers suggested starts and starts one in a click", async () => {
    const started: unknown[] = [];
    const base = createMockAI(() => Promise.resolve(), { configured: true });
    const { user } = setup("/talk", true, {
      startConversation: async (input) => {
        started.push(input);
        return base.startConversation(input);
      },
    });
    const list = await screen.findByRole("list", { name: "Ways to start" });
    expect(list).toHaveTextContent("At the bakery");
    expect(list).toHaveTextContent("A short everyday scene");
    expect(list).toHaveTextContent("Talk about what you read");
    await user.click(await screen.findByRole("button", { name: /Talk with your new words/ }));
    await waitFor(() => expect(started).toHaveLength(1));
    expect(started[0]).toMatchObject({ targetWords: ["gezellig", "afspraak"] });
  });

  it.each([
    [true, "has"],
    [false, "leaves"],
  ])("with a mouse %s: a talk that opens %s the focus in its field", async (mouse) => {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("hover: hover") && mouse,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    try {
      const { user } = setup("/talk");
      await user.click(await screen.findByRole("button", { name: /^At the bakery/ }));
      const field = await screen.findByRole("textbox", { name: "Your message" });
      expect(document.activeElement === field).toBe(mouse);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows the word of a meaning, once", async () => {
    setup("/talk?words=redden~manage,redden~save,brug", true);
    expect(await screen.findByLabelText("Words to practice")).toHaveValue("redden, brug");
  });

  it("is seeded with words and a topic from the URL, titles the topic in sentence case and saves the chat to Your texts", async () => {
    const imported: unknown[] = [];
    const { user } = setup("/talk?words=gracht,brug&topic=een%20dag%20in%20utrecht", true, {
      importText: async (input) => {
        imported.push(input);
        return "t-saved";
      },
    });
    expect(await screen.findByLabelText("Topic")).toHaveValue("een dag in utrecht");
    expect(screen.getByLabelText("Words to practice")).toHaveValue("gracht, brug");
    await user.click(screen.getByRole("button", { name: "Start conversation" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Een dag in utrecht" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Save to my texts/ }));
    await waitFor(() => expect(imported).toHaveLength(1));
    expect(imported[0]).toMatchObject({
      kind: "talk",
      title: "Talk: Een dag in utrecht",
      ref: expect.stringMatching(/^talk:/),
      content: expect.stringMatching(/^— /),
    });
    expect(await screen.findByRole("button", { name: "Read it now" })).toBeInTheDocument();
  });
});

describe("Earlier talks", () => {
  it("lists them and opens one with its messages", async () => {
    const base = createMockAI(() => Promise.resolve(), { configured: true });
    const c = await base.startConversation({ topic: "de markt", targetWords: [] });
    const { user } = setup("/talk", true, {
      listConversations: (...a) => base.listConversations(...a),
      getConversation: (id) => base.getConversation(id),
    });
    await user.click(await screen.findByRole("button", { name: /De markt/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "De markt" })).toBeInTheDocument();
    expect(await bubble(c.messages[0]!.text)).toBeInTheDocument();
  });

  it("stand under their own heading, away from the fold above", async () => {
    const ai = createMockAI(() => Promise.resolve(), { configured: true });
    await ai.startConversation({ topic: "de markt", targetWords: [] });
    setup("/talk", true, ai);
    const heading = await screen.findByRole("heading", { name: "Your earlier talks" });
    // converse.css gives the space to .cv-past.
    expect(heading.closest("section")).toHaveClass("cv-past");
  });
});

describe("Talk in the new look", () => {
  async function talking() {
    const run = setup("/talk");
    await run.user.click(await screen.findByRole("button", { name: /At the bakery/ }));
    await bubble("Hoi! Drink je graag koffie?");
    return run;
  }

  it("offline the starts wait and the earlier talks open", async () => {
    offline();
    const base = createMockAI(() => Promise.resolve(), { configured: true });
    await base.startConversation({ topic: "de markt", targetWords: [] });
    const start = vi.fn(base.startConversation);
    const { user } = setup("/talk", true, {
      startConversation: start,
      listConversations: (...a) => base.listConversations(...a),
      getConversation: (id) => base.getConversation(id),
    });
    expect(
      await screen.findByText(
        "Talk needs a connection to your AI provider. Your earlier talks are saved in this browser.",
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /At the bakery/ }));
    expect(screen.getByRole("button", { name: /At the bakery/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(start).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: /De markt/ }));
    await bubble("Hoi! Drink je graag koffie?");
    await user.type(screen.getByLabelText("Your message"), "Ja{Enter}");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(screen.getByLabelText("Your message")).toHaveValue("Ja");
  });

  it("an AI on this computer does not wait for a connection", async () => {
    offline();
    const base = createMockAI(() => Promise.resolve(), { configured: true });
    setup("/talk", true, {
      getAISettings: async () => ({
        ...(await base.getAISettings()),
        baseUrl: "http://localhost:11434/v1",
      }),
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /At the bakery/ })).not.toHaveAttribute(
        "aria-disabled",
      ),
    );
    expect(screen.queryByText(/Talk needs a connection/)).toBeNull();
  });

  it("Enter sends, Shift + Enter makes a line, and an empty message sends nothing", async () => {
    const base = createMockAI(() => Promise.resolve(), { configured: true });
    const sent = vi.fn(base.sendConversationMessage);
    const { user } = setup("/talk", true, {
      startConversation: (i) => base.startConversation(i),
      sendConversationMessage: sent,
    });
    await user.click(await screen.findByRole("button", { name: /At the bakery/ }));
    const field = await screen.findByLabelText("Your message");
    await user.type(field, "  {Enter}");
    expect(sent).not.toHaveBeenCalled();
    await user.clear(field);
    await user.type(field, "Ik ben{Shift>}{Enter}{/Shift}blij");
    expect(field).toHaveValue("Ik ben\nblij");
    expect(sent).not.toHaveBeenCalled();
    await user.type(field, "{Enter}");
    await waitFor(() => expect(sent).toHaveBeenCalledWith(expect.any(String), "Ik ben\nblij"));
  });

  it("has a way back to the starts and adds all new words with one link", async () => {
    const { ai, user } = await talking();
    await user.click(screen.getByRole("button", { name: "Add the new words" }));
    await waitFor(() => expect(ai.added).toEqual([MOCK_NEW_WORD]));
    expect(screen.queryByRole("button", { name: "Add the new words" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Talk" }));
    expect(await screen.findByRole("list", { name: "Ways to start" })).toBeInTheDocument();
  });
});

describe("AI settings and reader helpers", () => {
  it("saves a key and tests the connection", async () => {
    const { user } = setup("/settings?section=ai", false);
    await user.type(await screen.findByLabelText("API key"), "sk-test");
    await user.click(screen.getByRole("button", { name: "Test connection" }));
    expect(await screen.findByText(/^Connected to .+\./)).toBeInTheDocument();
  });

  it("offers Simplify this part only with a provider, and keeps the original", async () => {
    // The scroll reader: Finish at the end of the flow shows the text is there.
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    const off = setup("/read/t-utrecht", false);
    await screen.findByRole("button", { name: "Finish" });
    await userEvent.click(screen.getByRole("button", { name: "More reading options" }));
    await screen.findByRole("menu", { name: "More reading options" });
    expect(screen.queryByRole("menuitem", { name: "Simplify this part" })).toBeNull();
    void off;
  });

  it("shows the simplified page beside the original", async () => {
    const { user } = setup("/read/t-utrecht");
    await user.click(await screen.findByRole("button", { name: "More reading options" }));
    await user.click(await screen.findByRole("menuitem", { name: "Simplify this part" }));
    const region = await screen.findByRole("region", { name: "Simplified part" });
    expect(region).toHaveTextContent("in the simplified version.");
    expect(region).toHaveTextContent("88.0%");
    expect(region).toHaveTextContent("97.0%");
  });
});

describe("An answer belongs to its own talk", () => {
  /** Talk with two earlier talks and a send that waits until the test answers or fails it. */
  async function twoTalks() {
    const ai = createMockAI(() => Promise.resolve(), { configured: true });
    await ai.startConversation({ topic: "de markt", targetWords: [] });
    await ai.startConversation({ topic: "de tuin", targetWords: [] });
    const held: { answer(): Promise<void>; fail(): void }[] = [];
    const { user } = setup("/talk", true, {
      ...ai,
      sendConversationMessage: (id, text) =>
        new Promise((resolve, reject) => {
          held.push({
            answer: async () => resolve(await ai.sendConversationMessage(id, text)),
            fail: () => reject(new Error("The line broke")),
          });
        }),
    });
    const open = async (name: RegExp) => {
      await user.click(await screen.findByRole("button", { name }));
      await screen.findByLabelText("Your message");
    };
    const back = () => user.click(screen.getByRole("button", { name: "Talk" }));
    const field = () => screen.getByLabelText("Your message");
    const send = async (text: string) => {
      await user.type(field(), text);
      await user.click(screen.getByRole("button", { name: "Send" }));
    };
    return { user, held, open, back, field, send };
  }
  const title = () => screen.getByRole("heading", { level: 1 });
  const shown = (text: string) =>
    [...document.querySelectorAll(".cv-bubble")].filter((b) => b.textContent === text);

  it("an answer that comes after the change stays in its talk", async () => {
    const t = await twoTalks();
    await t.open(/De markt/);
    await t.send("Ik koop kaas");
    await t.back();
    await t.open(/De tuin/);
    expect(shown("Ik koop kaas")).toHaveLength(0);
    expect(t.field()).toHaveValue("");
    // The other talk can be written in while the first one waits.
    await t.user.type(t.field(), "Mooie bloemen");
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    await act(() => t.held[0]!.answer());
    expect(title()).toHaveTextContent("De tuin");
    expect(t.field()).toHaveValue("Mooie bloemen");
    await t.back();
    await t.open(/De markt/);
    expect(await bubble("Ik koop kaas")).toBeInTheDocument();
    expect(t.field()).toHaveValue("");
  });

  it("a failure after New waits in its talk, with the message ready to send again", async () => {
    const t = await twoTalks();
    await t.open(/De markt/);
    await t.send("Ik koop kaas");
    await t.user.click(screen.getByRole("button", { name: "New" }));
    await act(async () => t.held[0]!.fail());
    await t.open(/De tuin/);
    expect(t.field()).toHaveValue("");
    expect(screen.queryByRole("alert")).toBeNull();
    await t.back();
    await t.open(/De markt/);
    expect(t.field()).toHaveValue("Ik koop kaas");
    expect(screen.getByRole("alert")).toHaveTextContent("Your message is still in the box.");
    await t.user.click(screen.getByRole("button", { name: "Send" }));
    await act(() => t.held[1]!.answer());
    expect(await bubble("Ik koop kaas")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a talk that still waits shows its message when the person comes back", async () => {
    const t = await twoTalks();
    await t.open(/De markt/);
    await t.send("Ik koop kaas");
    await t.back();
    await t.open(/De markt/);
    expect(shown("Ik koop kaas")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Send" })).toHaveAttribute("aria-disabled", "true");
  });
});
