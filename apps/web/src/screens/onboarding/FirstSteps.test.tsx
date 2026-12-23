import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { PlacementBand } from "../../services/profileTypes.js";
import { TryPractice } from "./FirstSteps.js";

const words = [
  ["de dag", "the day"],
  ["weten", "to know"],
  ["het kind", "the child"],
  ["huis", "house"],
  ["water", "the water"],
].map(([word, gloss]) => ({ key: word!, word: word!, gloss: gloss! }));
const bands = [{ words }] as unknown as PlacementBand[];

describe("TryPractice", () => {
  it("shows how the three questions went before it hands back", async () => {
    const user = userEvent.setup();
    const onDone = vi.fn();
    render(<TryPractice bands={bands} onDone={onDone} />);
    for (let i = 0; i < 3; i++) {
      const asked = words.find((w) => screen.queryByText(w.word, { selector: "*" }))!;
      const right = i < 2;
      await screen.findByRole("group");
      const choices = [...document.querySelectorAll<HTMLElement>(".ex-choices button")];
      const pick = choices.find((b) => b.textContent!.includes(asked.gloss) === right)!;
      await user.click(pick);
      const check = screen.queryByRole("button", { name: "Check" });
      if (check) await user.click(check);
      const go = await screen.findByRole("button", { name: i < 2 ? /^Continue/ : /^Next/ });
      // The panel takes no press in its first 400 ms.
      await new Promise((r) => setTimeout(r, 410));
      await user.click(go);
    }
    expect(await screen.findByText("2 of 3 right")).toBeVisible();
    expect(onDone).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledOnce(), { timeout: 3000 });
  });
});
