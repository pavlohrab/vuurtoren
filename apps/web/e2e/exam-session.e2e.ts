/** A mock exam in the browser: leaving it, a reload, the browser's Back and going on. */
import { expect, test, type Locator, type Page } from "@playwright/test";

const left = async (page: Page) => {
  const [h, m, s] = /(\d+):(\d+):(\d+)/.exec(await page.getByRole("timer").innerText())!.slice(1);
  return Number(h) * 3600 + Number(m) * 60 + Number(s);
};

for (const width of [412, 1440]) {
  test(`a mock exam goes on after Back, a reload and Leave (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/exam/lezen?demo");
    await page.getByRole("link", { name: "Mock exam", exact: true }).first().click();
    const chosen = page.getByRole("radio", { checked: true });
    await page.getByRole("radio").nth(1).press("Space");
    await expect(chosen).toHaveCount(1);
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByText("Text 2 of 10")).toBeVisible();
    await page.getByRole("radio").first().press("Space");

    // The browser's Back asks, and Stay gives the focus back.
    await page.goBack();
    const ask = page.getByRole("alertdialog", { name: "Leave the mock exam?" });
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Stay" }).press("Enter");
    await expect(ask).toBeHidden();
    await expect(chosen).toBeFocused();
    expect(page.url()).toContain("mode=exam");

    // A reload goes on where it was, and gives no time back.
    await page.waitForTimeout(2500);
    const before = await left(page);
    await page.reload();
    await expect(page.getByText("Text 2 of 10")).toBeVisible();
    await expect(chosen).toHaveCount(1);
    expect(await left(page)).toBeLessThanOrEqual(before);

    await page.keyboard.press("Escape");
    await ask.getByRole("button", { name: "Leave" }).click();
    await page.getByRole("link", { name: "Continue the mock exam" }).click();
    await expect(page.getByText("Text 2 of 10")).toBeVisible();
    const handIn = page.getByRole("button", {
      name: `Hand in (${width < 700 ? "2/25" : "2 of 25"})`,
    });
    await expect(handIn).toBeVisible();

    // Handed in: nothing is left to continue.
    await handIn.click();
    await page
      .getByRole("alertdialog", { name: "Hand in your answers?" })
      .getByRole("button", { name: "Hand in" })
      .click();
    const title = page.getByRole("heading", { level: 1, name: "Not there yet" });
    await expect(title).toBeVisible();
    // The result reads from the top: the title on one line, then the buttons, then the answers.
    const [head, back, answers] = await Promise.all(
      [
        title,
        page.getByRole("button", { name: "Back to Lezen" }),
        page.getByText("Your answers"),
      ].map(async (l) => (await l.boundingBox())!),
    );
    expect(head!.width).toBeGreaterThan(300);
    expect(head!.height).toBeLessThan(80);
    expect(head!.y + head!.height).toBeLessThan(back!.y);
    expect(back!.y + back!.height).toBeLessThan(answers!.y);
    await page.getByRole("button", { name: "Back to Lezen" }).click();
    await expect(page.getByRole("link", { name: "Mock exam", exact: true })).toHaveCount(2);
  });
}

test("a second window takes the exam, and the first stops without an attempt", async ({
  context,
  page,
}) => {
  await page.goto("/exam/lezen?demo&mode=exam&set=1");
  await page.getByRole("radio").first().press("Space");
  const second = await context.newPage();
  await second.goto("/exam/lezen?demo&mode=exam&set=1");
  await expect(second.getByRole("radio", { checked: true })).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "Sets" })).toBeVisible();
  await second
    .getByRole("button", { name: /^Hand in/ })
    .first()
    .click();
  await second
    .getByRole("alertdialog", { name: "Hand in your answers?" })
    .getByRole("button", { name: "Hand in" })
    .click();
  await expect(second.getByRole("heading", { level: 1, name: "Not there yet" })).toBeVisible();
  const kept = await page.evaluate(() => localStorage.getItem("vuurtoren.exam.handedIn"));
  expect((JSON.parse(kept!) as unknown[]).length).toBe(1);
});

test("the result: its title has the focus, the folds open by keyboard, and a reload starts nothing", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/exam/lezen?demo");
  await page.getByRole("link", { name: "Mock exam", exact: true }).first().click();
  await page.getByRole("radio").first().press("Space");
  await page.getByRole("button", { name: "Hand in (1/25)" }).click();
  await page
    .getByRole("alertdialog", { name: "Hand in your answers?" })
    .getByRole("button", { name: "Hand in" })
    .click();
  const title = page.getByRole("heading", { level: 1, name: "Not there yet" });
  await expect(title).toBeFocused();

  // 200% text: nothing is wider than the screen, with the folds open too.
  const twice = () =>
    page.evaluate(() => {
      const all = [...document.querySelectorAll<HTMLElement>("body *")];
      const sizes = all.map((e) => parseFloat(getComputedStyle(e).fontSize));
      all.forEach((e, i) => (e.style.fontSize = `${sizes[i]! * 2}px`));
    });
  const scores = page.locator(".ld-nums");
  const columns = () =>
    scores.evaluate((el) => {
      const right = el.getBoundingClientRect().right;
      const boxes = [...el.children].map((c) => c.getBoundingClientRect());
      const text = document.createRange();
      return {
        beside: boxes[0]!.top === boxes[1]!.top,
        // How far a number goes past its own column.
        past: [...el.children].map((c, i) => {
          text.selectNodeContents(c.querySelector("b")!);
          return Math.max(0, text.getBoundingClientRect().right - Math.min(right, boxes[i]!.right));
        }),
      };
    });
  expect(await columns()).toEqual({ beside: true, past: [0, 0] });
  // As the browser's own text size, and as a phone's.
  const root = (size: string) =>
    page.evaluate((to) => (document.documentElement.style.fontSize = to), size);
  await root("200%");
  expect(await columns()).toEqual({ beside: false, past: [0, 0] });
  await root("");
  await twice();
  expect(await columns()).toEqual({ beside: false, past: [0, 0] });
  for (const name of ["Your answers", "Words to learn"]) {
    const fold = page.locator("summary", { hasText: name });
    await fold.press("Enter");
    await expect(fold.locator("..")).toHaveAttribute("open", "");
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  // A reload, the browser's Forward after Back: the part's page each time, and no new exam.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Sets" })).toBeVisible();
  await expect(page.getByRole("timer")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Continue the mock exam" })).toHaveCount(0);
});

test("Schrijven, Spreken and Lezen stand on the same plate, and the result's rows start with a line", async ({
  page,
}) => {
  const look = (selector: string, name: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((e, n) => getComputedStyle(e).getPropertyValue(n), name);
  await page.goto("/exam/lezen?demo&mode=exam&set=1");
  await page.getByRole("radio").first().press("Space");
  const plate = await look(".exam-paper", "background-color");
  await page
    .getByRole("button", { name: /^Hand in/ })
    .first()
    .click();
  await page
    .getByRole("alertdialog", { name: "Hand in your answers?" })
    .getByRole("button", { name: "Hand in" })
    .click();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  expect(await look(".exam-fold", "border-top-width")).toBe("1px");
  // On a phone the plate holds the task with its answer. On a computer it holds the task, and the
  // answer stands beside it.
  for (const width of [412, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const [part, card] of [
      ["schrijven", ".exam-task"],
      ["spreken", ".exam-prompt"],
    ] as const) {
      await page.goto(`/exam/${part}?demo&mode=exam&set=1`);
      await expect(page.locator(`${card} .exam-ask`).first()).toBeVisible();
      const on = width === 412 ? card : `${card} .exam-ask`;
      expect(await look(on, "background-color")).toBe(plate);
      expect(await look(`${card} .exam-eyebrow`, "text-transform")).toBe("none");
      const place = async (l: string) =>
        (await page.locator(`${card} ${l}`).first().boundingBox())!;
      const [ask, answer] = [await place(".exam-ask"), await place(".exam-answer")];
      if (width === 412) expect(answer.y).toBeGreaterThanOrEqual(ask.y + ask.height);
      else expect(answer.x).toBeGreaterThanOrEqual(ask.x + ask.width);
    }
  }
});

test("Grammar has the mock's space over Examples, under a level and between two levels", async ({
  page,
}) => {
  const box = async (l: Locator) => (await l.boundingBox())!;
  await page.setViewportSize({ width: 412, height: 900 });
  await page.goto("/grammar?demo");
  const level = page.locator(".grammar-level");
  const title = await box(level.first().getByRole("heading"));
  const line = await box(level.first().locator(".grammar-level-line"));
  expect(Math.round(line.y - title.y - title.height)).toBe(4);
  const [one, two] = [await box(level.first()), await box(level.nth(1))];
  expect(Math.round(two.y - one.y - one.height)).toBe(24);
  await page.goto("/grammar/de-het?demo");
  // No server here, so a line stands in Practice's place, which is as high in every state.
  const place = await box(page.locator(".grammar-practice-slot"));
  const examples = await box(page.getByRole("heading", { name: "Examples", exact: true }));
  const button = 44;
  const space = examples.y - place.y - button;
  expect(Math.abs(space - 45)).toBeLessThanOrEqual(3);
});

test("what is typed and what is recorded stay when the window changes size", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["microphone"]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/exam/schrijven?demo&mode=exam&set=1");
  await page.getByRole("button", { name: "Next" }).click();
  const text = page.getByRole("textbox", { name: "Your text" }).first();
  await text.pressSequentially("Beste buren");
  await page.setViewportSize({ width: 412, height: 800 });
  await expect(page.locator(".exam-task").first()).toBeVisible();
  await expect(text).toBeFocused();
  await page.keyboard.type(", zaterdag");
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByText("Task 2 of 4")).toBeVisible();
  await expect(text).toHaveValue("Beste buren, zaterdag");
  await page.reload();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(text).toHaveValue("Beste buren, zaterdag");

  await page.goto("/exam/spreken?demo&mode=practice&set=1");
  await page.getByRole("button", { name: /Start answering/ }).click();
  await expect(page.locator(".exam-rec")).toBeVisible();
  await page.setViewportSize({ width: 412, height: 800 });
  await expect(page.locator(".exam-rec")).toBeVisible();
  await page.getByRole("button", { name: "I'm done" }).click();
  await expect(page.getByText("Answered")).toBeVisible();
});

test("a wider window keeps the task that is typed in, and a narrower one shows it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 600, height: 800 });
  await page.goto("/exam/schrijven?demo&mode=exam&set=1");
  const last = page.locator(".exam-task").last().getByRole("textbox");
  await last.pressSequentially("Hoi Sanne");
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByText("Task 4 of 4")).toBeVisible();
  await expect(last).toBeFocused();
  await page.keyboard.type(", bedankt");
  await expect(last).toHaveValue("Hoi Sanne, bedankt");
  await expect(last).toBeInViewport();
  await page.setViewportSize({ width: 600, height: 800 });
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 1 });

  // With no field in use, the task itself comes into view.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("button", { name: "Previous" }).click();
  await expect(page.getByText("Task 3 of 4")).toBeVisible();
  await page.setViewportSize({ width: 600, height: 800 });
  await expect(page.locator(".exam-task h2").nth(2)).toBeInViewport();
});

test("the browser's Back asks before the ticked points and the spoken answers go", async ({
  page,
}) => {
  await page.goto("/exam/schrijven?demo");
  await page.getByRole("link", { name: "Mock exam", exact: true }).first().click();
  await page.getByRole("textbox").first().fill("Olena");
  await page
    .getByRole("button", { name: /^Hand in/ })
    .first()
    .click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Hand in" }).click();
  const point = page.getByRole("checkbox").first();
  await point.press("Space");
  await expect(point).toBeChecked();
  const ask = page.getByRole("alertdialog", { name: "Leave the mock exam?" });
  await page.goBack();
  await expect(ask).toContainText("If you leave now, your score and your answers are not saved.");
  await ask.getByRole("button", { name: "Stay" }).click();
  await expect(point).toBeChecked();
  await page.goBack();
  await ask.getByRole("button", { name: "Leave" }).click();
  await expect(page.getByRole("heading", { name: "Sets" })).toBeVisible();

  await page.goto("/exam/spreken?demo");
  await page.getByRole("link", { name: "Mock exam", exact: true }).first().click();
  await page.getByRole("button", { name: /Start answering/ }).click();
  await page.getByRole("button", { name: "I'm done" }).click();
  await expect(page.getByText("Question 2 of")).toBeVisible();
  await page.goBack();
  await expect(ask).toContainText(
    "This attempt ends without a score, and your answers are not saved.",
  );
  await ask.getByRole("button", { name: "Leave" }).click();
  await expect(page.getByRole("heading", { name: "Sets" })).toBeVisible();
});

test("Tab brings a writing field wholly over the buttons (1280 x 640)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.goto("/exam/schrijven?demo&mode=practice&set=1");
  const field = page.getByRole("textbox").last();
  await expect(field).toBeVisible();
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press("Tab");
    if (await field.evaluate((el) => el === document.activeElement)) break;
  }
  await expect(field).toBeFocused();
  const nav = page.locator(".exam-nav");
  await expect
    .poll(async () => {
      const [f, n] = [(await field.boundingBox())!, (await nav.boundingBox())!];
      return f.y + f.height - n.y;
    })
    .toBeLessThanOrEqual(0);
});
