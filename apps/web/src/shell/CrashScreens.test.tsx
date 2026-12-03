import { describe, expect, it } from "vitest";
import { crashPlace, rememberCrash } from "./CrashScreens.js";
import { recentErrors } from "../feedback/feedback.js";

/** A stack as Android's WebView writes it for the bundled app. */
const STACK = `TypeError: l is not a function
    at Ql (http://tauri.localhost/assets/index-BigcXd_W.js:9:41234)
    at http://tauri.localhost/assets/index-BigcXd_W.js:9:52001
    at Review (http://tauri.localhost/assets/Review-BO3R5eaY.js:1:2345)`;

describe("crash screens", () => {
  it("say where the error came from: the bundle file, line and column", () => {
    const e = new TypeError("l is not a function");
    e.stack = STACK;
    expect(crashPlace(e)).toBe("index-BigcXd_W.js:9:41234");
  });

  it("say nothing more when there is no stack", () => {
    expect(crashPlace("plain")).toBe("");
    const e = new Error("x");
    e.stack = "";
    expect(crashPlace(e)).toBe("");
  });

  it("keep the error with its stack for the next feedback report", () => {
    const e = new TypeError("l is not a function");
    e.stack = STACK;
    rememberCrash(e, "\n    at Review\n    at RouteMatch");
    const kept = recentErrors()[0] ?? "";
    expect(kept).toContain("l is not a function");
    expect(kept).toContain("index-BigcXd_W.js:9:41234");
    expect(kept).toContain("Review-BO3R5eaY.js:1:2345");
    expect(kept).toContain("in Review < RouteMatch");
    // The feedback Worker keeps 300 characters of each error.
    expect(kept.length).toBeLessThanOrEqual(300);
  });
});
