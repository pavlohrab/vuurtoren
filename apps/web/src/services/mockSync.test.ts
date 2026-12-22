import { describe, expect, it } from "vitest";
import { createMockSync } from "./mockSync.js";

describe("demo sync", () => {
  it("never has a newer app's changes", async () => {
    expect((await createMockSync(async () => undefined).syncStatus()).newer).toBe(false);
  });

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

  it("a phone synced with its computer takes no other computer's code", async () => {
    const sync = createMockSync(async () => undefined);
    const cert = "ab".repeat(32);
    await sync.setUpSync(
      { kind: "server", url: "https://192.168.1.20:47120", token: "", pinned: cert },
      "join",
      "a long passphrase",
      "Phone",
    );
    await expect(
      sync.connectServer(
        { server: "https://192.168.1.31:47120", code: "ABCDE-FGHJK", pinned: "cd".repeat(32) },
        "",
      ),
    ).rejects.toThrow("This is a different computer. To connect to it, choose Stop syncing first.");
    const moved = await sync.connectServer(
      { server: "https://192.168.1.31:47120", code: "ABCDE-FGHJK", pinned: cert },
      "",
    );
    expect(moved).toMatchObject({ paired: null, place: { computer: true, pinned: cert } });
  });
});
