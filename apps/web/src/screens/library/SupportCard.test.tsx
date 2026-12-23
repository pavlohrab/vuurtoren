import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readSupport, writeSupport } from "../../support.js";
import { SupportCard } from "./SupportCard.js";

const TITLE = "Vuurtoren is made by one person.";

describe("SupportCard", () => {
  beforeEach(() => localStorage.clear());

  it("links to the website, Support outlined, and Not now waits for the next ask", () => {
    writeSupport({ opens: 10, askedAt: null, never: false });
    const done = vi.fn();
    render(<SupportCard onDone={done} />);
    expect(screen.getByRole("complementary", { name: TITLE })).toBeInTheDocument();
    const support = screen.getByRole("link", { name: "Support" });
    expect(support).toHaveAttribute("href", "https://vuurtoren.app/#why");
    expect(support).toHaveClass("k-btn--secondary");
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(done).toHaveBeenCalled();
    expect(readSupport()).toEqual({ opens: 10, askedAt: 10, never: false });
  });

  it("Don't ask again is final", () => {
    writeSupport({ opens: 10, askedAt: null, never: false });
    render(<SupportCard onDone={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Don't ask again" }));
    expect(readSupport().never).toBe(true);
  });
});
