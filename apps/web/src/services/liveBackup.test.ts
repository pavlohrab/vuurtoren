/**
 * The file saved before words you have twice are joined: a download in the browser and on the
 * computer, none in the Android app, where a download saves nothing.
 */
import { VUURTOREN_NOTETYPE } from "@app/anki";
import { defaultProfile } from "@app/core";
import { createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { afterEach, expect, it, vi } from "vitest";
import { createLiveServices } from "./live.js";

vi.mock("../native/openSqlite.js", async () => ({
  browserSqlite: (await import("./wordsInTestKit.js")).nodeSqlite,
}));

afterEach(() => {
  delete window.__VUURTOREN_DESKTOP__;
  localStorage.clear();
  vi.restoreAllMocks();
});

it.each([
  ["the browser", null, 1],
  ["the Android app", "android", 0],
])("in %s, joining saves %i files", async (_where, os, files) => {
  if (os) window.__VUURTOREN_DESKTOP__ = { home: "http://tauri.localhost", os } as never;
  URL.createObjectURL = vi.fn(() => "blob:backup");
  URL.revokeObjectURL = vi.fn();
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const repo = await createRepository(await createNodeDriver(), { deviceId: "d" });
  await repo.append({
    type: "LanguageProfileSet",
    profile: defaultProfile("nl", [{ deck: "Dutch" }], "native"),
  });
  for (const id of [900, 910])
    await repo.append({
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "vuurtoren",
      notetypes: [VUURTOREN_NOTETYPE],
      notes: [{ id, notetypeId: VUURTOREN_NOTETYPE.id, fields: ["kat"], tags: [], key: "kat" }],
      cards: [{ id: id + 1, noteId: id, ord: 0, deck: "Vuurtoren::Nl", position: -1 }],
    });

  const r = await createLiveServices(repo).finishWords();

  expect(r.merged).toBe(1);
  expect(click).toHaveBeenCalledTimes(files);
  expect(r.backup !== undefined).toBe(files === 1);
  await repo.close();
});
