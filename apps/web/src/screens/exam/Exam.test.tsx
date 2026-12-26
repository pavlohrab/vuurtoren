import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { EXAM_PARTS, examBank, examSets } from "@app/content";
import { shortDay } from "../../format.js";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import { currentDevice } from "../../platform/index.js";
import { layout } from "../../shell/testLayout.js";
import { systemBack } from "../../shell/backStack.js";
import type { AppServices } from "../../services/types.js";
import { firstQuestion, nextExam } from "./examSets.js";

function setup(path: string, patch: Partial<AppServices> = {}) {
  const base = createMockServices({ latencyMs: 0 });
  const record = vi.fn(base.recordExamAttempt);
  const services: AppServices = { ...base, recordExamAttempt: record, ...patch };
  render(<App services={services} history={createMemoryHistory({ initialEntries: [path] })} />);
  return { user: userEvent.setup(), record, services };
}

vi.mock("../../platform/index.js", async (load) => {
  const real = await load<typeof import("../../platform/index.js")>();
  return { ...real, currentDevice: vi.fn(real.currentDevice) };
});

const bank = examBank();

// A mock exam that a test leaves open would go on in the next one.
beforeEach(() => localStorage.clear());

describe("the part used last", () => {
  const kept = () => JSON.parse(localStorage.getItem("vuurtoren.lastPart") ?? "null") as unknown;

  it("is the exam page, then the part that was opened", async () => {
    localStorage.removeItem("vuurtoren.lastPart");
    const { user } = setup("/exam");
    await waitFor(() => expect(kept()).toMatchObject({ kind: "exam", part: null }));
    await user.click(await screen.findByRole("link", { name: /Lezen/ }));
    await waitFor(() => expect(kept()).toMatchObject({ kind: "exam", part: "Lezen" }));
  });
});

describe("Exam overview", () => {
  it.each(["phone", "computer"] as const)(
    "stands on a sheet only on a computer: %s",
    async (kind) => {
      layout(kind);
      setup("/exam");
      const title = await screen.findByRole("heading", { level: 1, name: "Exam" });
      expect(title.closest(".k-psheet") !== null).toBe(kind === "computer");
      expect(title).toHaveFocus();
      vi.unstubAllGlobals();
    },
  );

  it("lists the five parts with official durations, the check date and official links", async () => {
    setup("/exam");
    const parts = (
      await screen.findAllByRole("link", { name: /Lezen|Luisteren|Schrijven|Spreken|Kennis/ })
    ).filter((l) => l.getAttribute("href")?.startsWith("/exam/"));
    expect(parts.map((l) => l.getAttribute("href"))).toEqual([
      "/exam/lezen",
      "/exam/luisteren",
      "/exam/schrijven",
      "/exam/spreken",
      "/exam/knm",
    ]);
    expect(parts[0]).toHaveTextContent("65 minutes, about 25 questions");
    expect(parts[4]).toHaveTextContent("Kennis van de Nederlandse Maatschappij");
    expect(parts[4]).toHaveTextContent("45 minutes, about 40 questions");
    await waitFor(() => {
      for (const part of parts) expect(part).toHaveTextContent("Not started");
    });
    const about = screen.getByText("About the exam").closest("details")!;
    expect(about.open).toBe(false);
    expect(screen.getByText(/Last checked 18 November 2026/)).toBeInTheDocument();
    const official = screen.getByRole("link", { name: /Official practice exams/ });
    expect(official).toHaveAttribute("href", "https://www.inburgeren.nl/examen-doen/oefenen.jsp");
    expect(official).toHaveAttribute("target", "_blank");
  });
});

describe("Results and unknown addresses", () => {
  it("shows the last 12 results, the newest first", async () => {
    const services = createMockServices({ latencyMs: 0 });
    for (let n = 1; n <= 13; n++) {
      await services.recordExamAttempt({
        part: "lezen",
        mode: "exam",
        setId: "set:1",
        correct: n,
        total: 25,
        passMark: 18,
        durationMs: 1000,
      });
    }
    render(
      <App
        services={services}
        history={createMemoryHistory({ initialEntries: ["/exam/lezen"] })}
      />,
    );
    const results = await screen.findByRole("region", { name: "Your results" });
    const items = within(results).getAllByRole("listitem");
    expect(items).toHaveLength(12);
    expect(items[0]).toHaveTextContent("13");
    expect(items[11]).toHaveTextContent("2");
    expect(within(items[0]!).getByText(shortDay(Date.now()))).toBeVisible();
  });

  it("says that a part or a set is not there", async () => {
    setup("/exam/zingen");
    expect(await screen.findByText("No such exam part")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Exam" })).toHaveAttribute("href", "/exam");
    cleanup();
    setup("/exam/lezen?mode=exam&set=9");
    expect(await screen.findByText("This practice set does not exist")).toBeInTheDocument();
  });
});

async function done(services: AppServices, setId: string, mode: "practice" | "exam", correct = 19) {
  await services.recordExamAttempt({
    part: "lezen",
    mode,
    setId,
    correct,
    total: 25,
    passMark: 18,
    durationMs: 1000,
  });
}

describe("a part", () => {
  const filled = () =>
    [...document.querySelectorAll(".exam .k-btn--primary")].map((e) => e.textContent);

  it("the filled button is the first set not done, and the first set when all are done", async () => {
    // On a computer the mock exams come then (below).
    layout("phone");
    onTestFinished(() => void vi.unstubAllGlobals());
    for (const [sets, next] of [
      [[], 1],
      [["set:1"], 2],
      [["set:1", "set:2", "set:3"], 1],
    ] as const) {
      cleanup();
      const services = createMockServices({ latencyMs: 0 });
      for (const id of sets) await done(services, id, "practice");
      const history = createMemoryHistory({ initialEntries: ["/exam/lezen"] });
      render(<App services={services} history={history} />);
      await screen.findByRole("link", { name: `Practice set ${next}` });
      expect(filled()).toEqual([`Practice set ${next}`]);
    }
  });

  it.each(["phone", "computer"] as const)(
    "a mock exam left halfway says Started, %s",
    async (kind) => {
      layout(kind);
      onTestFinished(() => void vi.unstubAllGlobals());
      const services = createMockServices({ latencyMs: 0 });
      const open = (path: string) =>
        render(
          <App services={services} history={createMemoryHistory({ initialEntries: [path] })} />,
        );
      open("/exam/knm?mode=exam&set=%221%22");
      await userEvent.click((await screen.findAllByRole("radio"))[0]!);
      cleanup();
      open("/exam/knm");
      expect(await screen.findByText("Started")).toBeVisible();
      expect(screen.getAllByText("Not started")).toHaveLength(examSets("knm").length - 1);
    },
  );

  it("says on each set and on the list how it went", async () => {
    const services = createMockServices({ latencyMs: 0 });
    await done(services, "set:1", "practice");
    await done(services, "set:1", "exam");
    const history = createMemoryHistory({ initialEntries: ["/exam/lezen"] });
    render(<App services={services} history={history} />);
    expect(await screen.findByText("Practiced, mock exam 76%")).toBeInTheDocument();
    expect(screen.getAllByText("Not started")).toHaveLength(examSets("lezen").length - 1);
    expect(
      screen.getByText("19 of 25 (76%)", { selector: "li:first-child *" }),
    ).toBeInTheDocument();
    act(() => history.push("/exam"));
    expect(await screen.findByRole("link", { name: /Lezen/ })).toHaveTextContent("Best mock 76%");
  });

  it("Without the timer starts a session without a limit", async () => {
    const { user } = setup("/exam/lezen");
    const sw = await screen.findByRole("switch", { name: "Without the timer" });
    expect(sw).not.toBeChecked();
    await user.click(sw);
    await user.click(screen.getAllByRole("link", { name: /^Mock exam/ })[0]!);
    expect(await screen.findByRole("timer")).toHaveTextContent("Time spent: 0:00");
  });

  it("the switch is off again after a visit to another page", async () => {
    const history = createMemoryHistory({ initialEntries: ["/exam/lezen"] });
    render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("switch", { name: "Without the timer" }));
    act(() => history.push("/exam"));
    await screen.findByText("About the exam");
    act(() => history.push("/exam/lezen"));
    expect(await screen.findByRole("switch", { name: "Without the timer" })).not.toBeChecked();
  });

  it("no switch for Schrijven and Spreken", async () => {
    for (const part of ["schrijven", "spreken"]) {
      cleanup();
      setup(`/exam/${part}`);
      await screen.findByRole("heading", { name: "Sets" });
      expect(screen.queryByRole("switch")).toBeNull();
    }
  });

  it("offline the new text waits", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      const generate = vi.fn();
      const { user } = setup("/exam/lezen", { generateExamItem: generate });
      const button = await screen.findByRole("button", { name: "Generate a new practice text" });
      expect(screen.getByRole("status")).toHaveTextContent(
        /^A new practice text needs a connection to your AI provider\. Your sets and results are saved on this (phone|computer)\.$/,
      );
      await user.click(button);
      expect(generate).not.toHaveBeenCalled();
    } finally {
      online.mockRestore();
    }
  });

  it("offline an AI on this computer writes a new text", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      const base = createMockServices({ latencyMs: 0 });
      const generate = vi.fn(base.generateExamItem);
      const { user } = setup("/exam/lezen", {
        generateExamItem: generate,
        aiStatus: async () => ({ ...(await base.aiStatus()), configured: true, local: true }),
      });
      const button = await screen.findByRole("button", { name: "Generate a new practice text" });
      expect(screen.queryByText(/needs a connection/)).toBeNull();
      await user.click(button);
      expect(generate).toHaveBeenCalledWith("lezen");
    } finally {
      online.mockRestore();
    }
  });

  it("says once that the results could not be read, and tries again", async () => {
    const base = createMockServices({ latencyMs: 0 });
    let fail = true;
    const { user } = setup("/exam/lezen", {
      examAttempts: () => (fail ? Promise.reject(new Error("disk full")) : base.examAttempts()),
    });
    const again = await screen.findByRole("button", { name: "Try again" }, { timeout: 5000 });
    expect(screen.getAllByText(/disk full/)).toHaveLength(1);
    fail = false;
    await user.click(again);
    await waitFor(() => expect(screen.queryByText(/disk full/)).toBeNull());
  });
});

describe("Multiple-choice sessions", () => {
  it("KNM practice: instant feedback with an explanation, then a recorded result", async () => {
    const { user, record } = setup("/exam/knm?mode=practice&theme=wonen");
    const theme = bank.knm.find((t) => t.id === "wonen")!;
    const q = theme.questions[0]!;
    await user.click(
      await screen.findByRole("radio", { name: new RegExp(escape(q.options[q.answer]!)) }),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Right.");
    expect(screen.getByRole("status")).toHaveTextContent(q.explain);
    await user.click(screen.getByRole("button", { name: "See results" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: /Likely pass|Not there yet/ }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(record).toHaveBeenCalledWith(
        expect.objectContaining({
          part: "knm",
          mode: "practice",
          setId: "theme:wonen",
          correct: 1,
          total: theme.questions.length,
        }),
      ),
    );
  });

  it("Lezen mock exam: timed, no feedback before handing in, words to learn after", async () => {
    const { user, record } = setup("/exam/lezen?mode=exam&set=1");
    expect(await screen.findByRole("timer")).toHaveTextContent(/1:0[45]:/);
    const text = bank.lezen.find((t) => t.set === 1)!;
    const q = text.questions[0]!;
    const wrong = q.options.find((_, i) => i !== q.answer)!;
    await user.click(screen.getByRole("radio", { name: new RegExp(escape(wrong)) }));
    expect(screen.queryByText("Not quite.")).toBeNull();
    await user.click(screen.getByRole("button", { name: /Hand in \(1 of 25\)/ }));
    const ask = await screen.findByRole("alertdialog", { name: "Hand in your answers?" });
    expect(ask).toHaveTextContent("24 questions have no answer yet.");
    await user.click(within(ask).getByRole("button", { name: "Hand in" }));
    expect(await screen.findByText("Not there yet")).toBeInTheDocument();
    expect(screen.getByText("18 of 25")).toBeInTheDocument();
    const practise = screen.getByRole("link", { name: /Practice these/ });
    expect(practise.getAttribute("href")).toContain("words=");
    expect(practise.getAttribute("href")).toContain("aanvragen");
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        part: "lezen",
        mode: "exam",
        setId: "set:1",
        correct: 0,
        total: 25,
        passMark: 18,
      }),
    );
  });

  it.each([
    ["lezen", "We estimate that you pass at about 18 of 25."],
    ["schrijven", "We estimate that you pass at about 65% of the points."],
    [
      "spreken",
      "The pass mark is not published. We estimate that it is about two thirds of the points.",
    ],
  ])("%s says that the pass mark is our estimate", async (part, line) => {
    setup(`/exam/${part}`);
    expect(await screen.findByText(line, { exact: false })).toBeInTheDocument();
  });

  it("flags Luisteren on the overview and its page without a Dutch voice", async () => {
    setup("/exam");
    // The overview: one line on the Listening card; the setup help is on its page.
    expect(
      await screen.findByText(
        "This browser has no Dutch voice. Try Chrome or Edge, or the Vuurtoren desktop app.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("note")).toBeNull();
    cleanup();
    setup("/exam/luisteren");
    expect(await screen.findByRole("note")).toHaveTextContent(/Listening needs a Dutch voice/);
  });

  it("names the browser only in the browser: desktop and Android say what is needed", async () => {
    for (const kind of ["desktop", "android"] as const) {
      cleanup();
      vi.mocked(currentDevice).mockReturnValue({ ...currentDevice(), kind });
      setup("/exam");
      expect(await screen.findByText("Needs a Dutch voice")).toBeInTheDocument();
      expect(screen.queryByText(/Try Chrome or Edge/)).toBeNull();
    }
    vi.mocked(currentDevice).mockReset();
  });

  it("Luisteren: falls back to the transcript without a Dutch voice", async () => {
    setup("/exam/luisteren?mode=practice&set=1");
    expect(await screen.findByText(/no Dutch voice/)).toBeInTheDocument();
    expect(screen.getByText(bank.luisteren[0]!.lines[0]!.text)).toBeInTheDocument();
  });

  it("Luisteren calls the new thing a fragment, in its heading and on its button", async () => {
    setup("/exam/luisteren");
    expect(
      await screen.findByRole("button", { name: "Generate a new practice fragment" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "A new practice fragment" })).toBeInTheDocument();
  });

  it("generates a new practice text when a provider is set", async () => {
    const { user } = setup("/exam/lezen");
    await user.click(await screen.findByRole("button", { name: /Generate a new practice text/ }));
    expect(await screen.findByText("AI practice text")).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Nieuwe openingstijden" })).toBeInTheDocument();
    // Practice does not ask, and Close goes back to the part.
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(await screen.findByRole("heading", { name: "Sets" })).toBeInTheDocument();
  });
});

describe("Writing and speaking", () => {
  it("Schrijven: write, check with the checklist and model answer, AI feedback, save", async () => {
    const task = bank.schrijven.tasks.find((t) => t.kind === "email")!;
    const { user, record } = setup(`/exam/schrijven?mode=practice&theme=${task.id}`);
    await user.type(
      await screen.findByLabelText("Your text"),
      "Beste meneer, ik komen morgen niet.",
    );
    await user.click(screen.getAllByRole("button", { name: "Check my answer" })[0]!);
    expect(screen.getByText("Model answer")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Check your answer" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^Modal verbs/ })).toHaveAttribute(
      "href",
      "/grammar/modal-verbs",
    );
    await user.click(screen.getByRole("button", { name: /Get AI feedback/ }));
    expect(await screen.findByLabelText("AI feedback")).toHaveTextContent("ik kom");
    await user.click(screen.getByRole("button", { name: /Save my score/ }));
    await waitFor(() =>
      expect(record).toHaveBeenCalledWith(
        expect.objectContaining({ part: "schrijven", setId: `task:${task.id}` }),
      ),
    );
  });

  it("Schrijven: an answer survives Back as a draft; a timed attempt asks before leaving", async () => {
    const task = bank.schrijven.tasks.find((t) => t.kind === "email")!;
    const practice = `/exam/schrijven?mode=practice&theme=${task.id}`;
    const history = createMemoryHistory({ initialEntries: ["/exam", practice] });
    const base = createMockServices({ latencyMs: 0 });
    render(<App services={base} history={history} />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Your text"), "Beste meneer");
    // Practice: Back leaves at once, and coming back finds the text.
    await user.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(history.location.search).toBe(""));
    act(() => history.push(practice));
    expect(await screen.findByLabelText("Your text")).toHaveValue("Beste meneer");
    cleanup();
    localStorage.clear();

    // A timed attempt: Back on screen, Back on the phone and another tab all ask first.
    const exam = createMemoryHistory({
      initialEntries: ["/exam", "/exam/schrijven?mode=exam&set=1"],
    });
    render(<App services={base} history={exam} />);
    const [first] = await screen.findAllByRole("textbox");
    await user.type(first!, "Ik kom morgen");
    await user.click(screen.getByRole("button", { name: "Close" }));
    const ask = await screen.findByRole("alertdialog", { name: "Leave the mock exam?" });
    await user.click(within(ask).getByRole("button", { name: "Keep writing" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(exam.location.search).toContain("mode=exam");
    // Android Back.
    act(() => void systemBack("/exam/writing", { toTab: () => {}, exit: () => {} }));
    expect(await screen.findByRole("alertdialog", { name: "Leave the mock exam?" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Keep writing" }));
    // No menus beside a session: another page is reached as a link or an address does.
    act(() => exam.push("/grammar"));
    await user.click(
      within(await screen.findByRole("alertdialog", { name: "Leave the mock exam?" })).getByRole(
        "button",
        { name: "Leave" },
      ),
    );
    await waitFor(() => expect(exam.location.pathname).toBe("/grammar"));
  });

  it("Schrijven: says saved only after the write succeeds, offers Try again, then locks the checklist", async () => {
    const task = bank.schrijven.tasks.find((t) => t.kind === "email")!;
    const base = createMockServices({ latencyMs: 0 });
    let fail = true;
    const recordExamAttempt = vi.fn((input: Parameters<AppServices["recordExamAttempt"]>[0]) =>
      fail ? Promise.reject(new Error("disk full")) : base.recordExamAttempt(input),
    );
    const { user } = setup(`/exam/schrijven?mode=practice&theme=${task.id}`, {
      recordExamAttempt,
    });
    await user.type(await screen.findByLabelText("Your text"), "Beste meneer.");
    await user.click(screen.getAllByRole("button", { name: "Check my answer" })[0]!);
    await user.click(screen.getByRole("button", { name: /Save my score/ }));
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByText("Result saved")).toBeNull();
    const checklist = screen.getByRole("group", { name: "Check your answer" });
    expect(within(checklist).getAllByRole("checkbox")[0]).not.toHaveAttribute("aria-disabled");
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Result saved")).toBeInTheDocument();
    expect(recordExamAttempt).toHaveBeenCalledTimes(2);
    for (const box of within(checklist).getAllByRole("checkbox"))
      expect(box).toHaveAttribute("aria-disabled", "true");
  });

  // On a phone the check starts with the score, and on a computer with what to do.
  it.each([
    ["phone", /Not there yet/],
    ["computer", "Check your answers"],
  ] as const)(
    "Spreken: answer against the clock, then the model answer (%s)",
    async (kind, top) => {
      layout(kind);
      const { user } = setup("/exam/spreken?mode=practice&set=1");
      const p = bank.spreken.prompts[0]!;
      expect(await screen.findByRole("heading", { name: p.question })).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: /Start answering/ }));
      expect(screen.getByRole("timer")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: /I'm done/ }));
      expect(await screen.findByText(p.model)).toBeInTheDocument();
      expect(screen.getByText("No recording for this answer.")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Next" }));
      for (let i = 2; i < bank.spreken.prompts.filter((x) => x.set === 1).length; i++)
        await user.click(screen.getByRole("button", { name: "Next" }));
      await user.click(screen.getByRole("button", { name: "See results" }));
      expect(screen.getByRole("heading", { name: top })).toHaveFocus();
      expect(screen.getByRole("heading", { name: /Not there yet/ })).toBeVisible();
      vi.unstubAllGlobals();
    },
  );

  it("Spreken: a refused microphone says where to allow it and the answer goes on", async () => {
    const getUserMedia = vi.fn(() =>
      Promise.reject(new DOMException("Permission denied", "NotAllowedError")),
    );
    vi.stubGlobal("MediaRecorder", class {});
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });
    try {
      const { user } = setup("/exam/spreken?mode=practice&set=1");
      expect(await screen.findByLabelText("Record my answers")).toBeChecked();
      await user.click(screen.getByRole("button", { name: /Start answering/ }));
      expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
      expect(await screen.findByRole("status")).toHaveTextContent(
        /may not use the microphone.*Permissions → Microphone/,
      );
      expect(screen.getByRole("timer")).toBeInTheDocument();
      expect(screen.getByText("Speak now")).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
      Reflect.deleteProperty(navigator, "mediaDevices");
    }
  });
});

function escape(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

describe("on a computer", () => {
  beforeEach(() => layout("computer"));
  afterEach(() => vi.unstubAllGlobals());

  const at = async (path: string, services: AppServices) => {
    render(<App services={services} history={createMemoryHistory({ initialEntries: [path] })} />);
    return userEvent.setup();
  };
  const sheet = () => document.querySelector<HTMLElement>(".k-psheet")!;

  it("the sheet offers the next set with its first question, to practice or as a mock exam", async () => {
    const services = createMockServices({ latencyMs: 0 });
    await done(services, "set:1", "practice");
    await at("/exam", services);
    expect(
      await screen.findByRole("heading", { level: 2, name: "Lezen, set 2" }),
    ).toBeInTheDocument();
    expect(sheet()).toHaveTextContent("Not started");
    expect(sheet()).toHaveTextContent("Wanneer kun je bellen voor een afspraak?");
    expect(sheet().querySelector("mark")).toHaveTextContent(/^afspraak$/);
    expect(within(sheet()).getByRole("link", { name: "Practice" })).toHaveAttribute(
      "href",
      "/exam/lezen?mode=practice&set=%222%22",
    );
    expect(within(sheet()).getByRole("link", { name: "Mock exam" })).toHaveAttribute(
      "href",
      "/exam/lezen?mode=exam&set=%222%22",
    );
  });

  it("the sheet goes on with a mock exam that was left", async () => {
    const services = createMockServices({ latencyMs: 0 });
    const user = await at("/exam/knm?mode=exam&set=%221%22", services);
    await user.click((await screen.findAllByRole("radio"))[0]!);
    cleanup();
    await at("/exam", services);
    const go = await screen.findByRole("link", { name: "Continue the mock exam" });
    expect(go).toHaveAttribute("href", "/exam/knm?mode=exam&set=%221%22");
    expect(go).toHaveClass("k-btn--primary");
    expect(sheet()).toHaveTextContent("Started");
  });

  it("once every set was practiced, the mock exam that was not taken comes next", async () => {
    const services = createMockServices({ latencyMs: 0 });
    for (const n of examSets("lezen")) await done(services, `set:${n}`, "practice");
    await done(services, "set:1", "exam");
    await at("/exam/lezen", services);
    const go = await screen.findByRole("link", { name: "Take the mock exam of set 2" });
    expect(go).toHaveAttribute("href", "/exam/lezen?mode=exam&set=%222%22");
    expect(sheet()).toContainElement(go);
    expect(within(sheet()).getAllByRole("link", { name: /set/ })).toHaveLength(1);
    cleanup();
    for (const part of EXAM_PARTS)
      for (const n of examSets(part))
        await services.recordExamAttempt({
          ...{ part, mode: "practice", setId: `set:${n}` },
          ...{ correct: 1, total: 25, passMark: 18, durationMs: 1000 },
        });
    await done(services, "set:1", "practice");
    await at("/exam", services);
    await screen.findByRole("heading", { level: 2, name: "Lezen, set 2" });
    expect(within(sheet()).getByRole("link", { name: "Mock exam" })).toHaveClass("k-btn--primary");
    expect(within(sheet()).getByRole("link", { name: "Practice" })).toHaveClass("k-btn--secondary");
  });

  it("results that can't be read are said on the sheet, which still offers a set", async () => {
    await at("/exam", {
      ...createMockServices({ latencyMs: 0 }),
      examAttempts: () => Promise.reject(new Error("disk full")),
    });
    await screen.findByRole("button", { name: "Try again" }, { timeout: 5000 });
    expect(sheet()).toHaveTextContent("disk full");
    expect(within(sheet()).getByRole("link", { name: "Practice" })).toBeInTheDocument();
    expect(screen.queryByText("Not started")).toBeNull();
  });

  it("a part has its button on the sheet, and says where the results come", async () => {
    await at("/exam/spreken", createMockServices({ latencyMs: 0 }));
    const go = await screen.findByRole("link", { name: "Practice set 1" });
    expect(sheet()).toContainElement(go);
    expect(sheet()).toHaveTextContent("The pass mark is not published.");
    expect(
      await screen.findByText("Your results show here after your first set."),
    ).toBeInTheDocument();
  });

  it("offline the note stands with the button that waits", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      await at("/exam/lezen", createMockServices({ latencyMs: 0 }));
      const part = await screen.findByRole("region", { name: "A new practice text" });
      expect(within(part).getByRole("status")).toHaveTextContent(/needs a connection/);
      expect(sheet()).not.toHaveTextContent(/needs a connection/);
    } finally {
      online.mockRestore();
    }
  });

  it("without a Dutch voice Luisteren is not offered next, and its page says why", async () => {
    const services = createMockServices({ latencyMs: 0 });
    await services.recordExamAttempt({
      part: "luisteren",
      mode: "practice",
      setId: "set:1",
      correct: 1,
      total: 24,
      passMark: 18,
      durationMs: 1000,
    });
    await at("/exam", services);
    expect(await screen.findByRole("heading", { level: 2, name: "Lezen, set 1" })).toBeVisible();
    cleanup();
    await at("/exam/luisteren", services);
    expect(await screen.findByRole("note")).toHaveTextContent(/Listening needs a Dutch voice/);
    expect(sheet()).toContainElement(screen.getByRole("note"));
    expect(sheet()).toHaveTextContent("You can play each fragment twice.");
  });
});

describe("the next exam", () => {
  const did = (part: string, setId: string) => ({ part, setId, mode: "practice" }) as never;

  it("is of the part done last, and of the first part with a set left when that one is done", () => {
    expect(nextExam([])).toEqual({ part: "lezen", set: 1, started: false });
    expect(nextExam([did("lezen", "set:1"), did("knm", "theme:wonen")])).toMatchObject({
      part: "knm",
      set: 1,
    });
    const spreken = examSets("spreken").map((n) => did("spreken", `set:${n}`));
    expect(nextExam(spreken)).toMatchObject({ part: "lezen", set: 1 });
  });

  it("starts again with the part done last when every set is done", () => {
    const all = EXAM_PARTS.flatMap((p) => examSets(p).map((n) => did(p, `set:${n}`)));
    expect(nextExam(all)).toMatchObject({ part: "knm", set: 1 });
  });

  it("is a set without a mock exam once every set was practiced", () => {
    const all = EXAM_PARTS.flatMap((p) => examSets(p).map((n) => did(p, `set:${n}`)));
    const mock = (p: string, n: number) =>
      ({ part: p, setId: `set:${n}`, mode: "exam", correct: 1, total: 2 }) as never;
    expect(nextExam([...all, mock("knm", 1)])).toMatchObject({ part: "knm", set: 2 });
    const knm = examSets("knm").map((n) => mock("knm", n));
    expect(nextExam([...all, ...knm])).toMatchObject({ part: "lezen", set: 1 });
  });

  it("every set has a first question", () => {
    for (const p of EXAM_PARTS)
      for (const n of examSets(p)) expect(firstQuestion(p, n).text, `${p} ${n}`).not.toBe("");
  });
});
