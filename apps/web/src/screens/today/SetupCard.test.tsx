/** The card while setup is not done. */
import { screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { demo, renderApp } from "./testKit.js";

afterEach(() => localStorage.clear());

it("without a level: the setup line, and no lesson card", async () => {
  renderApp("/", { ...demo(), today: async () => null });
  const link = await screen.findByRole("link", { name: /Finish setting up/ });
  expect(link).toHaveAttribute("href", "/welcome");
  expect(link).toHaveTextContent("Answer a few questions to get your first story at your level.");
  expect(link.closest(".td-plate")).not.toBeNull();
  expect(screen.queryByRole("link", { name: "Start lesson" })).toBeNull();
  expect(screen.getAllByRole("link", { name: /Finish setting up/ })).toHaveLength(1);
});
