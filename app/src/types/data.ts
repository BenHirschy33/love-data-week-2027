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

export interface BenchmarkSummary {
  barttorvik_reference: BartTorvikReference;
  cohorts: Record<string, CohortEvaluation>;
  eval_seasons: number[];
  hypothesis_tests: {
    ingame_vs_pregame_top1_share_ncaa_18_26: IngameVsPregameTest;
    paired_bootstrap: Record<string, PairedBootstrapTest>;
  };
  tourney_eval_seasons: number[];
}

export type ValuationLabel =
  | "undervalued"
  | "fairly_valued"
  | "overvalued"
  | "unranked";

export type IngredientId =
  | "ap_seed_prior"
  | "win_pct"
  | "off_eff"
  | "def_eff"
  | "sos"
  | "consistency"
  | "bench_depth"
  | "star_power"
  | "homegrown_returning"
  | "transfer_experience";

export type WeightMap = Record<IngredientId, number>;

export interface IngredientMeta {
  key: IngredientId;
  label: string;
  category: string;
  description: string;
  direction: string;
  raw_col: string;
}

export interface RankingPresetMetrics {
  n_games: number;
  accuracy: number | null;
  brier_score: number | null;
  log_loss: number | null;
  disagreement_rate: number | null;
  disagreement_win_rate: number | null;
}

export interface RankingPreset {
  label: string;
  description: string;
  weights: WeightMap;
  metrics: RankingPresetMetrics;
}

export interface SoloBenchmark {
  ranked_and_tourney: RankingPresetMetrics;
  march_madness: RankingPresetMetrics;
}

export interface EvalGameRow {
  season: number;
  is_tourney: boolean;
  is_power_conf: boolean;
  hca: number;
  home_win: 0 | 1;
  ap_seed_home_prob: number;
  d: number[];
}

export interface RankingLabContract {
  eval_seasons: number[];
  calibration: {
    logit_scale: number;
    hca_coef: number;
  };
  ingredients: IngredientMeta[];
  presets: Record<string, RankingPreset>;
  solo_benchmarks: Record<IngredientId, SoloBenchmark>;
  eval_games: EvalGameRow[];
}

export interface TeamSeasonRecord {
  abbreviation: string | null;
  adj_d: number;
  adj_em: number;
  adj_em_rank: number;
  adj_o: number;
  ap_rank: number | null;
  avg_d1_experience: number | null;
  bench_points_share: number | null;
  bt_adj_em_snapshot: number | null;
  bt_rank_snapshot: number | null;
  conference: string | null;
  human_rank_equiv: number | null;
  ingredient_percentiles: Record<IngredientId, number>;
  logo: string | null;
  losses: number;
  made_ncaa_tournament?: boolean;
  mispricing_gap: number | null;
  ncaa_seed: number | null;
  net_eff_std: number | null;
  newcomer_pts_share: number | null;
  returning_pts_share: number | null;
  scoring_hhi: number | null;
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
  source?: "team_seasons" | "purdue_spotlight";
}

export interface TeamSeasonsContract {
  all_seasons?: number[];
  eval_seasons: number[];
  teams: TeamSeasonRecord[];
}

export interface MispricingMatchup {
  ap_seed_correct: boolean;
  ap_seed_home_prob: number;
  away_adj_em: number;
  away_rank_or_seed: number;
  away_score: number;
  away_team: string;
  disagreement: boolean;
  ensemble_home_prob: number;
  game_date: string;
  game_id: number;
  home_adj_em: number;
  home_rank_or_seed: number;
  home_score: number;
  home_team: string;
  hybrid_roster_home_prob: number;
  is_ncaa_tournament: boolean;
  season: number;
  sos_eff_correct: boolean;
  sos_eff_home_prob: number;
  upset: boolean;
  winner: "home" | "away";
}

export interface MispricingMatchupsContract {
  eval_seasons: number[];
  matchups: MispricingMatchup[];
}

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
}
