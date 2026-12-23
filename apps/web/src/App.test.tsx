import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "./App.js";
import { createMockServices } from "./services/mock.js";

function renderApp(path: string) {
  const history = createMemoryHistory({ initialEntries: [path] });
  return render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
}

describe("App with mock services", () => {
  it("opens Library with your texts at /library, and Today from the brand", async () => {
    renderApp("/library");
    expect(await screen.findByRole("heading", { level: 1, name: "Library" })).toBeInTheDocument();
    await userEvent.click(
      within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", {
        name: /^Words/,
      }),
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Words" })).toBeVisible();
    await userEvent.click(
      within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", {
        name: "Library",
      }),
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Library" })).toBeInTheDocument();
    expect(
      (await screen.findAllByRole("link", { name: "Een dag in Utrecht" }))[0],
    ).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Op de markt" })[0]).toBeInTheDocument();
    // The mock's Anki is open and its decks are confirmed, so the app imports them by itself.
    await waitFor(() => expect(screen.queryByRole("button", { name: "Connect Anki" })).toBeNull());
    expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: "Vuurtoren, Today" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Today" })).toBeInTheDocument();
    // None of the demo's texts is begun. "Continue reading" is only the title of the loading card.
    expect(await screen.findByRole("region", { name: "Next to read" })).toBeInTheDocument();
  });

  it("one Words entry, opening the Words home with either kind of cards", async () => {
    const history = createMemoryHistory({ initialEntries: ["/"] });
    const { unmount } = render(
      <App services={createMockServices({ latencyMs: 0, native: true })} history={history} />,
    );
    const nav = await screen.findByRole("navigation", { name: "Main" });
    await waitFor(() =>
      expect(within(nav).getByRole("link", { name: /^Words/ })).toHaveAttribute("href", "/words"),
    );
    expect(within(nav).getAllByRole("link", { name: /^Words/ })).toHaveLength(1);
    expect(within(nav).queryByRole("link", { name: /^Review/ })).toBeNull();
    // Practice has its own row under Words (a computer; the phone folds it away).
    expect(within(nav).getByRole("link", { name: /^Practice/ })).toHaveAttribute(
      "href",
      "/practice",
    );
    unmount();
    renderApp("/");
    const connected = await screen.findByRole("navigation", { name: "Main" });
    expect(within(connected).getByRole("link", { name: /^Words/ })).toHaveAttribute(
      "href",
      "/words",
    );
  });

  it("opens a text and inspects a word", async () => {
    renderApp("/read/t-utrecht");
    const word = await screen.findByText("zus");
    await userEvent.click(word);
    expect(await screen.findByText("In review · due in 41 days")).toBeInTheDocument();
    expect(screen.getByText("sister")).toBeInTheDocument();
  });

  it("shows Due today on the Words home, and Start opens the review alone", async () => {
    const history = createMemoryHistory({ initialEntries: ["/words"] });
    render(<App services={createMockServices({ latencyMs: 0, native: true })} history={history} />);
    expect(await screen.findByRole("heading", { name: /^Today · / })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("link", { name: "Start" }));
    await waitFor(() => expect(history.location.pathname).toBe("/review"));
    await waitFor(() => expect(document.documentElement).toHaveAttribute("data-focus"));
    await userEvent.click(await screen.findByRole("button", { name: "Close Review" }));
    await waitFor(() => expect(history.location.pathname).toBe("/words"));
    expect(document.documentElement).not.toHaveAttribute("data-focus");
  });

  it("shows the words table", async () => {
    renderApp("/words/all?layout=search");
    await waitFor(() => expect(screen.getByText("gracht")).toBeInTheDocument());
  });
});
