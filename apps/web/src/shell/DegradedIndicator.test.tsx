import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { AIError } from "@app/ai";
import { App } from "../App.js";
import { reportDegraded, resetDegraded } from "../services/degraded.js";
import { createMockServices } from "../services/mock.js";
import { DegradedIndicator } from "./DegradedIndicator.js";

const STOPPED =
  "Your server did not accept this device, so sync stopped. Open Settings → Your devices, press Stop syncing, and connect this device again.";

function setup(path = "/") {
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
  return { history, user: userEvent.setup() };
}

afterEach(() => resetDegraded());

describe("the top bar when sync stopped", { timeout: 20_000 }, () => {
  it("offers Open Your devices instead of Try again, and it opens them", async () => {
    const { history, user } = setup();
    await screen.findByRole("navigation", { name: "Main" });
    act(() => reportDegraded("sync", STOPPED, new Error("refused"), Date.now(), { stopped: true }));
    await user.click(screen.getByRole("button", { name: `${STOPPED} Show details.` }));
    const pop = await screen.findByRole("dialog", { name: "Limited features" });
    expect(within(pop).queryByRole("button", { name: "Try again" })).toBeNull();
    await user.click(within(pop).getByRole("button", { name: "Open Your devices" }));
    expect(history.location.pathname).toBe("/settings");
    expect(history.location.search).toContain("section=devices");
    // The popover closes: on a phone it would cover Your devices.
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Limited features" })).toBeNull(),
    );
  });

  it("a place that can't be reached keeps Try again", async () => {
    const { user } = setup();
    await screen.findByRole("navigation", { name: "Main" });
    act(() => reportDegraded("sync", "Sync can't reach your server.", new Error("offline")));
    await user.click(
      screen.getByRole("button", { name: "Sync can't reach your server. Show details." }),
    );
    const pop = await screen.findByRole("dialog", { name: "Limited features" });
    expect(within(pop).getByRole("button", { name: "Try again" })).toBeVisible();
    // No dots between facts.
    expect(within(pop).getByText(/^since \d\d:\d\d$/)).toBeVisible();
    expect(within(pop).queryByRole("button", { name: "Open Your devices" })).toBeNull();
  });
});

describe("the sidebar's status without a server", { timeout: 20_000 }, () => {
  it("says Limited features, and a screen reader and the pop-up have the full line", async () => {
    const full = "Vuurtoren can't reach the language server.";
    const user = userEvent.setup();
    render(<DegradedIndicator short />);
    act(() => reportDegraded("nlp", full, new Error("offline")));
    const button = screen.getByRole("button", { name: `${full} Show details.` });
    expect(button).toHaveTextContent(/^Limited features$/);
    await user.click(button);
    const pop = await screen.findByRole("dialog", { name: "Limited features" });
    expect(within(pop).getByText(full)).toBeVisible();
  });
});

describe("a phone when sync stopped", { timeout: 20_000 }, () => {
  it("shows a line above the page, with the way to Your devices", async () => {
    // Today, Library and Words have their own line, so the shell's is looked for on Practice.
    const { history, user } = setup("/practice");
    await screen.findByRole("navigation", { name: "Main" });
    act(() => reportDegraded("sync", STOPPED, new Error("refused"), Date.now(), { stopped: true }));
    const line = document.querySelector(".sync-stopped-line");
    expect(line).not.toBeNull();
    expect(line).toHaveTextContent(STOPPED);
    await user.click(
      within(line as HTMLElement).getByRole("button", { name: "Open Your devices" }),
    );
    expect(history.location.search).toContain("section=devices");
    // Your devices says it in full: the line steps aside there.
    expect(await screen.findByRole("heading", { name: "Your devices" })).toBeVisible();
    expect(document.querySelector(".sync-stopped-line")).toBeNull();
  });

  it("leaves a reader page alone: the text never moves", async () => {
    setup("/read/t-utrecht");
    await screen.findByRole("navigation", { name: "Main" });
    act(() => reportDegraded("sync", STOPPED, undefined, Date.now(), { stopped: true }));
    await waitFor(() => expect(document.querySelector(".k-tok")).not.toBeNull());
    expect(document.querySelector(".sync-stopped-line")).toBeNull();
  });

  it("shows nothing for a place that can't be reached", async () => {
    setup();
    await screen.findByRole("navigation", { name: "Main" });
    act(() => reportDegraded("sync", "Sync can't reach your server.", new Error("offline")));
    expect(document.querySelector(".sync-stopped-line")).toBeNull();
  });
});

describe("the popover's detail", { timeout: 20_000 }, () => {
  async function detail(source: "ai" | "translate" | "nlp", cause: Error) {
    const { user } = setup();
    await screen.findByRole("navigation", { name: "Main" });
    act(() => reportDegraded(source, "Limited.", cause));
    await user.click(screen.getByRole("button", { name: "Limited. Show details." }));
    return screen.findByRole("dialog", { name: "Limited features" });
  }

  it.each(["ai", "translate"] as const)(
    "%s: says an AI error in our words, without the provider's text or the address",
    async (source) => {
      const pop = await detail(
        source,
        new AIError("401: key for http://192.168.1.5:1234/v1 refused", "auth", 401),
      );
      expect(pop).toHaveTextContent("Your AI provider did not accept your API key.");
      expect(pop).not.toHaveTextContent("192.168");
      expect(pop).not.toHaveTextContent("401");
    },
  );

  it("prints no raw error for another source", async () => {
    const pop = await detail(
      "nlp",
      new Error("NLP service unreachable at http://192.168.1.5:8000/nlp (TypeError)"),
    );
    expect(pop).toHaveTextContent(/since \d/);
    expect(pop).not.toHaveTextContent(/unreachable|TypeError|192\.168|<server>/);
  });
});
