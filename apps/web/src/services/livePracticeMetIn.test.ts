/** The title of the text beside "Where you met it". */
import type { AppEvent } from "@app/db";
import { afterEach, describe, expect, it } from "vitest";
import { closeAll, saved, storyText, todaySetup } from "./todayTestKit.js";

afterEach(closeAll);

/** Without its full stop: the words of `storyText` have none after them. */
const MET = "Wij wonen al jaren aan een gracht";
const TEXT = `De stad is oud. ${MET}. Het water is koud.`;
/** The word saved with this sentence on its card. */
const savedWith = (sentence?: string): AppEvent => {
  const e = saved(["gracht"]) as Extract<AppEvent, { type: "NativeNotesAdded" }>;
  if (sentence) e.notes[0]!.sentence = sentence;
  return e;
};
async function metIn(...events: AppEvent[]) {
  const kit = await todaySetup({ starter: [], events });
  const { words } = await kit.practice.buildWordData("nl", [
    { key: "gracht", info: (await kit.repo.wordsByKeys("nl", ["gracht"]))[0] ?? null },
  ]);
  const { text, title } = words[0]!.sentences[0]!;
  return { text, title };
}

describe("the title of the text a sentence is from", () => {
  it("is there for a sentence of a text", async () => {
    expect(await metIn(savedWith(), ...storyText("Een dag", TEXT))).toEqual({
      text: MET,
      title: "Een dag",
    });
  });

  it("is there for a card saved from the text", async () => {
    const late = "Er is een gracht hier. De gracht is lang en diep. Aan de gracht is het druk. ";
    expect(await metIn(savedWith(MET), ...storyText("Een dag", late + TEXT))).toEqual({
      text: MET,
      title: "Een dag",
    });
  });

  it("is not there for a sentence that is in no text", async () => {
    const own = "Een gracht is geen rivier.";
    expect(await metIn(savedWith(own), ...storyText("Een dag", TEXT))).toEqual({
      text: own,
      title: undefined,
    });
  });

  it("is not there for a deleted text", async () => {
    const deleted: AppEvent = { type: "TextDeleted", textId: "Een dag" };
    expect(await metIn(savedWith(MET), ...storyText("Een dag", TEXT), deleted)).toEqual({
      text: MET,
      title: undefined,
    });
  });
});
