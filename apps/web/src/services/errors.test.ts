import { describe, expect, it } from "vitest";
import {
  describeError,
  errorText,
  OurError,
  underlyingError,
  waitingForAnalysis,
} from "./errors.js";
import { LoggedOutError, SyncPlaceError } from "../sync/errors.js";

describe("describeError", () => {
  it("turns an NLP 502 into a plain cause with the raw text as details", () => {
    const f = describeError(new Error("NLP /analyze/text: HTTP 502, not JSON: <html>"));
    expect(f.source).toBe("nlp");
    expect(f.message).toMatch(/can.t reach the server that prepares texts/);
    // Where the fix is, as a button target, not "in Settings" in words.
    expect(f.next).toMatch(/address/);
    expect(f.go).toEqual({ section: "data", label: "Data" });
    expect(f.details).toBe("NLP /analyze/text: HTTP 502, not JSON: <html>");
  });

  it("recognises an unreachable or slow NLP server", () => {
    expect(describeError(new Error("NLP service unreachable at http://x (TypeError)")).source).toBe(
      "nlp",
    );
    expect(describeError(new Error("NLP /analyze/text: no answer within 120s")).message).toMatch(
      /took too long/,
    );
  });

  it("maps AnkiConnect transport errors", () => {
    expect(
      describeError(
        new Error("AnkiConnect deckNames: cannot reach http://127.0.0.1:8765 (is Anki running?)"),
      ).message,
    ).toBe("Anki is not reachable.");
    expect(describeError(new Error("AnkiConnect findNotes: no answer within 30s")).next).toMatch(
      /dialog/,
    );
    expect(
      describeError(new Error("AnkiConnect version: origin not allowed (webCorsOriginList)"))
        .message,
    ).toMatch(/refused/);
  });

  it("shows the language server's own reason for a 4xx, and keeps JSON out of it", () => {
    const f = describeError(
      new Error("NLP /extract/url: HTTP 422 The page could not be fetched (HTTP 404)."),
    );
    expect(f.message).toBe("The page could not be fetched (HTTP 404).");
    expect(f.details).toMatch(/extract\/url/);
    expect(f.next).toBe("Check it and try again.");
    const busy = describeError(new Error("NLP /ocr: HTTP 429 Text recognition is busy."));
    expect(busy.next).toBe("Try again.");
    const raw = describeError(new Error('NLP /analyze/text: HTTP 422 [{"loc":["body"]}]'));
    expect(raw.message).toBe("The server that prepares texts could not process this.");
  });

  it("keeps plain messages as they are, without details", () => {
    const f = describeError(new Error("Its card is no longer new in Anki"));
    expect(f).toEqual({ source: "other", message: "Its card is no longer new in Anki" });
  });

  it("hides other technical messages behind the fallback", () => {
    const f = describeError(new Error("TypeError: x is undefined at foo (bar.js:1)"), "Oops.");
    expect(f.message).toBe("Oops.");
    expect(f.details).toMatch(/TypeError/);
    expect(describeError(new TypeError("Failed to fetch")).source).toBe("network");
  });

  it("errorText joins message and next step for toasts", () => {
    expect(errorText(new Error("AnkiConnect x: cannot reach y"))).toBe(
      "Anki is not reachable. Open Anki with the AnkiConnect add-on installed, then try again.",
    );
  });
});

describe("our own messages", () => {
  const long =
    "This text hasn't been prepared on this device yet. It needs your computer or a server, and once it is added there it comes here when you sync, so nothing is lost.";

  it("shows a long message we wrote, without hiding it under details", () => {
    expect(long.length).toBeGreaterThan(160);
    const f = describeError(new OurError(long));
    expect(f.message).toBe(long);
    expect(f.details).toBeUndefined();
  });

  it("still hides a long raw message that is not ours", () => {
    const f = describeError(new Error(long));
    expect(f.message).toBe("Something went wrong.");
    expect(f.details).toBe(long);
  });

  it("words the missing server for each device", () => {
    expect(waitingForAnalysis("android", false)).toBe(
      "This text needs your computer or a server. Add it there, and it comes here when you sync.",
    );
    expect(waitingForAnalysis("desktop", false)).toBe(
      "Vuurtoren can't reach the server that prepares texts, so new texts can't be added.",
    );
    expect(waitingForAnalysis("browser", false)).toBe(
      "Vuurtoren can't reach the server that prepares texts, so new texts can't be added.",
    );
    const demo = waitingForAnalysis("browser", true);
    expect(demo).toBe("To add your own texts, use the desktop app or your own server.");
    expect(demo).not.toMatch(/no language server/i);
    expect(waitingForAnalysis("desktop", false)).not.toMatch(/on your computer/);
  });
});

describe("underlyingError", () => {
  it("gives the error under one of our messages, and nothing that only repeats the message", () => {
    const outage = new OurError(
      "Vuurtoren can't reach the server that prepares texts, so new texts can't be added.",
      {
        cause: new Error("NLP /analyze/text: HTTP 401 Sign-in required."),
      },
    );
    expect(underlyingError(outage)).toBe("NLP /analyze/text: HTTP 401 Sign-in required.");
    expect(underlyingError(new Error("NLP /analyze/text: HTTP 404 Not Found"))).toBe(
      "NLP /analyze/text: HTTP 404 Not Found",
    );
    expect(underlyingError(new Error("The database is locked"))).toBeUndefined();
  });

  it("never gives the server's address", () => {
    const outage = new OurError(
      "Vuurtoren can't reach the server that prepares texts, so new texts can't be added.",
      {
        cause: new Error(
          "NLP service unreachable at https://x.example/nlp (TypeError: Failed to fetch)",
        ),
      },
    );
    expect(underlyingError(outage)).toBe(
      "NLP service unreachable at <server> (TypeError: Failed to fetch)",
    );
    expect(
      underlyingError(new Error("NLP service unreachable at http://192.168.1.5:8000/nlp")),
    ).toBe("NLP service unreachable at <server>");
  });

  it("never gives a server address written without http", () => {
    expect(
      underlyingError(
        new Error(
          "NLP service unreachable at 192.168.1.5:8000 (TypeError: Failed to parse URL from 192.168.1.5:8000/analyze/text)",
        ),
      ),
    ).toBe("NLP service unreachable at <server> (TypeError: Failed to parse URL from <server>)");
    expect(
      underlyingError(new Error("NLP service unreachable at myserver.local:8000 (TypeError)")),
    ).toBe("NLP service unreachable at <server> (TypeError)");
  });
});

describe("sync errors", () => {
  it("shows a sync place's own message whole, also a long one", () => {
    const long = new SyncPlaceError(
      "There is no sync data in this folder yet. A synced folder can take a few minutes to bring the files. To start sync from this device, press Back and choose Start syncing from this device.",
    );
    expect(long.message.length).toBeGreaterThan(160);
    expect(errorText(long)).toBe(long.message);
    const out = new LoggedOutError();
    expect(errorText(out)).toBe(out.message);
    expect(errorText(new SyncPlaceError("Cannot reach your server."))).toBe(
      "Cannot reach your server.",
    );
  });
});
