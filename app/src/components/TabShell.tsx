import type { WeightMap } from "../types/data";
import { computeGroupTotals } from "../utils/rankingEngine";

export type AppTabId = "takeaways" | "lab" | "explorer" | "simulator";

export const APP_TABS: readonly { id: AppTabId; label: string; shortLabel: string }[] = [
  { id: "takeaways", label: "1. Takeaways & Blind Spots", shortLabel: "1. Takeaways" },
  { id: "lab", label: "2. Ranking & Bracket Lab", shortLabel: "2. Ranking Lab" },
  { id: "explorer", label: "3. Explorer", shortLabel: "3. Explorer" },
  { id: "simulator", label: "4. Matchup Simulator", shortLabel: "4. Simulator" },
];

export interface TabShellProps {
  activeTab: AppTabId;
  onSelectTab: (tab: AppTabId) => void;
  activeWeights: WeightMap;
  recipeLabel: string;
}

export function TabShell({
  activeTab,
  onSelectTab,
  activeWeights,
  recipeLabel,
}: TabShellProps) {
  const totals = computeGroupTotals(activeWeights);

  return (
    <div className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-2 py-2.5 lg:flex-row lg:items-center lg:justify-between">
          <nav
            aria-label="Primary sections"
            role="tablist"
            className="flex flex-wrap items-center gap-1.5"
          >
            {APP_TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => onSelectTab(tab.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition sm:text-sm ${
                    isActive
                      ? "bg-[#0F172A] text-white shadow-sm"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200 hover:text-slate-900"
                  }`}
                >
                  <span className="hidden sm:inline">{tab.label}</span>
                  <span className="sm:hidden">{tab.shortLabel}</span>
                </button>
              );
            })}
          </nav>

          <div
            data-testid="active-recipe-bar"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-[#FFFBEB] px-3 py-1.5 text-xs"
          >
            <div className="flex items-center gap-2">
              <span className="font-semibold uppercase tracking-wider text-amber-800">
                Active Recipe:
              </span>
              <span className="font-bold text-slate-900">{recipeLabel}</span>
            </div>
            <div className="flex items-center gap-1.5 font-mono text-[11px] text-slate-700">
              <span>Official {totals.official.toFixed(0)}%</span>
              <span className="text-slate-400">·</span>
              <span>Stats {totals.stats.toFixed(0)}%</span>
              <span className="text-slate-400">·</span>
              <span>Intangibles {totals.intangibles.toFixed(0)}%</span>
            </div>
            {activeTab !== "lab" && (
              <button
                type="button"
                onClick={() => onSelectTab("lab")}
                className="rounded border border-amber-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
              >
                Edit in Lab
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
