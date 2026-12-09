import { BenchmarkArena } from "./components/BenchmarkArena";
import { HeroSummary } from "./components/HeroSummary";
import { MatchupSimulator } from "./components/MatchupSimulator";
import { MethodologyFooter } from "./components/MethodologyFooter";
import { MispricingExplorer } from "./components/MispricingExplorer";

export function App() {
  return (
    <div className="min-h-screen bg-[#FAFAF7] text-[#0F172A]">
      <HeroSummary />
      <main>
        <MispricingExplorer />
        <BenchmarkArena />
        <MatchupSimulator />
      </main>
      <MethodologyFooter />
    </div>
  );
}

export default App;
