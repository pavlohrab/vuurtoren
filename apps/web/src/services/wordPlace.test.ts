import { describe, expect, it } from "vitest";
import { createMockServices } from "./mock.js";
import { wordPlace } from "./wordPlace.js";

const marked = (sentence: string, form: string) => {
  const at = wordPlace(sentence, form);
  return `${sentence.slice(0, at[0])}[${sentence.slice(...at)}]${sentence.slice(at[1])}`;
};

describe("wordPlace", () => {
  it.each([
    ["Ik zit tussen mijn broer en mijn zus.", "en", "Ik zit tussen mijn broer [en] mijn zus."],
    ["En toen kwam hij.", "en", "[En] toen kwam hij."],
    ["Er is een brug, één brug.", "één", "Er is een brug, [één] brug."],
    ["Eénmaal en dan 'een' keer.", "een", "Eénmaal en dan '[een]' keer."],
    ["Zo’n dag, zo gaat het.", "zo", "Zo’n dag, [zo] gaat het."],
    ["Zo’n dag.", "zo'n", "[Zo’n] dag."],
    ["De e-mail en de mail.", "mail", "De e-mail en de [mail]."],
    ["Zij belt mij op.", "belt", "Zij [belt] mij op."],
    ["Ik bel en jij belt.", "bel", "Ik [bel] en jij belt."],
  ])("%s: %s", (sentence, form, shown) => expect(marked(sentence, form)).toBe(shown));

  it("marks the first place when no whole word is it, and nothing when it is not there", () => {
    expect(marked("Het fietspad is nieuw.", "fiets")).toBe("Het [fiets]pad is nieuw.");
    expect(wordPlace("Het is nieuw.", "fiets")).toEqual([0, 0]);
  });
});

it("the demo's card marks the word that was tapped, not a part of another", async () => {
  const services = createMockServices({ latencyMs: 0 });
  const sentence = "Ik zit tussen mijn broer en mijn zus.";
  const entry = await services.inspectForm("en", sentence);
  expect(entry.sentenceHighlight).toEqual([25, 27]);
});
