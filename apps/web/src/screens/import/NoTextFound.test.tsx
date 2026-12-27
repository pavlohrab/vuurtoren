import { render, screen } from "@testing-library/react";
import { ComputerFrameContext } from "@app/ui";
import { describe, expect, it } from "vitest";
import { NoTextFound, emptyPagesLine } from "./NoTextFound.js";

describe("No text found", () => {
  const nothing = () => {};
  const show = (onChoosePhoto: ((f: File) => void) | null) =>
    render(
      <NoTextFound
        canTryAgain
        onTryAgain={nothing}
        onChoosePhoto={onChoosePhoto}
        onBack={nothing}
        onCancel={nothing}
      />,
    );
  const filled = (root: HTMLElement) =>
    [...root.querySelectorAll(".k-btn--primary")].map((b) => b.textContent?.trim());

  it("fills Choose photo where there is no scanner", () => {
    const { container } = show(nothing);
    expect(filled(container)).toEqual(["Choose photo"]);
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeVisible();
  });

  it("fills Try again where the scanner opens", () => {
    const { container } = show(null);
    expect(filled(container)).toEqual(["Try again"]);
  });
});

it("No text found stands on the sheet on a computer", () => {
  const nothing = () => {};
  render(
    <ComputerFrameContext.Provider value={true}>
      <NoTextFound
        canTryAgain
        onTryAgain={nothing}
        onChoosePhoto={null}
        onBack={nothing}
        onCancel={nothing}
      />
    </ComputerFrameContext.Provider>,
  );
  const title = screen.getByRole("heading", { level: 1, name: "No text found" });
  expect(title.closest(".k-psheet")).not.toBeNull();
});

describe("emptyPagesLine", () => {
  it("names the pages where no text was found", () => {
    expect(emptyPagesLine([])).toBeNull();
    expect(emptyPagesLine([2])).toBe("No text was found on page 2.");
    expect(emptyPagesLine([2, 4])).toBe("No text was found on pages 2 and 4.");
    expect(emptyPagesLine([2, 4, 5])).toBe("No text was found on pages 2, 4 and 5.");
  });
});
