import { describe, expect, it } from "vitest";
import { restoreText } from "./restoreText.js";

const made = new Date(2026, 11, 12);
const now = new Date(2026, 11, 24);
const FROM = "The backup is from 12 December. ";

describe("restoreText", () => {
  it.each([
    ["phone", "none", "Everything you did on this phone after the backup was made is lost."],
    ["computer", "none", "Everything you did on this computer after the backup was made is lost."],
    ["browser", "none", "Everything you did in this browser after the backup was made is lost."],
    [
      "phone",
      "keeps",
      "Your other devices keep what they have, and it syncs back to this phone. Changes on this phone that were not synced yet are lost.",
    ],
    [
      "computer",
      "keeps",
      "Your other devices keep what they have, and it syncs back to this computer. Changes on this computer that were not synced yet are lost.",
    ],
    [
      "browser",
      "keeps",
      "Your other devices keep what they have, and it syncs back to this browser. Changes in this browser that were not synced yet are lost.",
    ],
    [
      "phone",
      "code",
      "Your other devices keep what they have. Changes on this phone that were not synced yet are lost. After the restore, this phone stops syncing until you connect it again.",
    ],
    [
      "computer",
      "code",
      "Your other devices keep what they have. Changes on this computer that were not synced yet are lost. After the restore, this computer stops syncing until you connect it again.",
    ],
    [
      "browser",
      "code",
      "Your other devices keep what they have. Changes in this browser that were not synced yet are lost. After the restore, this browser stops syncing until you connect it again.",
    ],
    [
      "phone",
      "later",
      "Your other devices keep what they have, and it syncs back to this phone. Changes on this phone that were not synced yet are lost. After the restore, this phone may stop syncing after a while. If it stops, connect it again.",
    ],
    [
      "computer",
      "later",
      "Your other devices keep what they have, and it syncs back to this computer. Changes on this computer that were not synced yet are lost. After the restore, this computer may stop syncing after a while. If it stops, connect it again.",
    ],
    [
      "browser",
      "later",
      "Your other devices keep what they have, and it syncs back to this browser. Changes in this browser that were not synced yet are lost. After the restore, this browser may stop syncing after a while. If it stops, connect it again.",
    ],
  ] as const)("%s, sync %s", (device, sync, rest) => {
    expect(restoreText({ made, device, sync }, now)).toBe(FROM + rest);
  });

  it("names the year of a backup from another year", () => {
    expect(
      restoreText({ made: new Date(2025, 11, 12), device: "phone", sync: "none" }, now),
    ).toContain("The backup is from 12 December 2025.");
  });
});
