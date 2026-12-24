// @vitest-environment jsdom
import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { demo } from "../today/testKit.js";
import { renderSection } from "./testRender.js";
import { WordSkills } from "./WordSkills.js";

afterEach(cleanup);

const none = { understand: 0, build: 0, write: 0 };
const row = async (name: string) => (await screen.findByText(name)).closest("li")!;

describe("Words by skill", () => {
  it("says the counts, the week and With AI", async () => {
    renderSection(<WordSkills />, {
      ...demo(),
      wordSkills: async () => ({
        understand: 2104,
        build: 904,
        write: 236,
        use: null,
        total: 2435,
        week: { understand: 14, build: 0, write: 3 },
      }),
    });
    const understand = await row("Understand");
    expect(within(understand).getByText("+14 this week")).toBeVisible();
    expect(within(understand).getByRole("meter")).toHaveAttribute(
      "aria-valuetext",
      "2,104 words, +14 this week",
    );
    expect(within(await row("Build")).queryByText(/this week/)).toBeNull();
    expect(within(await row("Use")).getByText("With AI")).toBeVisible();
    expect(screen.getByRole("link", { name: "All your words" })).toHaveAttribute("href", "/words");
  });

  it("the first day has zeros and no bars in Words", async () => {
    renderSection(<WordSkills />, {
      ...demo({ day: "first" }),
      wordSkills: async () => ({ ...none, use: null, total: 0, week: none }),
    });
    expect(within(await row("Understand")).getByText("0")).toBeVisible();
    expect(screen.queryByRole("meter")).toBeNull();
  });

  it("says that the counts could not be loaded, with Try again", async () => {
    renderSection(<WordSkills />, {
      ...demo(),
      wordSkills: async () => Promise.reject(new Error("no")),
    });
    expect(await screen.findByText("Your word counts could not be loaded.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  it("is not there with words in Anki", async () => {
    const { container } = renderSection(<WordSkills />, demo({ mode: "connected" }));
    await new Promise((r) => setTimeout(r, 50));
    expect(container).toHaveTextContent("");
  });

  it("each skill shows its own gain of the week", async () => {
    renderSection(<WordSkills />, {
      ...demo(),
      wordSkills: async () => ({
        understand: 30,
        build: 20,
        write: 10,
        use: null,
        total: 40,
        week: { understand: 5, build: 2, write: 1 },
      }),
    });
    for (const [name, gain] of [
      ["Understand", "+5 this week"],
      ["Build", "+2 this week"],
      ["Write", "+1 this week"],
    ] as const)
      expect((await row(name)).querySelector("small")).toHaveTextContent(gain);
  });
});
