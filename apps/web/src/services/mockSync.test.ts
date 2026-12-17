import { describe, expect, it } from "vitest";
import { createMockSync } from "./mockSync.js";

describe("demo sync", () => {
  it("reports the computer's certificate, like live sync", async () => {
    const sync = createMockSync(async () => undefined);
    const cert = "ab".repeat(32);
    const on = await sync.setUpSync(
      { kind: "server", url: "https://192.168.1.20:47120", token: "", pinned: cert },
      "join",
      "a long passphrase",
      "Phone",
    );
    expect(on.place).toMatchObject({ computer: true, pinned: cert });
  });
});
