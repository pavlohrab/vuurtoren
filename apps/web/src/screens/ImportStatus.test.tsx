import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { TextImport } from "../services/textImports.js";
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
