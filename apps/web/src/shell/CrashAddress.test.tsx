import { render } from "@testing-library/react";
import type { ErrorComponentProps } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";
import { newReport, recentErrors, recordError } from "../feedback/feedback.js";
import { rememberCrash, RouteError } from "./CrashScreens.js";

const sent = vi.fn<(error: string) => void>();
vi.mock("../feedback/FeedbackSheet.js", () => ({
  TellPavlo: ({ error }: { error: string }) => {
    sent(error);
    return null;
  },
}));
vi.mock("@tanstack/react-router", () => ({ Link: () => null }));

const ADDRESS = "https://mijnserver.example/assets/Review-BO3R5eaY.js";
const failed = () => new TypeError(`Failed to fetch dynamically imported module: ${ADDRESS}`);

describe("no address of a server in an error that is kept or sent", () => {
  it("is not kept from a stopped screen", () => {
    rememberCrash(failed());
    expect(recentErrors()[0]).toContain("<server>");
    expect(recentErrors()[0]).not.toContain("mijnserver");
  });

  it("is not given to Send the details", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(<RouteError {...({ error: failed() } as ErrorComponentProps)} />);
    expect(sent).toHaveBeenCalled();
    expect(sent.mock.lastCall![0]).toContain("<server>");
    expect(sent.mock.lastCall![0]).not.toContain("mijnserver");
  });

  it("is not kept or sent from any other error", () => {
    recordError(`Could not read ${ADDRESS}`);
    expect(recentErrors()[0]).toBe("Could not read <server>");
    const report = newReport({
      text: "",
      screen: "/talk",
      userAgent: "",
      kind: "browser",
      error: `Server unreachable at 192.168.1.5:8000`,
    });
    expect(report.errors.join(" ")).not.toContain("192.168.1.5");
  });
});
