import type {
  BracketTree,
  BracketTreesContract,
  WeightMap,
} from "../types/data";
import { INGREDIENT_ORDER } from "./rankingEngine";

export interface SeasonBracketEvaluation {
  season: number;
  modalScore: number;
  expectedScore: number;
  modalAccuracy: number;
  championProb: number;
  championHit: boolean;
}

export interface BracketEvaluationResult {
  nTournaments: number;
  avgBracketScore: number;
  expectedBracketPoints: number;
  roundAccuracy: Record<string, number>;
  championsPredicted: number;
  meanChampionProb: number;
  perSeason: SeasonBracketEvaluation[];
}

const ROUND_ORDER = [
  "First Four",
  "Round of 64",
  "Round of 32",
  "Sweet 16",
  "Elite 8",
  "Final Four",
  "Championship",
] as const;

function evaluateSingleTree(
  tree: BracketTree,
  wFrac: number[],
  logitScale: number,
  roundTotals: Record<string, { correct: number; total: number }>
): SeasonBracketEvaluation {
  const teamScores = new Map<number, number>();
  for (const team of Object.values(tree.teams)) {
    let score = 0;
    for (let i = 0; i < INGREDIENT_ORDER.length; i += 1) {
      score += (team.z[i] ?? 0) * wFrac[i];
    }
    teamScores.set(team.team_id, score);
  }

  // Nodes are ordered bottom-up (leaves first), but sort by node_id to be safe.
  const orderedNodes = [...tree.nodes].sort((a, b) => a.node_id - b.node_id);
  const distByNode = new Map<number, Map<number, number>>();
  const modalByNode = new Map<number, number>();

  let expectedScore = 0;
  let modalScore = 0;
  let modalCorrect = 0;

  for (const node of orderedNodes) {
    const leftDist =
      node.left_child === null
        ? new Map<number, number>(
            node.left_team_id !== null ? [[node.left_team_id, 1]] : []
          )
        : (distByNode.get(node.left_child) ?? new Map<number, number>());

    const rightDist =
      node.right_child === null
        ? new Map<number, number>(
            node.right_team_id !== null ? [[node.right_team_id, 1]] : []
          )
        : (distByNode.get(node.right_child) ?? new Map<number, number>());

    const curDist = new Map<number, number>();

    for (const [lt, lp] of leftDist) {
      const scoreL = teamScores.get(lt) ?? 0;
      for (const [rt, rp] of rightDist) {
        const scoreR = teamScores.get(rt) ?? 0;
        const logit = Math.max(
          -12,
          Math.min(12, logitScale * (scoreL - scoreR))
        );
        const pLeft = 1 / (1 + Math.exp(-logit));
        const joint = lp * rp;
        curDist.set(lt, (curDist.get(lt) ?? 0) + joint * pLeft);
        curDist.set(rt, (curDist.get(rt) ?? 0) + joint * (1 - pLeft));
      }
    }

    distByNode.set(node.node_id, curDist);

    const actualProb = curDist.get(node.actual_winner_id) ?? 0;
    expectedScore += actualProb * node.points;

    const leftModal =
      node.left_child === null
        ? node.left_team_id
        : (modalByNode.get(node.left_child) ?? null);
    const rightModal =
      node.right_child === null
        ? node.right_team_id
        : (modalByNode.get(node.right_child) ?? null);

    let modalWinner = -1;
    if (leftModal !== null && rightModal !== null) {
      const scoreL = teamScores.get(leftModal) ?? 0;
      const scoreR = teamScores.get(rightModal) ?? 0;
      modalWinner = scoreL >= scoreR ? leftModal : rightModal;
    } else {
      modalWinner = leftModal ?? rightModal ?? -1;
    }
    if (modalWinner !== -1) {
      modalByNode.set(node.node_id, modalWinner);
    }

    const isHit = modalWinner === node.actual_winner_id;
    if (isHit) {
      modalCorrect += 1;
      modalScore += node.points;
    }

    const rt = roundTotals[node.round_label] ?? { correct: 0, total: 0 };
    rt.total += 1;
    if (isHit) rt.correct += 1;
    roundTotals[node.round_label] = rt;
  }

  const rootDist = distByNode.get(tree.root_node_id);
  const championProb = rootDist?.get(tree.champion_team_id) ?? 0;
  const modalChamp = modalByNode.get(tree.root_node_id) ?? -1;

  return {
    season: tree.season,
    modalScore,
    expectedScore,
    modalAccuracy: orderedNodes.length > 0 ? modalCorrect / orderedNodes.length : 0,
    championProb,
    championHit: modalChamp === tree.champion_team_id,
  };
}

/**
 * Exact Tree DP evaluator over `rankingLabData.bracket_trees` (`n = 8` NCAA
 * tournaments, 2018–2026). Computes exact expected ESPN bracket points (out
 * of 1,920), modal bracket score, round-by-round accuracy, and champion hit
 * rate in under 0.5 ms.
 */
export function evaluateBracketTrees(
  bracketTrees: BracketTreesContract,
  weights: WeightMap,
  logitScale = 1.35
): BracketEvaluationResult {
  const wFrac = INGREDIENT_ORDER.map((id) => (weights[id] ?? 0) / 100);
  const roundTotals: Record<string, { correct: number; total: number }> = {};
  const perSeason: SeasonBracketEvaluation[] = [];

  for (const season of bracketTrees.seasons) {
    const tree = bracketTrees.trees[String(season)];
    if (!tree) continue;
    perSeason.push(evaluateSingleTree(tree, wFrac, logitScale, roundTotals));
  }

  const nTournaments = perSeason.length;
  if (nTournaments === 0) {
    return {
      nTournaments: 0,
      avgBracketScore: 0,
      expectedBracketPoints: 0,
      roundAccuracy: {},
      championsPredicted: 0,
      meanChampionProb: 0,
      perSeason: [],
    };
  }

  const avgBracketScore =
    perSeason.reduce((s, x) => s + x.modalScore, 0) / nTournaments;
  const expectedBracketPoints =
    perSeason.reduce((s, x) => s + x.expectedScore, 0) / nTournaments;
  const championsPredicted = perSeason.filter((x) => x.championHit).length;
  const meanChampionProb =
    perSeason.reduce((s, x) => s + x.championProb, 0) / nTournaments;

  const roundAccuracy: Record<string, number> = {};
  for (const label of ROUND_ORDER) {
    const entry = roundTotals[label];
    if (entry && entry.total > 0) {
      roundAccuracy[label] = entry.correct / entry.total;
    }
  }
  for (const [label, entry] of Object.entries(roundTotals)) {
    if (!(label in roundAccuracy) && entry.total > 0) {
      roundAccuracy[label] = entry.correct / entry.total;
    }
  }

  return {
    nTournaments,
    avgBracketScore,
    expectedBracketPoints,
    roundAccuracy,
    championsPredicted,
    meanChampionProb,
    perSeason,
  };
}
