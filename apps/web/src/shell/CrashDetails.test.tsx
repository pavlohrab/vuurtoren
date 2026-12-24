import { render, screen } from "@testing-library/react";
import type { ErrorComponentProps } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";
import { CrashBoundary, RouteError } from "./CrashScreens.js";

vi.mock("@tanstack/react-router", () => ({ Link: () => null }));

const RAW = "l is not a function at https://mijnserver.example/x";

describe("a stopped screen", () => {
  const folded = () => {
    const fold = screen.getByText("Technical details").closest("details")!;
    expect(fold.open).toBe(false);
    // For the person to read, as it was: it is neither kept nor sent from here.
    expect(fold).toHaveTextContent(RAW);
  };

  it("keeps the raw error under Technical details, with no feedback key", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(<RouteError {...({ error: new TypeError(RAW) } as ErrorComponentProps)} />);
    folded();
  });

  it("does so too when something outside the screens stopped", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const Broken = (): never => {
      throw new TypeError(RAW);
    };
    render(
      <CrashBoundary>
        <Broken />
      </CrashBoundary>,
    );
    folded();
  });
});
