import { expect, test } from "@playwright/test";

test.describe("NCAAW 4-Tab Ranking & Bracket Lab App", () => {
  test("navigates all 4 tabs, loads hole-filling recipe, evaluates bracket DP, and has zero overflow/errors", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(String(err));
    });

    await page.goto("./");

    // Hero & Sticky Active Recipe Bar
    await expect(
      page.getByRole("heading", {
        name: /Strictly Pre-Game Predictions — No Peeking Ahead/i,
      })
    ).toBeVisible();
    await expect(page.getByTestId("active-recipe-bar")).toBeVisible();

    // Tab 1: Takeaways & Blind Spots
    await expect(
      page.getByRole("heading", {
        name: /Takeaways & Official Ranking Blind Spots/i,
      })
    ).toBeVisible();

    // Conference bias chart renders
    const tab1Canvas = page.locator("canvas").first();
    await expect(tab1Canvas).toBeVisible();
    const tab1Box = await tab1Canvas.boundingBox();
    expect(tab1Box).not.toBeNull();
    expect(tab1Box!.width).toBeGreaterThan(100);

    // Click "Load Hole-Filling Recipe in Lab ->" -> switches to Tab 2
    await page
      .getByRole("button", { name: /Load Hole-Filling Recipe in Lab/i })
      .first()
      .click();

    await expect(
      page.getByRole("heading", {
        name: /Interactive Ranking & Bracket Lab/i,
      })
    ).toBeVisible();
    await expect(page.getByTestId("active-recipe-bar")).toContainText(
      /Hole-Filler/i
    );

    // Tab 2: 3-column grouped sliders
    await expect(
      page.getByRole("heading", { name: /Group A: Official Rankings \(4\)/i })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: /Group B: On-Court Stats \(6\)/i })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: /Group C: Context & Intangibles \(10\)/i,
      })
    ).toBeVisible();

    // Context switcher: Conference Tournaments -> breakdown visible
    await page
      .getByRole("button", { name: "Conference Tournaments", exact: true })
      .click();
    await expect(page.getByTestId("conf-tourney-breakdown")).toBeVisible();

    // Context switcher: March Madness -> bracket scoreboard & Best Bracket Score preset
    await page
      .getByRole("button", { name: "March Madness", exact: true })
      .click();
    await expect(page.getByTestId("bracket-scoreboard")).toBeVisible();
    await page
      .getByRole("button", { name: /Best Bracket Score/i })
      .click();
    await expect(page.getByTestId("bracket-scoreboard")).toContainText(
      /\/ 1,920/
    );

    // Tab 3: Explorer (lazy-loads team_seasons)
    await page.getByRole("tab", { name: /^3\./ }).click();
    await expect(
      page.getByTestId("mispricing-explorer-section")
    ).toBeVisible();
    await page.getByTestId("purdue-jump-button").click();
    await expect(page.getByLabel(/2\. Conference/i)).toHaveValue("Big Ten");
    await expect(page.getByTestId("purdue-spotlight-section")).toBeVisible();

    // Tab 4: Matchup Simulator
    await page.getByRole("tab", { name: /^4\./ }).click();
    await expect(page.getByTestId("four-system-strip")).toBeVisible();
    await expect(
      page.getByTestId("attribution-table").locator("tbody tr")
    ).toHaveCount(20);

    // Collapsible methodology toggle
    await page
      .getByRole("button", { name: /Show Equations & Disclosures/i })
      .click();
    await expect(page.getByText(/AdjEM = AdjO - AdjD/i)).toBeVisible();

    // Zero horizontal overflow check
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth
    );
    expect(overflow).toBe(false);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
