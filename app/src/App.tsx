import { useState } from "react";
import { HeroSummary } from "./components/HeroSummary";
import { MatchupSimulator } from "./components/MatchupSimulator";
import { MethodologyFooter } from "./components/MethodologyFooter";
import { MispricingExplorer } from "./components/MispricingExplorer";
import { RankingLab } from "./components/RankingLab";
import { TabShell, type AppTabId } from "./components/TabShell";
import { TakeawaysTab } from "./components/TakeawaysTab";
import { rankingLabData } from "./data/contracts";
import type { WeightMap } from "./types/data";
import { presetWeightsToPercent } from "./utils/rankingEngine";

const INITIAL_PRESET_ID = "overall_all_in";
const INITIAL_PRESET =
  rankingLabData.presets.regular_season[INITIAL_PRESET_ID];

export function App() {
  const [activeTab, setActiveTab] = useState<AppTabId>("takeaways");
  const [activeWeights, setActiveWeights] = useState<WeightMap>(() =>
    presetWeightsToPercent(INITIAL_PRESET.weights)
  );
  const [activePresetId, setActivePresetId] = useState<string | null>(
    INITIAL_PRESET_ID
  );
  const [recipeLabel, setRecipeLabel] = useState<string>(INITIAL_PRESET.label);
  const [purdueJumpSignal, setPurdueJumpSignal] = useState(0);

  const handleJumpToPurdue = () => {
    setPurdueJumpSignal((prev) => prev + 1);
    setActiveTab("explorer");
  };

  const handleLoadRecipeInLab = (weights: WeightMap, label: string) => {
    setActiveWeights(weights);
    setActivePresetId(null);
    setRecipeLabel(label);
    setActiveTab("lab");
  };

  return (
    <div className="min-h-screen bg-[#FAFAF7] text-[#0F172A]">
      <HeroSummary />
      <TabShell
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        activeWeights={activeWeights}
        recipeLabel={recipeLabel}
      />
      <main>
        {activeTab === "takeaways" && (
          <TakeawaysTab
            onLoadRecipeInLab={handleLoadRecipeInLab}
            onExploreBigTenPurdue={handleJumpToPurdue}
          />
        )}
        {activeTab === "lab" && (
          <RankingLab
            weights={activeWeights}
            activePresetId={activePresetId}
            onChangeWeights={(next, pid, label) => {
              setActiveWeights(next);
              setActivePresetId(pid);
              if (label) {
                setRecipeLabel(label);
              } else if (pid === null) {
                setRecipeLabel("Custom Recipe");
              }
            }}
          />
        )}
        {activeTab === "explorer" && (
          <MispricingExplorer
            activeWeights={activeWeights}
            purdueJumpSignal={purdueJumpSignal}
            onPurdueJumpHandled={() => setPurdueJumpSignal(0)}
          />
        )}
        {activeTab === "simulator" && (
          <MatchupSimulator activeWeights={activeWeights} />
        )}
      </main>
      <MethodologyFooter />
    </div>
  );
}

export default App;
