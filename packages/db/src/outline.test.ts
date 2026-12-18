import { afterEach, describe, expect, it } from "vitest";
import type { OutlineEntry } from "@app/core";
import { createNodeDriver } from "./node.js";
import { createRepository, type VuurtorenRepository } from "./repository.js";
import type { AppEvent } from "./types.js";

const open: VuurtorenRepository[] = [];
afterEach(async () => {
  for (const r of open.splice(0)) await r.close().catch(() => undefined);
});

const imported = (outline?: OutlineEntry[], textId = "t1"): AppEvent => ({
  type: "TextImported",
  textId,
  title: "Trein",
  lang: "nl",
  source: { kind: "paste" },
  content: "Een korte tekst over de trein.",
  ...(outline ? { outline } : {}),
});

describe("outline on imported texts", () => {
  it("keeps the outline of an imported text", async () => {
    const repo = await createRepository(await createNodeDriver(), { deviceId: "d" });
    open.push(repo);
    const outline: OutlineEntry[] = [{ level: 2, text: "De trein", char: 10 }];
    await repo.append(imported(outline));
    expect((await repo.getText("t1"))?.outline).toEqual(outline);
  });

  it("keeps an empty outline apart from none", async () => {
    const repo = await createRepository(await createNodeDriver(), { deviceId: "d" });
    open.push(repo);
    await repo.append(imported([]));
    expect((await repo.getText("t1"))?.outline).toEqual([]);
    await repo.append(imported(undefined, "t2"));
    expect((await repo.getText("t2"))?.outline).toBeUndefined();
  });

  it("an outline applied by an older projection shows after the update", async () => {
    const driver = await createNodeDriver();
    const repo = await createRepository(driver, { deviceId: "d" });
    const outline: OutlineEntry[] = [{ level: 1, text: "Kop", char: 0 }];
    await repo.append(imported(outline));
    await driver.exec("UPDATE texts SET outline = NULL");
    await driver.exec("UPDATE meta SET value = '13' WHERE key = 'projection_version'");
    expect((await repo.getText("t1"))?.outline).toBeUndefined();
    const again = await createRepository(driver, { deviceId: "d" });
    open.push(again);
    expect((await again.getText("t1"))?.outline).toEqual(outline);
  });
});
