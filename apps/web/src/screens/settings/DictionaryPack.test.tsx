import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { currentDevice } from "../../platform/index.js";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import { writesSoFar } from "../../services/studyWrites.js";
import { DictionaryPack, DictionaryPackKeeper } from "./DictionaryPack.js";

vi.mock("../../platform/index.js", async (load) => {
  const real = await load<typeof import("../../platform/index.js")>();
  return { ...real, currentDevice: vi.fn(real.currentDevice) };
});

const SERVER = { nlp: "https://vuur.example/nlp", token: "tok" };

function onPhone(
  opts: {
    received?: number;
    connection?: string;
    install?: () => Promise<"server" | "release">;
    installed?: boolean;
    downloading?: boolean;
    onlyProblems?: boolean;
    /** The download without a screen. */
    keeper?: boolean;
  } = {},
) {
  const install = vi.fn(opts.install ?? (() => Promise.resolve("server" as const)));
  const real = currentDevice();
  const dictionary = {
    status: vi.fn(() =>
      Promise.resolve({
        installed: opts.installed ?? false,
        downloading: opts.downloading ?? false,
        bytes: opts.installed ? 14_073_216 : 0,
        download: 14_073_216,
        received: opts.received ?? 0,
      }),
    ),
    gloss: vi.fn(() => Promise.resolve(null)),
    install,
  };
  vi.mocked(currentDevice).mockReturnValue({
    ...real,
    kind: "android",
    bridge: { dictionary } as unknown as NonNullable<typeof real.bridge>,
  });
  Object.defineProperty(navigator, "connection", {
    value: opts.connection ? { type: opts.connection } : undefined,
    configurable: true,
  });
  const services = { ...createMockServices({ latencyMs: 0 }), packSource: async () => SERVER };
  render(
    <ServicesProvider services={services}>
      <QueryClientProvider client={new QueryClient()}>
        {opts.keeper ? (
          <DictionaryPackKeeper />
        ) : (
          <DictionaryPack autoStart onlyProblems={opts.onlyProblems ?? false} />
        )}
      </QueryClientProvider>
    </ServicesProvider>,
  );
  return install;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(currentDevice).mockReset();
  localStorage.clear();
  Reflect.deleteProperty(navigator, "connection");
});

describe("DictionaryPack", () => {
  it.each([true, false])(
    "a download that ends makes the numbers of Practice old, by itself: %s",
    async (keeper) => {
      let end!: () => void;
      const before = writesSoFar();
      const install = onPhone({
        keeper,
        install: () => new Promise((done) => (end = () => done("server"))),
      });
      await vi.waitFor(() => expect(install).toHaveBeenCalled());
      expect(writesSoFar()).toBe(before);
      end();
      await vi.waitFor(() => expect(writesSoFar()).toBe(before + 1));
    },
  );

  it("on Wi-Fi: downloads by itself, with the connected server as the second source", async () => {
    const install = onPhone({ connection: "wifi" });
    await vi.waitFor(() => expect(install).toHaveBeenCalledWith(SERVER));
  });

  it("on mobile data: waits for Wi-Fi unless the learner says so", async () => {
    const install = onPhone({ connection: "cellular" });
    expect(await screen.findByText("Waiting for Wi-Fi.")).toBeVisible();
    expect(install).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: /Download now on mobile data/ }));
    expect(install).toHaveBeenCalledOnce();
  });

  it("a download that stopped goes on from where it was", async () => {
    onPhone({ connection: "cellular", received: 7_000_000 });
    expect(
      await screen.findByRole("button", { name: "Go on with the download (6.7 MB of 13 MB)" }),
    ).toBeVisible();
    expect(screen.getByRole("switch", { name: "Also download on mobile data" })).not.toBeChecked();
  });

  it("a download that fails says so in plain words, the reason folded away, with Try again", async () => {
    let fail = true;
    const install = onPhone({
      connection: "wifi",
      install: () =>
        fail ? Promise.reject(new Error("HTTP 404 from the server")) : new Promise(() => {}),
    });
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The dictionary did not download. Check the connection");
    // The technical reason is there for a bug report, behind Technical details.
    expect(alert.querySelector("details code")).toHaveTextContent("HTTP 404 from the server");
    expect(screen.queryByText(/0 B of/)).toBeNull();
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(install).toHaveBeenCalledTimes(2);
    expect(await screen.findByText(/Starting the download/)).toBeVisible();
    expect(screen.getByRole("progressbar", { name: "Dictionary download" })).toHaveClass(
      "k-progress",
    );
  });

  it("offline: says so instead of starting, with Try again", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const install = onPhone({ connection: "wifi" });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No connection: the dictionary downloads once you are online.",
    );
    expect(install).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  it("the keyboard goes from Download to how far it is", async () => {
    onPhone({ connection: "cellular", install: () => new Promise(() => undefined) });
    await userEvent.click(await screen.findByRole("button", { name: /^Download now/ }));
    expect((await screen.findByText(/^Starting the download/)).parentElement).toHaveFocus();
  });

  it("onlyProblems: nothing once it is installed", async () => {
    onPhone({ installed: true, onlyProblems: true });
    await vi.waitFor(() => expect(currentDevice().bridge?.dictionary?.status).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("heading", { name: /Dictionary/ })).toBeNull();
    expect(screen.queryByText(/Installed/)).toBeNull();
  });

  it("onlyProblems: a download in progress still shows", async () => {
    onPhone({ connection: "wifi", downloading: true, received: 7_000_000, onlyProblems: true });
    expect(await screen.findByText(/Downloading the dictionary/)).toBeVisible();
  });
});
