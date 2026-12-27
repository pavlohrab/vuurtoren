/// <reference types="node" />
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Meter } from "./Meter.js";
import { NoticeLine } from "./NoticeLine.js";
import { Plate } from "./Plate.js";
import { RowLink } from "./RowLink.js";
import { SectionHead } from "./SectionHead.js";
import { SettingRow } from "./SettingRow.js";
import { Slip } from "./Slip.js";
import { Switch } from "./Switch.js";
import { cssRules } from "./test-fixtures.js";

/** A style sheet's text without its comments. Tests run from packages/ui. */
const css = (name: string) =>
  readFileSync(
    resolve(name === "audio.css" ? "../../apps/web/src/audio" : "src", name),
    "utf8",
  ).replace(/\/\*[\s\S]*?\*\//g, "");

describe("Plate", () => {
  it("is a section, or a named group", () => {
    const { container, rerender } = render(<Plate>x</Plate>);
    expect(container.querySelector("section.k-plate")).toBeInTheDocument();
    rerender(
      <Plate as="div" label="Your lesson">
        x
      </Plate>,
    );
    expect(screen.getByRole("group", { name: "Your lesson" })).toHaveClass("k-plate");
  });
});

describe("Slip", () => {
  it("a slip is one button with everything in its name", () => {
    render(
      <Slip
        title="Your mistakes this week"
        big="6"
        words={["de gracht", "het raam", "lopen"]}
        onOpen={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("button", { name: /Your mistakes this week.*6.*de gracht/ }),
    ).toBeInTheDocument();
  });
  it("underlines each word you got wrong, and says them as one line", () => {
    const { container } = render(
      <Slip title="Your mistakes" words={["de gracht", "lopen"]} missed onOpen={vi.fn()} />,
    );
    expect([...container.querySelectorAll("u")].map((u) => u.textContent)).toEqual([
      "de gracht",
      "lopen",
    ]);
    expect(screen.getByText(/de gracht/).parentElement).toHaveTextContent("de gracht, lopen");
  });
  it("opens on a press", async () => {
    const onOpen = vi.fn();
    render(<Slip title="More new words" onOpen={onOpen} />);
    await userEvent.click(screen.getByRole("button"));
    expect(onOpen).toHaveBeenCalledOnce();
  });
  it("tags its Dutch words and draws a meter that is not a part of its name", () => {
    const { container } = render(
      <Slip
        title="The present tense"
        words={["lopen"]}
        line="Grammar, 40% right"
        meter={40}
        onOpen={vi.fn()}
      />,
    );
    expect(screen.getByText("lopen").closest("[lang]")).toHaveAttribute("lang", "nl");
    expect(container.querySelector(".k-share")).toHaveAttribute("aria-hidden", "true");
    expect(screen.queryByRole("meter")).not.toBeInTheDocument();
  });
  it("when busy says so, takes no press and keeps its name", async () => {
    const onOpen = vi.fn();
    render(<Slip title="More new words" busy onOpen={onOpen} />);
    const slip = screen.getByRole("button", { name: "More new words" });
    expect(slip).toHaveAttribute("aria-busy", "true");
    expect(slip).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(slip);
    expect(onOpen).not.toHaveBeenCalled();
  });
  it("can be a link of the app, with everything in its name", async () => {
    const onClick = vi.fn((e: React.MouseEvent) => e.preventDefault());
    render(
      <Slip
        title="Words you met while reading"
        big="7"
        link={<a href="/practice?words=vers" onClick={onClick} />}
      />,
    );
    const slip = screen.getByRole("link", { name: /Words you met while reading.*7/ });
    expect(slip).toHaveAttribute("href", "/practice?words=vers");
    expect(slip).toHaveClass("k-slip");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    await userEvent.click(slip);
    expect(onClick).toHaveBeenCalledOnce();
    // A press with the middle button is the browser's own: it opens a new tab.
    const middle = createEvent("auxclick", slip, { button: 1, bubbles: true, cancelable: true });
    fireEvent(slip, middle);
    expect(middle.defaultPrevented).toBe(false);
  });
  it("keeps its meter between 0 and 100", () => {
    const { container } = render(<Slip title="Word order" meter={140} onOpen={vi.fn()} />);
    expect(container.querySelector<HTMLElement>(".k-share > i")!.style.width).toBe("100%");
  });
  it("takes the same word twice", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<Slip title="Your mistakes" words={["bank", "bank"]} missed onOpen={vi.fn()} />);
    expect(screen.getAllByText("bank")).toHaveLength(2);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });
  it("shows its error outside the button", () => {
    render(
      <Slip
        title="More new words"
        error={<button type="button">Try again</button>}
        onOpen={vi.fn()}
      />,
    );
    const [slip, again] = screen.getAllByRole("button");
    expect(slip).not.toContainElement(again!);
  });
});

describe("SectionHead", () => {
  it("is an h2 with the id and its action", () => {
    render(<SectionHead title="Optional" id="optional" action={<a href="#x">Grammar</a>} />);
    expect(screen.getByRole("heading", { level: 2, name: "Optional" })).toHaveAttribute(
      "id",
      "optional",
    );
    expect(screen.getByRole("link", { name: "Grammar" })).toBeInTheDocument();
  });
});

describe("RowLink", () => {
  it("is one button with its label first, with an arrow or its own end", async () => {
    const onOpen = vi.fn();
    const { container, rerender } = render(
      <RowLink icon={<svg />} label="Grammar" line="18 topics" onOpen={onOpen} />,
    );
    await userEvent.click(screen.getByRole("button", { name: /^Grammar.*18 topics/ }));
    expect(onOpen).toHaveBeenCalledOnce();
    expect(container.querySelector(".k-row-ic")).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector(".k-row-go")).toBeInTheDocument();
    rerender(<RowLink label="Grammar" end={<span>BETA</span>} onOpen={onOpen} />);
    expect(container.querySelector(".k-row-go")).not.toBeInTheDocument();
    expect(screen.getByText("BETA")).toBeInTheDocument();
    // More's rows end in nothing.
    rerender(<RowLink label="Grammar" end={null} onOpen={onOpen} />);
    expect(container.querySelector(".k-row-go")).not.toBeInTheDocument();
    expect(container.querySelector(".k-row-end")).not.toBeInTheDocument();
  });
});

describe("RowLink, its other forms", () => {
  it("has the long arrow, and in Settings the small angle", () => {
    const { container, rerender } = render(<RowLink label="Talk" onOpen={() => {}} />);
    expect(container.querySelector(".k-row-go")).toHaveClass("lucide-arrow-right");
    rerender(<RowLink label="Reading" go="angle" onOpen={() => {}} />);
    expect(container.querySelector(".k-row-go")).toHaveClass("lucide-chevron-right");
  });
  it("can be a link of the app", () => {
    render(<RowLink label="40 to practice today" end="Open Today" link={<a href="/" />} />);
    const row = screen.getByRole("link", { name: /to practice today.*Open Today/ });
    expect(row).toHaveAttribute("href", "/");
    expect(row).toHaveClass("k-row", "k-rowlink");
  });
  it("when busy says so, shows it in the arrow's place and takes no press", async () => {
    const onOpen = vi.fn();
    const { container } = render(<RowLink label="de or het?" busy onOpen={onOpen} />);
    const row = screen.getByRole("button", { name: "de or het?" });
    expect(row).toHaveAttribute("aria-busy", "true");
    expect(row).toHaveAttribute("aria-disabled", "true");
    expect(container.querySelector(".k-row-go")).not.toBeInTheDocument();
    expect(container.querySelector(".k-spinner")).toHaveAttribute("aria-hidden", "true");
    await userEvent.click(row);
    expect(onOpen).not.toHaveBeenCalled();
  });
  it("when disabled keeps its reason and its place in the Tab order, and takes no press", async () => {
    const onOpen = vi.fn();
    render(
      <RowLink label="At the bakery" line="Talk needs a connection." disabled onOpen={onOpen} />,
    );
    const row = screen.getByRole("button", { name: /At the bakery.*Talk needs a connection/ });
    expect(row).toHaveAttribute("aria-disabled", "true");
    expect(row).not.toHaveAttribute("aria-busy");
    await userEvent.tab();
    expect(row).toHaveFocus();
    await userEvent.click(row);
    expect(onOpen).not.toHaveBeenCalled();
  });
  it("its line can carry a language", () => {
    render(<RowLink label="Exam" line={<span lang="nl">Lezen</span>} onOpen={vi.fn()} />);
    expect(screen.getByText("Lezen")).toHaveAttribute("lang", "nl");
    expect(screen.getByText("Lezen").parentElement).toHaveClass("k-row-hint");
  });
});

describe("RowLink with columns", () => {
  it("puts its columns under the label by a width in rem, so large text stacks them too", () => {
    expect(css("pageParts.css")).toContain("@container k-rows (width < 47.5rem)");
  });
  it("without cols has the HTML it had", () => {
    const { container } = render(
      <RowLink label="Talk" line="One scene" end={null} onOpen={vi.fn()} />,
    );
    expect(container.innerHTML).toBe(
      '<button type="button" class="k-row k-rowlink"><span class="k-row-main"><span class="k-row-title">Talk</span> <span class="k-row-hint">One scene</span></span> </button>',
    );
  });
  it("puts each fact in a column of its own, between the name and the arrow", () => {
    render(
      <RowLink
        label="Lezen"
        cols={["65 minutes", <span key="s">Not started</span>]}
        onOpen={vi.fn()}
      />,
    );
    const row = screen.getByRole("button", { name: "Lezen 65 minutes Not started" });
    expect(row).toHaveClass("k-rowlink--cols");
    expect([...row.querySelectorAll(".k-row-col")].map((c) => c.textContent)).toEqual([
      "65 minutes",
      "Not started",
    ]);
    expect(row.lastElementChild).toHaveClass("k-row-go");
  });
  it("can be a link with columns", () => {
    render(<RowLink label="Wonen" cols={["33% known"]} link={<a href="/" />} />);
    expect(screen.getByRole("link", { name: "Wonen 33% known" })).toHaveClass("k-rowlink--cols");
  });
});

describe("SettingRow", () => {
  it("names its control by the label and ties the line to the id", () => {
    render(
      <SettingRow
        label="Sounds"
        line="A short sound after an answer."
        htmlFor="sounds"
        control={<Switch id="sounds" checked onCheckedChange={vi.fn()} />}
      />,
    );
    expect(screen.getByRole("switch", { name: "Sounds" })).toBeInTheDocument();
    expect(screen.getByText("A short sound after an answer.")).toHaveAttribute("id", "sounds-line");
  });
  it("without a control to name, the label is plain text", () => {
    const { container } = render(<SettingRow label="Theme" control={<span>Dark</span>} />);
    expect(container.querySelector("label")).not.toBeInTheDocument();
    expect(screen.getByText("Theme")).toHaveClass("k-control-label");
  });
});

describe("Meter", () => {
  it("a meter says its value", () => {
    render(<Meter value={55} label="Adjective endings" />);
    expect(screen.getByRole("meter", { name: "Adjective endings" })).toHaveAttribute(
      "aria-valuenow",
      "55",
    );
  });
  it("keeps its value between 0 and 100", () => {
    render(<Meter value={140} label="Words" />);
    expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "100");
  });
});

describe("NoticeLine", () => {
  it("a problem line has its action, and no close button without onClose", () => {
    render(
      <NoticeLine tone="problem" action={{ label: "Try again", onAct: vi.fn() }}>
        The lesson could not be prepared.
      </NoticeLine>,
    );
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent("The lesson could not be prepared.");
  });
  it("acts, and closes by a button named Close", async () => {
    const onAct = vi.fn();
    const onClose = vi.fn();
    render(
      <NoticeLine action={{ label: "Open Your devices", onAct }} onClose={onClose}>
        Sync stopped at 10:42.
      </NoticeLine>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Open Your devices" }));
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onAct).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("the names of the new parts", () => {
  /** Every style sheet under `dir`. */
  const sheets = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory()
        ? sheets(join(dir, e.name))
        : e.name.endsWith(".css")
          ? [join(dir, e.name)]
          : [],
    );
  /** The classes a sheet gives a look of their own: a selector that is one class and no more. */
  const named = (file: string) =>
    cssRules(readFileSync(file, "utf8"))
      // A rule inside another one holds only there.
      .filter((r) => !r.nested)
      // Not at a comma inside :is(): what stands there names no class by itself.
      .flatMap((r) => r.selector.split(/,(?![^(]*\))/))
      .map((s) => s.trim())
      .filter((s) => /^\.[\w-]+$/.test(s));

  it.each(["src/pageParts.css", "src/lessonFrame.css"])(
    "%s takes no name that is in use",
    (own) => {
      const others = [...sheets("src"), ...sheets("../../apps/web/src")].filter((f) => f !== own);
      expect(others.length).toBeGreaterThan(20);
      const taken = new Set(others.flatMap(named));
      const names = named(own);
      expect(names.length).toBeGreaterThan(10);
      expect(names.filter((n) => taken.has(n))).toEqual([]);
    },
  );
});

describe("the findings of the look review", () => {
  it("5: the menu sheet's list has no line at its top and its end", () => {
    expect(css("sheet.css")).toMatch(/\.k-sheet--menu \.k-list \{[^}]*border-top: 0/);
    expect(css("sheet.css")).toMatch(
      /\.k-sheet--menu \.k-list > li:last-child \{[^}]*border-bottom: 0/,
    );
  });
  it("6: a menu sheet's rows are 52 px and have a place for an icon", () => {
    expect(css("sheet.css")).toMatch(/\.k-sheet--menu \.k-list \.k-row \{[^}]*min-height: 52px/);
    expect(css("pageParts.css")).toMatch(/\.k-row-ic \{[^}]*width: 18px/);
  });
  it("7: the dialog's sentence is in ink", () =>
    expect(css("styles.css")).toMatch(/\.k-dialog-desc \{\s*color: var\(--ink\);/));
  it("8: a setting row's label has weight 500", () =>
    expect(css("controls.css")).toMatch(/\.k-switch-box\) \.k-control-label[^}]*font-weight: 500/));
  it("9: the head's and the section's icon button has no edge", () =>
    expect(css("pageHead.css")).toMatch(
      /:is\(\.k-pagehead-action, \.k-section-head\)[^{]*\{\s*border-color: transparent/,
    ));
  it("10: the playing sign does not fade", () => {
    expect(css("audio.css")).not.toMatch(/play-pulse[^}]*opacity/);
    expect(css("audio.css")).toMatch(/scale\(1\.08\)/);
  });
  it("11: a long label and a count wrap", () => {
    expect(css("controls.css")).toMatch(
      /\.k-control-label \{[^}]*min-width: 0;[^}]*overflow-wrap: anywhere/,
    );
    expect(css("pageParts.css")).toMatch(/\.k-count number-flow-react \{[^}]*white-space: normal/);
  });
  it("12: a field that is off is gray in forced colors", () =>
    expect(css("controls.css")).toMatch(
      /forced-colors: active[\s\S]*:disabled:disabled \{\s*border-color: GrayText;\s*color: GrayText;/,
    ));
});
