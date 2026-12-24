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
