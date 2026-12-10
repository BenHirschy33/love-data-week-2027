import { expect, test } from "@playwright/test";

test.describe("NCAAW v0.2.0 Ranking Lab, Mispricing Explorer & Matchup Simulator", () => {
  test("renders all sections, interactive presets, Purdue jump, 4-system simulator, and zero overflow", async ({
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

    // Verify Hero & KPIs
    await expect(
      page.getByRole("heading", {
        name: /Strictly Pre-Game Predictions — No Peeking Ahead/i,
      })
    ).toBeVisible();

    // Section 1 (RankingLab): preset button & Solo 100% update Total: 100.0% badge and KPIs
    await expect(page.getByText(/Total: 100\.0%/i)).toBeVisible();
    await page.getByRole("button", { name: /March Madness Optimal/i }).click();
    await expect(page.getByText(/Total: 100\.0%/i)).toBeVisible();
    await page
      .getByRole("button", { name: /Solo 100% Offensive Efficiency/i })
      .click();
    await expect(page.getByText(/Total: 100\.0%/i)).toBeVisible();

    // Reset back to Ranked & Tourney Optimal so downstream sections see default recipe
    await page
      .getByRole("button", { name: /Ranked & Tourney Optimal/i })
      .click();

    // Section 2 (MispricingExplorer): clicking Purdue & Big Ten selects Big Ten + Purdue Boilermakers
    const purdueJumpButton = page.getByTestId("purdue-jump-button");
    await expect(purdueJumpButton).toBeVisible();
    await purdueJumpButton.click();

    await expect(page.getByLabel(/2\. Conference/i)).toHaveValue("Big Ten");
    const selectedTeamText = await page
      .getByLabel(/3\. Eligible Team/i)
      .locator("option:checked")
      .innerText();
    expect(selectedTeamText).toMatch(/Purdue Boilermakers/i);

    await expect(
      page.getByTestId("conference-mispricing-summary")
    ).toBeVisible();
    await expect(
      page.getByTestId("team-mispricing-profile").getByText(/Purdue Boilermakers/i).first()
    ).toBeVisible();
    await expect(page.getByTestId("purdue-spotlight-section")).toBeVisible();

    // Verify ECharts canvases render with non-zero bounding boxes
    const canvases = page.locator("canvas");
    const canvasCount = await canvases.count();
    expect(canvasCount).toBeGreaterThanOrEqual(4);
    for (let i = 0; i < canvasCount; i++) {
      const box = await canvases.nth(i).boundingBox();
      expect(box).not.toBeNull();
      expect(box!.width).toBeGreaterThan(100);
      expect(box!.height).toBeGreaterThan(100);
    }

    // Section 3 (MatchupSimulator): 4-system comparison cards & 10-ingredient attribution table
    await expect(page.getByTestId("four-system-strip")).toBeVisible();
    await expect(
      page.getByTestId("four-system-strip").locator("[data-testid^='system-card-']")
    ).toHaveCount(4);
    await expect(page.getByTestId("attribution-table")).toBeVisible();
    await expect(
      page.getByTestId("attribution-table").locator("tbody tr")
    ).toHaveCount(10);

    const probABefore = await page.getByTestId("sim-prob-a").innerText();
    const teamBSelect = page.getByLabel("Team B Selection");
    const options = await teamBSelect.locator("option").all();
    if (options.length > 2) {
      const lastVal = await options[options.length - 1].getAttribute("value");
      if (lastVal) {
        await teamBSelect.selectOption(lastVal);
      }
    }
    const probAAfter = await page.getByTestId("sim-prob-a").innerText();
    expect(probABefore).not.toEqual("");
    expect(probAAfter).not.toEqual("");

    // Collapsible methodology toggle + 10-bin calibration summary
    await page
      .getByRole("button", { name: /Show Equations & Disclosures/i })
      .click();
    await expect(page.getByText(/AdjEM = AdjO - AdjD/i)).toBeVisible();
    await expect(
      page.getByText(/Out-of-Sample 10-Bin Calibration Summary/i)
    ).toBeVisible();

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
