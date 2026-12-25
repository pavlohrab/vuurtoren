import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Exercise } from "@app/core";
import { ExerciseCard } from "./ExerciseCard.js";
import { MicError } from "./microphone.js";
import { SayIt } from "./SayIt.js";

const NOT_ALLOWED =
  "Vuurtoren is not allowed to use the microphone. Press the icon to the left of the web address, then allow Microphone. You can skip this one.";

/** A browser whose microphone refuses with `err`. */
function mic(err: unknown) {
  const getUserMedia = vi.fn(async () => Promise.reject(err));
  const devices = Object.assign(new EventTarget(), { getUserMedia });
  Object.defineProperty(navigator, "mediaDevices", { value: devices, configurable: true });
  return { getUserMedia, devices };
}
/** The browser's own record of the microphone permission. */
function permission(state: PermissionState) {
  const status = Object.assign(new EventTarget(), { state });
  Object.defineProperty(navigator, "permissions", {
    value: { query: vi.fn(async () => status) },
    configurable: true,
  });
  return status;
}
const button = () => screen.getByRole("button", { name: "Hold to speak" });
const isOff = () => button().getAttribute("aria-disabled") === "true";
const say = (over: Partial<Parameters<typeof SayIt>[0]> = {}) => (
  <SayIt onHear={vi.fn()} live={undefined} onHeard={vi.fn()} micPlace="browser" {...over} />
);

/** jsdom has no MediaRecorder: without this every recording fails before it starts. */
class Recorder {
  static last: Recorder;
  state: "inactive" | "recording" = "inactive";
  mimeType = "audio/webm";
  onstop: (() => void) | null = null;
  ondataavailable: ((ev: { data: Blob }) => void) | null = null;
  constructor() {
    Recorder.last = this;
  }
  start() {
    this.state = "recording";
  }
  stop() {
    if (this.state === "inactive") return;
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["a"]) });
    this.onstop?.();
  }
}
/** A browser that is still asking about the microphone until `allow` is called. */
function asking() {
  const track = { stop: vi.fn() };
  let allow!: () => void;
  const getUserMedia = vi.fn(
    () => new Promise((ok) => (allow = () => ok({ getTracks: () => [track] }))),
  );
  vi.stubGlobal("MediaRecorder", Recorder);
  Object.defineProperty(navigator, "mediaDevices", {
    value: Object.assign(new EventTarget(), { getUserMedia }),
    configurable: true,
  });
  return { track, getUserMedia, allow: () => act(async () => allow()) };
}

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "mediaDevices");
  Reflect.deleteProperty(navigator, "permissions");
});

describe("SayIt when speaking cannot work", () => {
  it("a refused microphone turns the button off and says how to allow it", async () => {
    const { getUserMedia } = mic(new DOMException("", "NotAllowedError"));
    const onBlocked = vi.fn();
    render(say({ onBlocked }));
    expect(isOff()).toBe(false);
    await userEvent.click(button());
    expect(screen.getByRole("status")).toHaveTextContent(NOT_ALLOWED);
    expect(isOff()).toBe(true);
    expect(onBlocked.mock.calls).toEqual([["denied"]]);
    // Neither a press nor M asks again.
    await userEvent.click(button());
    fireEvent.keyDown(window, { key: "m" });
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(onBlocked).toHaveBeenCalledOnce();
  });

  it("says that there is no microphone", async () => {
    mic(new DOMException("", "NotFoundError"));
    render(say());
    await userEvent.click(button());
    expect(screen.getByRole("status")).toHaveTextContent(
      "No microphone was found on this device. You can skip this one.",
    );
    expect(isOff()).toBe(true);
  });

  it("the phone's own refusal turns the button off, with the phone's line", async () => {
    const live = {
      start: vi.fn(async () => Promise.reject(new MicError("denied"))),
      stop: vi.fn(),
    };
    const onBlocked = vi.fn();
    render(say({ live, micPlace: "phone", onBlocked }));
    await userEvent.click(button());
    expect(screen.getByRole("status")).toHaveTextContent("Permissions → Microphone");
    expect(isOff()).toBe(true);
    expect(onBlocked.mock.calls).toEqual([["denied"]]);
  });

  it("without a server or a recognizer the button is off from the start", () => {
    const onBlocked = vi.fn();
    render(say({ onHear: undefined, onBlocked }));
    expect(
      screen.getByText("Speaking needs the server that prepares texts. You can skip this one."),
    ).toBeVisible();
    expect(isOff()).toBe(true);
    expect(onBlocked.mock.calls).toEqual([["server"]]);
  });

  it("the button has a description only while it is off", async () => {
    const start = vi.fn().mockRejectedValueOnce(new MicError("denied"));
    render(say({ live: { start, stop: vi.fn() } }));
    expect(button()).not.toHaveAttribute("aria-describedby");
    await userEvent.click(button());
    expect(button()).toHaveAccessibleDescription(NOT_ALLOWED);
    fireEvent.blur(window);
    fireEvent.focus(window);
    expect(button()).not.toHaveAttribute("aria-describedby");
  });

  it("a screen reader hears the reason once", async () => {
    mic(new DOMException("", "NotAllowedError"));
    const { container } = render(say());
    const region = screen.getByRole("status");
    const said: string[] = [];
    const watch = new MutationObserver(() => said.push(region.textContent ?? ""));
    watch.observe(region, { childList: true, characterData: true, subtree: true });
    await userEvent.click(button());
    await userEvent.click(button());
    // A press on the off button isn't silent: the reason is its description.
    expect(button()).toHaveAccessibleDescription(NOT_ALLOWED);
    fireEvent.blur(window);
    fireEvent.focus(window);
    await act(async () => {});
    watch.disconnect();
    // Then it is taken away, which says nothing.
    expect(said).toEqual([NOT_ALLOWED, ""]);
    expect(container.querySelectorAll('[role="status"],[role="alert"],[aria-live]')).toHaveLength(
      1,
    );
  });
});

describe("SayIt after an error that another try can solve", () => {
  it("a microphone in use keeps the button on", async () => {
    const { getUserMedia } = mic(new DOMException("", "NotReadableError"));
    const onBlocked = vi.fn();
    render(say({ onBlocked }));
    await userEvent.click(button());
    expect(screen.getByRole("status")).toHaveTextContent("The microphone didn't start.");
    expect(isOff()).toBe(false);
    await userEvent.click(button());
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(onBlocked).not.toHaveBeenCalled();
  });

  it("the phone's recognizer keeps its line and the button on", async () => {
    const start = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("Speech recognition is busy. Try again."))
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("hallo");
    const onHeard = vi.fn();
    render(say({ live: { start, stop: vi.fn() }, micPlace: "phone", onHeard }));
    await userEvent.click(button());
    expect(screen.getByRole("status")).toHaveTextContent("Speech recognition is busy. Try again.");
    expect(isOff()).toBe(false);
    await userEvent.click(button());
    expect(screen.getByRole("status")).toHaveTextContent("Nothing heard. Try again.");
    expect(isOff()).toBe(false);
    await userEvent.click(button());
    expect(onHeard).toHaveBeenCalledWith("hallo");
  });
});

describe("SayIt after the microphone was allowed", () => {
  const refusedThenHeard = () => ({
    start: vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new MicError("denied"))
      .mockResolvedValueOnce("hallo"),
    stop: vi.fn(),
  });

  it("coming back from the settings turns the button on and takes the line away", async () => {
    const live = refusedThenHeard();
    const onHeard = vi.fn();
    render(say({ live, micPlace: "phone", onHeard }));
    await userEvent.click(button());
    expect(isOff()).toBe(true);
    fireEvent.blur(window);
    expect(isOff()).toBe(true);
    fireEvent.focus(window);
    expect(isOff()).toBe(false);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    await userEvent.click(button());
    expect(onHeard).toHaveBeenCalledWith("hallo");
  });

  it("so does a page that was hidden and shows again", async () => {
    const shown = vi.spyOn(document, "visibilityState", "get");
    render(say({ live: refusedThenHeard(), micPlace: "phone" }));
    await userEvent.click(button());
    shown.mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    expect(isOff()).toBe(true);
    shown.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    expect(isOff()).toBe(false);
    shown.mockRestore();
  });

  it("the focus that returns from the permission question itself does not", async () => {
    render(say({ live: refusedThenHeard(), micPlace: "phone" }));
    fireEvent.blur(window); // the question opens
    await userEvent.click(button());
    fireEvent.focus(window); // it closes, after the refusal arrived
    expect(isOff()).toBe(true);
  });

  it("allowing it beside the web address turns the button on without leaving the page", async () => {
    mic(new DOMException("", "NotAllowedError"));
    const status = permission("denied");
    render(say());
    await userEvent.click(button());
    status.dispatchEvent(new Event("change"));
    expect(isOff()).toBe(true); // still refused
    status.state = "granted";
    status.dispatchEvent(new Event("change"));
    await waitFor(() => expect(isOff()).toBe(false));
  });

  it("so does connecting a microphone", async () => {
    const { devices } = mic(new DOMException("", "NotFoundError"));
    render(say());
    await userEvent.click(button());
    expect(isOff()).toBe(true);
    devices.dispatchEvent(new Event("devicechange"));
    await waitFor(() => expect(isOff()).toBe(false));
  });
});

describe('"Say this sentence" after a refused microphone', () => {
  const exercise = {
    id: "say-1",
    kind: "say",
    skill: "recall",
    key: "deur",
    instruction: "Say this sentence",
    prompt: { text: "De deur is open.", sentence: "De deur is open." },
    answer: "De deur is open.",
  } as Exercise;

  it("shows the browser's line by default, and can still be skipped", async () => {
    mic(new DOMException("", "NotAllowedError"));
    const onSkipSpeaking = vi.fn();
    render(
      <ExerciseCard
        exercise={exercise}
        feedback={null}
        onSubmit={vi.fn()}
        onContinue={vi.fn()}
        onHear={vi.fn()}
        onSkipSpeaking={onSkipSpeaking}
      />,
    );
    await userEvent.click(button());
    expect(screen.getByRole("status")).toHaveTextContent(NOT_ALLOWED);
    await userEvent.click(screen.getByRole("button", { name: /talk now/ }));
    fireEvent.keyDown(window, { key: "s" });
    expect(onSkipSpeaking).toHaveBeenCalledTimes(2);
  });

  it("shows the line of the place it is given", async () => {
    mic(new DOMException("", "NotAllowedError"));
    render(
      <ExerciseCard
        exercise={exercise}
        feedback={null}
        onSubmit={vi.fn()}
        onContinue={vi.fn()}
        onHear={vi.fn()}
        micPlace="linux"
      />,
    );
    await userEvent.click(button());
    expect(screen.getByRole("status")).toHaveTextContent("sound settings");
  });
});

describe("SayIt closes every microphone it opens", () => {
  const stopButton = () => screen.getByRole("button", { name: "Hold to speak", pressed: true });
  const recording = async (ui = say()) => {
    const m = asking();
    const view = render(ui);
    await userEvent.click(button());
    await m.allow();
    return { ...m, ...view };
  };

  it("one that is allowed after leaving", async () => {
    const m = asking();
    const { unmount } = render(say());
    await userEvent.click(button());
    unmount();
    await m.allow();
    expect(m.track.stop).toHaveBeenCalled();
  });

  it("asks once when pressed again while the browser asks", async () => {
    const m = asking();
    render(say());
    await userEvent.click(button());
    await userEvent.click(button());
    fireEvent.keyDown(window, { key: "m" });
    expect(m.getUserMedia).toHaveBeenCalledOnce();
  });

  it("keeps the recording under StrictMode, and closes it at Stop", async () => {
    const onHeard = vi.fn();
    const onHear = vi.fn(async () => "hallo");
    const m = await recording(<StrictMode>{say({ onHear, onHeard })}</StrictMode>);
    expect(m.track.stop).not.toHaveBeenCalled();
    await userEvent.click(stopButton());
    expect(m.track.stop).toHaveBeenCalled();
    expect(onHeard).toHaveBeenCalledWith("hallo");
  });

  it("one whose recorder fails at Stop", async () => {
    const m = await recording();
    Recorder.last.stop = () => {
      throw new DOMException("", "InvalidStateError");
    };
    await userEvent.click(stopButton());
    expect(m.track.stop).toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("Couldn't hear that. Try again.");
  });

  it("one whose recorder fails when leaving", async () => {
    const m = await recording();
    Recorder.last.stop = () => {
      throw new DOMException("", "InvalidStateError");
    };
    m.unmount();
    expect(m.track.stop).toHaveBeenCalled();
  });

  it("one whose recorder stopped by itself, and says that nothing was heard", async () => {
    const onHear = vi.fn(async () => "hallo");
    const m = await recording(say({ onHear }));
    act(() => Recorder.last.stop());
    expect(m.track.stop).toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("Nothing heard. Try again.");
    expect(button()).toHaveAttribute("aria-pressed", "false");
    expect(onHear).not.toHaveBeenCalled();
  });
});

const settled = () => act(async () => {});
const down = () => fireEvent.pointerDown(button(), { button: 0 });
const up = (at: Element | Window = window) => fireEvent.pointerUp(at, { button: 0 });
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

describe("SayIt, holding and tapping", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const open = async (over: Partial<Parameters<typeof SayIt>[0]> = {}) => {
    const m = asking();
    const onHeard = vi.fn();
    const onHear = vi.fn(async () => "hallo");
    const view = render(say({ onHear, onHeard, ...over }));
    return { ...m, ...view, onHear, onHeard };
  };
  const pressed = () => button().getAttribute("aria-pressed") === "true";

  it("holding listens until you let go, also beside the button", async () => {
    const m = await open();
    down();
    await m.allow();
    expect(pressed()).toBe(true);
    await wait(800);
    up(document.body);
    await settled();
    expect(m.onHeard).toHaveBeenCalledOnce();
    expect(m.track.stop).toHaveBeenCalled();
  });

  it("a tap starts and a second tap stops", async () => {
    const m = await open();
    down();
    await wait(100);
    up();
    await m.allow();
    expect(pressed()).toBe(true);
    await wait(2000);
    down();
    up();
    await settled();
    expect(m.onHeard).toHaveBeenCalledOnce();
    expect(pressed()).toBe(false);
  });

  it("the space bar holds and taps the same way", async () => {
    const m = await open();
    fireEvent.keyDown(button(), { key: " " });
    await m.allow();
    await wait(800);
    fireEvent.keyDown(button(), { key: " ", repeat: true });
    fireEvent.keyUp(button(), { key: " " });
    await settled();
    expect(m.onHeard).toHaveBeenCalledOnce();
  });

  it("let go while the system still asks: nothing is recorded or sent, and it says it is ready", async () => {
    const m = await open();
    down();
    await wait(1500);
    up();
    await m.allow();
    expect(m.track.stop).toHaveBeenCalled();
    expect(pressed()).toBe(false);
    expect(m.onHear).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent(
      "The microphone is ready now. Hold the button and speak.",
    );
  });

  it.each([
    ["the system takes the touch", () => fireEvent.pointerCancel(window)],
    ["another window comes to the front", () => fireEvent.blur(window)],
    [
      "the page is hidden",
      () => {
        vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
        fireEvent(document, new Event("visibilitychange"));
      },
    ],
  ])("when %s, the microphone is closed and nothing is sent", async (_, happen) => {
    const m = await open();
    down();
    await m.allow();
    await wait(800);
    happen();
    await settled();
    expect(m.track.stop).toHaveBeenCalled();
    expect(pressed()).toBe(false);
    expect(m.onHear).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("the phone's listening is stopped and what comes after is dropped", async () => {
    let end!: (heard: string) => void;
    const live = {
      start: vi.fn(() => new Promise<string>((ok) => (end = ok))),
      stop: vi.fn(() => end("hallo")),
    };
    const onHeard = vi.fn();
    render(say({ live, onHeard }));
    down();
    await wait(800);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    await settled();
    expect(live.stop).toHaveBeenCalledOnce();
    expect(onHeard).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

describe("SayIt's ways past and its lines", () => {
  it("Skip leaves out one, I can't talk now leaves out all", async () => {
    const skip = vi.fn();
    const skipAll = vi.fn();
    render(say({ onSkip: skip, onSkipAll: skipAll }));
    await userEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect([skip.mock.calls.length, skipAll.mock.calls.length]).toEqual([1, 0]);
    await userEvent.click(screen.getByRole("button", { name: /talk now/ }));
    expect(skipAll).toHaveBeenCalledOnce();
  });

  const failing = async (err: Error, over: Partial<Parameters<typeof SayIt>[0]> = {}) => {
    render(say({ live: { start: () => Promise.reject(err), stop: vi.fn() }, ...over }));
    await userEvent.click(button());
    return screen.getByRole("status").textContent;
  };

  it("a phone without Dutch speech says how to get it", async () => {
    expect(await failing(new MicError("dutch"), { micPlace: "phone" })).toBe(
      "This phone can't turn Dutch speech into text yet. Open your phone's settings, search for “speech” and download Dutch. You can skip this one.",
    );
  });

  it("the Linux app without a microphone says what to check", async () => {
    mic(new DOMException("", "NotFoundError"));
    render(say({ micPlace: "linux" }));
    await userEvent.click(button());
    expect(screen.getByRole("status").textContent).toBe(
      "Vuurtoren can't use a microphone on this computer. Check that a microphone is connected, or skip this exercise.",
    );
  });
});

/** A phone's recognizer that hears until it is stopped, or ends when the test says so. */
function recognizer() {
  let end!: (heard: string) => void;
  const start = vi.fn(() => new Promise<string>((ok) => (end = ok)));
  const stop = vi.fn(() => end("hallo"));
  return { live: { start, stop }, end: (heard: string) => act(async () => end(heard)) };
}

describe("SayIt on a phone and with fingers", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const line = () => screen.getByRole("status");
  const pressed = () => button().getAttribute("aria-pressed") === "true";
  const open = () => {
    const m = asking();
    const onHear = vi.fn(async () => "hallo");
    const onHeard = vi.fn();
    render(say({ onHear, onHeard }));
    return { ...m, onHear, onHeard };
  };

  it("holding and letting go stops the phone's listening", async () => {
    const r = recognizer();
    const onHeard = vi.fn();
    render(say({ live: r.live, onHeard }));
    down();
    await wait(800);
    up();
    await settled();
    expect(r.live.stop).toHaveBeenCalledOnce();
    expect(onHeard).toHaveBeenCalledWith("hallo");
  });

  it("a phone that stops listening while you still hold leaves the button on", async () => {
    const r = recognizer();
    render(say({ live: r.live }));
    down();
    await wait(800);
    await r.end("");
    up();
    await settled();
    expect(line()).toHaveTextContent("Nothing heard. Try again.");
    expect(isOff()).toBe(false);
    down();
    expect(r.live.start).toHaveBeenCalledTimes(2);
  });

  it("silence heard by the server is not an answer", async () => {
    const m = asking();
    const onHeard = vi.fn();
    render(say({ onHear: vi.fn(async () => " "), onHeard }));
    down();
    await m.allow();
    await wait(800);
    up();
    await settled();
    expect(onHeard).not.toHaveBeenCalled();
    expect(line()).toHaveTextContent("Nothing heard. Try again.");
    expect(isOff()).toBe(false);
  });

  it("holding again while the browser still asks records when it is ready", async () => {
    const m = open();
    down();
    await wait(800);
    up();
    down();
    await wait(800);
    await m.allow();
    expect(m.getUserMedia).toHaveBeenCalledOnce();
    expect(pressed()).toBe(true);
    up();
    await settled();
    expect(m.onHeard).toHaveBeenCalledOnce();
  });

  it("another finger neither ends nor stops the hold", async () => {
    const m = open();
    fireEvent.pointerDown(button(), { button: 0, pointerId: 1 });
    await m.allow();
    await wait(800);
    fireEvent.pointerUp(window, { pointerId: 2 });
    fireEvent.pointerCancel(window, { pointerId: 2 });
    fireEvent.pointerDown(button(), { button: 0, pointerId: 2 });
    fireEvent.pointerUp(button(), { pointerId: 2 });
    await settled();
    expect(pressed()).toBe(true);
    expect(m.onHear).not.toHaveBeenCalled();
    fireEvent.pointerUp(window, { pointerId: 1 });
    await settled();
    expect(m.onHear).toHaveBeenCalledOnce();
  });

  it("a click that follows its own pointer, as TalkBack sends it, does not stop", async () => {
    const r = recognizer();
    render(say({ live: r.live }));
    down();
    up();
    fireEvent.click(button(), { detail: 0 });
    await settled();
    expect(r.live.stop).not.toHaveBeenCalled();
    expect(pressed()).toBe(true);
  });

  it("a click without a pointer (Enter, a screen reader) starts and stops", async () => {
    const m = open();
    fireEvent.click(button(), { detail: 0 });
    await m.allow();
    expect(pressed()).toBe(true);
    fireEvent.click(button(), { detail: 0 });
    await settled();
    expect(m.onHeard).toHaveBeenCalledOnce();
  });

  it("a held M key does not stop what it started", async () => {
    const m = open();
    fireEvent.keyDown(window, { key: "m" });
    await m.allow();
    fireEvent.keyDown(window, { key: "m", repeat: true });
    await settled();
    expect(pressed()).toBe(true);
    expect(m.onHear).not.toHaveBeenCalled();
  });

  it("the line says let go while a press is held, and tap after a tap", async () => {
    const m = asking();
    // Nothing heard: the button is ready for the next press.
    render(say({ onHear: vi.fn(async () => "") }));
    down();
    await m.allow();
    await wait(299);
    expect(line()).toHaveTextContent("Talking… tap to stop.");
    await wait(1);
    expect(line()).toHaveTextContent("Talking… let go to stop.");
    up();
    await settled();
    down();
    await wait(100);
    up();
    await m.allow();
    await wait(800);
    expect(line()).toHaveTextContent("Talking… tap to stop.");
  });

  it("the space bar let go elsewhere ends the hold", async () => {
    const m = open();
    fireEvent.keyDown(button(), { key: " " });
    await m.allow();
    await wait(800);
    fireEvent.keyUp(document.body, { key: " " });
    await settled();
    expect(m.track.stop).toHaveBeenCalled();
    expect(m.onHeard).toHaveBeenCalledOnce();
  });
});
