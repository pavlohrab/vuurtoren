import { describe, expect, it, vi } from "vitest";
import type { VuurtorenRepository } from "@app/db";
import type { NlpClient } from "@app/nlp-client";
import { createLiveDictionary } from "./liveDictionary.js";

const repo = { wordsByKeys: async () => [] } as unknown as VuurtorenRepository;
const huis = [{ pos: "noun", article: "het", glosses: ["house"] }];
const koffiekopje = [{ pos: "noun", article: "het", glosses: ["coffee cup"], compound: true }];

function setup(local: Record<string, typeof huis> | null, server?: () => Promise<unknown>) {
  const gloss = vi.fn(server ?? (async () => ({ koffiekopje })));
  const nlp = async () => ({ gloss }) as unknown as NlpClient;
  const dict = createLiveDictionary({
    repo,
    lang: async () => "nl",
    nlp,
    localGloss: async () => (local ? { ...local } : null),
  });
  return { dict, gloss };
}

describe("the dictionary pack on the device", () => {
  it("answers first; the server only adds the words it does not know", async () => {
    const { dict, gloss } = setup({ huis, koffiekopje: [] });
    const found = await dict.dictionaryFor(["huis", "koffiekopje"]);
    expect(found["huis"]).toEqual(huis);
    expect(found["koffiekopje"]).toEqual(koffiekopje);
    expect(gloss).toHaveBeenCalledWith("nl", ["koffiekopje"]);
  });

  it("for the Words lists: the pack only, once per lemma", async () => {
    const local = vi.fn(async (w: string[]) =>
      Object.fromEntries(w.map((x) => [x, x === "huis" ? huis : []])),
    );
    const { gloss } = setup(null);
    const d = createLiveDictionary({
      repo,
      lang: async () => "nl",
      nlp: async () => ({ gloss }) as unknown as NlpClient,
      localGloss: local,
    });
    expect(Object.keys(await d.dictionaryOnDevice(["huis", "koffiekopje"]))).toEqual(["huis"]);
    await d.dictionaryOnDevice(["huis", "koffiekopje"]);
    expect(local).toHaveBeenCalledTimes(1);
    expect(gloss).not.toHaveBeenCalled();
    d.clearGlosses();
    await d.dictionaryOnDevice(["huis"]);
    expect(local).toHaveBeenCalledTimes(2);
  });

  it("keeps nothing for words the server did not answer for, so a later pack is read", async () => {
    let pack: Record<string, typeof huis> | null = null;
    const d = createLiveDictionary({
      repo,
      lang: async () => "nl",
      nlp: async () => {
        throw new Error("away");
      },
      localGloss: async () => pack && { ...pack },
    });
    // A text brought this meaning, so the answer without a server names one of the two words.
    d.seedGlosses({ koffiekopje });
    const search = () => d.dictionaryOnDevice(["huis", "koffiekopje"], { orServer: true });
    expect(await search()).toEqual({ koffiekopje });
    pack = { huis, koffiekopje: [] };
    expect(await search()).toEqual({ huis, koffiekopje });
    expect(await d.dictionaryOnDevice(["huis"])).toEqual({ huis });
  });

  it("what is on the device: the pack and what came with texts, never the server", async () => {
    const { dict, gloss } = setup({ huis });
    dict.seedGlosses({ koffiekopje });
    expect(await dict.dictionaryHere(["huis", "koffiekopje", "weg"])).toEqual({
      found: { huis, koffiekopje },
      pack: true,
    });
    const bare = setup(null);
    expect(await bare.dict.dictionaryHere(["huis"])).toEqual({ found: {}, pack: false });
    // What the server said before is there.
    bare.gloss.mockResolvedValueOnce({ huis } as never);
    await bare.dict.dictionaryOnDevice(["huis"], { orServer: true });
    bare.gloss.mockClear();
    expect(await bare.dict.dictionaryHere(["huis"])).toEqual({ found: { huis }, pack: false });
    for (const g of [gloss, bare.gloss]) expect(g).not.toHaveBeenCalled();
  });

  it("a sync forgets what the pack said and what the server had nothing for, not its English", async () => {
    const { dict, gloss } = setup(null, async () => ({ huis, koffiekopje: [] }));
    const both = ["huis", "koffiekopje"];
    await dict.dictionaryOnDevice(both, { orServer: true });
    dict.clearGlosses();
    expect((await dict.dictionaryHere(both)).found).toEqual({ huis });
    // The English that came with the sync shows, also when the server is away.
    dict.seedGlosses({ koffiekopje });
    gloss.mockRejectedValue(new Error("away"));
    expect(await dict.dictionaryOnDevice(both, { orServer: true })).toEqual({ huis, koffiekopje });
    expect(gloss).toHaveBeenLastCalledWith("nl", ["koffiekopje"]);
  });

  it("works without a server", async () => {
    const { dict } = setup({ huis }, async () => {
      throw new Error("offline");
    });
    const { found, complete } = await dict.lookupGlosses([{ key: "huis", lemma: "huis" }]);
    expect(found.get("huis")).toBe("house");
    expect(complete).toBe(true);
  });

  it("without the pack, asks the server as before", async () => {
    const { dict, gloss } = setup(null, async () => ({ huis }));
    expect((await dict.dictionaryFor(["huis"]))["huis"]).toEqual(huis);
    expect(gloss).toHaveBeenCalledWith("nl", ["huis"]);
  });
});
