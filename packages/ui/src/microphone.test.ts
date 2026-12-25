import { describe, expect, it } from "vitest";
import { micCause, MicError, micLine } from "./microphone.js";

describe("micLine", () => {
  it.each([
    [
      "phone",
      "Vuurtoren is not allowed to use the microphone. Allow it in Settings → Apps → Vuurtoren → Permissions → Microphone. You can skip this one.",
    ],
    [
      "desktop",
      "Vuurtoren is not allowed to use the microphone. Allow it in your computer's settings, under Privacy and security → Microphone. You can skip this one.",
    ],
    [
      "linux",
      "Vuurtoren cannot use the microphone. Check in your computer's sound settings that the microphone is connected and turned on. You can skip this one.",
    ],
    [
      "browser",
      "Vuurtoren is not allowed to use the microphone. Press the icon to the left of the web address, then allow Microphone. You can skip this one.",
    ],
  ] as const)("not allowed on %s", (place, line) => {
    expect(micLine("denied", place)).toBe(line);
  });

  it.each(["phone", "desktop", "linux", "browser"] as const)("the other causes on %s", (place) => {
    expect(micLine("none", place)).toBe(
      place === "linux"
        ? "Vuurtoren can't use a microphone on this computer. Check that a microphone is connected, or skip this exercise."
        : "No microphone was found on this device. You can skip this one.",
    );
    expect(micLine("stt", place)).toBe(
      "This device cannot turn speech into text. You can skip this one.",
    );
    expect(micLine("server", place)).toBe(
      "Speaking needs the server that prepares texts. You can skip this one.",
    );
  });
});

describe("micCause", () => {
  it.each([
    ["NotAllowedError", "denied"],
    ["SecurityError", "denied"],
    ["NotFoundError", "none"],
    ["OverconstrainedError", "none"],
    // In use by another program, or stopped half way: another try can help.
    ["NotReadableError", null],
    ["AbortError", null],
  ])("%s is %s", (name, cause) => {
    expect(micCause(new DOMException("", name))).toBe(cause);
  });

  it("knows WebKit's OverconstrainedError, which is not a DOMException", () => {
    expect(micCause({ name: "OverconstrainedError", message: "Invalid constraint" })).toBe("none");
  });

  it("a MicError gives its own cause", () => {
    expect(micCause(new MicError("stt"))).toBe("stt");
  });

  it("anything else has none", () => {
    expect([new Error("x"), new TypeError("x"), "x", null, undefined].map(micCause)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
  });
});
