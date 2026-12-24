/** The error and start screens (S6 to S13): the words, and what they offer. */
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@app/ui";
import { FeedbackProvider } from "../feedback/FeedbackSheet.js";
import { LockedScreen } from "../desktop/LockedScreen.js";
import { UpdateBanner } from "../pwa/PwaControls.js";
import { CrashBoundary, RouteError } from "./CrashScreens.js";
import {
  BlockedScreen,
  BusyTabScreen,
  ClosingScreen,
  ElsewhereScreen,
  StartFailedScreen,
} from "./StorageScreens.js";

const device = vi.hoisted(() => ({ kind: "browser" }));
vi.mock("../platform/index.js", async (original) => {
  const real = await original<typeof import("../platform/index.js")>();
  return { ...real, currentDevice: () => ({ ...real.currentDevice(), kind: device.kind }) };
});

afterEach(() => {
  device.kind = "browser";
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const update = vi.hoisted(() => vi.fn());
vi.mock("../pwa/pwa.js", async (original) => ({
  ...(await original<typeof import("../pwa/pwa.js")>()),
  usePwa: () => ({ updateReady: true, canInstall: false }),
  applyUpdate: update,
}));

function Broken(): never {
  throw new Error("l is not a function");
}

/** A screen of the app that fails, with the feedback sheet around it as in the shell. */
function renderBrokenScreen() {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const router = createRouter({
    routeTree: createRootRoute({ component: Broken }),
    defaultErrorComponent: RouteError,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  // The provider is inside the route tree in the app; here it reads the same router.
  const Wrapped = () => (
    <ToastProvider>
      <RouterProvider
        router={router}
        InnerWrap={({ children }) => <FeedbackProvider>{children}</FeedbackProvider>}
      />
    </ToastProvider>
  );
  return render(<Wrapped />);
}

describe("a screen that stopped working", () => {
  it.each([
    ["android", "on this phone"],
    ["desktop", "on this computer"],
    ["browser", "in this browser"],
  ])("each device names itself: %s", (kind, where) => {
    device.kind = kind;
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <CrashBoundary>
        <Broken />
      </CrashBoundary>,
    );
    const title = screen.getByRole("heading", { level: 1, name: "Something went wrong" });
    expect(title).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent(
      `This screen stopped working. Your words and texts are safe ${where}.`,
    );
    expect(screen.getByRole("button", { name: "Reload" })).toHaveClass("k-btn--primary");
  });

  it("Send the details opens the sheet with the error", async () => {
    vi.stubEnv("VITE_FEEDBACK_KEY", "k");
    // Nothing leaves the test: the report is read where it would be sent.
    const fetched = vi.fn<typeof fetch>(() => Promise.resolve(new Response("{}", { status: 200 })));
    vi.stubGlobal("fetch", fetched);
    renderBrokenScreen();
    expect(await screen.findByRole("button", { name: "Reload" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Back to library" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Send the details" }));
    const sheet = await screen.findByRole("dialog");
    await userEvent.type(within(sheet).getByRole("textbox", { name: "Write to Pavlo" }), "Hi");
    await userEvent.click(within(sheet).getByRole("button", { name: "Send" }));
    await waitFor(() =>
      expect(fetched.mock.calls.some(([, i]) => i?.method === "POST")).toBe(true),
    );
    const sent = fetched.mock.calls.find(([, i]) => i?.method === "POST")![1]!.body as FormData;
    expect(String(sent.get("report"))).toContain("l is not a function");
  });

  it("without a feedback key no such button", async () => {
    vi.stubEnv("VITE_FEEDBACK_KEY", "");
    renderBrokenScreen();
    expect(await screen.findByRole("button", { name: "Reload" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Send the details" })).toBeNull();
  });
});

describe("a start that failed", () => {
  const approved =
    "Check your internet connection, then press Try again. If this page comes back, close your browser or the Vuurtoren app completely and open it again. Your words and answers were not changed or deleted.";

  it("the text of a start that failed: in a browser, with the last paragraph", () => {
    render(
      <StartFailedScreen reason="Vuurtoren could not open your data on this device." browser />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(approved);
    expect(screen.queryByText("Vuurtoren could not open your data on this device.")).toBeNull();
    expect(screen.getByText(/^If nothing helps, you can start again/)).toBeInTheDocument();
  });

  it("the text of a start that failed: a data file keeps its own sentence", () => {
    render(<StartFailedScreen reason="Vuurtoren could not open its data file: locked" />);
    expect(screen.getByRole("alert")).toHaveTextContent("could not open its data file: locked");
    expect(
      screen.getByText(
        "Nothing was changed or deleted. Close other programs that may use the file and try again.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(approved)).toBeNull();
    expect(screen.queryByText(/^If nothing helps/)).toBeNull();
  });
});

describe("the screens draw without services", () => {
  it.each([
    [
      "newer data",
      <BlockedScreen message="m" download={() => Promise.resolve(new Uint8Array())} />,
    ],
    ["failed start", <StartFailedScreen reason="r" />],
    ["another tab", <BusyTabScreen onUseHere={() => Promise.resolve()} />],
    ["moved", <ElsewhereScreen />],
    ["closing", <ClosingScreen stuck={false} />],
    ["still in use", <ClosingScreen stuck />],
    [
      "locked file",
      <LockedScreen
        path="/x"
        lock={{ host: "laptop", pid: 1, since: 1, seen: 1 }}
        onOpenAnyway={() => Promise.resolve()}
      />,
    ],
  ])("%s: the page head takes the focus, one filled button, no box", (name, node) => {
    const { container } = render(node);
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    expect(container.querySelector('[data-look="0.5"] .k-pagehead')).not.toBeNull();
    expect(container.querySelector(".signin-card")).toBeNull();
    // While the last page closes there is nothing to press.
    expect(container.querySelectorAll(".k-btn--primary")).toHaveLength(name === "closing" ? 0 : 1);
  });
});

describe("a new version in the browser", () => {
  it("is a notice line, and Reload takes it", async () => {
    render(<UpdateBanner />);
    expect(screen.getByRole("status")).toHaveClass("k-noteline");
    expect(screen.getByRole("status")).toHaveTextContent("A new version is ready");
    await userEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(update).toHaveBeenCalledOnce();
  });
});
