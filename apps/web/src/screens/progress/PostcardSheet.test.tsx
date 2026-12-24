// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { closeTopmost } from "../../shell/backStack.js";
import { demo } from "../today/testKit.js";
import { PostcardSheet } from "./PostcardSheet.js";
import { renderSection } from "./testRender.js";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const services = () => ({
  ...demo(),
  weekPostcard: async (from: number) => ({
    from,
    to: from + 6 * 86_400_000,
    days: 6,
    words: 212,
    finished: 0,
    sentence: null,
  }),
});
const link = () => screen.findByRole("button", { name: /Last week's postcard/ });
const open = () => screen.queryByRole("dialog", { name: "Last week's postcard" });

describe("last week's postcard", () => {
  it("the postcard gives the focus back", async () => {
    renderSection(<PostcardSheet />, services());
    const ways = [
      () => fireEvent.click(screen.getByRole("button", { name: "Close the postcard" })),
      () => fireEvent.keyDown(document.activeElement!, { key: "Escape" }),
      // Android's Back.
      () => act(() => void closeTopmost()),
      () => fireEvent.click(document.querySelector(".k-sheet-scrim")!),
    ];
    for (const close of ways) {
      const opener = await link();
      opener.focus();
      fireEvent.click(opener);
      await waitFor(() => expect(open()).not.toBeNull());
      expect(screen.getByRole("heading", { name: "Your week in Dutch" })).toBeInTheDocument();
      close();
      await waitFor(() => expect(open()).toBeNull());
      await waitFor(() => expect(opener).toHaveFocus());
    }
  });

  it("opening it leaves Today's own card alone", async () => {
    localStorage.setItem("vuurtoren.postcard", "2026-01-05");
    renderSection(<PostcardSheet />, services());
    fireEvent.click(await link());
    fireEvent.click(screen.getByRole("button", { name: "Close the postcard" }));
    expect(localStorage.getItem("vuurtoren.postcard")).toBe("2026-01-05");
  });
});
