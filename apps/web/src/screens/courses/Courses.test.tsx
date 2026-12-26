import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { play } from "../../practice/feel.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";

vi.mock("../../practice/feel.js", async (load) => ({
  ...(await load<typeof import("../../practice/feel.js")>()),
  play: vi.fn(),
}));

const COURSE = "Nederlands voor beginners";

function setup(path: string, patch: Partial<AppServices> = {}) {
  const base = createMockServices({ latencyMs: 0 });
  const services: AppServices = { ...base, ...patch };
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App services={services} history={history} />);
  return { services, history, user: userEvent.setup() };
}

afterEach(() => vi.unstubAllGlobals());

describe("Courses", () => {
  // A course unit is a chunk of its own. Its first load can take longer than one findBy waits.
  beforeAll(() => import("./routes.js"));
  it("is in the sidebar and lists the units of the course", async () => {
    const { user, history } = setup("/library");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    await user.click(within(nav).getByRole("link", { name: "Courses" }));
    expect(history.location.pathname).toBe("/courses");
    expect(await screen.findByRole("heading", { name: `All units of ${COURSE}` })).toBeVisible();
  });

  it("on a phone lists the course with its cover, its share and the way on", async () => {
    layout("phone");
    setup("/courses");
    expect(await screen.findByRole("heading", { name: COURSE })).toBeVisible();
    expect(await screen.findByText(/^\d+% of the words known$/)).toBeInTheDocument();
    expect(await screen.findByText(/^Unit 1 of 4,/)).toBeInTheDocument();
    const go = screen.getByRole("link", { name: "Continue with Thema 1 Kennismaken" });
    expect(go).toHaveClass("k-btn--primary");
    expect(go).toHaveAttribute("href", "/courses/demo-course/1");
  });

  it("says Beta beside Courses in the sidebar and on the page (still in the works)", async () => {
    setup("/courses");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Courses" })).toHaveTextContent("Beta");
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(/Courses\s*Beta/);
  });

  it("Delete asks and the menu row stands last", async () => {
    const { user, history } = setup("/courses/demo-course");
    await user.click(await screen.findByRole("button", { name: `Menu of ${COURSE}` }));
    const items = screen.getAllByRole("menuitem");
    expect(items.at(-1)).toHaveTextContent("Delete course");
    await user.click(items.at(-1)!);
    const dialog = await screen.findByRole("alertdialog", { name: "Delete this course?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(history.location.pathname).toBe("/courses"));
    await waitFor(() => expect(screen.queryByRole("heading", { name: COURSE })).toBeNull());
  });

  it("Continue opens the unit that was open last, and the first one before that", async () => {
    layout("phone");
    localStorage.clear();
    const { user, history } = setup("/courses/demo-course");
    const first = await screen.findByRole("link", { name: "Continue with Thema 1 Kennismaken" });
    expect(first).toHaveAttribute("href", "/courses/demo-course/1");
    await user.click(screen.getByRole("link", { name: /^Thema 3 Wonen/ }));
    await screen.findByRole("heading", { level: 1, name: "Thema 3 Wonen" });
    act(() => history.push("/courses/demo-course"));
    expect(
      await screen.findByRole("link", { name: "Continue with Thema 3 Wonen" }),
    ).toHaveAttribute("href", "/courses/demo-course/3");
    localStorage.clear();
  });

  it("a unit's row says how much is known and done", async () => {
    layout("phone");
    setup("/courses/demo-course");
    expect(
      await screen.findByText(
        "Progress counts the words you know in each unit and the exercises you have done.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: /^Thema 1 Kennismaken/ })).toHaveTextContent(
      /\d+% known, \d+ of \d+ exercises?/,
    );
  });

  it("with words in Anki the menu names Anki", async () => {
    const { user } = setup("/courses/demo-course");
    await user.click(await screen.findByRole("button", { name: `Menu of ${COURSE}` }));
    expect(screen.getByRole("menuitem", { name: "Add all course words to Anki" })).toBeVisible();
  });

  it("adds all course words to my words, with words kept in Vuurtoren", async () => {
    const native = createMockServices({ latencyMs: 0, native: true });
    const addUnitWords = vi.fn(async () => ({ added: 1, failed: 0, deck: "my words" }));
    const { user } = setup("/courses/demo-course", { ...native, addUnitWords });
    await user.click(await screen.findByRole("button", { name: `Menu of ${COURSE}` }));
    await user.click(screen.getByRole("menuitem", { name: "Add all course words to my words" }));
    const dialog = await screen.findByRole("dialog", { name: "Add the course's words" });
    await within(dialog).findByRole("list", { name: "Words to add" });
    await user.click(within(dialog).getByRole("button", { name: /^Add \d+ (to|words?)/ }));
    expect(addUnitWords).toHaveBeenCalledWith("demo-course", "all", expect.anything());
    expect(await screen.findByText(/1 word added to/)).toBeInTheDocument();
  });

  it("on a phone the course's menu is a sheet with the course's name", async () => {
    const real = window.matchMedia;
    window.matchMedia = ((q: string) => ({
      ...real(q),
      matches: q.includes("max-width: 699px"),
    })) as typeof window.matchMedia;
    try {
      const { user } = setup("/courses/demo-course");
      const button = await screen.findByRole("button", { name: `Menu of ${COURSE}` });
      await user.click(button);
      const sheet = await screen.findByRole("dialog", { name: `Menu of ${COURSE}` });
      expect(within(sheet).getByText(COURSE)).toBeVisible();
      expect(within(sheet).getByRole("menuitem", { name: "Edit outline" })).toBeVisible();
      await user.click(within(sheet).getByRole("menuitem", { name: "Delete course" }));
      const ask = await screen.findByRole("alertdialog", { name: "Delete this course?" });
      await user.click(within(ask).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(button).toHaveFocus());
    } finally {
      window.matchMedia = real;
    }
  });

  it("a unit's word that is a meaning shows as its word", async () => {
    const base = createMockServices({ latencyMs: 0 });
    const unit: AppServices["unit"] = async (c, n) => {
      const u = await base.unit(c, n);
      const [first] = u?.words ?? [];
      return u && { ...u, words: [{ ...first!, key: "bank~bench", lemma: "bank~bench" }] };
    };
    const { user } = setup("/courses/demo-course/1", { unit });
    await user.click(await screen.findByRole("tab", { name: /^Words/ }));
    const row = await screen.findByText(/^(de |het )?bank$/, {
      selector: ".cs-word-link, .cs-word-link *",
    });
    expect(row).toBeVisible();
    expect(document.body.textContent).not.toContain("~");
  });

  it("an empty tab is not shown with a 0 and says what is missing", async () => {
    const base = createMockServices({ latencyMs: 0 });
    const unit: AppServices["unit"] = async (c, n) => {
      const u = await base.unit(c, n);
      return u && { ...u, words: [] };
    };
    const { user } = setup("/courses/demo-course/1", { unit });
    const tab = await screen.findByRole("tab", { name: "Words" });
    await user.click(tab);
    expect(
      screen.getByText(
        /This unit has no word list yet\. Map it to an Anki deck and its notes become/,
      ),
    ).toBeVisible();
  });

  it("leads with one primary; the unit's Anki actions sit with its words, which open the inspector", async () => {
    const learnNextForUnit = vi.fn(async () => ({ moved: 2, skipped: 4 }));
    const { user } = setup("/courses/demo-course/1", { learnNextForUnit });
    expect(
      await screen.findByRole("heading", { level: 1, name: "Thema 1 Kennismaken" }),
    ).toBeVisible();
    // No top bar in the new look: one h1, and the back link leads to the course.
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(document.querySelector(".topbar-title")).toBeNull();
    const back = screen.getAllByRole("link", { name: /Nederlands voor beginners/ });
    expect(back.map((a) => a.getAttribute("href"))).toEqual(back.map(() => "/courses/demo-course"));
    expect(screen.getByRole("heading", { name: "2 of 6 words known" })).toBeVisible();
    expect(screen.getByText("1 learning, 3 new")).toBeVisible();
    // One primary at the top; Talk (and a story) as quiet links; no Anki buttons up there.
    // This unit's texts are not in Your texts: the primary opens its exercises.
    await user.click(screen.getByRole("tab", { name: /^Grammar/ }));
    await user.click(screen.getByRole("button", { name: "Continue the unit" }));
    expect(screen.getByRole("tab", { name: /Exercises/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("button", { name: /Learn next in Anki/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Talk about this unit" })).toBeVisible();
    // No Practice tab: practice is one link away from the words and the exercises.
    expect(screen.queryByRole("tab", { name: "Practice" })).toBeNull();

    await user.click(screen.getByRole("tab", { name: /Words/ }));
    await user.click(await screen.findByRole("button", { name: "Learn next in Anki (2)" }));
    expect(learnNextForUnit).toHaveBeenCalledWith("demo-course", 1);
    expect(await screen.findByText("2 words marked to learn next in Anki")).toBeInTheDocument();
    expect(screen.getByText("Not in Anki")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Practice these words" }).getAttribute("href")).toMatch(
      /^\/practice\?words=/,
    );
    // A word opens the inspector here.
    const stad = screen.getByRole("button", { name: /stad/ });
    await user.click(stad);
    expect(stad).toHaveAttribute("aria-pressed", "true");
    const panel = await screen.findByRole("complementary", { name: "Inspector" });
    await waitFor(() => expect(panel).toHaveTextContent(/stad/));
    expect(within(panel).getByRole("tab", { name: "Your card" })).toBeInTheDocument();
  });

  it("on a phone a unit says its words in one line under the title", async () => {
    layout("phone");
    setup("/courses/demo-course/1");
    expect(
      await screen.findByText("33% of the words known, 1 learning, 3 new."),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Continue the unit" })).toHaveLength(1);
    expect(screen.getAllByRole("link", { name: "Talk about this unit" })).toHaveLength(1);
  });

  it("adds a unit's words to Anki from a preview with the book's sentence", async () => {
    const addUnitWords = vi.fn(async () => ({ added: 1, failed: 0, deck: "Vuurtoren::Dutch" }));
    const { user } = setup("/courses/demo-course/1", { addUnitWords });
    await user.click(await screen.findByRole("tab", { name: /Words/ }));
    await user.click(await screen.findByRole("button", { name: "Add this unit's new words" }));
    const dialog = await screen.findByRole("dialog", { name: "Add this unit's words to Anki" });
    expect(await within(dialog).findByText("Anne woont in een kleine stad.")).toBeVisible();
    expect(within(dialog).getByText(/^1 new word, \d+ already in Anki, \d+ known$/)).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: /^Add 1 to/ }));
    expect(addUnitWords).toHaveBeenCalledWith("demo-course", 1, { keys: ["stad"] });
    expect(await screen.findByText(/1 word added to/)).toBeInTheDocument();
  });

  it("checks a book exercise with one Check, and fixes an answer from an item's menu", async () => {
    const { user, services } = setup("/courses/demo-course/1?tab=exercises");
    const ex = await screen.findByRole("article", { name: "Exercise 1" });
    // No Check or Fix answer on every line.
    expect(within(ex).queryByRole("button", { name: "Check" })).toBeNull();
    expect(within(ex).queryByRole("button", { name: "Fix answer" })).toBeNull();
    await user.type(within(ex).getByLabelText("Answer 1"), "woont");
    await user.type(within(ex).getByLabelText("Answer 2"), "kom");
    await user.click(within(ex).getByRole("button", { name: "Check answers" }));
    expect(await within(ex).findByText("Correct")).toBeInTheDocument();
    expect(within(ex).getByText(/^Not quite\. Expected: komen/)).toBeInTheDocument();
    // One sound for the whole check.
    expect(vi.mocked(play).mock.calls).toEqual([["wrong"]]);

    await user.click(within(ex).getByRole("button", { name: "Menu of item 4" }));
    await user.click(await screen.findByRole("menuitem", { name: "Fix answer…" }));
    const fix = within(ex).getByLabelText("Correct answer");
    await user.clear(fix);
    await user.type(fix, "werkt");
    await user.click(within(ex).getByRole("button", { name: "Save" }));
    await waitFor(async () =>
      expect((await services.unit("demo-course", 1))?.exercises[0]?.items[3]?.answer).toBe("werkt"),
    );
  });

  it("the i of an unsure answer stays with the last word of its sentence", async () => {
    setup("/courses/demo-course/1?tab=exercises");
    const note = await screen.findByRole("button", { name: /may be wrong/ });
    expect(note.parentElement).toHaveClass("cs-last");
    expect(note.parentElement).toHaveTextContent(/^winkel\.$/);
    expect(note.closest("li")).toHaveTextContent("Zij (werken) in een winkel.");
  });

  it("keeps what is typed and not checked across the unit's tabs", async () => {
    const { user } = setup("/courses/demo-course/1?tab=exercises");
    let ex = await screen.findByRole("article", { name: "Exercise 1" });
    await user.type(within(ex).getByLabelText("Answer 1"), "woo");
    await user.click(within(ex).getByRole("button", { name: "Menu of item 4" }));
    await user.click(await screen.findByRole("menuitem", { name: "Fix answer…" }));
    await user.clear(within(ex).getByLabelText("Correct answer"));
    await user.type(within(ex).getByLabelText("Correct answer"), "wer");

    await user.click(screen.getByRole("tab", { name: /^Grammar/ }));
    expect(screen.queryByRole("article", { name: "Exercise 1" })).toBeNull();
    await user.click(screen.getByRole("tab", { name: /^Exercises/ }));

    ex = screen.getByRole("article", { name: "Exercise 1" });
    expect(within(ex).getByLabelText("Answer 1")).toHaveValue("woo");
    expect(within(ex).getByLabelText("Correct answer")).toHaveValue("wer");
  });

  it("marks a checked field as Practice does, until it is typed in again", async () => {
    const { user } = setup("/courses/demo-course/1?tab=exercises");
    const ex = await screen.findByRole("article", { name: "Exercise 1" });
    const first = within(ex).getByLabelText("Answer 1");
    expect(first).toHaveClass("ex-input", "ex-blank-field");
    await user.type(first, "woont");
    await user.type(within(ex).getByLabelText("Answer 2"), "kom");
    await user.click(within(ex).getByRole("button", { name: "Check answers" }));
    await waitFor(() => expect(first).toHaveAttribute("data-s", "right"));
    expect(within(ex).getByLabelText("Answer 2")).toHaveAttribute("data-s", "wrong");
    await user.type(first, "x");
    expect(first).not.toHaveAttribute("data-s");
  });

  it("runs more practice as a lesson, records an answer once, and gives the focus back", async () => {
    const answerExercise = vi.fn(async () => ({ correct: true }));
    const moreLikeThis = async () => [
      {
        id: "g1",
        kind: "meaning-choice" as const,
        noteId: 1,
        lemma: "stad",
        prompt: { text: "stad" },
        choices: ["city", "house"],
        answer: "city",
        skill: "recognize" as const,
      },
    ];
    const { user } = setup("/courses/demo-course/1?tab=exercises", {
      moreLikeThis: moreLikeThis as unknown as AppServices["moreLikeThis"],
      answerExercise: answerExercise as unknown as AppServices["answerExercise"],
    });
    const ex = await screen.findByRole("article", { name: "Exercise 1" });
    const more = within(ex).getByRole("button", { name: "More practice like this" });
    await user.click(more);
    const lesson = await screen.findByRole("region", { name: "Exercise 1" });
    expect(lesson).toHaveClass("k-lesson");
    expect(within(lesson).getByRole("progressbar", { name: "This lesson" })).toBeVisible();
    // Nothing behind the lesson takes the keys or a tap.
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(nav.closest("[inert]")).not.toBeNull();
    // A question takes no tap that came with it.
    await act(() => new Promise((r) => setTimeout(r, 600)));
    await user.click(within(lesson).getByRole("button", { name: /city/ }));
    const go = await within(lesson).findByRole("button", { name: /^Finish/ });
    await waitFor(() => expect(go).toHaveFocus());
    // The panel takes no tap that came with the answer.
    await act(() => new Promise((r) => setTimeout(r, 600)));
    await user.click(go);
    const end = await within(lesson).findByRole("heading", { name: "Practice done" });
    expect(end).toHaveFocus();
    expect(answerExercise).toHaveBeenCalledTimes(1);
    await user.click(within(lesson).getByRole("button", { name: "Continue" }));
    expect(await within(ex).findByText("1 of 1 correct.")).toBeInTheDocument();
    await waitFor(() => expect(more).toHaveFocus());
    expect(nav.closest("[inert]")).toBeNull();
  });

  it("keeps Check able to hold the focus while it checks, and checks once", async () => {
    const checkBookItem = vi.fn(() => new Promise<never>(() => {}));
    const { user } = setup("/courses/demo-course/1?tab=exercises", { checkBookItem });
    const ex = await screen.findByRole("article", { name: "Exercise 1" });
    await user.type(within(ex).getByLabelText("Answer 1"), "woont");
    await user.click(within(ex).getByRole("button", { name: "Check answers" }));
    const busy = within(ex).getByRole("button", { name: "Checking…" });
    // A disabled button loses the focus in a browser.
    expect(busy).toBeEnabled();
    expect(busy).toHaveAttribute("aria-disabled", "true");
    await user.click(busy);
    expect(checkBookItem).toHaveBeenCalledTimes(1);
  });

  it("moves the focus into a fix and back to its item, and back to the course's menu", async () => {
    const { user, history } = setup("/courses/demo-course/1?tab=exercises");
    const ex = await screen.findByRole("article", { name: "Exercise 1" });
    const menu = within(ex).getByRole("button", { name: "Menu of item 4" });
    await user.click(menu);
    await user.click(await screen.findByRole("menuitem", { name: "Fix answer…" }));
    await waitFor(() => expect(within(ex).getByLabelText("Correct answer")).toHaveFocus());
    await user.click(within(ex).getByRole("button", { name: "Cancel" }));
    expect(menu).toHaveFocus();

    act(() => history.push("/courses/demo-course"));
    const course = await screen.findByRole("button", { name: `Menu of ${COURSE}` });
    await user.click(course);
    await user.click(screen.getByRole("menuitem", { name: "Export course pack" }));
    await screen.findByRole("dialog", { name: "Export course pack" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(course).toHaveFocus());
  });

  it("links the unit's grammar to topic pages and shows exercises made for it", async () => {
    const { user } = setup("/courses/demo-course/1?tab=exercises");
    expect(
      await screen.findByRole("heading", { name: "Made for this unit", level: 2 }),
    ).toBeVisible();
    await user.click(screen.getByRole("tab", { name: /^Grammar/ }));
    expect(await screen.findByRole("link", { name: "Inversion" })).toHaveAttribute(
      "href",
      "/grammar/inversion",
    );
  });

  it("offers a unit topic's Practice only when its session would have five exercises", async () => {
    const ready = vi.fn(async (o: { topicId: string }) => o.topicId === "inversion");
    const { user } = setup("/courses/demo-course/1", { topicPracticeReady: ready });
    await screen.findByRole("heading", { level: 1, name: "Thema 1 Kennismaken" });
    await user.click(screen.getByRole("tab", { name: /^Grammar/ }));
    const practice = (id: string) =>
      screen
        .queryAllByRole("link", { name: "Practice" })
        .find((a) => a.getAttribute("href") === `/grammar/${id}/practice`) ?? null;
    await waitFor(() => expect(practice("inversion")).not.toBeNull());
    await waitFor(() =>
      expect(ready).toHaveBeenCalledWith(expect.objectContaining({ topicId: "word-order-v2" })),
    );
    await act(async () => undefined);
    expect(practice("word-order-v2")).toBeNull();
  });

  it("sets a unit boundary by clicking a page in the outline editor", async () => {
    const { user } = setup("/courses/demo-course/edit");
    const strip = await screen.findByRole("region", { name: "Pages of the book" });
    expect(screen.getAllByLabelText(/^Title of unit/)).toHaveLength(4);
    const page = within(strip).getAllByRole("listitem")[9]!;
    await user.click(within(page).getByRole("button", { name: "Start a unit here" }));
    expect(screen.getAllByLabelText(/^Title of unit/)).toHaveLength(5);
    expect(screen.getByLabelText("Last page of unit 1")).toHaveValue(9);
    expect(screen.getByLabelText("First page of unit 2")).toHaveValue(10);
    await user.click(screen.getByRole("button", { name: "Menu of unit 2" }));
    await user.click(await screen.findByRole("menuitem", { name: /^Merge with the unit above/ }));
    expect(screen.getAllByLabelText(/^Title of unit/)).toHaveLength(4);
  });

  it("offers to continue an import that was left", async () => {
    const resumeImport = vi.fn(async () => "demo-course");
    const { user } = setup("/courses/import", {
      pendingImport: async () => ({
        jobId: "j",
        title: "De Opmaat A2",
        filename: "opmaat.pdf",
        kind: "pdf" as const,
        lang: "nl",
        total: 289,
        startedAt: 0,
      }),
      resumeImport,
    });
    expect(await screen.findByText(/You started reading/)).toHaveTextContent("De Opmaat A2");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(resumeImport).toHaveBeenCalled();
    expect(await screen.findByRole("region", { name: "Pages of the book" })).toBeVisible();
  });

  it("imports a book: upload, reading progress, outline editor with checks, decks, done", async () => {
    const { user, services } = setup("/courses/import");
    const importCourse = vi.spyOn(services, "importCourse");
    const file = new File(["%PDF-1.4"], "Mijn boek.pdf", { type: "application/pdf" });
    await user.upload(await screen.findByLabelText("Book file"), file);
    await user.click(screen.getByRole("button", { name: "Start reading the book" }));
    expect(importCourse).toHaveBeenCalledWith(
      { kind: "pdf", files: [file] },
      expect.any(Function),
      { review: expect.any(Function) },
    );

    const first = await screen.findByLabelText("Last page of unit 1");
    await user.clear(first);
    await user.type(first, "30");
    expect(await screen.findByText(/share page 21/)).toBeInTheDocument();
    const go = screen.getByRole("button", { name: "Continue" });
    expect(go).toBeDisabled();
    await user.clear(first);
    await user.type(first, "20");
    await waitFor(() => expect(go).toBeEnabled());
    await user.click(go);

    expect(await screen.findByText(/Match each unit to the Anki decks/)).toBeInTheDocument();
    expect(screen.getByText("Nederlands voor beginners::Thema 2 - Winkelen")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Find the exercises" }));
    expect(await screen.findByText("The course is ready.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the course" })).toHaveAttribute(
      "href",
      "/courses/demo-course",
    );
  });

  it("exports a course pack and imports one from a file, after a preview", async () => {
    const createObjectURL = vi.fn(() => "blob:pack");
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const base = createMockServices({ latencyMs: 0 });
    const exportCoursePack = vi.fn(base.exportCoursePack);
    const { user } = setup("/courses/demo-course", { exportCoursePack });
    await user.click(await screen.findByRole("button", { name: `Menu of ${COURSE}` }));
    await user.click(screen.getByRole("menuitem", { name: "Export course pack" }));
    const dialog = await screen.findByRole("dialog", { name: "Export course pack" });
    await user.click(within(dialog).getByRole("radio", { name: /Full/ }));
    expect(within(dialog).getByText(/has the book.s text in it/)).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Download" }));
    expect(exportCoursePack).toHaveBeenCalledWith("demo-course", "full");
    expect(createObjectURL).toHaveBeenCalled();
    const json = (await exportCoursePack.mock.results[0]?.value)?.json as string;

    const importCoursePack = vi.fn(base.importCoursePack);
    cleanup();
    const second = setup("/courses", { importCoursePack });
    // A course pack is a tab of Add a course; the foot of Courses has no way of its own.
    await screen.findByRole("heading", { name: `All units of ${COURSE}` });
    expect(screen.queryByRole("link", { name: /Import a course pack/ })).toBeNull();
    await second.user.click(screen.getByRole("link", { name: "Add a course" }));
    await second.user.click(await screen.findByRole("tab", { name: "Course pack" }));
    expect(second.history.location.href).toBe("/courses/import?tab=pack");
    let tab = await screen.findByRole("tabpanel", { name: "Course pack" });
    await second.user.upload(
      within(tab).getByLabelText("Course pack file"),
      new File([json], "pack.vuurtoren-course.json", { type: "application/json" }),
    );
    expect(await within(tab).findByTestId("pack-counts")).toHaveTextContent(
      /^4 units, \d+ words, \d+ exercises/,
    );
    await second.user.click(within(tab).getByRole("button", { name: "Import" }));
    await waitFor(() => expect(importCoursePack).toHaveBeenCalled());
    await second.user.click(await within(tab).findByRole("button", { name: "Open the course" }));
    await waitFor(() => expect(second.history.location.pathname).toBe("/courses/demo-course"));

    // A pack of a newer app: a clear message, no import.
    cleanup();
    setup("/courses/import?tab=pack");
    tab = await screen.findByRole("tabpanel", { name: "Course pack" });
    await second.user.upload(
      within(tab).getByLabelText("Course pack file"),
      new File([JSON.stringify({ format: "vuurtoren-course-pack", version: 9 })], "x.json"),
    );
    expect(await within(tab).findByRole("alert")).toHaveTextContent(/newer version of Vuurtoren/);
  });

  it("texts of a pack that failed: every button to press is named, for words here and in Anki", async () => {
    const base = createMockServices({ latencyMs: 0 });
    const { json } = await base.exportCoursePack("demo-course", "full");
    const profile = await base.languageProfile();
    for (const [mode, way] of [
      ["native", "choose Edit outline and press Save the outline."],
      [
        "connected",
        "choose Edit outline, press Save the outline and then press Find the exercises.",
      ],
    ] as const) {
      const { user } = setup("/courses/import?tab=pack", {
        languageProfile: async () => ({ ...profile!, mode }),
        importCoursePack: async () => ({
          courseId: "demo-course",
          units: 1,
          words: 1,
          exercises: 1,
          texts: 0,
          textsFailed: 1,
        }),
      });
      await user.upload(
        await screen.findByLabelText("Course pack file"),
        new File([json], "x.json", { type: "application/json" }),
      );
      await user.click(await screen.findByRole("button", { name: "Import" }));
      expect(await screen.findByText(/^1 text could not be analyzed/)).toHaveTextContent(way);
      cleanup();
    }
  });

  it("a course before the first sync from Anki names the page and the button", async () => {
    const base = createMockServices({ latencyMs: 0 });
    setup("/courses/demo-course", {
      course: async (id) => ({ ...(await base.course(id))!, ankiReady: false }),
    });
    expect(
      await screen.findByText(
        "Open Settings → Cards and new words and press Sync from Anki to see how much of each unit you already know.",
      ),
    ).toBeVisible();
  });

  it("an answer or new exercises that fail print no raw message", async () => {
    const raw = async () => Promise.reject(new TypeError("Cannot read properties: TypeError: x"));
    const { user } = setup("/courses/demo-course/1?tab=exercises", {
      checkBookItem: raw,
      moreLikeThis: raw,
    });
    const ex = await screen.findByRole("article", { name: "Exercise 1" });
    await user.type(within(ex).getByLabelText("Answer 1"), "woont");
    await user.click(within(ex).getByRole("button", { name: "Check answers" }));
    expect(
      await within(ex).findByText("The answer could not be checked. Try again."),
    ).toBeVisible();
    await user.click(within(ex).getByRole("button", { name: "More practice like this" }));
    expect(
      await within(ex).findByText("The new exercises could not be made. Try again."),
    ).toBeVisible();
    expect(ex).not.toHaveTextContent("TypeError");
  });

  it("makes a course of web pages, one unit for each address", async () => {
    const { user, services, history } = setup("/courses/import");
    const importCourse = vi.spyOn(services, "importCourse");
    await user.click(await screen.findByRole("tab", { name: "Web pages" }));
    const field = screen.getByLabelText("Web pages, one address per line");
    const read = screen.getByRole("button", { name: "Read the pages" });
    expect(read).toBeDisabled();
    expect(screen.getByText("Each page becomes one unit, in this order.")).toBeVisible();
    // Nothing is sent for a line that is no address.
    await user.type(field, "nos.nl");
    await user.click(read);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Paste the addresses of the web pages, one per line.",
    );
    expect(importCourse).not.toHaveBeenCalled();
    await user.clear(field);
    await user.type(field, "https://a.nl/een{enter}https://a.nl/twee");
    await user.click(read);
    expect(importCourse).toHaveBeenCalledWith(
      { kind: "url", urls: ["https://a.nl/een", "https://a.nl/twee"], title: "Web course" },
      expect.any(Function),
    );
    expect(await screen.findByRole("region", { name: "Pages of the book" })).toBeVisible();
    expect(history.location.pathname).toBe("/courses/import");
  });

  it("shows the way to add a course while there is none", async () => {
    const { user, history } = setup("/courses", { courseList: async () => [] });
    expect(
      await screen.findByText(
        "You have no course yet. Press Add a course to add your textbook or a course pack from your teacher.",
      ),
    ).toBeVisible();
    await user.click(screen.getByRole("link", { name: "Add a course" }));
    expect(history.location.pathname).toBe("/courses/import");
  });

  it.each([true, false])("has the unit's links to Talk and a story, AI %s", async (configured) => {
    const base = createMockServices({ latencyMs: 0 });
    const aiStatus = async () => ({ ...(await base.aiStatus()), configured });
    setup("/courses/demo-course/1", { aiStatus });
    expect(await screen.findByRole("link", { name: "Talk about this unit" })).toBeVisible();
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "Write a story" }) !== null).toBe(configured),
    );
  });

  it("a phone without a server says on Courses where a textbook can be added", async () => {
    Object.defineProperty(window, "__VUURTOREN_DESKTOP__", {
      value: { home: true, os: "android" },
      configurable: true,
    });
    try {
      const base = createMockServices({ latencyMs: 0 });
      setup("/courses", {
        getSettings: async () => ({ ...(await base.getSettings()), nlpUrl: "/nlp" }),
        syncStatus: async () => ({ ...(await base.syncStatus()), place: null }),
      });
      expect(
        await screen.findByText("Adding a textbook needs the desktop app or your own server."),
      ).toBeVisible();
      expect(screen.getByRole("link", { name: "Add a course" })).toHaveAttribute(
        "href",
        "/courses/import?tab=pack",
      );
    } finally {
      Reflect.deleteProperty(window, "__VUURTOREN_DESKTOP__");
    }
  });

  it("with words in Vuurtoren a unit without words asks for no deck", async () => {
    const native = createMockServices({ latencyMs: 0, native: true });
    const unit: AppServices["unit"] = async (c, n) => {
      const u = await native.unit(c, n);
      return u && { ...u, words: [] };
    };
    const { user } = setup("/courses/demo-course/1", { ...native, unit });
    await user.click(await screen.findByRole("tab", { name: "Words" }));
    expect(await screen.findByText("This unit has no word list yet.")).toBeVisible();
  });

  it("a question of more practice takes no tap that came with it", async () => {
    const answerExercise = vi.fn(async () => ({ correct: true }));
    const moreLikeThis = async () => [
      {
        id: "g1",
        kind: "meaning-choice" as const,
        noteId: 1,
        lemma: "stad",
        prompt: { text: "stad" },
        choices: ["city", "house"],
        answer: "city",
        skill: "recognize" as const,
      },
    ];
    const { user } = setup("/courses/demo-course/1?tab=exercises", {
      moreLikeThis: moreLikeThis as unknown as AppServices["moreLikeThis"],
      answerExercise: answerExercise as unknown as AppServices["answerExercise"],
    });
    const ex = await screen.findByRole("article", { name: "Exercise 1" });
    await user.click(within(ex).getByRole("button", { name: "More practice like this" }));
    const lesson = await screen.findByRole("region", { name: "Exercise 1" });
    const city = within(lesson).getByRole("button", { name: /city/ });
    await user.click(city);
    expect(answerExercise).not.toHaveBeenCalled();
    await act(() => new Promise((r) => setTimeout(r, 600)));
    await user.click(city);
    expect(answerExercise).toHaveBeenCalledTimes(1);
  });
});
