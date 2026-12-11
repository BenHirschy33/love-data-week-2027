import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MispricingExplorer } from "../../src/components/MispricingExplorer";
import { soloWeightMap } from "../../src/utils/rankingEngine";

vi.mock("../../src/components/EChart", () => ({
  EChart: ({ ariaLabel }: { ariaLabel?: string }) => (
    <div data-testid="mock-echart" aria-label={ariaLabel} />
  ),
}));

afterEach(() => {
  cleanup();
});

async function renderLoadedExplorer(
  props: React.ComponentProps<typeof MispricingExplorer> = {}
) {
  const res = render(<MispricingExplorer {...props} />);
  await waitFor(() => {
    const teamSelect = screen.getByLabelText(
      /3\. Eligible Team/i
    ) as HTMLSelectElement;
    expect(teamSelect.options.length).toBeGreaterThan(300);
  });
  return res;
}

describe("MispricingExplorer", () => {
  it("renders 2026 All D1 by default with Season, Pool, Conference, and Eligible Team controls", async () => {
    await renderLoadedExplorer();

    const seasonSelect = screen.getByLabelText(
      /1\. Season/i
    ) as HTMLSelectElement;
    expect(seasonSelect.value).toBe("2026");

    const confSelect = screen.getByLabelText(
      /2\. Conference/i
    ) as HTMLSelectElement;
    expect(confSelect.value).toBe("ALL");

    const teamSelect = screen.getByLabelText(
      /3\. Eligible Team/i
    ) as HTMLSelectElement;
    expect(teamSelect.options.length).toBeGreaterThan(300);
    expect(teamSelect.value).toBe("");
    expect(teamSelect.options[0].text).toBe("All Teams (no team selected)");
    expect(teamSelect.options[1].text).toContain("Custom #1 vs. Baseline #");

    expect(
      screen.queryByTestId("conference-mispricing-summary")
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("purdue-spotlight-section")
    ).not.toBeInTheDocument();

    const profile = screen.getByTestId("team-mispricing-profile");
    expect(
      within(profile).getByTestId("team-profile-empty-state")
    ).toBeInTheDocument();
    expect(profile).toHaveTextContent(/No team selected/i);

    fireEvent.change(teamSelect, { target: { value: teamSelect.options[1].value } });
    const scoreMatch = profile.textContent?.match(
      /Custom Rank \(Score\)#\d+\s*\((\d+\.\d+)\)/
    );
    expect(scoreMatch).not.toBeNull();
    const compositeScore = Number(scoreMatch![1]);
    expect(compositeScore).toBeGreaterThan(10);
    expect(compositeScore).toBeLessThanOrEqual(100);
  });

  it("renders Conference Mispricing Summary and filters Eligible Team dropdown when a conference is selected", async () => {
    await renderLoadedExplorer();

    const confSelect = screen.getByLabelText(/2\. Conference/i);
    fireEvent.change(confSelect, { target: { value: "SEC" } });

    const summary = screen.getByTestId("conference-mispricing-summary");
    expect(summary).toHaveTextContent("SEC Mispricing Summary (2026)");
    expect(summary).toHaveTextContent("Median Custom vs. Baseline");
    expect(summary).toHaveTextContent("Avg Homegrown Returning %");
    expect(summary).toHaveTextContent("Avg Transfer Share %");

    const teamSelect = screen.getByLabelText(
      /3\. Eligible Team/i
    ) as HTMLSelectElement;
    expect(teamSelect.options.length).toBeGreaterThan(5);
    expect(teamSelect.options.length).toBeLessThan(30);
  });

  it("updates Team Mispricing & Ingredient Profile when selecting a team from Eligible Team dropdown", async () => {
    await renderLoadedExplorer();

    const confSelect = screen.getByLabelText(/2\. Conference/i);
    fireEvent.change(confSelect, { target: { value: "Big Ten" } });

    const teamSelect = screen.getByLabelText(
      /3\. Eligible Team/i
    ) as HTMLSelectElement;
    const purdueOption = Array.from(teamSelect.options).find((o) =>
      o.text.includes("Purdue Boilermakers")
    );
    expect(purdueOption).toBeDefined();

    fireEvent.change(teamSelect, { target: { value: purdueOption!.value } });

    const profile = screen.getByTestId("team-mispricing-profile");
    expect(profile).toHaveTextContent("Purdue Boilermakers");
    expect(profile).toHaveTextContent("Roster Continuity & Usage Shares");
    expect(profile).toHaveTextContent("Returning");
    expect(profile).toHaveTextContent("Transfer");
    expect(profile).toHaveTextContent("Bench Share");
    expect(profile).toHaveTextContent("Top-1 Scorer Share");

    await waitFor(() => {
      expect(
        screen.getByTestId("purdue-spotlight-section")
      ).toHaveTextContent(/2026 Purdue Record/i);
    });
  });

  it("jumps to 2026 Big Ten Purdue Boilermakers and renders inline PurdueSpotlight on Purdue quick-pick click", async () => {
    await renderLoadedExplorer();

    fireEvent.change(screen.getByLabelText(/1\. Season/i), {
      target: { value: "2024" },
    });
    fireEvent.click(screen.getByRole("button", { name: "AP Top 25" }));

    fireEvent.click(screen.getByTestId("purdue-quick-fill"));

    expect(
      (screen.getByLabelText(/1\. Season/i) as HTMLSelectElement).value
    ).toBe("2026");
    expect(
      (screen.getByLabelText(/2\. Conference/i) as HTMLSelectElement).value
    ).toBe("Big Ten");
    expect(
      (screen.getByLabelText(/3\. Eligible Team/i) as HTMLSelectElement).value
    ).toBe("2026-2509");

    await waitFor(() => {
      const spotlight = screen.getByTestId("purdue-spotlight-section");
      expect(spotlight).toBeInTheDocument();
      expect(
        within(spotlight).getByRole("heading", {
          name: /Purdue & Big Ten Efficiency Trajectory/i,
        })
      ).toBeInTheDocument();
    });
  });

  it("switches to Big Ten conference view on Big Ten quick-pick click and supports team search", async () => {
    await renderLoadedExplorer();

    fireEvent.click(screen.getByTestId("big-ten-quick-fill"));
    expect(
      (screen.getByLabelText(/2\. Conference/i) as HTMLSelectElement).value
    ).toBe("Big Ten");
    expect(
      screen.getByTestId("conference-mispricing-summary")
    ).toHaveTextContent("Big Ten Mispricing Summary (2026)");

    const bigTenTeamSelect = screen.getByLabelText(
      /3\. Eligible Team/i
    ) as HTMLSelectElement;
    expect(bigTenTeamSelect.value).toBe("");
    expect(bigTenTeamSelect.options[0].text).toBe(
      "All Teams (no team selected)"
    );
    const profileAfterBigTen = screen.getByTestId("team-mispricing-profile");
    expect(
      within(profileAfterBigTen).getByTestId("team-profile-empty-state")
    ).toBeInTheDocument();
    expect(profileAfterBigTen).not.toHaveTextContent("Iowa Hawkeyes");

    // Searchable team selector works with Conference = ALL
    fireEvent.change(screen.getByLabelText(/2\. Conference/i), {
      target: { value: "ALL" },
    });
    const searchInput = screen.getByLabelText(/Search eligible team/i);
    fireEvent.change(searchInput, { target: { value: "UConn" } });
    const teamSelect = screen.getByLabelText(
      /3\. Eligible Team/i
    ) as HTMLSelectElement;
    expect(teamSelect.options.length).toBe(2);
    expect(teamSelect.options[1].text).toContain("UConn Huskies");
  });

  it("dynamically recomputes baseline ranks and mispricing gaps when Compare Against changes", async () => {
    await renderLoadedExplorer();
    const table = screen.getByTestId("explorer-mispricing-table");
    const initialText = table.textContent;

    fireEvent.click(screen.getByRole("button", { name: /NCAA RPI/i }));
    expect(table.textContent).not.toBe(initialText);
    expect(
      screen.getByRole("heading", { name: /Mispricing Breakdown vs\. NCAA RPI/i })
    ).toBeInTheDocument();
  });

  it("responds to purdueJumpSignal increments from parent and notifies handler", async () => {
    const onHandled = vi.fn();
    const { rerender } = await renderLoadedExplorer({
      purdueJumpSignal: 0,
      onPurdueJumpHandled: onHandled,
    });
    expect(
      screen.queryByTestId("purdue-spotlight-section")
    ).not.toBeInTheDocument();

    rerender(
      <MispricingExplorer
        purdueJumpSignal={1}
        onPurdueJumpHandled={onHandled}
      />
    );
    expect(onHandled).toHaveBeenCalledTimes(1);
    expect(
      (screen.getByLabelText(/2\. Conference/i) as HTMLSelectElement).value
    ).toBe("Big Ten");
    expect(
      (screen.getByLabelText(/3\. Eligible Team/i) as HTMLSelectElement).value
    ).toBe("2026-2509");
    await waitFor(() => {
      expect(
        screen.getByTestId("purdue-spotlight-section")
      ).toBeInTheDocument();
    });
  });

  it("re-ranks teams live when activeWeights prop changes", async () => {
    const { rerender } = await renderLoadedExplorer();
    const teamSelect = screen.getByLabelText(
      /3\. Eligible Team/i
    ) as HTMLSelectElement;
    const initialTopTeam = teamSelect.options[1].text;

    rerender(
      <MispricingExplorer activeWeights={soloWeightMap("bench_depth")} />
    );
    const updatedTopTeam = (
      screen.getByLabelText(/3\. Eligible Team/i) as HTMLSelectElement
    ).options[1].text;

    expect(updatedTopTeam).not.toBe(initialTopTeam);
  });

  it("supports 2017-2023 seasons and NCAA Tournament Field pool", async () => {
    await renderLoadedExplorer();

    fireEvent.click(
      screen.getByRole("button", { name: "NCAA Tournament Field" })
    );
    fireEvent.change(screen.getByLabelText(/1\. Season/i), {
      target: { value: "2019" },
    });

    const teamSelect = screen.getByLabelText(
      /3\. Eligible Team/i
    ) as HTMLSelectElement;
    expect(teamSelect.options.length).toBe(65);
  });
});
