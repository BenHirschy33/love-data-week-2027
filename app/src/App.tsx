import { useState } from "react";
import { HeroSummary } from "./components/HeroSummary";
import { MatchupSimulator } from "./components/MatchupSimulator";
import { MethodologyFooter } from "./components/MethodologyFooter";
import { MispricingExplorer } from "./components/MispricingExplorer";
import { RankingLab } from "./components/RankingLab";
import { rankingLabData } from "./data/contracts";
import type { WeightMap } from "./types/data";
import { presetWeightsToPercent } from "./utils/rankingEngine";

export function App() {
  const [activeWeights, setActiveWeights] = useState<WeightMap>(() =>
    presetWeightsToPercent(rankingLabData.presets.ranked_and_tourney.weights)
  );
  const [activePresetId, setActivePresetId] = useState<string | null>(
    "ranked_and_tourney"
  );
  const [purdueJumpSignal, setPurdueJumpSignal] = useState(0);

  const handleJumpToPurdue = () => {
    setPurdueJumpSignal((prev) => prev + 1);
    document
      .getElementById("mispricing-explorer")
      ?.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <div className="min-h-screen bg-[#FAFAF7] text-[#0F172A]">
      <HeroSummary onJumpToPurdue={handleJumpToPurdue} />
      <main>
        <RankingLab
          weights={activeWeights}
          activePresetId={activePresetId}
          onChangeWeights={(next, pid) => {
            setActiveWeights(next);
            setActivePresetId(pid);
          }}
        />
        <MispricingExplorer
          activeWeights={activeWeights}
          purdueJumpSignal={purdueJumpSignal}
        />
        <MatchupSimulator activeWeights={activeWeights} />
      </main>
      <MethodologyFooter />
    </div>
  );
}

export default App;
