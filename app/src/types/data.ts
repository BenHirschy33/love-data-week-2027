export interface CalibrationBin {
  bin_index: number;
  bin_lower: number;
  bin_upper: number;
  empirical_win_rate: number | null;
  mean_pred_prob: number | null;
  n_games: number;
}

export interface DisagreementStats {
  ap_seed_win_rate: number;
  disagreement_rate: number;
  model_win_rate: number;
  n_disagreements: number;
}

export interface ModelMetrics {
  accuracy: number;
  brier_score: number;
  calibration_curve: CalibrationBin[];
  disagreement_vs_ap_seed: DisagreementStats | null;
  log_loss: number;
  n_games: number;
  spread_mae: number;
}

export interface CohortEvaluation {
  models: Record<string, ModelMetrics>;
  n_games: number;
}

export interface BartTorvikSeasonCorrelation {
  n_matched_teams: number;
  p_value: number;
  spearman_rho_adj_em: number;
}

export interface BartTorvikReference {
  available: boolean;
  is_season_end_snapshot: boolean;
  ncaa_tournament_snapshot_eval: {
    accuracy: number;
    n_games: number;
  };
  season_rank_correlation: Record<string, BartTorvikSeasonCorrelation>;
  seasons_loaded: number[];
  snapshot_type: string;
}

export interface IngameVsPregameTest {
  abs_corr_delta_ci_95: [number, number];
  abs_corr_delta_ingame_minus_pregame: number;
  available: boolean;
  ingame_top1_diff_corr_with_win: number;
  n_games: number;
  pregame_top1_diff_corr_with_win: number;
}

export interface PairedBootstrapTest {
  brier_ci_95: [number, number];
  brier_p_value: number;
  delta_brier: number;
  delta_log_loss: number;
  log_loss_ci_95: [number, number];
  log_loss_p_value: number;
  n_games: number;
}

export interface ConferenceBiasEntry {
  actual_win_rate: number;
  bias: number;
  conference_id: number;
  conference_name: string;
  expected_win_rate: number;
  n_team_games: number;
}

export interface SignalAttributionEntry {
  edge_ci_95: [number, number];
  group: string;
  key: string;
  label: string;
  mean_standardized_edge: number;
  n_upsets: number;
  pregame_catch_rate: number;
}

export interface SeedTierUpsetEntry {
  n_games: number;
  n_upsets: number;
  tier: string;
  upset_rate: number;
}

export type BlindSpotSystemKey = "ap_seed" | "net_wab" | "ncaa_rpi" | "elo";

export interface BlindSpotSystem {
  accuracy: number;
  brier_score: number;
  conference_bias: ConferenceBiasEntry[];
  confidence_error: number;
  ece: number;
  hole_filling_weight_map: Record<string, number>;
  label: string;
  n_games: number;
  n_upsets: number;
  signal_attribution: SignalAttributionEntry[];
  system_key: BlindSpotSystemKey;
  upset_by_seed_tier: SeedTierUpsetEntry[];
  upset_rate: number;
}

export interface BlindSpotDiagnostics {
  signal_keys: string[];
  systems: Record<BlindSpotSystemKey, BlindSpotSystem>;
}

export interface SummaryAndDiagnostics {
  barttorvik_reference: BartTorvikReference;
  blind_spot_diagnostics: BlindSpotDiagnostics;
  cohorts: Record<string, CohortEvaluation>;
  eval_seasons: number[];
  hypothesis_tests: {
    ingame_vs_pregame_top1_share_ncaa_18_26: IngameVsPregameTest;
    paired_bootstrap: Record<string, PairedBootstrapTest>;
  };
  tourney_eval_seasons: number[];
}

/** Compatibility alias for legacy components. */
export type BenchmarkSummary = SummaryAndDiagnostics;

export type ValuationLabel =
  | "undervalued"
  | "fairly_valued"
  | "overvalued"
  | "unranked";

export type IngredientId =
  // Group A: Official Rankings (4)
  | "ap_seed_prior"
  | "net_wab"
  | "ncaa_rpi"
  | "elo_rating"
  // Group B: On-Court Stats (6)
  | "win_pct"
  | "off_eff"
  | "def_eff"
  | "efg_margin"
  | "turnover_margin"
  | "reb_ftr_edge"
  // Group C: Context & Intangibles (10)
  | "sos"
  | "road_neutral_win_pct"
  | "clutch_win_pct"
  | "march_pedigree"
  | "momentum_last10"
  | "consistency"
  | "bench_depth"
  | "star_reliance"
  | "homegrown_returning"
  | "transfer_experience";

export type IngredientGroup = "official" | "stats" | "intangibles";

export type WeightMap = Record<IngredientId, number>;

export interface IngredientMeta {
  key: IngredientId;
  label: string;
  group: IngredientGroup;
  description: string;
  direction: string;
  raw_col: string;
}

export type RankingContextId =
  | "regular_season"
  | "conference_tournaments"
  | "march_madness"
  | "full_season";

export type EvalGameContextCode = "rs" | "ct" | "mm";

export interface RankingPresetMetrics {
  n_games?: number;
  accuracy?: number | null;
  brier_score?: number | null;
  log_loss?: number | null;
  disagreement_rate?: number | null;
  disagreement_win_rate?: number | null;
  mc_mean_espn_score?: number;
  mean_champion_prob?: number;
  mean_expected_espn_score?: number;
  mean_modal_accuracy?: number;
  mean_modal_espn_score?: number;
  n_champions?: number;
  n_sims?: number;
  n_tournaments?: number;
  round_accuracy?: Record<string, number>;
  per_season?: Array<{
    champion_prob: number;
    exact_expected_espn_score: number;
    modal_accuracy: number;
    modal_espn_score: number;
    n_games: number;
    round_accuracy: Record<string, number>;
    season: number;
  }>;
}

export interface RankingPreset {
  label: string;
  description: string;
  weights: WeightMap;
  metrics: RankingPresetMetrics;
  ranked_subcohort?: RankingPresetMetrics;
  walkforward_metrics?: RankingPresetMetrics;
}

export interface SoloBenchmark {
  regular_season: RankingPresetMetrics;
  regular_season_ranked: RankingPresetMetrics;
  conference_tournaments: RankingPresetMetrics;
  march_madness: RankingPresetMetrics;
}

export interface EvalGameRow {
  ap: number;
  c: EvalGameContextCode;
  d: number[];
  h: number;
  p: number;
  s: number;
  y: 0 | 1;
}

export interface ConfTourneyBreakdownRow {
  accuracy: number;
  brier_score: number;
  conference_id: number;
  conference_name: string;
  n_games: number;
}

export interface BracketTreeNode {
  actual_winner_id: number;
  depth: number;
  game_date: string;
  game_id: number;
  left_child: number | null;
  left_team_id: number | null;
  node_id: number;
  points: number;
  right_child: number | null;
  right_team_id: number | null;
  round_label: string;
}

export interface BracketTreeTeam {
  seed: number | null;
  team_id: number;
  team_name: string;
  z: number[];
}

export interface BracketTree {
  champion_team_id: number;
  n_games: number;
  nodes: BracketTreeNode[];
  root_node_id: number;
  season: number;
  teams: Record<string, BracketTreeTeam>;
}

export interface BracketTreesContract {
  n_tournaments: number;
  seasons: number[];
  total_games: number;
  trees: Record<string, BracketTree>;
}

export interface RankingLabContract {
  eval_seasons: number[];
  calibration: {
    logit_scale: number;
    hca_coef: number;
  };
  ingredients: IngredientMeta[];
  presets: Record<
    Exclude<RankingContextId, "full_season">,
    Record<string, RankingPreset>
  >;
  solo_benchmarks: Record<IngredientId, SoloBenchmark>;
  conf_tourney_breakdown: ConfTourneyBreakdownRow[];
  eval_games: EvalGameRow[];
  bracket_trees: BracketTreesContract;
}

export interface TeamSeasonRecord {
  abbreviation: string | null;
  adj_d: number;
  adj_em: number;
  adj_em_rank: number;
  adj_o: number;
  ap_seed_rank: number | null;
  bench_points_share: number | null;
  conference: string | null;
  elo_rank: number | null;
  final_losses: number;
  final_wins: number;
  human_rank_equiv: number | null;
  losses: number;
  made_ncaa_tournament: boolean;
  mispricing_gap: number | null;
  ncaa_seed: number | null;
  net_eff_std: number | null;
  net_wab_rank: number | null;
  pcts: number[];
  returning_pts_share: number | null;
  rpi_rank: number | null;
  season: number;
  sos: number;
  team_id: number;
  team_name: string;
  top1_scoring_share: number | null;
  transfer_pts_share: number | null;
  valuation: ValuationLabel;
  win_pct: number | null;
  win_pct_rank: number | null;
  wins: number;
  // Optional compatibility fields for existing Wave 2 components
  ap_rank?: number | null;
  logo?: string | null;
  newcomer_pts_share?: number | null;
  ingredient_percentiles?: Partial<Record<IngredientId, number>>;
  source?: "team_seasons" | "purdue_spotlight";
}

export interface TeamSeasonsContract {
  all_seasons: number[];
  eval_seasons: number[];
  ingredient_order: IngredientId[];
  teams: TeamSeasonRecord[];
}

export interface NotableGame {
  ap_seed_home_prob: number;
  away_adj_em: number;
  away_rank_or_seed: number;
  away_score: number;
  away_team: string;
  context: string;
  disagreement: boolean;
  elo_home_prob: number;
  ensemble_home_prob: number;
  game_date: string;
  game_id: number;
  home_adj_em: number;
  home_rank_or_seed: number;
  home_score: number;
  home_team: string;
  hybrid_roster_home_prob: number;
  is_ncaa_tournament: boolean;
  ncaa_rpi_home_prob: number;
  net_wab_home_prob: number;
  round_label: string;
  season: number;
  sos_eff_home_prob: number;
  upset: boolean;
  winner: "home" | "away" | string;
}

export interface NotableGamesContract {
  eval_seasons: number[];
  games: NotableGame[];
  n_games: number;
  tourney_eval_seasons: number[];
}

/** Compatibility alias for legacy components. */
export type MispricingMatchup = NotableGame;

export interface BigTenTeamEntry {
  adj_d: number;
  adj_em: number;
  adj_o: number;
  losses: number;
  made_ncaa_tournament: boolean;
  sos: number;
  team_id: number;
  team_name: string;
  wins: number;
}

export interface PurdueDetail extends BigTenTeamEntry {
  adj_em_rank: number;
  bench_points_share: number;
  big_ten_rank: number;
  efg_def: number;
  efg_off: number;
  ftr_off: number;
  net_eff_std: number;
  orb_off: number;
  scoring_hhi: number;
  top1_scoring_share: number;
  top2_scoring_share: number;
  tov_def: number;
  tov_off: number;
  win_pct: number;
}

export interface PurdueSeasonEntry {
  big_ten_benchmarks: {
    b10_median_adj_d: number;
    b10_median_adj_em: number;
    b10_median_adj_o: number;
    b10_ncaa_tourney_mean_adj_em: number | null;
    b10_ncaa_tourney_min_adj_em: number | null;
    n_ncaa_tourney_teams: number;
    n_teams: number;
  };
  big_ten_teams: BigTenTeamEntry[];
  purdue: PurdueDetail;
  season: number;
}

export interface PurdueSpotlightContract {
  conference_id: number;
  conference_name: string;
  seasons: PurdueSeasonEntry[];
  team_id: number;
  team_name: string;
}
