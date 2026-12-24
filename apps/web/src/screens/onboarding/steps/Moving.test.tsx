import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import type { ImportSummary } from "../../../services/nativeTypes.js";
import { Moving } from "./Moving.js";

it.each([
  [3000, 10800, "Imported 3,000 cards from 3,000 notes, with 10,800 past reviews."],
  [1, 1, "Imported 1 card from 1 note, with 1 past review."],
])("says what came in, %i cards", (cards, reviews, text) => {
  const done = { cards, notes: cards, reviews } as ImportSummary;
  render(
    <Moving
      pending={false}
      progress={null}
      done={done}
      moved={false}
      error={null}
      onPress={() => {}}
    />,
  );
  expect(screen.getByRole("status")).toHaveTextContent(text);
});
