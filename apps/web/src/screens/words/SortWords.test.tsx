import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";

/** The `autoPlay` keys that the card's play button was drawn with. */
const autoPlayed = vi.hoisted(() => [] as string[]);
vi.mock("../../audio/useSay.js", async (importOriginal) => {
  const say = await importOriginal<typeof import("../../audio/useSay.js")>();
  return {
    ...say,
    PlayButton: (props: ComponentProps<typeof say.PlayButton>) => {
      if (props.autoPlay) autoPlayed.push(props.autoPlay);
      return say.PlayButton(props);
    },
  };
});

afterEach(() => {
  vi.restoreAllMocks();
});

const mock = (over: Partial<AppServices> = {}): AppServices => ({
  ...createMockServices({ latencyMs: 0, native: true }),
  ...over,
});
function open(url: string, services = mock()) {
  const history = createMemoryHistory({ initialEntries: [url] });
  const view = render(<App services={services} history={history} />);
  return { services, history, view, user: userEvent.setup() };
}
const row = (key: string) => ({
  key,
  state: "unknown" as const,
  pKnown: 0,
  source: "app" as const,
  decks: [],
  lookups: 0,
  noteIds: [],
  gloss: "",
});
const card = () => screen.findByRole("group", { name: /Swipe right/ });

describe("sorting new words", () => {
  it("brings the chosen chip into view", async () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      const chip = this.getAttribute("role") === "radio";
      return { left: chip ? 500 : 0, right: chip ? 600 : 300, width: chip ? 100 : 300 } as DOMRect;
    });
    const { user } = open("/words/all?layout=cards&level=3");
    await user.click(await screen.findByRole("radio", { name: "Learning" }));
    const chips = screen.getByRole("radiogroup", { name: "Which words" });
    await waitFor(() => expect(chips.scrollLeft).toBeGreaterThan(0));
  });

  it("says that a word without a card is not in your words", async () => {
    const services = mock();
    const base = await services.inspectWord("boek");
    services.inspectWord = async (key) => ({
      ...base,
      key,
      anki: { ...base.anki, status: "absent", noteIds: [], cardIds: [] },
    });
    open("/words/all?layout=cards&level=3", services);
    expect(await screen.findByText(/^Not in your words/)).toBeInTheDocument();
  });

  it("asks the card's play button to play each new card by itself", async () => {
    autoPlayed.length = 0;
    open("/words/all?layout=cards&level=3");
    await card();
    await waitFor(() => expect(autoPlayed.at(-1)).toMatch(/^stack:./));
  });

  it("counts one word for the last card", async () => {
    open(
      "/words/all?layout=cards",
      mock({ wordsToDecide: async () => [row("fiets")], wordsGoal: async () => null }),
    );
    await card();
    expect(screen.getByText("The last word here")).toBeInTheDocument();
  });

  it("says No words here for an empty set", async () => {
    const { user } = open("/words/all?layout=cards&level=3", mock({ words: async () => [] }));
    await user.click(await screen.findByRole("radio", { name: "Learning" }));
    expect(await screen.findByText("No words here")).toBeInTheDocument();
  });

  it("says that the words could not be loaded", async () => {
    const services = mock();
    const words = services.words.bind(services);
    services.words = async (opts) => {
      if (opts?.state === "learning") throw new Error("disk");
      return words(opts);
    };
    const { user } = open("/words/all?layout=cards&level=3", services);
    await user.click(await screen.findByRole("radio", { name: "Learning" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The words could not be loaded.");
  });
});
