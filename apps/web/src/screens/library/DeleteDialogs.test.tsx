// The question before a text is deleted.
import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";

async function ask() {
  const user = userEvent.setup();
  render(
    <App
      services={createMockServices({ latencyMs: 0 })}
      history={createMemoryHistory({ initialEntries: ["/library"] })}
    />,
  );
  await screen.findByRole("region", { name: "To read" }, { timeout: 5000 });
  await user.click(screen.getAllByRole("button", { name: "Menu of Het weer" })[0]!);
  await user.click(await screen.findByRole("menuitem", { name: /Delete/ }));
  return { user, question: await screen.findByRole("alertdialog") };
}
const covers = () => screen.queryAllByRole("link", { name: "Het weer" });

describe("Delete a text", () => {
  it("keeps the text after Cancel", async () => {
    const { user } = await ask();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(covers().length).toBeGreaterThan(0);
  });

  it("removes the text after Delete", async () => {
    const { user } = await ask();
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(covers()).toHaveLength(0));
  });

  it("the question names the text and says that its words stay", async () => {
    const { question } = await ask();
    expect(question).toHaveAccessibleName("Delete this text?");
    expect(question).toHaveAccessibleDescription(
      "“Het weer” leaves your Library. The words you saved from it stay in Words.",
    );
    expect(question).toHaveAttribute("data-look", "0.5");
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
  });
});
