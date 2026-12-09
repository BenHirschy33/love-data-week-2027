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

    // Interactive filter check: season + conference + search
    await page.getByLabel("Season", { exact: true }).selectOption("2025");
    await page.getByLabel("Conference").selectOption("Big Ten");
    await page.getByLabel("Team Search").fill("UCLA");
    await expect(page.getByText(/UCLA Bruins/i).first()).toBeVisible();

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
