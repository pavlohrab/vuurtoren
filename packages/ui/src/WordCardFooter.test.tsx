import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { WordInspector } from "./WordInspector.js";
import { entry } from "./wordCardFixtures.js";

/** What the card of 0.4 does, which the new footer keeps (C28, C31). */
describe("today's word card", () => {
  it("a word studied by two meanings has no Learn (C28)", () => {
    const studied = [
      { gloss: "to live", key: "wonen~live" },
      { gloss: "to stay", key: "wonen~stay" },
    ];
    render(<WordInspector entry={{ ...entry, studiedMeanings: studied }} />);
    expect(screen.getByText("You study “to live” and “to stay”")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Learn/ })).toBeNull();
  });

  it("a word that did not load says why and offers Try again (C31)", async () => {
    const retry = vi.fn();
    render(<WordInspector entry={null} error="Failed to fetch" onRetry={retry} />);
    expect(screen.getByRole("alert")).toHaveTextContent("This word didn't load. Failed to fetch");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
  });
});
