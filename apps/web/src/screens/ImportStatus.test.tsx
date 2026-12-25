import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TextImport } from "../services/textImports.js";
import { layout } from "../shell/testLayout.js";
import { ImportStatus } from "./ImportStatus.js";

const job: TextImport = {
  id: "imp-1",
  title: "krant.pdf",
  kind: "pdf",
  state: "preparing",
  steps: ["Reading the PDF…", "Making a cover…"],
  canRetry: false,
  saved: false,
  startedAt: 0,
};

describe("a text being prepared", () => {
  it("can be cancelled until it is saved", () => {
    render(<ImportStatus job={job} />);
    expect(screen.getByRole("button", { name: 'Cancel "krant.pdf"' })).toBeVisible();
  });

  it("has no Cancel once it is saved, since it is in Your texts already", () => {
    render(<ImportStatus job={{ ...job, saved: true }} />);
    expect(screen.getByText("Making a cover…")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Cancel/ })).toBeNull();
  });

  it("can be taken off the list with Remove once it is saved", () => {
    render(<ImportStatus job={{ ...job, saved: true }} />);
    expect(screen.getByRole("button", { name: 'Remove "krant.pdf"' })).toBeVisible();
  });
});

describe("a text that waits for its check", () => {
  it("says so, and not that Vuurtoren is still busy with it", () => {
    const review = { text: "De verkoqer.", pages: [], flags: [] };
    render(<ImportStatus job={{ ...job, review }} onCheck={() => {}} />);
    const status = screen.getByRole("status", { name: "Check the text" });
    expect(status).toHaveTextContent("krant.pdf");
    expect(screen.getByRole("button", { name: "Check this text" })).toBeVisible();
    expect(status).not.toHaveTextContent(/Preparing|Reading the PDF|when it is ready/);
    expect(status.querySelector(".k-spinner, .import-step-now")).toBeNull();
  });
});

describe("a text that failed", () => {
  const failed: TextImport = {
    ...job,
    state: "failed",
    error: "The server that prepares texts could not process it.",
  };
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("does not name Send feedback where the app has none", () => {
    vi.stubEnv("VITE_FEEDBACK_KEY", "");
    render(<ImportStatus job={failed} />);
    expect(screen.getByText("Press Try again.")).toBeVisible();
    expect(document.body).not.toHaveTextContent("Send feedback");
  });

  it.each([
    ["computer", "/settings?section=app"],
    // Its list has This app under it.
    ["phone", "/settings"],
  ] as const)("links the way to Send feedback on a %s", async (kind, href) => {
    layout(kind);
    vi.stubEnv("VITE_FEEDBACK_KEY", "k");
    const router = createRouter({
      routeTree: createRootRoute({ component: () => <ImportStatus job={failed} /> }),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    render(<RouterProvider router={router} />);
    const link = await screen.findByRole("link", { name: "Settings → This app → Send feedback" });
    expect(link).toHaveAttribute("href", href);
    expect(link.parentElement).toHaveTextContent(
      "Press Try again. If it fails again, open Settings → This app → Send feedback and add the technical details below.",
    );
  });
});
