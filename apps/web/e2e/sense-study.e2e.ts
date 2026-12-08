import { expect, test } from "@playwright/test";
import { fakeAnki } from "./fakeAnki.js";
import { fakeNlp } from "./fakeNlp.js";
import { finishOnboarding } from "./onboarding.js";

// staan has two meanings in the fake (MEANING-1): each meaning row of the card has Study.
for (const [name, size] of [
  ["computer", { width: 1440, height: 900 }],
  ["phone", { width: 412, height: 915 }],
] as const)
  test(`${name}: the card's other meaning has its own Study, the main button names its meaning`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await fakeNlp(page);
    await fakeAnki(page);
    await page.goto("/");
    await finishOnboarding(page);
    await page.goto("/");
    await page
      .getByRole("region", { name: /^A1/ })
      .getByRole("button", { name: "De koe op de toren" })
      .click();
    await page
      .locator(".k-reader .k-tok", { hasText: /^staat$/ })
      .first()
      .click();
    const panel = page.locator(".inspector-panel");
    if (name === "phone")
      await page.getByRole("button", { name: "Show all of the word panel" }).click();
    const row = panel.locator(".card-senses li", { hasText: "to be (written somewhere)" });
    await expect(
      row.getByRole("button", { name: "Study “to be (written somewhere)”" }),
    ).toBeVisible();
    await expect(panel.getByRole("button", { name: /^Study “/ }).last()).toBeVisible();
  });
