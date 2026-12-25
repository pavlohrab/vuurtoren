import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { StoryCredit } from "./StoryCredit.js";

it("credits the text of a story and no picture: the app shows a drawing", async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <StoryCredit sourceRef="story:klaas-vaak" />
    </QueryClientProvider>,
  );
  const line = (await screen.findByText("About this story:", {}, { timeout: 20_000 }))
    .parentElement!;
  expect(line).toHaveTextContent(/for Vuurtoren\. License CC BY-SA 4\.0\.$/);
  expect(line).not.toHaveTextContent("Cover:");
}, 30_000);
