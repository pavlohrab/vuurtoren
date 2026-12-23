import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { writeSupport } from "../../support.js";
import { readUpdates, writeUpdates } from "../../updates.js";
import { APP_VERSION } from "../../version.js";
import { LibraryNotes } from "./LibraryNotes.js";
import { forgetClosedUpdate } from "./libraryNotes.js";

const device = vi.hoisted(() => ({ kind: "android" as string }));
vi.mock("../../platform/index.js", () => ({ currentDevice: () => device }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => () => {} }));

const UPDATE = "Vuurtoren 99.0.0 is out.";
const SUPPORT = "Vuurtoren is made by one person.";

function show() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <div>
        <LibraryNotes needsAnki={false} />
      </div>
    </QueryClientProvider>,
  );
}
const askSupport = () => writeSupport({ opens: 10, askedAt: null, never: false });

describe("Library's cards", () => {
  beforeEach(() => {
    localStorage.clear();
    forgetClosedUpdate();
    device.kind = "android";
    // Asked a moment ago: no request, the last answer counts.
    writeUpdates({ checkedAt: Date.now(), latest: "99.0.0" });
  });

  it("tells about a newer version on the phone; Not now waits for the next one", () => {
    show();
    // There at the first paint, so nothing under it moves.
    expect(screen.getByText(UPDATE)).toBeInTheDocument();
    expect(screen.getByText(`You have ${APP_VERSION}.`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByText(UPDATE)).toBeNull();
    expect(readUpdates().dismissed).toBe("99.0.0");
  });

  it("is gone at once when it closes, with nothing played", () => {
    const animate = vi.fn(() => ({ finished: new Promise(() => {}), cancel: () => {} }));
    Element.prototype.animate = animate as never;
    show();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByText(UPDATE)).toBeNull();
    expect(animate).not.toHaveBeenCalled();
    delete (Element.prototype as Partial<Element>).animate;
  });

  it("one card at a time, the update first, and support waits until the next start", () => {
    askSupport();
    const first = show();
    expect(screen.getByText(UPDATE)).toBeInTheDocument();
    expect(screen.queryByText(SUPPORT)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByText(SUPPORT)).toBeNull();
    first.unmount();
    // Library opened again in the same start.
    show();
    expect(screen.queryByText(SUPPORT)).toBeNull();
    // The next start.
    forgetClosedUpdate();
    show();
    expect(screen.getByText(SUPPORT)).toBeInTheDocument();
  });

  it("stays away on a computer (it updates itself), and support shows there", () => {
    device.kind = "desktop";
    askSupport();
    show();
    expect(screen.queryByText(UPDATE)).toBeNull();
    expect(screen.getByText(SUPPORT)).toBeInTheDocument();
  });

  it("shows release highlights and sends downloads to that version", () => {
    writeUpdates({ ...readUpdates(), tag: "v99.0.0", notes: ["Stories have covers."] });
    show();
    expect(screen.getByRole("list", { name: "What’s new" })).toHaveTextContent(
      "Stories have covers.",
    );
    const download = screen.getByRole("link", { name: "Download" });
    expect(download).toHaveClass("k-btn--primary");
    expect(download).toHaveAttribute(
      "href",
      "https://github.com/pavlohrab/Vuurtoren/releases/tag/v99.0.0",
    );
  });
});
