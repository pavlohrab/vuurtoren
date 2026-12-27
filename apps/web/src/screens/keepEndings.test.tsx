import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { keepEndings } from "./keepEndings.js";
import { inline } from "./Markdown.js";
import { noteText } from "./wordcard/noteText.js";

const JOINED = "-\u2060";

describe("an ending with its hyphen stays on one line", () => {
  it.each([
    ["adjectives before it take -e.", `adjectives before it take ${JOINED}e.`],
    ["-en or -s", `${JOINED}en or ${JOINED}s`],
    ["the ending (-t)", `the ending (${JOINED}t)`],
    ["“-je”", `“${JOINED}je”`],
  ])("%s", (text, kept) => expect(keepEndings(text)).toBe(kept));

  it.each(["a de-word", "ge- goes before it", "9 - 21 months", "- a list", "e-mail, 5-10"])(
    "leaves %s as it is",
    (text) => expect(keepEndings(text)).toBe(text),
  );

  it("on the word card and on a topic page, also in bold and italic", () => {
    const { container } = render(
      <>
        <p>{noteText("«grote» takes -e")}</p>
        <p>{inline("Add **-en**, _-s_ or `-t`, or -e")}</p>
      </>,
    );
    const [note, topic] = [...container.querySelectorAll("p")].map((p) => p.textContent);
    expect(note).toBe(`grote takes ${JOINED}e`);
    expect(topic).toBe(`Add ${JOINED}en, ${JOINED}s or ${JOINED}t, or ${JOINED}e`);
  });
});
