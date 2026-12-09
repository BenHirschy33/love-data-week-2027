import { useState } from "react";
import { BenchmarkArena } from "./components/BenchmarkArena";
import { HeroSummary } from "./components/HeroSummary";
import { MatchupSimulator } from "./components/MatchupSimulator";
import { MethodologyFooter } from "./components/MethodologyFooter";
import { MispricingExplorer } from "./components/MispricingExplorer";
import { PurdueSpotlight } from "./components/PurdueSpotlight";

export function App() {
  const [spotlightOpen, setSpotlightOpen] = useState(false);

  return (
    <div className="min-h-screen bg-[#FAFAF7] text-[#0F172A]">
      <HeroSummary
        spotlightOpen={spotlightOpen}
        onToggleSpotlight={() => setSpotlightOpen((prev) => !prev)}
      />
      <main>
        {spotlightOpen && <PurdueSpotlight />}
        <MispricingExplorer />
        <BenchmarkArena />
        <MatchupSimulator />
      </main>
      <MethodologyFooter />
    </div>
  );
}

export default App;
