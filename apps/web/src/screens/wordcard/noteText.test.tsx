import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { noteText } from "./noteText.js";

describe("a grammar note", () => {
  it("shows its Dutch words as Dutch, without the « » marks", () => {
    const { container } = render(<p>{noteText("Use «mooie» before «huis».")}</p>);
    expect(container.textContent).toBe("Use mooie before huis.");
    expect([...container.querySelectorAll('.note-nl[lang="nl"]')].map((e) => e.textContent)).toEqual(
      ["mooie", "huis"],
    );
  });
});
