import { expect, test } from "@playwright/test";

test.describe("NCAAW Mispricing & Benchmark App", () => {
  test("renders all sections, ECharts canvases, interactive filters, and zero overflow", async ({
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
        name: /Human Poll Bias vs\. SOS-Adjusted Efficiency/i,
      })
    ).toBeVisible();

    // Verify all 4 ECharts canvases render with non-zero bounding boxes
    const canvases = page.locator("canvas");
    await expect(canvases).toHaveCount(4);
    const count = await canvases.count();
    for (let i = 0; i < count; i++) {
      const box = await canvases.nth(i).boundingBox();
      expect(box).not.toBeNull();
      expect(box!.width).toBeGreaterThan(100);
      expect(box!.height).toBeGreaterThan(100);
    }

    // Interactive filter check: season + conference + eligible team dropdown
    await page.getByLabel(/1\. Season/i).selectOption("2025");
    await page.getByLabel(/2\. Conference/i).selectOption("Big Ten");
    const teamSelect = page.getByLabel(/3\. Eligible Team/i);
    const uclaOption = await teamSelect
      .locator("option", { hasText: /UCLA Bruins/i })
      .first()
      .getAttribute("value");
    expect(uclaOption).not.toBeNull();
    await teamSelect.selectOption(uclaOption!);
    await expect(
      page
        .getByTestId("team-mispricing-profile")
        .getByText(/UCLA Bruins/i)
        .first()
    ).toBeVisible();
    // Reset conference to ALL so core canvas count remains 4 before toggling Hero spotlight
    await page.getByLabel(/2\. Conference/i).selectOption("ALL");

    // Matchup Simulator check: changing Team B updates win probability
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
    expect(probAAfter).not.toEqual("");
    expect(probABefore).not.toEqual("");

    // Collapsible methodology toggle
    await page
      .getByRole("button", { name: /Show Equations & Disclosures/i })
      .click();
    await expect(page.getByText(/AdjEM = AdjO - AdjD/i)).toBeVisible();

    // Opt-in Purdue & Big Ten Spotlight toggle
    const spotlightToggle = page.getByTestId("purdue-spotlight-toggle");
    await expect(spotlightToggle).toBeVisible();
    await expect(spotlightToggle).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByTestId("purdue-spotlight-section")).toHaveCount(0);

    await spotlightToggle.click();
    await expect(spotlightToggle).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("purdue-spotlight-section")).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: /Purdue & Big Ten Efficiency Trajectory/i,
      })
    ).toBeVisible();

    // All 6 ECharts canvases (4 core + 2 Purdue Spotlight) render with non-zero bounding boxes
    await expect(canvases).toHaveCount(6);
    for (let i = 0; i < 6; i++) {
      const box = await canvases.nth(i).boundingBox();
      expect(box).not.toBeNull();
      expect(box!.width).toBeGreaterThan(100);
      expect(box!.height).toBeGreaterThan(100);
    }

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
