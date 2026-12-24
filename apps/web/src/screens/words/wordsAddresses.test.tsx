/** /words is the one page of the words, and every address of 0.4 opens its view there. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";

const phone = () =>
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q.includes("max-width"),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

function open(...entries: string[]) {
  phone();
  const services = createMockServices({ latencyMs: 0, native: true });
  const history = createMemoryHistory({ initialEntries: entries });
  render(<App services={services} history={history} />);
  return { history, user: userEvent.setup() };
}
const slow = { timeout: 8000 };
const field = () => screen.findByRole("searchbox", { name: "Search your words" }, slow);
const pressed = async (name: string) =>
  waitFor(
    () =>
      expect(
        within(screen.getByRole("group", { name: "Show" })).getByRole("button", { name }),
      ).toHaveAttribute("aria-pressed", "true"),
    slow,
  );

describe("the addresses of 0.4", () => {
  it.each([
    ["/words", "All", ""],
    ["/words/all", "All", ""],
    ["/words/all?layout=list", "All", ""],
    ["/words/all?layout=search", "All", ""],
    ["/words/all?state=decide&layout=list", "Met while reading", "state=decide"],
    ["/words/all?state=unknown", "New", "state=unknown"],
    ["/words/all?state=seen", "New", "state=seen"],
    ["/words/all?state=learning", "Learning", "state=learning"],
    ["/words/all?state=due&group=none", "Due", "group=none&state=due"],
    ["/words/all?level=2&group=level&q=hond", "All", "group=level&level=2&q=hond"],
    ["/words/all?source=practice-again", "All", "source=practice-again"],
    ["/words/all?word=boek", "All", "word=boek"],
  ])("%s", async (url, view, search) => {
    const { history } = open(url);
    await field();
    await pressed(view);
    expect(history.location.pathname).toBe("/words");
    const got = [...new URLSearchParams(history.location.search)]
      .map(([k, v]) => `${k}=${v.replaceAll('"', "")}`)
      .sort();
    expect(got.join("&")).toBe(search);
  });

  it("the word of an old address has its card open", async () => {
    open("/words/all?word=boek");
    expect(await screen.findByRole("dialog", { name: /boek/ }, slow)).toBeInTheDocument();
  });

  it("the cards of a view open their pile, with the word", async () => {
    const { history } = open("/words/all?state=decide&layout=cards&word=boek");
    await screen.findByRole("heading", { level: 1, name: "Sort new words" }, slow);
    expect(history.location.pathname).toBe("/words/sort");
    expect(decodeURIComponent(history.location.search)).toBe("?pile=reading&word=boek");
  });

  it("an old address takes one step of the history", async () => {
    const { history } = open("/progress", "/words/all?state=known");
    await pressed("Known");
    act(() => history.back());
    await waitFor(() => expect(history.location.pathname).toBe("/progress"));
  });
});

describe("Sort new words and Words", () => {
  it("Find a word opens Words with the field ready", async () => {
    const { user, history } = open("/words/sort");
    await user.click(await screen.findByRole("button", { name: "Find a word" }, slow));
    await waitFor(() => expect(history.location.pathname).toBe("/words"));
    await waitFor(async () => expect(await field()).toHaveFocus());
  });

  it("Back on Sort new words opens Words", async () => {
    const { user, history } = open("/words/sort");
    await screen.findByRole("heading", { level: 1, name: "Sort new words" }, slow);
    await user.click(
      within(document.querySelector<HTMLElement>(".k-pagehead-back")!).getByRole("link"),
    );
    await waitFor(() => expect(history.location.href).toBe("/words"));
    await field();
  });
});

describe("the phone's Back", () => {
  let back = () => {};
  const exit = vi.fn(async () => {});
  const device = () => {
    exit.mockClear();
    vi.stubGlobal("__VUURTOREN_DESKTOP__", {
      back: { listen: (cb: () => void) => ((back = cb), () => {}), exit },
    });
  };

  it("goes to the page whose link opened Words, also after another view", async () => {
    device();
    const { history, user } = open("/", "/progress");
    await user.click((await screen.findAllByRole("link", { name: /^\d[\d,]* ?Known/ }, slow))[0]!);
    await pressed("Known");
    expect(history.location.pathname).toBe("/words");
    await user.click(screen.getByRole("button", { name: "Learning" }));
    await pressed("Learning");
    act(() => back());
    await waitFor(() => expect(history.location.pathname).toBe("/progress"));
    expect(exit).not.toHaveBeenCalled();
  });

  it("leaves the app from Words, the tab", async () => {
    device();
    const { history, user } = open("/");
    await user.click(await screen.findByRole("link", { name: /^Words/ }, slow));
    await user.click(await screen.findByRole("button", { name: "Learning" }, slow));
    await pressed("Learning");
    act(() => back());
    expect(exit).toHaveBeenCalledOnce();
    expect(history.location.pathname).toBe("/words");
  });
});
