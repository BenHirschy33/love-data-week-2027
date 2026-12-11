import { expect, test } from "@playwright/test";

const VIEWPORTS = [
  { name: "desktop", width: 1280, height: 800 },
  { name: "mobile", width: 375, height: 812 },
] as const;

test.describe("NCAAW 4-Tab Ranking & Bracket Lab App", () => {
  for (const vp of VIEWPORTS) {
    test(`navigates all 4 tabs with zero overflow/errors (${vp.name} ${vp.width}x${vp.height})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });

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

      const assertNoOverflow = async () => {
        const overflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth >
            document.documentElement.clientWidth
        );
        expect(overflow).toBe(false);
      };

      await page.goto("./");

      // Hero (no top-header Purdue jump button) & Sticky Active Recipe Bar
      await expect(
        page.getByRole("heading", {
          name: /Strictly Pre-Game Predictions — No Peeking Ahead/i,
        })
      ).toBeVisible();
      await expect(page.getByTestId("purdue-jump-button")).toHaveCount(0);
      await expect(page.getByTestId("active-recipe-bar")).toBeVisible();
      await assertNoOverflow();

      // Tab 1: Takeaways & Blind Spots
      await expect(
        page.getByRole("heading", {
          name: /Takeaways & Official Ranking Blind Spots/i,
        })
      ).toBeVisible();

      const tab1Canvas = page.locator("canvas").first();
      await expect(tab1Canvas).toBeVisible();
      const tab1Box = await tab1Canvas.boundingBox();
      expect(tab1Box).not.toBeNull();
      expect(tab1Box!.width).toBeGreaterThan(100);

      // Click "Explore Big Ten / Purdue ->" CTA in Tab 1 -> switches to Tab 3
      await page.getByTestId("explore-big-ten-purdue-cta").click();
      await expect(
        page.getByTestId("mispricing-explorer-section")
      ).toBeVisible();
      await expect(page.getByLabel(/2\. Conference/i)).toHaveValue("Big Ten");
      await expect(page.getByTestId("purdue-spotlight-section")).toBeVisible();
      // Switching to Tab 2 and back to Tab 3 does not replay the Tab 1 Purdue jump
      await page.getByRole("tab", { name: /^2\./ }).click();
      await page.getByRole("tab", { name: /^3\./ }).click();
      await expect(page.getByLabel(/2\. Conference/i)).toHaveValue("ALL");
      await assertNoOverflow();

      // Return to Tab 1 and click "Load Hole-Filling Recipe in Lab ->" -> switches to Tab 2
      await page.getByRole("tab", { name: /^1\./ }).click();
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

      // Context switcher: Full Season (Reg + Tourneys) is default (n=2,909), Regular Season (AP-Ranked) shows n=1,906
      await expect(
        page.getByRole("button", { name: "Full Season (Reg + Tourneys)", exact: true })
      ).toBeVisible();
      await expect(page.getByText("n=2,909", { exact: true })).toBeVisible();
      await page
        .getByRole("button", { name: "Regular Season (AP-Ranked)", exact: true })
        .click();
      await expect(page.getByText("n=1,906", { exact: true })).toBeVisible();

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
      await assertNoOverflow();

      // Tab 3: Explorer (Compare Against, Big Ten, Purdue, searchable selector)
      await page.getByRole("tab", { name: /^3\./ }).click();
      await expect(
        page.getByTestId("mispricing-explorer-section")
      ).toBeVisible();
      await page.getByTestId("big-ten-quick-fill").click();
      await expect(
        page.getByTestId("conference-mispricing-summary")
      ).toBeVisible();
      await page.getByTestId("purdue-quick-fill").click();
      await expect(page.getByTestId("purdue-spotlight-section")).toBeVisible();
      await page.getByRole("button", { name: /NCAA RPI/i }).click();
      await expect(
        page.getByRole("heading", { name: /Mispricing Breakdown vs\. NCAA RPI/i })
      ).toBeVisible();
      await assertNoOverflow();

      // Tab 4: Matchup Simulator (Filterable Notable Games + 20-Signal Attribution)
      await page.getByRole("tab", { name: /^4\./ }).click();
      await expect(page.getByTestId("notable-games-selector")).toBeVisible();
      await expect(page.getByTestId("attribution-table")).not.toContainText(
        "undefined"
      );
      await page.getByRole("button", { name: "Biggest Upsets" }).click();
      const gameSelect = page.getByLabel(/Select a Notable Historical Game/i);
      const secondOptionVal = await gameSelect
        .locator("option")
        .nth(1)
        .getAttribute("value");
      expect(secondOptionVal).toBeTruthy();
      await gameSelect.selectOption(secondOptionVal!);
      await expect(page.getByTestId("notable-game-result")).toBeVisible();

      await expect(page.getByTestId("four-system-strip")).toBeVisible();
      await expect(
        page.getByTestId("attribution-table").locator("tbody tr")
      ).toHaveCount(20);
      await page
        .getByRole("button", { name: /Top Drivers \(Active Weight > 0%\)/i })
        .click();
      const topDriversCount = await page
        .getByTestId("attribution-table")
        .locator("tbody tr")
        .count();
      expect(topDriversCount).toBeGreaterThan(0);
      expect(topDriversCount).toBeLessThan(20);
      await page.getByRole("button", { name: "All 20 Signals" }).click();
      await expect(
        page.getByTestId("attribution-table").locator("tbody tr")
      ).toHaveCount(20);
      await assertNoOverflow();

      // Collapsible methodology toggle
      await page
        .getByRole("button", { name: /Show Equations & Disclosures/i })
        .click();
      await expect(page.getByText(/AdjEM = AdjO - AdjD/i)).toBeVisible();
      await assertNoOverflow();

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    });
  }
});
