import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

describe("Testing Library setup (test-setup.ts)", () => {
  it("a miss while findBy or waitFor waits is not printed with the page", async () => {
    render(<p>Here</p>);
    const misses: string[] = [];
    await waitFor(() => {
      try {
        screen.getByRole("button", { name: "Not here" });
      } catch (e) {
        misses.push((e as Error).message);
      }
      expect(misses.length).toBeGreaterThan(0);
    });
    expect(misses[0]).toMatch(/Unable to find role="button"/);
    expect(misses[0]).not.toContain("<p>");
  });

  it("a miss that ends the wait shows the page, once", async () => {
    render(<p>Here</p>);
    const error = await screen
      .findByRole("button", { name: "Not here" }, { timeout: 100 })
      .catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    const message = (error as Error).message;
    expect(message).toMatch(/Unable to find role="button"/);
    expect(message.match(/Ignored nodes/g)).toHaveLength(1);
    expect(message).toContain("Here");
  });

  it("a miss outside a wait shows the page", () => {
    render(<p>Here</p>);
    expect(() => screen.getByRole("button", { name: "Not here" })).toThrow(/Ignored nodes[^]*Here/);
  });
});
