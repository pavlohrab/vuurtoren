import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { CourseReview } from "./CourseReview.js";

it("the course review still resolves edits per page", async () => {
  const user = userEvent.setup();
  const box = { page: 2, x: 0, y: 0, w: 0.1, h: 0.1 };
  const onDone = vi.fn();
  render(
    <CourseReview
      pages={[
        {
          n: 2,
          text: "Het hu1s.",
          flags: [
            {
              start: 4,
              end: 8,
              word: "hu1s",
              reason: "unknown",
              conf: 0.4,
              suggestions: ["huis"],
              box,
            },
          ],
          image: null,
        },
      ]}
      onDone={onDone}
    />,
  );
  // No dot between facts (decision 204).
  expect(document.querySelector(".cs-review-pages")?.textContent).not.toContain("·");
  await user.click(screen.getByRole("button", { name: "Menu of this text" }));
  await user.click(await screen.findByRole("menuitem", { name: "Accept all suggestions" }));
  await user.click(screen.getByRole("button", { name: "Continue" }));
  expect(onDone).toHaveBeenCalledWith(new Map([[2, [{ start: 4, end: 8, text: "huis" }]]]));
});

it("the arrow keeps the focus on the last page", async () => {
  const user = userEvent.setup();
  const page = (n: number) => ({ n, text: "Het huis.", flags: [], image: null });
  render(<CourseReview pages={[page(2), page(5)]} onDone={vi.fn()} />);
  const next = screen.getByRole("button", { name: "Next page" });
  await user.click(next);
  expect(document.querySelector(".cs-review-pages")).toHaveTextContent("Page 5");
  expect(next).toHaveFocus();
  expect(next).toHaveAttribute("aria-disabled", "true");
  await user.click(next);
  expect(document.querySelector(".cs-review-pages")).toHaveTextContent("Page 5");
});
