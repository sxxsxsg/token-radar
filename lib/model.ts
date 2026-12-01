/**
 * Phase 2 contract: buildRadar(parseSnapshot(text)) returns { board, radar };
 * boardIssue(board, snapshot) checks the gate and dataScript(radar) emits window.RADAR.
 * radar.model holds the fitted curve, odds, family/sibling decisions, both ladders and
 * backtests. BoardRow.model and the flattened RadarRow hold the exact score inputs,
 * factors, implied USD and residual bands. Use these rather than the radar-3 scalars.
 * Odds estimate token presence among snapshot peers, not a time-to-launch probability.
 * Walk-forward separates listing cohorts, not historical observations of their inputs.
 */

export const MODEL_VERSION = 'radar-6';

// Study §9.8: phase-1 gate limits; the live display cap is not a fitting exclusion.
export const EARLY_ROWS = 158;
export const LIVE_ROWS = 24;
const SIBLING_DISCOUNT = 0.5;

// Study §9.3–6: deterministic controls, stability threshold, shrinkage and validation windows.
const STUDY_SEED = 20261201;
const HOLDOUT_STREAM_SALT = 0x9e3779b9;
const BOOTSTRAPS = 100;
const PLACEBO_PERMUTATIONS = 100;
const SIGN_HOLD_PCT = 90;
const FAMILY_SHRINK = 6;
const MIN_FAMILY_COMPS = 3;
const TIME_SPLIT = '2025-01-01';
const WALK_CUTOFFS = ['2024-01-01', TIME_SPLIT, '2026-01-01'];
const BAND_QUANTILES = [0.10, 0.25, 0.75, 0.90] as const;

// Study §9.1–3: small ridge on standardized logit slopes; train-only growth winsorization.
const ODDS_RIDGE = 1;
const GROWTH_TAIL = 0.05;
const ITERATIONS = 40;
const EPSILON = 1e-8;
const DAY_MS = 86_400_000;

// Deposit sizes follow TVL bands, capped at the $10,000 retail test size in round-2 #1 kiencx's
// detail view and #3 nyx77's $10K toggle (study §9.7/§9.11). As TVL rises, 7% × implied/TVL
// falls while cash drag is per dollar; larger deposits there only add drag, so test sizes shrink.
// The 7% share, $20/h bar and $12 Ethereum fee are unchanged.
const FARM = {
  airdrop_share: 0.07, min_net_per_hour_usd: 20, cash_rate_annual: 0.04, hold_days: 28,
  ethereum_fee_usd: 12, other_chain_fee_usd: 3, tvl_stop_fraction: 0.75,
  capital_tiers: [[5e7, 10_000], [2.5e8, 5_000], [1e9, 2_000], [Infinity, 1_000]],
  active_minutes: [6, 4, 8, 8, 6, 4],
};

// Study §9.4 and §10: neutral radar-3 compatibility defaults, not fitted coefficients.
export const MODEL = {
  growth_weight: 0, growth_floor: 0, growth_cap: 0,
  maturity_floor: 1, maturity_range: 0, maturity_days: 1, unknown_age_days: 0,
};

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

type ValueFamily = { group: string; n: number; factor: number };
type Tilt = 'growth' | 'maturity' | 'chains' | 'placebo';
type OddsFeature = 'log_age' | 'age_missing' | 'ln_tvl' | 'growth_7d' | 'growth_missing' | 'category_token_share' | 'noise';
type FeatureValues = Partial<Record<OddsFeature, number>>;
type Bands = { p10: number; p25: number; p75: number; p90: number };
type BandCoverage = { n: number; p25_p75: number | null; p10_p90: number | null };
type WindowScore = { cutoff: string; end: string | null; nTrain: number; nTest: number };
type ValueScore = { nTest: number; medianAbsFactor: number | null; flat: number | null; rmse: number | null; meanError: number | null };
type OddsScore = { nTest: number; brier: number | null; base_brier: number | null };
type FoldScore<Score> = WindowScore & Score;
type WalkForward<Score> = { summary: Score; folds: FoldScore<Score>[]; undated_excluded: number; future_excluded: number; warmup: number };

export interface LadderEntry {
  term: string;
  kept: boolean;
  reason: string;
  loo: number | null;
  walk_forward: number | null;
  loo_rmse?: number | null;
  walk_forward_rmse?: number | null;
  folds: (number | null)[];
  previous_loo: number | null;
  previous_walk_forward: number | null;
  previous_loo_rmse?: number | null;
  previous_walk_forward_rmse?: number | null;
  loo_improved: boolean;
  walk_forward_improved: boolean;
  bootstrap_sign_hold_pct: number | null;
  sign: number | null;
  placebo: boolean;
}

export interface ModelDiagnostics {
  n: number;
  a: number;
  b: number;
  r2: number;
  medianRatio: number;
  nTrain: number;
  nTest: number;
  oosRmse: number | null;
  oosMeanErr: number | null;
  medianAbsFactor: number | null;
  exclusion_rule: string;
  excluded_unpriced: number;
  excluded_nonpositive: number;
}

export interface OddsModel {
  n: number;
  positives: number;
  features: OddsFeature[];
  coefficients: FeatureValues & { intercept: number };
  means: FeatureValues;
  sds: FeatureValues;
  base_rate: number;
  category_token_share: Record<string, number>;
  growth_floor: number;
  growth_cap: number;
  brier: number | null;
  base_brier: number | null;
  walk_forward_brier: number | null;
  walk_forward_base_brier: number | null;
  walk_forward: WalkForward<OddsScore>;
  feature_rules: string;
}

export interface ModelConstants {
  a: number;
  b: number;
  base_multiple: number;
  category_factors: Record<string, number>;
  families: Record<string, ValueFamily>;
  family_kept: boolean;
  family_reason: string;
  value_terms: Partial<Record<Exclude<Tilt, 'placebo'>, number>>;
  odds: OddsModel;
  sibling_discount: number;
  sibling_rows_hit: number;
  sibling_note: string;
  farm_scenario: Pick<typeof FARM, 'airdrop_share' | 'min_net_per_hour_usd' | 'cash_rate_annual' | 'hold_days'> & { fee_basis: string };
  ladder: {
    value: LadderEntry[];
    odds: LadderEntry[];
    bootstrap_resamples: number;
    sign_hold_threshold_pct: number;
    family_sign_hold_by_group_pct: Record<string, number>;
    placebo_method: string;
    placebo_ok: boolean;
    placebo_wf_both_improved_rate: number;
    status: string;
  };
  backtest: {
    loo: ValueScore;
    timeSplit: ValueScore & WindowScore;
    walkForward: WalkForward<ValueScore>;
    bandCoverage: { loo: BandCoverage; walkForward: BandCoverage };
    residual_quantiles_log10: Bands;
    loo_residual_factor_check: { growth: number | null; log_age: number | null };
  };
  diagnostics: ModelDiagnostics;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
}

export interface FarmEconomics {
  total_cost_usd: number;
  total_time_minutes: number;
  net_verdict: 'farm' | 'thin' | 'skip';
  capital_usd: number;
  modeled_reward_usd: number;
  cash_drag_usd: number;
  net_value_usd: number;
  net_per_hour_usd: number;
  fee_cover_deposit_usd: number | null;
}

export interface FarmStep { text: string; cost: string; time: string }

interface RowModel {
  post_token_value_usd: number;
  launch_odds: number;
  implied_value_usd: number;
  band_lo25: number;
  band_hi75: number;
  band_lo10: number;
  band_hi90: number;
  factors: { curve: number; family: number; sibling: number; growth?: number; maturity?: number; chains?: number };
  odds_features: FeatureValues;
  sibling_factor: number;
  base_multiple: number;
  base_value_usd: number;
  category_factor: number;
  chains_multiplier: number;
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  age_days: number | null;
}

export interface BoardRow extends SnapshotProtocol {
  rank: number;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: RowModel;
  farm_steps: string[];
  farm_economics: FarmEconomics;
}

export type RadarRow = Omit<BoardRow, 'model' | 'token_status' | 'gecko_id' | 'symbol'> & RowModel;
export type LiveRow = Pick<SnapshotProtocol, 'slug' | 'name' | 'category' | 'chains' | 'tvl_usd' | 'mcap_usd' | 'change_7d'>;

export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

export interface RadarData extends BoardSummary {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  diagnostics: ModelDiagnostics;
  rows: RadarRow[];
  live: LiveRow[];
  ledger: { watchlist: number; early: number; live_token: number; other: number; total: number };
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const ascending = (left: number, right: number) => left - right;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const lookup = <Value>(record: Record<string, Value>, key: string, fallback: Value) => Object.hasOwn(record, key) ? record[key]! : fallback;

function quantile(sorted: number[], fraction: number): number {
  const offset = (sorted.length - 1) * fraction;
  const index = Math.floor(offset);
  const low = sorted[index] ?? 0;
  return low + (offset - index) * ((sorted[index + 1] ?? low) - low);
}

function median(values: number[]): number | null {
  return values.length ? quantile(values.sort(ascending), 0.5) : null;
}

function dateOnly(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const stamp = Date.parse(value);
  return Number.isFinite(stamp) && new Date(stamp).toISOString().startsWith(value) ? value : null;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  const listed = dateOnly(listedAt);
  return listed && dateOnly(asOf) ? Math.max(0, (Date.parse(asOf) - Date.parse(listed)) / DAY_MS) : null;
}

function randomStream(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 2 ** 32;
  };
}

interface Observation {
  protocol: SnapshotProtocol;
  category: string;
  listed: string | null;
  age: number | null;
  size: number;
  market: number;
  ratio: number;
  token: number;
  growth: number | null;
  breadth: number;
  placebo: number | null;
  noise: number;
}

function observe(protocol: SnapshotProtocol, asOf: string): Observation {
  return {
    protocol, category: protocol.category ?? '', listed: dateOnly(protocol.listed_at), age: ageDays(asOf, protocol.listed_at),
    size: Math.log10(protocol.tvl_usd > 0 ? protocol.tvl_usd : 1), market: Math.log10(protocol.mcap_usd ?? 0),
    ratio: (protocol.mcap_usd ?? 0) / protocol.tvl_usd, token: Number(protocol.mcap_usd !== null),
    growth: protocol.change_7d, breadth: Math.log10(Math.max(1, new Set(protocol.chains).size)), placebo: null, noise: 0,
  };
}

interface Split { cutoff: string; end: string | null; train: Observation[]; test: Observation[] }

function split(rows: Observation[], asOf: string, cutoff: string, end: string | null): Split {
  const dated = rows.filter(row => row.listed !== null && row.listed <= asOf);
  return {
    cutoff, end, train: dated.filter(row => row.listed! < cutoff),
    test: dated.filter(row => row.listed! >= cutoff && (end === null || row.listed! < end)),
  };
}

function walkSplits(rows: Observation[], asOf: string): Split[] {
  return WALK_CUTOFFS.map((cutoff, index) => split(rows, asOf, cutoff, WALK_CUTOFFS[index + 1] ?? null));
}

function windowStats<Score>(rows: Observation[], asOf: string, folds: FoldScore<Score>[], summary: Score): WalkForward<Score> {
  return {
    summary, folds, undated_excluded: rows.filter(row => row.listed === null).length,
    future_excluded: rows.filter(row => row.listed !== null && row.listed > asOf).length,
    warmup: folds[0]?.nTrain ?? 0,
  };
}

function scoreFold<Score>(window: Split, score: Score): FoldScore<Score> {
  return { cutoff: window.cutoff, end: window.end, nTrain: window.train.length, nTest: window.test.length, ...score };
}

function leaveOneOut<Result>(rows: Observation[], heldOut: (train: Observation[], test: Observation) => Result): Result[] {
  return rows.length < 2 ? [] : rows.map((row, index) => heldOut(rows.filter((_, peer) => peer !== index), row));
}

function bootstrap<Result>(rows: Observation[], refit: (train: Observation[]) => Result): Result[] {
  const random = randomStream(STUDY_SEED);
  return Array.from({ length: BOOTSTRAPS }, () => refit(rows.map(() => rows[Math.floor(random() * rows.length)]!)));
}

type ControlRandom = { train: () => number; test: () => number };

function controlRandom(seed: number): ControlRandom {
  return { train: randomStream(seed), test: randomStream(seed ^ HOLDOUT_STREAM_SALT) };
}

function permuteGrowth(train: Observation[], random: () => number): Observation[] {
  const donors = train.map(row => row.growth);
  for (let index = donors.length - 1; index > 0; index--) {
    const peer = Math.floor(random() * index);
    [donors[index], donors[peer]] = [donors[peer]!, donors[index]!];
  }
  return train.map((row, index) => ({ ...row, placebo: donors.length > 1 ? donors[index]! : null }));
}

function signHold(reference: number, resamples: number[]): number {
  return reference === 0 ? 0 : 100 * resamples.filter(value => Math.sign(value) === Math.sign(reference)).length / resamples.length;
}

function growthBounds(values: (number | null)[]): [number, number] {
  const sorted = values.filter((value): value is number => value !== null).sort(ascending);
  return [quantile(sorted, GROWTH_TAIL), quantile(sorted, 1 - GROWTH_TAIL)];
}

function growthValue(value: number | null, low: number, high: number): number {
  return value === null ? 0 : clamp(value, low, high);
}

function solve(matrix: number[][], rhs: number[]): number[] {
  const size = rhs.length;
  const work = matrix.map((row, index) => [...row, rhs[index]!]);
  for (let column = 0; column < size; column++) {
    let pivot = column;
    for (let row = column + 1; row < size; row++) {
      if (Math.abs(work[row]![column]!) > Math.abs(work[pivot]![column]!)) pivot = row;
    }
    [work[pivot], work[column]] = [work[column]!, work[pivot]!];
    const diagonal = work[column]![column]!;
    if (Math.abs(diagonal) < EPSILON) continue;
    for (let entry = column; entry <= size; entry++) work[column]![entry]! /= diagonal;
    for (let row = 0; row < size; row++) {
      if (row === column) continue;
      const multiple = work[row]![column]!;
      for (let entry = column; entry <= size; entry++) work[row]![entry]! -= multiple * work[column]![entry]!;
    }
  }
  return work.map((row, index) => Math.abs(row[index]!) < EPSILON ? 0 : row[size]!);
}

function dot(left: number[], right: number[]): number {
  let sum = 0;
  for (let index = 0; index < left.length; index++) sum += left[index]! * right[index]!;
  return sum;
}

function normalSystem(design: number[][], errors: number[], weights: number[], ridge: number[], current?: number[]): number[] {
  const rhs = ridge.map((penalty, index) => -penalty * (current?.[index] ?? 0));
  const matrix = ridge.map((penalty, index) => ridge.map((_, column) => column === index ? penalty : 0));
  for (let index = 0; index < design.length; index++) {
    const features = design[index]!;
    for (let row = 0; row < features.length; row++) {
      rhs[row]! += features[row]! * errors[index]!;
      for (let col = 0; col < features.length; col++) matrix[row]![col]! += weights[index]! * features[row]! * features[col]!;
    }
  }
  return solve(matrix, rhs);
}

function ols(rows: Observation[]): { a: number; b: number; r2: number } {
  const sizes = rows.map(row => row.size);
  const markets = rows.map(row => row.market);
  const centerSize = average(sizes), centerMarket = average(markets);
  const sizeDev = sizes.map(value => value - centerSize), marketDev = markets.map(value => value - centerMarket);
  const sizeVar = dot(sizeDev, sizeDev), marketVar = dot(marketDev, marketDev), covariance = dot(sizeDev, marketDev);
  const slope = sizeVar === 0 ? 0 : covariance / sizeVar;
  return { a: centerMarket - slope * centerSize, b: slope, r2: sizeVar && marketVar ? covariance ** 2 / (sizeVar * marketVar) : 0 };
}

function fitFamilies(rows: Observation[], globalRatio: number, enabled: boolean): Record<string, ValueFamily> {
  const groups = Map.groupBy(rows, row => row.category);
  return Object.fromEntries([...groups].map(([category, members]) => {
    const count = members.length;
    const sparse = count < MIN_FAMILY_COMPS;
    const factor = enabled && !sparse ? 1 + (median(members.map(row => row.ratio))! / globalRatio - 1) * count / (count + FAMILY_SHRINK) : 1;
    return [category, { group: sparse ? 'Sparse categories (neutral)' : category, n: count, factor }];
  }));
}

interface TiltScale {
  growth_floor: number;
  growth_cap: number;
  placebo_floor: number;
  placebo_cap: number;
  maturity_days: number;
  unknown_age_days: number;
}

type TiltValues = Partial<Record<Tilt, number>>;

interface ValueFit extends TiltScale {
  a: number;
  b: number;
  r2: number;
  ratio: number;
  families: Record<string, ValueFamily>;
  terms: TiltValues;
  means: TiltValues;
}

type ValueSpec = { family: boolean; tilts: Tilt[] };
const publishedTiltMeans = new WeakMap<ModelConstants, TiltValues>();

function rawTiltFeature(row: Observation, term: Tilt, scale: TiltScale): number {
  if (term === 'maturity') return Math.sqrt(clamp(row.age ?? scale.unknown_age_days, 0, scale.maturity_days) / scale.maturity_days);
  if (term === 'growth') return growthValue(row.growth, scale.growth_floor, scale.growth_cap) / 100;
  if (term === 'placebo') return growthValue(row.placebo, scale.placebo_floor, scale.placebo_cap) / 100;
  return row.breadth;
}

function tiltFeature(row: Observation, term: Tilt, fit: ValueFit): number {
  return rawTiltFeature(row, term, fit) - fit.means[term]!;
}

function logTilt(term: Tilt, feature: number, weight: number): number {
  return term === 'chains' ? weight * feature : Math.log10(1 + weight * feature);
}

function fitTilts(rows: Observation[], spec: ValueSpec, fit: ValueFit): TiltValues {
  if (!spec.tilts.length) return {};
  const terms = spec.tilts;
  const inputs = rows.map(row => terms.map(term => tiltFeature(row, term, fit)));
  const targets = rows.map(row => row.market - (fit.a + fit.b * row.size + Math.log10(familyFactor(row.category, fit.families))));
  const limits = terms.map(term => {
    const [low, high] = term === 'growth' ? [fit.growth_floor / 100, fit.growth_cap / 100]
      : term === 'placebo' ? [fit.placebo_floor / 100, fit.placebo_cap / 100] : [0, 1];
    const mean = fit.means[term]!;
    return [Math.min(0, low) - mean, Math.max(0, high) - mean];
  });
  let weights = terms.map(() => 0);
  const residuals = (trial: number[]) => inputs.map((row, index) => targets[index]! - row.reduce((sum, value, col) => sum + logTilt(terms[col]!, value, trial[col]!), 0));
  for (let pass = 0; pass < ITERATIONS; pass++) {
    const errors = residuals(weights);
    const jacobian = inputs.map(row => row.map((feature, col) => terms[col] === 'chains' ? feature : feature / ((1 + weights[col]! * feature) * Math.LN10)));
    const move = normalSystem(jacobian, errors, rows.map(() => 1), terms.map(() => EPSILON));
    if (Math.max(...move.map(Math.abs)) < EPSILON) break;
    const loss = dot(errors, errors);
    let improved = false;
    for (let step = 1; step >= EPSILON; step /= 2) {
      const trial = weights.map((weight, col) => weight + move[col]! * step);
      if (trial.some((weight, col) => terms[col] !== 'chains' && limits[col]!.some(edge => 1 + weight * edge <= EPSILON))) continue;
      const newErrors = residuals(trial);
      if (dot(newErrors, newErrors) >= loss) continue;
      weights = trial;
      improved = true;
      break;
    }
    if (!improved) break;
  }
  return Object.fromEntries(terms.map((term, index) => [term, weights[index]!]));
}

function fitValue(rows: Observation[], spec: ValueSpec, publish = false): ValueFit {
  const ratio = median(rows.map(row => row.ratio))!;
  const ages = spec.tilts.includes('maturity') ? rows.flatMap(row => row.age === null ? [] : [row.age]) : [];
  const [growth_floor, growth_cap] = spec.tilts.includes('growth') ? growthBounds(rows.map(row => row.growth)) : [0, 0];
  const [placebo_floor, placebo_cap] = spec.tilts.includes('placebo') ? growthBounds(rows.map(row => row.placebo)) : [0, 0];
  const fit: ValueFit = {
    ...ols(rows), ratio, families: spec.family || publish ? fitFamilies(rows, ratio, spec.family) : {},
    terms: {}, means: {}, growth_floor, growth_cap, placebo_floor, placebo_cap,
    maturity_days: Math.max(1, ...ages), unknown_age_days: median(ages) ?? 0,
  };
  fit.means = Object.fromEntries(spec.tilts.map(term => [term, average(rows.map(row => rawTiltFeature(row, term, fit)))]));
  fit.terms = fitTilts(rows, spec, fit);
  return fit;
}

function familyFactor(category: string, families: Record<string, ValueFamily>): number {
  return Object.hasOwn(families, category) ? families[category]!.factor : 1;
}

type ValueResidual = { row: Observation; residual: number; flatResidual: number };

function valueResidual(fit: ValueFit, row: Observation): ValueResidual {
  let estimate = fit.a + fit.b * row.size + Math.log10(familyFactor(row.category, fit.families));
  for (const term of Object.keys(fit.terms) as Tilt[]) estimate += logTilt(term, tiltFeature(row, term, fit), fit.terms[term]!);
  return { row, residual: row.market - estimate, flatResidual: row.market - row.size - Math.log10(fit.ratio) };
}

function valueScore(residuals: ValueResidual[]): ValueScore {
  const values = residuals.map(row => row.residual);
  return {
    nTest: residuals.length, medianAbsFactor: median(values.map(value => 10 ** Math.abs(value))),
    flat: median(residuals.map(row => 10 ** Math.abs(row.flatResidual))),
    rmse: values.length ? Math.sqrt(average(values.map(value => value ** 2))) : null,
    meanError: values.length ? -average(values) : null,
  };
}

function valueHoldout(train: Observation[], test: Observation[], spec: ValueSpec, control?: ControlRandom): ValueResidual[] {
  if (!train.length || !test.length) return [];
  const fit = fitValue(control ? permuteGrowth(train, control.train) : train, spec);
  return test.map(row => valueResidual(fit, control ? { ...row, placebo: train[Math.floor(control.test() * train.length)]!.growth } : row));
}

function valueLoo(rows: Observation[], spec: ValueSpec, control?: ControlRandom): ValueResidual[] {
  return leaveOneOut(rows, (train, row) => valueHoldout(train, [row], spec, control)[0]!);
}

function valueWindow(window: Split, spec: ValueSpec, control?: ControlRandom): ValueResidual[] {
  return valueHoldout(window.train, window.test, spec, control);
}

function residualBands(residuals: ValueResidual[]): Bands {
  const ordered = residuals.map(entry => entry.residual).sort(ascending);
  const [p10, p25, p75, p90] = BAND_QUANTILES.map(level => quantile(ordered, level));
  return { p10: p10!, p25: p25!, p75: p75!, p90: p90! };
}

function bandCoverage(checks: { residual: number; bands: Bands }[]): BandCoverage {
  return {
    n: checks.length,
    p25_p75: checks.length ? average(checks.map(({ residual, bands }) => Number(residual >= bands.p25 && residual <= bands.p75))) : null,
    p10_p90: checks.length ? average(checks.map(({ residual, bands }) => Number(residual >= bands.p10 && residual <= bands.p90))) : null,
  };
}

function correlation(residuals: ValueResidual[], feature: (row: Observation) => number | null): number | null {
  const pairs = residuals.flatMap(entry => {
    const value = feature(entry.row);
    return value === null ? [] : [{ value, residual: entry.residual }];
  });
  const values = pairs.map(pair => pair.value), errors = pairs.map(pair => pair.residual);
  const centerValue = average(values), centerError = average(errors);
  const valueDev = values.map(value => value - centerValue), errorDev = errors.map(error => error - centerError);
  const norm = Math.sqrt(dot(valueDev, valueDev) * dot(errorDev, errorDev));
  return norm > 0 ? dot(valueDev, errorDev) / norm : null;
}

type Validation = Pick<LadderEntry, 'loo' | 'walk_forward' | 'folds' | 'loo_rmse' | 'walk_forward_rmse'>;
const lower = (next: number | null, previous: number | null) => next !== null && previous !== null && next < previous;

function ladderEntry(term: string, trial: Validation, previous: Validation | null, hold: number | null, sign: number | null, placebo = false, block = ''): LadderEntry {
  // Pooled median misses tail errors across listing cohorts; require RMSE too.
  // Train-mean centering keeps nonzero tilt means from acting as level shifts.
  const value = trial.loo_rmse !== undefined;
  const loo_improved = lower(trial.loo, previous?.loo ?? null) && (!value || lower(trial.loo_rmse ?? null, previous?.loo_rmse ?? null));
  const walk_forward_improved = lower(trial.walk_forward, previous?.walk_forward ?? null)
    && (!value || lower(trial.walk_forward_rmse ?? null, previous?.walk_forward_rmse ?? null));
  const kept = !previous || (!placebo && !block && loo_improved && walk_forward_improved && hold !== null && hold >= SIGN_HOLD_PCT);
  const failures = [
    !loo_improved && (value ? 'LOO median and RMSE did not both improve' : 'LOO did not improve'),
    !walk_forward_improved && (value ? 'pooled walk-forward median and RMSE did not both improve' : 'pooled walk-forward did not improve'),
    (hold === null || hold < SIGN_HOLD_PCT) && 'bootstrap sign did not hold', block,
  ].filter(Boolean).join('; ');
  const placeboReason = value
    ? (loo_improved && walk_forward_improved ? 'Broken control: value placebo passed all four adoption checks.' : 'Value placebo failed at least one of four adoption checks.')
    : (loo_improved || walk_forward_improved ? 'Broken control: placebo improved at least one held-out test.' : 'Placebo failed to improve either held-out test.');
  const reason = !previous ? 'Reference model.' : placebo
    ? placeboReason
    : kept ? 'Both held-out tests improved and the sign held.' : `${failures}.`;
  return {
    term, ...trial, kept, reason, previous_loo: previous?.loo ?? null, previous_walk_forward: previous?.walk_forward ?? null,
    ...(value ? { previous_loo_rmse: previous?.loo_rmse ?? null, previous_walk_forward_rmse: previous?.walk_forward_rmse ?? null } : {}),
    loo_improved, walk_forward_improved, bootstrap_sign_hold_pct: hold, sign, placebo,
  };
}

function selectValue(comps: Observation[], windows: Split[]) {
  const evaluate = (spec: ValueSpec) => {
    const control = spec.tilts.includes('placebo') ? controlRandom(STUDY_SEED + 1) : undefined;
    const loo = valueScore(valueLoo(comps, spec, control));
    const forecasts = windows.map(window => valueWindow(window, spec, control));
    const walk = valueScore(forecasts.flat());
    return {
      loo: loo.medianAbsFactor, loo_rmse: loo.rmse,
      walk_forward: walk.medianAbsFactor, walk_forward_rmse: walk.rmse,
      folds: forecasts.map(fold => valueScore(fold).medianAbsFactor),
    };
  };
  const curveSpec: ValueSpec = { family: false, tilts: [] };
  const curve = evaluate(curveSpec);
  let spec = curveSpec;
  let current = curve;
  const ladder = [ladderEntry('size_curve', current, null, null, null)];
  const familySpec = { ...spec, family: true };
  const fullFamily = fitValue(comps, familySpec).families;
  const familyResamples = bootstrap(comps, train => fitValue(train, familySpec).families);
  const familyHolds = Object.fromEntries(Object.entries(fullFamily).filter(([, entry]) => entry.factor !== 1).map(([group, entry]) =>
    [group, signHold(entry.factor - 1, familyResamples.map(families => familyFactor(group, families) - 1))]));
  const familyTrial = evaluate(familySpec);
  const recentWorse = lower(current.folds.at(-1) ?? null, familyTrial.folds.at(-1) ?? null);
  const family = ladderEntry('family', familyTrial, current, Object.keys(familyHolds).length ? Math.min(...Object.values(familyHolds)) : null,
    null, false, recentWorse ? 'newest fold worsened' : '');
  ladder.push(family);
  if (family.kept) {
    spec = familySpec;
    current = familyTrial;
  }
  // Study §9.4: if the family ablation fails temporally, ship the size curve alone.
  const sizeOnly = !family.walk_forward_improved || recentWorse;
  for (const term of ['growth', 'maturity', 'chains', 'placebo'] as const) {
    const candidate = { ...spec, tilts: [...spec.tilts, term] };
    const trial = evaluate(candidate);
    const sample = term === 'placebo' ? permuteGrowth(comps, controlRandom(STUDY_SEED + 1).train) : comps;
    const weight = fitValue(sample, candidate).terms[term]!;
    const hold = signHold(weight, bootstrap(sample, train => fitValue(train, candidate).terms[term]!));
    const result = ladderEntry(term, trial, current, hold, Math.sign(weight), term === 'placebo', sizeOnly ? 'size-only after failed family walk-forward ablation' : '');
    ladder.push(result);
    if (result.kept) {
      spec = candidate;
      current = trial;
    }
  }
  const placeboSpec: ValueSpec = { ...curveSpec, tilts: ['placebo'] };
  const placeboWfBothImprovedRate = average(Array.from({ length: PLACEBO_PERMUTATIONS }, (_, index) => {
    const control = controlRandom(STUDY_SEED + 3 + index);
    const score = valueScore(windows.flatMap(window => valueWindow(window, placeboSpec, control)));
    return Number(lower(score.medianAbsFactor, curve.walk_forward) && lower(score.rmse, curve.walk_forward_rmse));
  }));
  return { spec, ladder, family, familyHolds, placeboWfBothImprovedRate, familyReason: `${family.reason}${sizeOnly ? ' Size curve only.' : ''}` };
}

type OddsFit = Pick<OddsModel, 'features' | 'coefficients' | 'means' | 'sds' | 'base_rate' | 'category_token_share' | 'growth_floor' | 'growth_cap'>;
const sigmoid = (score: number) => score >= 0 ? 1 / (1 + Math.exp(-score)) : Math.exp(score) / (1 + Math.exp(score));

function oddsInput(feature: OddsFeature, row: Observation, fit: OddsFit, peerShare: number): number {
  switch (feature) {
    case 'log_age': return row.age === null ? 0 : Math.log1p(row.age);
    case 'age_missing': return Number(row.age === null);
    case 'ln_tvl': return row.size * Math.LN10;
    case 'growth_7d': return growthValue(row.growth, fit.growth_floor, fit.growth_cap);
    case 'growth_missing': return Number(row.growth === null);
    case 'category_token_share': return peerShare;
    case 'noise': return row.noise;
  }
}

function fitOdds(rows: Observation[], features: OddsFeature[], publish = false): OddsFit {
  const hasShare = features.includes('category_token_share');
  const counts = new Map<Observation, number>();
  const groups = new Map<string, { n: number; positives: number }>();
  let positives = 0;
  for (const row of rows) {
    positives += row.token;
    if (hasShare || publish) {
      const group = groups.get(row.category) ?? { n: 0, positives: 0 };
      group.n++;
      group.positives += row.token;
      groups.set(row.category, group);
    }
    if (hasShare) counts.set(row, (counts.get(row) ?? 0) + 1);
  }
  const rate = positives / rows.length;
  const prior = clamp(rate, EPSILON, 1 - EPSILON);
  const [growth_floor, growth_cap] = publish || features.includes('growth_7d') ? growthBounds(rows.map(row => row.growth)) : [0, 0];
  const fit: OddsFit = {
    features, coefficients: { intercept: Math.log(prior / (1 - prior)) }, means: {}, sds: {}, base_rate: rate,
    category_token_share: Object.fromEntries([...groups].map(([key, group]) => [key, group.positives / group.n])), growth_floor, growth_cap,
  };
  if (!features.length) return fit;
  const raw = rows.map(row => {
    let share = rate;
    if (hasShare) {
      const group = groups.get(row.category)!;
      const copies = counts.get(row)!;
      const peerPositives = group.positives - copies * row.token;
      const peerCount = group.n - copies;
      share = peerCount ? peerPositives / peerCount : rows.length > copies ? (positives - copies * row.token) / (rows.length - copies) : 0.5;
    }
    return features.map(feature => oddsInput(feature, row, fit, share));
  });
  const means = features.map((_, index) => average(raw.map(row => row[index]!)));
  const sds = features.map((_, index) => Math.sqrt(average(raw.map(row => (row[index]! - means[index]!) ** 2))) || 1);
  const design = raw.map(row => [1, ...row.map((value, index) => (value - means[index]!) / sds[index]!)]);
  const ridge = [0, ...features.map(() => ODDS_RIDGE)];
  let weights = [fit.coefficients.intercept, ...features.map(() => 0)];
  if (rate > 0 && rate < 1) {
    for (let pass = 0; pass < ITERATIONS; pass++) {
      const predicted = design.map(row => sigmoid(dot(row, weights)));
      const errors = predicted.map((probability, index) => rows[index]!.token - probability);
      const curvature = predicted.map(probability => probability * (1 - probability));
      const delta = normalSystem(design, errors, curvature, ridge, weights);
      weights = weights.map((weight, index) => weight + delta[index]!);
      if (Math.max(...delta.map(Math.abs)) < EPSILON) break;
    }
  }
  fit.coefficients.intercept = weights[0]!;
  for (const [index, feature] of features.entries()) {
    fit.coefficients[feature] = weights[index + 1]!;
    fit.means[feature] = means[index]!;
    fit.sds[feature] = sds[index]!;
  }
  return fit;
}

function predictOdds(fit: OddsFit, row: Observation): { probability: number; inputs: FeatureValues } {
  const share = lookup(fit.category_token_share, row.category, fit.base_rate);
  const inputs: FeatureValues = {};
  let logit = fit.coefficients.intercept;
  for (const feature of fit.features) {
    const value = oddsInput(feature, row, fit, share);
    inputs[feature] = value;
    logit += fit.coefficients[feature]! * (value - fit.means[feature]!) / fit.sds[feature]!;
  }
  return { probability: sigmoid(logit), inputs };
}

function oddsErrors(fit: OddsFit, row: Observation) {
  return { error: (row.token - predictOdds(fit, row).probability) ** 2, flat: (row.token - fit.base_rate) ** 2 };
}

function oddsScore(errors: ReturnType<typeof oddsErrors>[]): OddsScore {
  return { nTest: errors.length, brier: errors.length ? average(errors.map(row => row.error)) : null,
    base_brier: errors.length ? average(errors.map(row => row.flat)) : null };
}

function selectOdds(rows: Observation[], snapshot: Snapshot) {
  const windows = walkSplits(rows, snapshot.as_of);
  const evaluate = (features: OddsFeature[]) => {
    const control = features.includes('noise') ? controlRandom(STUDY_SEED + 2) : undefined;
    const holdout = (train: Observation[], test: Observation[]) => {
      if (!train.length || !test.length) return [];
      const fit = fitOdds(control ? train.map(row => ({ ...row, noise: control.train() })) : train, features);
      return test.map(row => oddsErrors(fit, control ? { ...row, noise: control.test() } : row));
    };
    const loo = oddsScore(leaveOneOut(rows, (train, row) => holdout(train, [row])[0]!));
    const errors = windows.map(window => holdout(window.train, window.test));
    const folds = windows.map((window, index) => scoreFold(window, oddsScore(errors[index]!)));
    const walk = oddsScore(errors.flat());
    return { loo, walk, folds, validation: { loo: loo.brier, walk_forward: walk.brier, folds: folds.map(fold => fold.brier) } };
  };
  const candidates: OddsFeature[][] = [['log_age', 'age_missing'], ['ln_tvl'], ['growth_7d', 'growth_missing'], ['category_token_share'], ['noise']];
  let features: OddsFeature[] = [];
  let current = evaluate(features);
  const ladder = [ladderEntry('base_rate', current.validation, null, null, null)];
  for (const bundle of candidates) {
    const term = bundle[0]!;
    const trial = [...features, ...bundle];
    const evaluated = evaluate(trial);
    const random = controlRandom(STUDY_SEED + 2).train;
    const sample = term === 'noise' ? rows.map(row => ({ ...row, noise: random() })) : rows;
    const coefficient = fitOdds(sample, trial).coefficients[term]!;
    const hold = signHold(coefficient, bootstrap(sample, train => fitOdds(train, trial).coefficients[term]!));
    const result = ladderEntry(term, evaluated.validation, current.validation, hold, Math.sign(coefficient), term === 'noise');
    ladder.push(result);
    if (result.kept) {
      features = trial;
      current = evaluated;
    }
  }
  const odds: OddsModel = {
    ...fitOdds(rows, features, true), n: rows.length, positives: rows.filter(row => row.token).length,
    brier: current.loo.brier, base_brier: current.loo.base_brier,
    walk_forward_brier: current.walk.brier, walk_forward_base_brier: current.walk.base_brier,
    walk_forward: windowStats(rows, snapshot.as_of, current.folds, current.walk),
    feature_rules: 'Age uses ln(1 + days); missing age and growth use 0 with flags. Nonpositive TVL uses $1 before ln. Growth is clamped to the training P05–P95. Category shares omit the training row (all copies in a bootstrap); held-out shares use training labels only, with base-rate fallback. Published shares include all snapshot peers. Sign-hold for each bundle tracks its main slope.',
  };
  return { odds, ladder };
}

function valueBacktest(comps: Observation[], snapshot: Snapshot, spec: ValueSpec, windows: Split[]): ModelConstants['backtest'] {
  const loo = valueLoo(comps, spec);
  const fixed = split(comps, snapshot.as_of, TIME_SPLIT, null);
  const forecasts = windows.map(window => valueWindow(window, spec));
  const folds = windows.map((window, index) => scoreFold(window, valueScore(forecasts[index]!)));
  const walkChecks = windows.flatMap((window, index) => {
    if (window.train.length < 2) return [];
    const bands = residualBands(valueLoo(window.train, spec));
    return forecasts[index]!.map(({ residual }) => ({ residual, bands }));
  });
  const looChecks = comps.length < 3 ? [] : leaveOneOut(comps, (train, row) => ({
    residual: valueResidual(fitValue(train, spec), row).residual, bands: residualBands(valueLoo(train, spec)),
  }));
  return {
    loo: valueScore(loo), timeSplit: scoreFold(fixed, valueScore(valueWindow(fixed, spec))),
    walkForward: windowStats(comps, snapshot.as_of, folds, valueScore(forecasts.flat())),
    residual_quantiles_log10: residualBands(loo),
    bandCoverage: { loo: bandCoverage(looChecks), walkForward: bandCoverage(walkChecks) },
    loo_residual_factor_check: { growth: correlation(loo, row => row.growth), log_age: correlation(loo, row => row.age === null ? null : Math.log1p(row.age)) },
  };
}

export function fitModel(snapshot: Snapshot): ModelConstants {
  const population = snapshot.protocols.map(protocol => observe(protocol, snapshot.as_of));
  const comps = population.filter(({ protocol }) => (protocol.mcap_usd ?? 0) > 0 && protocol.tvl_usd > 0);
  if (!comps.length) throw new SnapshotError('No live comparables with positive market cap and TVL.');
  const windows = walkSplits(comps, snapshot.as_of);
  const value = selectValue(comps, windows);
  const fit = fitValue(comps, value.spec, true);
  const { odds, ladder: oddsLadder } = selectOdds(population, snapshot);
  const backtest = valueBacktest(comps, snapshot, value.spec, windows);
  const fixed = backtest.timeSplit;
  const unpriced = population.length - odds.positives;
  const diagnostics: ModelDiagnostics = {
    a: fit.a, b: fit.b, n: comps.length, r2: fit.r2, medianRatio: fit.ratio,
    nTrain: fixed.nTrain, nTest: fixed.nTest, oosRmse: fixed.rmse, oosMeanErr: fixed.meanError, medianAbsFactor: fixed.medianAbsFactor,
    exclusion_rule: 'Value fit includes every protocol with mcap_usd > 0 and tvl_usd > 0, including CEX; null or nonpositive caps and nonpositive TVL are excluded.',
    excluded_unpriced: unpriced, excluded_nonpositive: population.length - unpriced - comps.length,
  };
  const families = Object.fromEntries([...new Set(population.map(row => row.category))].map(category =>
    [category, lookup(fit.families, category, { group: 'Sparse categories (neutral)', n: 0, factor: 1 })]));
  const broken = [
    ...value.ladder.filter(entry => entry.placebo && entry.loo_improved && entry.walk_forward_improved),
    ...oddsLadder.filter(entry => entry.placebo && (entry.loo_improved || entry.walk_forward_improved)),
  ];
  const model: ModelConstants = {
    ...MODEL, a: fit.a, b: fit.b, base_multiple: fit.ratio, diagnostics, backtest, families,
    category_factors: Object.fromEntries(Object.entries(families).map(([category, family]) => [category, family.factor])),
    family_kept: value.family.kept, family_reason: value.familyReason, value_terms: fit.terms, odds,
    growth_floor: fit.growth_floor, growth_cap: fit.growth_cap, growth_weight: fit.terms.growth ?? 0,
    maturity_days: fit.maturity_days, unknown_age_days: fit.unknown_age_days, maturity_range: fit.terms.maturity ?? 0,
    sibling_discount: SIBLING_DISCOUNT, sibling_rows_hit: 0, sibling_note: '',
    farm_scenario: {
      airdrop_share: FARM.airdrop_share, min_net_per_hour_usd: FARM.min_net_per_hour_usd,
      cash_rate_annual: FARM.cash_rate_annual, hold_days: FARM.hold_days,
      fee_basis: `Illustrative December 2026 route budget: $${FARM.ethereum_fee_usd} on Ethereum or $${FARM.other_chain_fee_usd} elsewhere, not measured quotes. Time counts active work only.`,
    },
    ladder: {
      value: value.ladder, odds: oddsLadder, bootstrap_resamples: BOOTSTRAPS, sign_hold_threshold_pct: SIGN_HOLD_PCT,
      family_sign_hold_by_group_pct: value.familyHolds, placebo_ok: !broken.length,
      placebo_wf_both_improved_rate: value.placeboWfBothImprovedRate,
      placebo_method: 'Within each refit, value permutes training growth with no fixed points and draws held-out placebo values from training donors only. '
        + 'Tilt features are train-mean-centered to prevent nonzero feature means from acting as level shifts. Pooled median across heterogeneous listing cohorts is tail-blind, '
        + 'so adoption requires both median factor and log-RMSE to improve on both LOO and WF. The value placebo must fail at least one of those checks. '
        + `The diagnostic uses ${PLACEBO_PERMUTATIONS} seeded WF-only permutations versus the size curve. Odds independently draws train and held-out noise per refit; either Brier improvement invalidates its control. Seeds are fixed.`,
      status: broken.length ? broken.map(entry => entry.reason).join(' ') : 'Value placebo failed at least one of four adoption checks; odds noise improved neither held-out test.',
    },
  };
  publishedTiltMeans.set(model, fit.means);
  model.sibling_rows_hit = rankedProtocols(snapshot, model).filter(entry => entry.model.sibling_factor < 1).length;
  model.sibling_note = model.sibling_rows_hit ? `${model.sibling_rows_hit} board rows match a live slug prefix or first name token.`
    : 'No board rows match a live slug prefix or first name token.';
  return model;
}

// Study §9.8: preserve the phase-1 eligibility gate; the odds label only uses market cap.
export function isPreToken(protocol: SnapshotProtocol): boolean {
  return [protocol.mcap_usd, protocol.gecko_id, protocol.symbol].every(value => value === null);
}

export function isRankable(protocol: SnapshotProtocol): boolean {
  return isPreToken(protocol) && protocol.tvl_usd > 0 && protocol.category !== 'CEX'
    && !/\s(?:v\d+(?:\.\d+)*|\d+\.\d+)$/i.test(protocol.name);
}

const firstNameToken = (name: string) => name.trim().toLowerCase().match(/^[\p{L}\p{N}]+/u)?.[0] ?? '';

function siblingMatcher(snapshot: Snapshot): (protocol: SnapshotProtocol) => boolean {
  const live = snapshot.protocols.filter(protocol => protocol.mcap_usd !== null);
  const slugs = new Set(live.map(protocol => protocol.slug));
  const names = new Set(live.map(protocol => firstNameToken(protocol.name)).filter(Boolean));
  return protocol => {
    if (!isPreToken(protocol)) return false;
    if (names.has(firstNameToken(protocol.name))) return true;
    const parts = protocol.slug.split('-');
    return parts.slice(1).some((_, index) => slugs.has(parts.slice(0, index + 1).join('-')));
  };
}

function scoreProtocol(protocol: SnapshotProtocol, asOf: string, model: ModelConstants, means: TiltValues, sibling: number): RowModel {
  const observed = observe(protocol, asOf);
  const { probability, inputs } = predictOdds(model.odds, observed);
  const curve = 10 ** (model.a + model.b * observed.size);
  const family = lookup(model.category_factors, observed.category, 1);
  const factors: RowModel['factors'] = { curve, family, sibling };
  const growth = growthValue(observed.growth, model.growth_floor, model.growth_cap);
  if (model.value_terms.growth !== undefined) factors.growth = 1 + model.growth_weight * (growth / 100 - (means.growth ?? 0));
  if (model.value_terms.maturity !== undefined) {
    const age = clamp(observed.age ?? model.unknown_age_days, 0, model.maturity_days);
    factors.maturity = model.maturity_floor + model.maturity_range * (Math.sqrt(age / model.maturity_days) - (means.maturity ?? 0));
  }
  if (model.value_terms.chains !== undefined) factors.chains = 10 ** (model.value_terms.chains * (observed.breadth - (means.chains ?? 0)));
  const post = Object.values(factors).reduce((product, factor) => product * factor, 1);
  const implied = Math.max(1, Math.round(post * probability));
  const bands = model.backtest.residual_quantiles_log10;
  return {
    post_token_value_usd: post, launch_odds: probability, implied_value_usd: implied,
    band_lo25: implied * 10 ** bands.p25, band_hi75: implied * 10 ** bands.p75,
    band_lo10: implied * 10 ** bands.p10, band_hi90: implied * 10 ** bands.p90,
    factors, odds_features: inputs, sibling_factor: sibling, base_multiple: model.base_multiple,
    base_value_usd: curve, category_factor: family, chains_multiplier: factors.chains ?? 1,
    age_days: observed.age, growth_pct: factors.growth === undefined ? 0 : growth,
    growth_multiplier: factors.growth ?? 1, maturity_multiplier: factors.maturity ?? 1,
  };
}

const slugOrder = (left: SnapshotProtocol, right: SnapshotProtocol) => left.slug < right.slug ? -1 : Number(left.slug !== right.slug);

function rankedProtocols(snapshot: Snapshot, model: ModelConstants) {
  const watchlist = new Set(snapshot.watchlist);
  const sibling = siblingMatcher(snapshot);
  const means = publishedTiltMeans.get(model) ?? {};
  const candidates = snapshot.protocols
    .filter(protocol => watchlist.has(protocol.slug) || (isRankable(protocol) && protocol.tvl_usd < snapshot.floor_usd))
    .map(protocol => ({ protocol, model: scoreProtocol(protocol, snapshot.as_of, model, means, sibling(protocol) ? model.sibling_discount : 1) }))
    .sort((left, right) => right.model.implied_value_usd - left.model.implied_value_usd || slugOrder(left.protocol, right.protocol));
  let early = 0;
  return candidates.filter(entry => watchlist.has(entry.protocol.slug) || early++ < EARLY_ROWS);
}

function depositSize(tvl: number): number {
  return FARM.capital_tiers.find(([ceiling]) => tvl < ceiling)![1]!;
}

export function farmSteps(protocol: SnapshotProtocol, age: number | null): FarmStep[] {
  const capital = depositSize(protocol.tvl_usd);
  const chain = protocol.chains[0] ?? 'a supported chain';
  const fee = (chain === 'Ethereum' ? FARM.ethereum_fee_usd : FARM.other_chain_fee_usd) / 3;
  const category = protocol.category?.toLowerCase() ?? '';
  const action = category.includes('lend') ? 'Supply an asset you already hold; do not borrow against it.'
    : /dex|swap/.test(category) ? 'Use a small swap or pool entry; check the price impact before signing.'
      : 'Use a redeemable position if one exists; skip the route if the exit is unclear.';
  const steps: [string, number][] = [
    [`Budget $${capital} on ${chain} for ${protocol.name}. Find the official app independently and confirm the route, eligibility and withdrawal terms.`, 0],
    [`Fund a separate wallet and confirm contract addresses. ${age === null ? 'Listing date is missing; verify how long this deployment has been operating.' : 'Check that the live deployment matches the dated listing.'} Grant only the allowance you need.`, fee],
    [`Open the test position with no more than $${capital}. ${action}`, fee],
    [`Hold for at most ${FARM.hold_days} days. Check weekly from the TVL baseline $${protocol.tvl_usd}; exit if TVL falls below $${Math.round(protocol.tvl_usd * FARM.tvl_stop_fraction)} or withdrawal terms change.`, 0],
    ['Redeem the position on the same route. Check the returned balance and remove unused approvals where practical.', fee],
    ['Log the net fees and time from your receipts. Do not repeat the plan on the assumption that a reward will be announced.', 0],
  ];
  return steps.map(([text, cost], index) => ({ text, cost: `$${cost} in fees`, time: `${FARM.active_minutes[index]} minutes` }));
}

// Study §9.8,14: phase-1 step bounds and the gate's labeled cost/time format.
const MIN_STEPS = 3, MAX_STEPS = 12, MIN_STEP_LENGTH = 20, MAX_STEP_LENGTH = 600;

export function stepText(step: FarmStep): string {
  const tail = ` Cost: ${step.cost}. Time: ${step.time}.`;
  const text = `${step.text.slice(0, Math.max(0, MAX_STEP_LENGTH - tail.length))}${tail}`.slice(0, MAX_STEP_LENGTH);
  return text.length >= MIN_STEP_LENGTH ? text : `${text} Check the official app first.`;
}

export function farmEconomics(steps: string[], implied: number): FarmEconomics {
  let cost = 0, minutes = 0;
  for (const step of steps) {
    const parts = / Cost: (.*?) Time: (.*)$/.exec(step);
    for (const amount of (parts?.[1] ?? '').matchAll(/\$([\d,]+(?:\.\d+)?)/g)) cost += Number(amount[1]!.replaceAll(',', ''));
    for (const time of (parts?.[2] ?? '').matchAll(/(\d+(?:\.\d+)?)\s*(minute|hour|day)/g)) {
      minutes += Number(time[1]) * (time[2] === 'day' ? 24 * 60 : time[2] === 'hour' ? 60 : 1);
    }
  }
  const capital = Number(/^Budget \$(\d+)/.exec(steps[0] ?? '')?.[1] ?? 0);
  const baseline = /TVL baseline \$([^;]+);/.exec(steps[3] ?? '')?.[1];
  const pool = Math.max(1, baseline !== undefined && Number.isFinite(Number(baseline)) ? Number(baseline) : Infinity);
  const rewardPool = implied * FARM.airdrop_share;
  const reward = rewardPool * capital / (pool + capital);
  const drag = capital * FARM.cash_rate_annual * FARM.hold_days / 365;
  const net = reward - cost - drag;
  const rate = minutes ? net / (minutes / 60) : 0;
  const net_verdict = rate >= FARM.min_net_per_hour_usd ? 'farm' : net > 0 ? 'thin' : 'skip';
  return {
    total_cost_usd: cost, total_time_minutes: minutes, net_verdict, capital_usd: capital, modeled_reward_usd: reward,
    cash_drag_usd: drag, net_value_usd: net, net_per_hour_usd: rate,
    fee_cover_deposit_usd: rewardPool > cost && Number.isFinite(pool) ? pool * cost / (rewardPool - cost) : null,
  };
}

export function buildBoard(snapshot: Snapshot, model: ModelConstants = fitModel(snapshot)): BoardRow[] {
  return rankedProtocols(snapshot, model).map(({ protocol, model: score }, index) => {
    const farm_steps = farmSteps(protocol, score.age_days).map(stepText);
    return {
      ...protocol, model: score, rank: index + 1, token_status: 'pre-token', age_days: score.age_days,
      implied_value_usd: score.implied_value_usd, farm_steps,
      farm_economics: farmEconomics(farm_steps, score.implied_value_usd),
    };
  });
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols.filter(row => row.mcap_usd !== null && row.category !== 'CEX')
    .sort((left, right) => right.mcap_usd! - left.mcap_usd! || slugOrder(left, right))
    .slice(0, LIVE_ROWS)
    .map(({ slug, name, category, chains, tvl_usd, mcap_usd, change_7d }) => ({ slug, name, category, chains, tvl_usd, mcap_usd, change_7d }));
}

export function radarRow({ model, token_status, gecko_id, symbol, ...row }: BoardRow): RadarRow {
  return { ...row, ...model };
}

export function buildRadar(snapshot: Snapshot, model: ModelConstants = fitModel(snapshot)): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const watch = board.filter(row => watchlist.has(row.slug)).length;
  const total = snapshot.protocols.length;
  const ranked = new Set(board.map(row => row.slug));
  const liveToken = snapshot.protocols.filter(row => !ranked.has(row.slug) && row.mcap_usd !== null).length;
  return {
    board, radar: {
      model, diagnostics: model.diagnostics, model_version: MODEL_VERSION,
      as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd,
      watchlist_size: watchlist.size, board_size: board.length, early_size: board.length - watch, live_size: live.length,
      rows: board.map(radarRow), live,
      ledger: { watchlist: watch, early: board.length - watch, live_token: liveToken, other: total - board.length - liveToken, total },
    },
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

const numberOrNull = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;
const stringOrNull = (value: unknown) => typeof value === 'string' ? value : null;

export function parseSnapshot(text: string): Snapshot {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new SnapshotError('Snapshot is not valid JSON.'); }
  const raw = record(parsed);
  const asOf = dateOnly(raw?.as_of);
  const source = stringOrNull(raw?.source);
  const floor = numberOrNull(raw?.floor_usd);
  if (!raw || asOf === null || source === null || floor === null || !Number.isSafeInteger(floor) || floor <= 0) {
    throw new SnapshotError('Snapshot needs an as_of date, source and positive integer floor_usd.');
  }
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist) || !raw.watchlist.every(slug => typeof slug === 'string')) {
    throw new SnapshotError('Snapshot needs protocols and a watchlist of slugs.');
  }
  const protocols = raw.protocols.map((item, index): SnapshotProtocol => {
    const row = record(item);
    const tvl = numberOrNull(row?.tvl_usd);
    if (!row || typeof row.slug !== 'string' || typeof row.name !== 'string' || tvl === null) {
      throw new SnapshotError(`Protocol at index ${index} needs slug, name and finite TVL.`);
    }
    return {
      slug: row.slug, name: row.name, tvl_usd: tvl, category: stringOrNull(row.category),
      chains: Array.isArray(row.chains) ? row.chains.filter((chain): chain is string => typeof chain === 'string') : [],
      change_7d: numberOrNull(row.change_7d), mcap_usd: numberOrNull(row.mcap_usd), listed_at: dateOnly(row.listed_at),
      gecko_id: stringOrNull(row.gecko_id), symbol: stringOrNull(row.symbol),
    };
  });
  if (new Set(protocols.map(row => row.slug)).size !== protocols.length) throw new SnapshotError('Protocol slugs must be unique.');
  return { as_of: asOf, source, floor_usd: floor, protocols, watchlist: raw.watchlist };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map(row => row.slug));
  const missing = snapshot.watchlist.filter(slug => !slugs.has(slug));
  if (missing.length) return `watchlist slugs missing: ${missing.slice(0, 5).join(', ')}`;
  if (slugs.size !== board.length) return 'board slugs must be unique';
  for (const [index, row] of board.entries()) {
    if (row.rank !== index + 1) return `rank ${index + 1} is ${row.rank}`;
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0) return `${row.slug} has an invalid implied value`;
    if (index && row.implied_value_usd > board[index - 1]!.implied_value_usd) return `row ${row.rank} is out of value order`;
    if (row.farm_steps.length < MIN_STEPS || row.farm_steps.length > MAX_STEPS) return `${row.slug} has an invalid farm step count`;
    if (row.farm_steps.some(step => typeof step !== 'string' || step.length < MIN_STEP_LENGTH || step.length > MAX_STEP_LENGTH)) return `${row.slug} has an invalid farm step`;
  }
  return board.length > 1 && board[0]!.implied_value_usd === board.at(-1)!.implied_value_usd ? 'all rows have the same implied value' : null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar).replaceAll('<', '\\u003c')};\n`;
}
