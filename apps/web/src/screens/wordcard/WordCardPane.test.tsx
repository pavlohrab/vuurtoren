/** The word card outside the reader, opened as Talk, Practice and a unit open it. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NativeModeContext, ToastProvider, TooltipProvider, WordText } from "@app/ui";
import { type ReactNode, useMemo, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices, InspectorEntry, KnownUndo } from "../../services/types.js";
import { closeTopmost, pushBack } from "../../shell/backStack.js";
import { ShellContext, type ShellState } from "../../shell/ShellContext.js";
import { useWordInspector } from "../useWordInspector.js";
import { WordCardPane } from "./WordCardPane.js";

const UNDO = { key: "x" } as unknown as KnownUndo;
/** A tap that comes later than a double tap's second one. */
const later = () => act(() => new Promise((r) => setTimeout(r, 320)));

const entryOf = (key: string, over: Partial<InspectorEntry> = {}): InspectorEntry => ({
  textId: "",
  tokenIndex: -1,
  surface: key,
  lemma: key,
  key,
  label: "new",
  state: "unknown",
  pKnown: 0.1,
  pos: "NOUN",
  glosses: [`${key}-en`],
  decks: [],
  inAnki: false,
  anki: {
    status: "absent",
    noteIds: [],
    cardIds: [],
    prioritized: false,
    markedKnown: false,
    overridden: false,
    native: true,
  },
  sentence: `De ${key} is hier.`,
  sentenceHighlight: [3, 3 + key.length],
  ...over,
});

/** Your own cards, kept here: a word is absent, new or known. */
function store() {
  const now = new Map<string, "new" | "known">();
  const look = (key: string) => {
    const e = entryOf(key);
    const is = now.get(key);
    if (is === "new")
      return { ...e, state: "learning" as const, anki: { ...e.anki, status: "new" as const } };
    if (is === "known")
      return {
        ...e,
        state: "known" as const,
        anki: { ...e.anki, status: "review" as const, markedKnown: true },
      };
    return e;
  };
  let added = "";
  const services: AppServices = {
    ...createMockServices({ latencyMs: 0, native: true }),
    inspectWord: vi.fn(async (key: string) => look(key)),
    inspectForm: vi.fn(async (form: string) => look(form.toLowerCase())),
    addToAnki: vi.fn(async (e: InspectorEntry) => {
      now.set((added = e.key), "new");
      return { noteId: 7, deck: "Vuurtoren::Talk" };
    }),
    removeWord: vi.fn(async () => void now.delete(added)),
    markKnown: vi.fn(async (e: InspectorEntry) => {
      now.set((added = e.key), "known");
      return { undo: UNDO };
    }),
    undoKnown: vi.fn(async () => void now.delete(added)),
    relearnWord: vi.fn(async (e: InspectorEntry) => void now.set(e.key, "new")),
  };
  return { services, now };
}

function Around({ services, children }: { services: AppServices; children: ReactNode }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } }),
  );
  const [inspectorEl, setEl] = useState<HTMLElement | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const shell = useMemo<ShellState>(
    () => ({
      setHeader: () => {},
      mode: "read",
      setMode: () => {},
      toolbarEl: null,
      inspectorEl,
      setInspectorAvailable: () => {},
      inspectorOpen,
      setInspectorOpen,
    }),
    [inspectorEl, inspectorOpen],
  );
  return (
    <ServicesProvider services={services}>
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <ToastProvider>
            <NativeModeContext value={true}>
              <ShellContext value={shell}>
                <main id="content">{children}</main>
                <aside ref={setEl} aria-label="Inspector" inert={!inspectorOpen} />
              </ShellContext>
            </NativeModeContext>
          </ToastProvider>
        </TooltipProvider>
      </QueryClientProvider>
    </ServicesProvider>
  );
}

function Page() {
  const inspector = useWordInspector("converse");
  return (
    <>
      <p>Plain text</p>
      <WordText
        text="gracht fiets"
        selected={inspector.current}
        onWord={(form, el) => inspector.open(form, "De gracht is hier.", el)}
      />
      <button type="button" onClick={(e) => inspector.openKey("stad", e.currentTarget)}>
        stad
      </button>
      <button type="button">Continue</button>
      {inspector.portal}
    </>
  );
}

function open(services: AppServices, { phone = false } = {}) {
  if (phone)
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(max-width: 899px)",
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  const user = userEvent.setup();
  render(
    <Around services={services}>
      <Page />
    </Around>,
  );
  return user;
}
const word = (name: string) => within(screen.getByRole("main")).getByRole("button", { name });
const region = (name: string) => screen.findByRole("region", { name });
const foot = () => document.querySelector<HTMLElement>(".k-card-foot")!;
const says = (line: string) =>
  waitFor(() => expect(within(foot()).getByRole("status")).toHaveTextContent(line));
const button = (name: string | RegExp) => within(foot()).findByRole("button", { name });

afterEach(() => vi.unstubAllGlobals());
// jsdom can't scroll.
Element.prototype.scrollBy ??= () => Promise.resolve();

describe("the word card outside the reader", () => {
  it("on a computer it stands in the panel, and the word tapped last shows", async () => {
    const { services } = store();
    const slow = services.inspectForm;
    let late = () => {};
    services.inspectForm = (form) =>
      form === "gracht" ? new Promise((ok) => (late = () => ok(entryOf("gracht")))) : slow(form);
    const user = open(services);
    await user.click(word("gracht"));
    await user.click(word("fiets"));
    const card = await region("fiets");
    expect(screen.getByRole("complementary", { name: "Inspector" })).toContainElement(card);
    await act(async () => late());
    expect(within(card).getByRole("heading", { name: "fiets" })).toBeInTheDocument();
    expect(word("fiets")).toHaveAttribute("data-selected", "true");
  });

  it("each new word, and the same one tapped again, begins on the tab Word", async () => {
    const user = open(store().services);
    await user.click(word("gracht"));
    await region("gracht");
    for (const next of ["fiets", "fiets"]) {
      await user.click(screen.getByRole("tab", { name: "Your card" }));
      await user.click(word(next));
      await region(next);
      expect(screen.getByRole("tab", { name: "Word" })).toHaveAttribute("aria-selected", "true");
    }
  });

  it("Add, then Undo within 5 s, leaves no card", async () => {
    const { services, now } = store();
    const user = open(services);
    await user.click(word("gracht"));
    await user.click(await button("Learn “gracht-en”"));
    await says("Added, new card");
    expect(screen.queryByText("Added to your words")).toBeNull();
    expect(await button("Undo")).toHaveFocus();
    await later();
    await user.click(await button("Undo"));
    await says("Not in your words");
    expect(services.removeWord).toHaveBeenCalledWith(7);
    expect(now.size).toBe(0);
    expect(foot()).toContainElement(document.activeElement as HTMLElement);
  });

  it("I know it, then Undo, gives the card its state, with no toast", async () => {
    const { services } = store();
    const user = open(services);
    await user.click(word("gracht"));
    await user.click(await button("I know it"));
    await says("Known, marked just now");
    await later();
    await user.click(await button("Undo"));
    await says("Not in your words");
    expect(services.undoKnown).toHaveBeenCalledWith(UNDO);
    expect(screen.queryByText(/arked as known/)).toBeNull();
  });

  it("Learn it again on a word you marked", async () => {
    const { services, now } = store();
    now.set("gracht", "known");
    const user = open(services);
    await user.click(word("gracht"));
    await user.click(await button("Learn it again"));
    await says("New card");
    expect(services.relearnWord).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Back to learning")).toBeNull();
  });

  it("a failure has a toast", async () => {
    const { services } = store();
    services.addToAnki = async () => Promise.reject(new Error("full"));
    const user = open(services);
    await user.click(word("gracht"));
    await user.click(await button("Learn “gracht-en”"));
    expect(await screen.findByText("Could not add the word")).toBeInTheDocument();
    await says("Not in your words");
  });

  it("an answer that comes after another word was tapped has its toast", async () => {
    const { services } = store();
    let done = () => {};
    services.markKnown = () => new Promise((ok) => (done = () => ok({ undo: UNDO })));
    const user = open(services);
    await user.click(word("gracht"));
    await user.click(await button("I know it"));
    await user.click(word("fiets"));
    await region("fiets");
    await act(async () => done());
    expect(await screen.findByText("Marked as known")).toBeInTheDocument();
  });

  it("a double tap makes one card and does not undo it", async () => {
    const { services } = store();
    const user = open(services);
    await user.click(word("gracht"));
    const learn = await button("Learn “gracht-en”");
    fireEvent.click(learn);
    fireEvent.click(learn);
    await says("Added, new card");
    await user.click(await button("Undo"));
    expect(services.addToAnki).toHaveBeenCalledTimes(1);
    expect(services.removeWord).not.toHaveBeenCalled();
  });

  it("Learn on another meaning studies it, and the focus stays at that meaning", async () => {
    const { services } = store();
    const row = (gloss: string, key: string) => ({
      gloss,
      key,
      state: "unknown" as const,
      anki: entryOf(key).anki,
    });
    let couch = row("couch", "bank~couch");
    services.inspectForm = async () =>
      entryOf("bank", { senseCards: [row("bank", "bank"), couch], studyGloss: "bank" });
    services.wordEntry = async () => ({
      word: "bank",
      entries: [{ pos: "noun", article: null, glosses: ["bank", "couch"] }],
    });
    const add = vi.fn(async () => {
      couch = { ...couch, state: "learning" as never };
      return { noteId: 8, deck: "Talk" };
    });
    services.addToAnki = add;
    const user = open(services);
    await user.click(word("gracht"));
    const learn = await screen.findByRole("button", { name: "Learn “couch”" });
    const line = learn.closest("li")!;
    await user.click(learn);
    await waitFor(() => expect(learn).not.toBeInTheDocument());
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ key: "bank~couch" }), undefined);
    await waitFor(() => expect(line).toHaveFocus());
  });

  it("← goes back to the word before", async () => {
    const { services } = store();
    services.wordEntry = async (w) => ({
      word: w,
      entries: [
        { pos: "noun", article: null, glosses: [w], family: w === "gracht" ? ["grachtje"] : [] },
      ],
    });
    const user = open(services);
    await user.click(word("gracht"));
    await user.click(await screen.findByRole("button", { name: "grachtje" }));
    await region("grachtje");
    await user.click(screen.getByRole("button", { name: "← gracht" }));
    await region("gracht");
    expect(screen.queryByRole("button", { name: /←/ })).toBeNull();
    // Esc and Back take the same step before they close the card.
    await user.click(await screen.findByRole("button", { name: "grachtje" }));
    await region("grachtje");
    await user.keyboard("{Escape}");
    await region("gracht");
    expect(screen.getByRole("complementary")).not.toHaveAttribute("inert");
  });

  it("Esc closes the card and not the lesson under it, and the focus goes to the word", async () => {
    const lesson = vi.fn();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) lesson();
    };
    window.addEventListener("keydown", onKey, true);
    const user = open(store().services);
    await user.click(word("gracht"));
    const card = await region("gracht");
    act(() => within(card).getByRole("tab", { name: "Word" }).focus());
    await user.keyboard("{Escape}");
    expect(document.querySelector("aside")).toHaveAttribute("inert");
    expect(lesson).not.toHaveBeenCalled();
    expect(word("gracht")).toHaveFocus();
    expect(word("gracht")).toHaveAttribute("data-selected", "false");
    await user.keyboard("{Escape}");
    expect(lesson).toHaveBeenCalledTimes(1);
    window.removeEventListener("keydown", onKey, true);
  });

  it("Undo stays with its word and does not show on another one", async () => {
    const { services } = store();
    const user = open(services);
    for (const act of ["Learn “gracht-en”", "I know it"]) {
      await user.click(word("gracht"));
      await user.click(await button(act));
      await button("Undo");
      await user.click(word("fiets"));
      await region("fiets");
      // At once: a wait would last until Undo's own time is over.
      expect(within(foot()).queryByRole("button", { name: "Undo" })).toBeNull();
    }
  });

  it("the buttons are off while a save runs", async () => {
    const { services } = store();
    services.addToAnki = () => new Promise(() => {});
    const user = open(services);
    await user.click(word("gracht"));
    const learn = await button("Learn “gracht-en”");
    await user.click(learn);
    await waitFor(() => expect(learn).toBeDisabled());
    expect(await button("I know it")).toBeDisabled();
  });

  it.each([
    ["comes", false],
    ["fails", true],
  ])("a word read again is not added twice before the read %s", async (_how, fails) => {
    const { services } = store();
    const add = services.addToAnki;
    let saved = () => {};
    services.addToAnki = vi.fn(
      (e: InspectorEntry) => new Promise<void>((ok) => (saved = ok)).then(() => add(e)),
    );
    const user = open(services);
    await user.click(word("gracht"));
    await user.click(await button("Learn “gracht-en”"));
    await user.click(word("fiets"));
    await region("fiets");
    await act(async () => saved());
    await screen.findByText("Added to your words");
    const load = services.inspectForm;
    let answer = () => {};
    services.inspectForm = vi.fn(load).mockImplementationOnce(
      (form) =>
        new Promise((ok, no) => {
          answer = () => (fails ? no(new Error("Failed to fetch")) : ok(load(form)));
        }),
    );
    await later();
    await user.click(word("gracht"));
    await region("gracht");
    expect(await button("Learn “gracht-en”")).toBeDisabled();
    await act(async () => answer());
    if (fails) await user.click(await button("Try again"));
    await says("New card");
    expect(services.addToAnki).toHaveBeenCalledTimes(1);
  });

  it("Undo has its 5 seconds from when it can be used", { timeout: 20_000 }, async () => {
    const { services } = store();
    const user = open(services);
    await user.click(word("gracht"));
    const learn = await button("Learn “gracht-en”");
    const load = services.inspectForm;
    services.inspectForm = (form) =>
      new Promise((ok) => setTimeout(() => ok(load(form)), 5500));
    await user.click(learn);
    await waitFor(async () => expect(await button("Undo")).toBeEnabled(), { timeout: 8000 });
  });

  it("a late press on Undo does not hit the button that takes its place", async () => {
    const { services, now } = store();
    const user = open(services);
    await user.click(word("gracht"));
    await user.click(await button("I know it"));
    await button("Undo");
    const again = await within(foot()).findByRole(
      "button",
      { name: "Learn it again" },
      { timeout: 7000 },
    );
    fireEvent.click(again);
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(services.relearnWord).not.toHaveBeenCalled();
    await act(() => new Promise((r) => setTimeout(r, 520)));
    await user.click(again);
    await waitFor(() => expect(now.get("gracht")).toBe("new"));
  }, 20_000);

  it("in the panel, Back goes one word back, then to what closes the card", async () => {
    const { services } = store();
    services.wordEntry = async (w) => ({
      word: w,
      entries: [
        { pos: "noun", article: null, glosses: [w], family: w === "gracht" ? ["grachtje"] : [] },
      ],
    });
    // The shell's own entry: it closes the panel.
    const shell = vi.fn();
    const pop = pushBack(shell);
    const user = open(services);
    await user.click(word("gracht"));
    await user.click(await screen.findByRole("button", { name: "grachtje" }));
    await region("grachtje");
    act(() => void closeTopmost());
    await region("gracht");
    expect(shell).not.toHaveBeenCalled();
    act(() => void closeTopmost());
    expect(shell).toHaveBeenCalledTimes(1);
    // A card that was shut on its second word takes no Back.
    await later();
    await user.click(await screen.findByRole("button", { name: "grachtje" }));
    await region("grachtje");
    await user.click(screen.getByRole("button", { name: "Close" }));
    act(() => void closeTopmost());
    expect(shell).toHaveBeenCalledTimes(2);
    pop();
  });

  it("a word that did not load has Try again", async () => {
    const { services } = store();
    const load = services.inspectForm;
    services.inspectForm = vi.fn(load).mockRejectedValueOnce(new Error("Failed to fetch"));
    const user = open(services);
    await user.click(word("gracht"));
    await says("This word didn't load because there is no connection. Press Try again.");
    await user.click(await button("Try again"));
    await says("Not in your words");
  });
});

describe("the word card on a phone", () => {
  it("says the word once when a card opens, also when all its tabs come", async () => {
    // The test before this one may still be about to say its word.
    await later();
    const { services } = store();
    services.audioClip = async () => new Blob(["x"]);
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    const user = open(services, { phone: true });
    await user.click(word("gracht"));
    await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    await user.click(await screen.findByRole("button", { name: /Word details/ }));
    await waitFor(() => expect(document.querySelectorAll(".k-wc .play-btn")).toHaveLength(3));
    await later();
    expect(play).toHaveBeenCalledTimes(1);
    play.mockRestore();
  });

  it("rises as a sheet at its peek, and a second word takes its place", async () => {
    const user = open(store().services, { phone: true });
    await user.click(word("gracht"));
    const sheet = await screen.findByRole("dialog", { name: "gracht" });
    expect(sheet).toHaveAttribute("data-size", "peek");
    await user.click(word("fiets"));
    expect(await screen.findByRole("dialog", { name: "fiets" })).toBe(sheet);
  });

  it.each([
    ["Back", async () => void act(() => void closeTopmost())],
    ["Esc", (user: ReturnType<typeof userEvent.setup>) => user.keyboard("{Escape}")],
    [
      "×",
      (user: ReturnType<typeof userEvent.setup>) =>
        user.click(screen.getByRole("button", { name: "Close" })),
    ],
    [
      "a tap on plain text",
      (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByText("Plain text")),
    ],
  ])("%s closes it, and the focus goes back to the word", async (_how, close) => {
    const lesson = vi.fn();
    const pop = pushBack(lesson);
    const user = open(store().services, { phone: true });
    await user.click(word("gracht"));
    await screen.findByRole("dialog", { name: "gracht" });
    await close(user);
    await waitFor(() => expect(document.querySelector(".k-sheet[data-state=open]")).toBeNull());
    expect(word("gracht")).toHaveFocus();
    expect(lesson).not.toHaveBeenCalled();
    pop();
  });

  it("a button of the page does its own work and the card stays", async () => {
    const user = open(store().services, { phone: true });
    await user.click(word("gracht"));
    await screen.findByRole("dialog", { name: "gracht" });
    await user.click(word("Continue"));
    expect(screen.getByRole("dialog", { name: "gracht" })).toHaveAttribute("data-state", "open");
  });

  it("a card closed and opened again while its save runs has its buttons off", async () => {
    const { services } = store();
    services.addToAnki = vi.fn(() => new Promise<never>(() => {}));
    const user = open(services, { phone: true });
    await user.click(word("gracht"));
    await user.click(await button("Learn “gracht-en”"));
    await user.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(document.querySelector(".k-sheet")).toBeNull());
    await user.click(word("gracht"));
    await screen.findByRole("dialog", { name: "gracht" });
    expect(await button("Learn “gracht-en”")).toBeDisabled();
  });

  it("Back goes one word back before it closes", async () => {
    const { services } = store();
    services.wordEntry = async (w) => ({
      word: w,
      entries: [
        { pos: "noun", article: null, glosses: [w], family: w === "gracht" ? ["grachtje"] : [] },
      ],
    });
    const user = open(services, { phone: true });
    await user.click(word("gracht"));
    await user.click(await screen.findByRole("button", { name: /Word details/ }));
    await user.click(await screen.findByRole("button", { name: "grachtje" }));
    await screen.findByRole("dialog", { name: "grachtje" });
    act(() => void closeTopmost());
    expect(await screen.findByRole("dialog", { name: "gracht" })).toHaveAttribute(
      "data-state",
      "open",
    );
  });
});

describe("WordCardPane", () => {
  it("tells its caller what was done with which word", async () => {
    const onDone = vi.fn();
    render(
      <Around services={store().services}>
        <WordCardPane word="gracht" as="region" source="reading" onDone={onDone} />
      </Around>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "I know it" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("know", "gracht"));
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("Undo in the toast puts the word back and is told as undo", async () => {
    const { services } = store();
    const know = services.markKnown;
    let saved = () => {};
    services.markKnown = (e) => new Promise<void>((ok) => (saved = ok)).then(() => know(e));
    const onDone = vi.fn();
    const pane = (of: string) => (
      <Around services={services}>
        <WordCardPane word={of} as="region" source="reading" onDone={onDone} />
      </Around>
    );
    const { rerender } = render(pane("gracht"));
    await userEvent.click(await screen.findByRole("button", { name: "I know it" }));
    rerender(pane("fiets"));
    await screen.findByRole("heading", { name: "fiets", hidden: true });
    await act(async () => saved());
    await userEvent.click(await screen.findByRole("button", { name: "Undo", hidden: true }));
    await waitFor(() => expect(services.undoKnown).toHaveBeenCalledWith(UNDO));
    await waitFor(() => expect(onDone).toHaveBeenLastCalledWith("undo", "gracht"));
    expect(onDone.mock.calls).toEqual([
      ["know", "gracht"],
      ["undo", "gracht"],
    ]);
  });
});
