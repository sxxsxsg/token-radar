/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'radar-7';
const REFERENCE_TVL = 100_000_000;
const REFERENCE_FIT = { intercept: -1.835627, slope: -0.477734 };
const INTERVAL_FACTORS = { p10: 0.0576, p25: 0.3202, p75: 4.2836, p90: 9.655 };
const INTERVAL_BASIS = 'V7 report: five-fold token-group held-out log residuals across all 128 price comparables. Residual bands are not confidence intervals with guaranteed coverage.';
const REFERENCE_PRICE_COUNT = 128;
// Report fold IDs in sorted token-group order, frozen to avoid depending on NumPy's seeded shuffle at runtime.
const REFERENCE_INTERVAL_FOLDS = '0211441210413302434142213242041214322441313143420312333123331340031100400034140120322030400111120420330122412442304322340100242';

/** Frozen from V7 report §2.3: ridge-4 logistic fit on 383 publicly screened, dated peers. Not fitted at runtime. */
const RECORD_COEFFICIENTS = { intercept: -1.259044, age: 1.369508, size: 0.226849, growth: -0.448533 };

const PRICE_BACKTEST = {
  n: 95,
  // Each split's r2_log_cap is held-out log-cap R², not the in-sample diagnostic.
  splits: [
    { name: 'leave-one-out', n_test: 95, r2_log_cap: 0.131, p25_p75_hits: 45, p10_p90_hits: 74 },
    { name: '2025-01-01 cutoff', n_test: 31, r2_log_cap: -0.235, p25_p75_hits: 15, p10_p90_hits: 23 },
    { name: '2023–2026 walk-forward', n_test: 71, r2_log_cap: 0.004, p25_p75_hits: 38, p10_p90_hits: 52, folds: [{ year: 2026, n_test: 9 }] },
  ].map(split => ({ ...split, n: split.n_test })),
  ablations: [
    { name: 'Flat multiple', median_factor: [5.00, 5.35, 5.43], log_mae: [1.6814, 1.9499, 1.8032] },
    { name: 'TVL scale', median_factor: [3.23, 3.08, 2.85], log_mae: [1.4740, 1.6482, 1.5354] },
    { name: 'Scale + 7d', median_factor: [3.15, 2.66, 2.66], log_mae: [1.5025, 1.6524, 1.5615] },
    { name: 'Scale + age', median_factor: [3.06, 6.03, 4.86], log_mae: [1.4907, 2.3770, 1.7109] },
    { name: 'Scale + chains', median_factor: [3.26, 3.28, 3.04], log_mae: [1.4888, 1.7065, 1.5586] },
    { name: 'Scale + category', median_factor: [3.04, 2.86, 2.86], log_mae: [1.4448, 1.6367, 1.5411] },
    { name: 'Scale + all', median_factor: [3.12, 6.25, 4.72], log_mae: [1.5219, 2.3421, 1.8056] },
    { name: 'Scale + fixed random noise', median_factor: [3.45, 2.91, 2.91], log_mae: [1.4872, 1.6583, 1.5867] },
  ],
  limitations: 'Out-of-sample log-cap explanatory power is weak. The nominal 80% band is too narrow in the late cohort. Seven-day change worsens leave-one-out log MAE; category worsens both median error and log MAE in walk-forward. Neither enters C. 2026 walk-forward fold has only 9 rows, so its error estimate is unstable.',
};

const RECORD_BACKTEST = {
  n: 383,
  target: 'Token record present at snapshot time, not future issuance or airdrop probability',
  brier: 0.20225,
  auroc: 0.75652,
  splits: [
    { name: 'grouped 10-fold', n_test: 383, brier: 0.2048, age_only_brier: 0.2128, brier_gain_from_7d: 0.00383 },
    { name: '2025-01-01 cutoff', n_test: 226, brier: 0.2339, age_only_brier: 0.2530 },
    { name: '2023–2026 walk-forward', n_test: 343, brier: 0.2397, age_only_brier: 0.2490, brier_gain_from_7d: 0.00716 },
  ],
  shuffle: { permutations: 99, upper_tail_10_fold: 0.01, upper_tail_walk_forward: 0.01, note: 'Within-fold shuffle diagnostic, not a formal significance test.' },
};

export const FARM_DEFAULTS = {
  principal_usd: 10_000,
  drop_share: 0.07,
  weeks: 12,
  annual_opportunity_rate: 0.04,
  one_time_fee_range_usd: [0, 10],
  round_trip_fee_range_usd: [5, 30],
  fee_note: '待核对 — illustrative fee ranges, not quotes. Default verdict uses the upper ends; verify costs and eligibility before any action.',
  scenario_note: 'The drop is a conditional scenario, not a forecast. It assumes eligibility and a distribution proportional to principal / (TVL + principal).',
  farm_min_net_per_hour_usd: 25,
};

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  minutes: number;
  weekly?: boolean;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow extends SnapshotProtocol {
  rank: number;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: Omit<ReturnType<typeof impliedValue>, 'age_days'> & { conditional_rank: number };
  farm_steps: string[];
  farm_economics: ReturnType<typeof farmEconomics>;
}

type ModelConstants = ReturnType<typeof fitModel>;
type RadarData = ReturnType<typeof buildRadar>['radar'];

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** Median of observed values, averaging the middle pair for even-sized samples. */
function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function isPriceComparable(protocol: SnapshotProtocol): protocol is SnapshotProtocol & { mcap_usd: number } {
  return protocol.mcap_usd !== null && protocol.mcap_usd > 0 && protocol.tvl_usd > 0;
}

type PricePoint = { size: number; multiple: number; group: string };

function fitPriceLine(points: PricePoint[]) {
  const n = points.length;
  if (n < 2) return null;
  const sizeMean = points.reduce((sum, point) => sum + point.size, 0) / n;
  const multipleMean = points.reduce((sum, point) => sum + point.multiple, 0) / n;
  const sizeSquares = points.reduce((sum, point) => sum + (point.size - sizeMean) ** 2, 0);
  if (sizeSquares === 0) return null;
  const crossProducts = points.reduce((sum, point) => sum + (point.size - sizeMean) * (point.multiple - multipleMean), 0);
  const slope = crossProducts / sizeSquares;
  return { intercept: multipleMean - slope * sizeMean, slope, multipleMean };
}

function checkPriceBacktest(snapshot: Snapshot, points: PricePoint[], datedCount: number): void {
  const positiveCaps = snapshot.protocols.filter(protocol => protocol.mcap_usd !== null && protocol.mcap_usd > 0).length;
  const groups = [...new Set(points.map(point => point.group))].sort();
  // Counts must match exactly; only the interval calibration (not the other price backtests) is refitted.
  if (points.length !== REFERENCE_PRICE_COUNT || positiveCaps !== REFERENCE_PRICE_COUNT
      || datedCount !== PRICE_BACKTEST.n || groups.length !== REFERENCE_INTERVAL_FOLDS.length) {
    console.warn(`V7 price backtest counts differ: comparables=${points.length}/${REFERENCE_PRICE_COUNT}, positive caps=${positiveCaps}/${REFERENCE_PRICE_COUNT}, dated=${datedCount}/${PRICE_BACKTEST.n}, groups=${groups.length}/${REFERENCE_INTERVAL_FOLDS.length}`);
    return;
  }
  const foldByGroup = new Map(groups.map((group, index) => [group, Number(REFERENCE_INTERVAL_FOLDS[index])]));
  const heldOut = points.map(point => ({ ...point, fold: foldByGroup.get(point.group) }));
  const residuals: number[] = [];
  for (let fold = 0; fold < 5; fold++) {
    const fit = fitPriceLine(heldOut.filter(point => point.fold !== fold));
    if (fit === null) {
      console.warn(`V7 price backtest interval factors unavailable: could not fit fold ${fold + 1}`);
      return;
    }
    for (const point of heldOut) {
      if (point.fold === fold) residuals.push(point.multiple - (fit.intercept + fit.slope * point.size));
    }
  }
  residuals.sort((left, right) => left - right);
  const factors = [0.10, 0.25, 0.75, 0.90].map(percentile => {
    const index = percentile * (residuals.length - 1);
    const lower = Math.floor(index);
    return Math.exp(residuals[lower]! + (index - lower) * (residuals[Math.ceil(index)]! - residuals[lower]!));
  });
  // Absolute tolerance of 5.1e-5 allows the report's four-decimal rounding plus floating-point margin.
  const expected = Object.values(INTERVAL_FACTORS);
  if (!expected.every((factor, index) => Math.abs(factors[index]! - factor) <= 5.1e-5)) {
    console.warn(`V7 price backtest interval factors differ: got ${factors.join(', ')}, expected ${expected.join(', ')}`);
  }
}

/** Centered OLS of log(cap/TVL) on log(TVL/$100M), using all positive-cap comparables. */
export function fitModel(snapshot: Snapshot) {
  const comparables = snapshot.protocols.filter(isPriceComparable);
  const points = comparables.map(({ tvl_usd, mcap_usd, symbol, gecko_id, slug }) => ({
    size: Math.log(tvl_usd / REFERENCE_TVL),
    multiple: Math.log(mcap_usd / tvl_usd),
    logCap: Math.log(mcap_usd),
    group: symbol ? `symbol:${symbol.toLowerCase()}` : gecko_id ? `gecko:${gecko_id.toLowerCase()}` : `slug:${slug}`,
  }));
  const n = points.length;
  if (n < 2) throw new SnapshotError('OLS needs at least two positive-cap comparables');
  const fit = fitPriceLine(points);
  if (fit === null) throw new SnapshotError('OLS needs variation in comparable TVL');
  const { intercept, slope, multipleMean } = fit;
  const reference_fit_diff = { intercept: intercept - REFERENCE_FIT.intercept, slope: slope - REFERENCE_FIT.slope };
  if (!(Math.abs(reference_fit_diff.intercept) <= 1e-3 && Math.abs(reference_fit_diff.slope) <= 1e-3)) {
    console.warn(`V7 OLS differs from the report: intercept=${intercept}, slope=${slope}`);
  }
  const capMean = points.reduce((sum, point) => sum + point.logCap, 0) / n;
  const squaredErrors = points.reduce((sum, point) => sum + (point.multiple - (intercept + slope * point.size)) ** 2, 0);
  const multipleSquares = points.reduce((sum, point) => sum + (point.multiple - multipleMean) ** 2, 0);
  const capSquares = points.reduce((sum, point) => sum + (point.logCap - capMean) ** 2, 0);
  const model = {
    intercept,
    slope,
    reference_tvl_usd: REFERENCE_TVL,
    multiple_at_reference_tvl: Math.exp(intercept),
    record_coefficients: RECORD_COEFFICIENTS,
    interval_factors: INTERVAL_FACTORS,
    interval_basis: INTERVAL_BASIS,
    diagnostics: {
      n,
      reference_fit_diff,
      // In-sample log-cap R² on all fit comparables; price_backtest.splits uses held-out predictions.
      r2_log_cap: 1 - squaredErrors / capSquares,
      r2_log_multiple: 1 - squaredErrors / multipleSquares,
      median_multiple: Math.exp(median(points.map(point => point.multiple))),
      backtest_source: 'Frozen from the V7 snapshot study; not recalculated at runtime.',
      price_backtest: PRICE_BACKTEST,
      record_backtest: RECORD_BACKTEST,
    },
  };
  const datedCount = comparables.filter(protocol => ageDays(snapshot.as_of, protocol.listed_at) !== null).length;
  checkPriceBacktest(snapshot, points, datedCount);
  checkRecordBrier(snapshot, model);
  return model;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

export function impliedValue(protocol: SnapshotProtocol, asOf: string, model: ModelConstants) {
  if (protocol.tvl_usd <= 0) throw new SnapshotError(`${protocol.slug} needs positive TVL to score`);
  const size = Math.log(protocol.tvl_usd / model.reference_tvl_usd);
  const conditional_value_usd = protocol.tvl_usd * Math.exp(model.intercept + model.slope * size);
  const age_days = ageDays(asOf, protocol.listed_at);
  const coefficients = model.record_coefficients;
  const logit = age_days === null || protocol.change_7d === null ? null : coefficients.intercept
    + coefficients.age * Math.log1p(age_days / 365.25)
    + coefficients.size * size
    + coefficients.growth * Math.asinh(protocol.change_7d / 10);
  const record_score = logit === null ? null : 1 / (1 + Math.exp(-logit));
  const rank_multiplier = record_score === null ? 1 : 0.8 + 0.4 * record_score;
  const { p10, p25, p75, p90 } = model.interval_factors;
  return {
    age_days,
    conditional_value_usd,
    record_score,
    rank_multiplier,
    rank_value_usd: conditional_value_usd * rank_multiplier,
    change_7d_note: protocol.change_7d === null ? '7 日数据缺失' : null,
    interval_usd: {
      p10: conditional_value_usd * p10,
      p25: conditional_value_usd * p25,
      p75: conditional_value_usd * p75,
      p90: conditional_value_usd * p90,
    },
  };
}

const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCLUDED_NAMES = /\s(?:v\d+(?:\.\d+)?|\d+\.\d+)$|\b(?:wrapped|staked|staking)\b|^(?:Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)/i;

function screenExclusion(protocol: SnapshotProtocol): 'category' | 'name' | null {
  // If both rules match, count the row only under category.
  if (EXCLUDED_CATEGORIES.has(protocol.category ?? '')) return 'category';
  return EXCLUDED_NAMES.test(protocol.name) ? 'name' : null;
}

/** Whether a protocol records no token at all. */
export function isPreToken(protocol: SnapshotProtocol): boolean {
  return !protocol.gecko_id && !protocol.symbol;
}

export function isRankable(protocol: SnapshotProtocol, watchlist?: ReadonlySet<string>): boolean {
  // The watchlist overrides exclusions to preserve 40/40 coverage; no sealed watchlist row hits an exclusion.
  return isPreToken(protocol) && (watchlist?.has(protocol.slug) === true
    || screenExclusion(protocol) === null);
}

function checkRecordBrier(snapshot: Snapshot, model: ModelConstants): void {
  let peerCount = 0;
  let squaredErrors = 0;
  for (const protocol of snapshot.protocols) {
    if (!protocol.listed_at || screenExclusion(protocol) !== null) continue;
    const score = protocol.tvl_usd > 0 ? impliedValue(protocol, snapshot.as_of, model).record_score : null;
    // Null scores are not predictions; the report's 383-peer Brier had imputed missing 7d as zero.
    if (score === null) continue;
    if (!Number.isFinite(score)) {
      console.warn(`V7 record Brier unavailable: unscorable dated peer ${protocol.slug}`);
      return;
    }
    squaredErrors += (score - Number(!isPreToken(protocol))) ** 2;
    peerCount++;
  }
  const brier = peerCount > 0 ? squaredErrors / peerCount : null;
  // The sealed complete-case reference excludes two peers with missing 7d; keep the historical report values intact.
  const expectedCount = RECORD_BACKTEST.n - 2;
  const expectedBrier = 0.20271;
  // Absolute tolerance of 1e-4 accommodates rounding of the frozen coefficients and Brier reference.
  const tolerance = 1e-4;
  if (brier === null || Math.abs(brier - expectedBrier) > tolerance || peerCount !== expectedCount) {
    console.warn(`V7 record Brier=${brier ?? 'unavailable'} (expected ${expectedBrier}); peers=${peerCount} (expected ${expectedCount})`);
  }
}

const compareSlugs = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0;

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = fitModel(snapshot)): BoardRow[] {
  const watchlist = new Set(snapshot.watchlist);
  const protocols = new Map(snapshot.protocols.map(protocol => [protocol.slug, protocol]));
  for (const slug of snapshot.watchlist) {
    const protocol = protocols.get(slug);
    if (protocol === undefined) throw new SnapshotError(`Watchlist slug ${slug} is missing from the snapshot`);
    if (!isPreToken(protocol)) throw new SnapshotError(`Watchlist slug ${slug} already has a token record`);
  }
  const scored = snapshot.protocols.filter(protocol => isRankable(protocol, watchlist))
    .map(protocol => ({ protocol, score: impliedValue(protocol, snapshot.as_of, model) }));
  const byConditional = [...scored].sort((left, right) => right.score.conditional_value_usd - left.score.conditional_value_usd
    || compareSlugs(left.protocol.slug, right.protocol.slug));
  const conditionalRanks = new Map(byConditional.map(({ protocol }, index) => [protocol.slug, index + 1]));
  scored.sort((left, right) => right.score.rank_value_usd - left.score.rank_value_usd
    || compareSlugs(left.protocol.slug, right.protocol.slug));
  return scored.map(({ protocol, score: { age_days, ...values } }, index) => {
    const plan = farmSteps(protocol);
    return {
      rank: index + 1,
      ...protocol,
      token_status: 'pre-token',
      age_days,
      implied_value_usd: Math.round(values.rank_value_usd),
      model: { ...values, conditional_rank: conditionalRanks.get(protocol.slug)! },
      farm_steps: plan.map(stepText),
      farm_economics: farmEconomics(plan, values.rank_value_usd, protocol.tvl_usd),
    };
  });
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  const suffix = ` Cost: ${step.cost}. Active time: ${step.minutes} minutes${step.weekly ? ' each week' : ''}.`;
  const limit = 600 - suffix.length;
  if (step.text.length > limit) {
    const boundary = step.text.lastIndexOf(' ', limit);
    const wholeWords = boundary > 0 ? step.text.slice(0, boundary) : '';
    if (wholeWords.trim() && wholeWords.length + suffix.length <= 600) return `${wholeWords}${suffix}`;
  }
  return `${step.text.slice(0, limit)}${suffix}`;
}

export function farmEconomics(steps: FarmStep[], rankValue: number, tvl: number, assumptions = FARM_DEFAULTS) {
  const { principal_usd, drop_share, weeks, annual_opportunity_rate, one_time_fee_range_usd, round_trip_fee_range_usd } = assumptions;
  const one_time_fee_usd = Math.max(...one_time_fee_range_usd);
  const round_trip_fee_usd = Math.max(...round_trip_fee_range_usd);
  const total_cost_usd = one_time_fee_usd + round_trip_fee_usd;
  const one_time_minutes = steps.reduce((sum, step) => sum + (step.weekly ? 0 : step.minutes), 0);
  const weekly_minutes = steps.reduce((sum, step) => sum + (step.weekly ? step.minutes : 0), 0);
  const total_time_minutes = one_time_minutes + weeks * weekly_minutes;
  const position_share = principal_usd / (tvl + principal_usd);
  const scenario_drop_usd = rankValue * drop_share * position_share;
  const net_after_fees_usd = scenario_drop_usd - total_cost_usd;
  const opportunity_cost_usd = principal_usd * annual_opportunity_rate * (weeks / 52);
  const net_after_opportunity_usd = net_after_fees_usd - opportunity_cost_usd;
  const net_per_active_hour_usd = net_after_opportunity_usd / (total_time_minutes / 60);
  const net_verdict = net_after_opportunity_usd > 0 && net_per_active_hour_usd > assumptions.farm_min_net_per_hour_usd
    ? 'farm' : net_after_fees_usd > 0 ? 'thin' : 'skip';
  const fullCost = total_cost_usd + opportunity_cost_usd;
  return {
    one_time_fee_usd,
    round_trip_fee_usd,
    total_cost_usd,
    one_time_minutes,
    weekly_minutes,
    total_time_minutes,
    position_share,
    scenario_drop_usd,
    net_after_fees_usd,
    opportunity_cost_usd,
    net_after_opportunity_usd,
    net_per_active_hour_usd,
    net_verdict,
    break_even: {
      zero_drop: { net_after_fees_usd: -total_cost_usd, net_after_opportunity_usd: -fullCost },
      minimum_drop_share_for_fees: rankValue * position_share > 0 ? total_cost_usd / (rankValue * position_share) : null,
      minimum_drop_share_for_full_cost: rankValue * position_share > 0 ? fullCost / (rankValue * position_share) : null,
      by_drop_share: [{ name: 'low', share: 0.03 }, { name: 'default', share: drop_share }, { name: 'high', share: 0.12 }]
        .map(({ name, share }) => ({
          name,
          drop_share: share,
          minimum_s_for_fees_usd: share * position_share > 0 ? total_cost_usd / (share * position_share) : null,
          minimum_s_for_full_cost_usd: share * position_share > 0 ? fullCost / (share * position_share) : null,
        })),
    },
  };
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(protocol: SnapshotProtocol, capital: number, chain: string): string {
  const category = (protocol.category ?? '').toLowerCase();
  const name = protocol.name;
  if (category.includes('lend') || category.includes('cdp') || category.includes('collateral')) return `Supply $${capital} of an approved asset to ${name} on ${chain}; check withdrawal liquidity and do not borrow for this trial.`;
  if (category.includes('dex') || category.includes('yield') || category.includes('farm') || category.includes('liquidity')) return `Add $${capital} of liquidity to a verified ${name} pool on ${chain}; log the LP receipt and check pool slippage.`;
  if (category.includes('bridge')) return `Bridge up to $${capital} through ${name} to ${chain}; check both token contracts and verify the return route first.`;
  if (category.includes('staking') || category.includes('restak')) return `Test staking $${capital} through ${name} on ${chain}; check the receipt asset and unbonding delay.`;
  if (category.includes('options')) return `Preview a ${name} option on ${chain} with premium capped at $${capital}; check expiry and settlement before any order.`;
  if (category.includes('perp') || category.includes('derivative') || category.includes('basis trading') || category.includes('synthetic')) return `Preview a ${name} position on ${chain} with up to $${capital} collateral; verify liquidation rules and do not assume leverage is necessary.`;
  if (category.includes('prediction')) return `Preview a position of up to $${capital} on ${name} on ${chain}; verify settlement terms and whether the position can be closed early.`;
  if (category.includes('vault') || category.includes('curator') || category.includes('allocator') || category.includes('risk')) return `Test depositing $${capital} in a verified ${name} vault on ${chain}; inspect its underlying strategy and redemption queue.`;
  if (category.includes('stable') || category.includes('reserve currency')) return `Preview a $${capital} deposit or mint of ${name}'s stable asset on ${chain}; check reserve and redemption rules.`;
  if (category.includes('rwa')) return `Check whether a $${capital} subscription to ${name} on ${chain} meets its minimum, eligibility and redemption requirements.`;
  if (category.includes('insurance')) return `Get a quote from ${name} on ${chain} with a $${capital} test budget; review exclusions and whether premiums are refundable.`;
  if (category.includes('gaming') || category.includes('game') || category.includes('nft marketplace') || category.includes('launchpad')) return `Check a ${name} game or asset action on ${chain} with a $${capital} cap; confirm the receipt, restrictions and resale costs.`;
  if (category.includes('social')) return `Preview a ${name} profile action on ${chain} with a $${capital} cap; confirm whether it is paid or reversible.`;
  return `Preview one ${protocol.category ?? 'protocol'} action of up to $${capital} in ${name} on ${chain}; check the asset received and how to reverse the transaction.`;
}

export function farmSteps(protocol: SnapshotProtocol, assumptions = FARM_DEFAULTS): FarmStep[] {
  const chain = protocol.chains[0] ?? 'its supported chain (verify the network)';
  const name = protocol.name;
  const principal = assumptions.principal_usd.toLocaleString('en-US');
  const [setupLow, setupHigh] = assumptions.one_time_fee_range_usd;
  const [tripLow, tripHigh] = assumptions.round_trip_fee_range_usd;
  const action = actionFor(protocol, Math.min(100, assumptions.principal_usd), chain);
  return [
    {
      text: `Use a dedicated wallet for ${name} on ${chain}. Confirm the chain ID and gas asset, keep the seed offline, and separate the $${principal} model principal from the fee reserve.`,
      cost: `assumed setup $${setupLow}–$${setupHigh} (待核对)`,
      minutes: 5,
    },
    {
      text: `Check ${name}'s official app and terms for ${chain}: match the contract and asset, confirm any campaign and eligibility, and record fees and withdrawal limits. Without confirmation, model a $0 drop and do not fund for rewards.`,
      cost: 'no on-chain fee for this check',
      minutes: 10,
    },
    {
      text: `If verified, trial or preview the route: ${action} Check the exit quote before scaling toward the $${principal} scenario, and do not exceed the verified budget.`,
      cost: `assumed entry and exit together $${tripLow}–$${tripHigh} (待核对); principal is separate`,
      minutes: 15,
    },
    {
      text: `Review the ${name} position on ${chain} weekly for the ${assumptions.weeks}-week scenario. Check eligibility, measured fees, withdrawal liquidity and S-based break-even; do not repeat transactions just to create activity.`,
      cost: 'no fee for read-only monitoring',
      minutes: 5,
      weekly: true,
    },
    {
      text: `Plan the exit from ${name} on ${chain} by week ${assumptions.weeks}. Exit earlier if eligibility is lost or the scenario falls below full-cost break-even; if a lock or pause blocks exit, stop adding capital and check the official recovery instructions.`,
      cost: 'exit allowance is already included in the round-trip range',
      minutes: 15,
    },
    {
      text: `Log the public wallet address, ${name} position on ${chain}, transaction hashes, actual costs and active minutes. Check the returned balance and document any eligibility decision separately from the modeled drop.`,
      cost: 'no on-chain fee to keep the log',
      minutes: 5,
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot) {
  return snapshot.protocols
    .filter(isPriceComparable)
    .sort((left, right) => right.mcap_usd - left.mcap_usd || compareSlugs(left.slug, right.slug))
    .map(({ slug, name, category, chains, tvl_usd, mcap_usd, change_7d }) => ({ slug, name, category, chains, tvl_usd, mcap_usd, change_7d }));
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = fitModel(snapshot)) {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const tokenRecords = snapshot.protocols.filter(protocol => !isPreToken(protocol));
  const positiveCaps = tokenRecords.filter(protocol => (protocol.mcap_usd ?? 0) > 0).length;
  const excluded = { category: 0, name: 0 };
  for (const protocol of snapshot.protocols) {
    if (!isPreToken(protocol) || watchlist.has(protocol.slug)) continue;
    const reason = screenExclusion(protocol);
    if (reason !== null) excluded[reason]++;
  }
  const rows = board.map(({ gecko_id, symbol, token_status, ...row }) => ({ ...row, is_watchlist: watchlist.has(row.slug) }));
  const watchlistCovered = rows.filter(row => row.is_watchlist).length;
  const radar = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    diagnostics: model.diagnostics,
    farm_defaults: FARM_DEFAULTS,
    audit: {
      snapshot_rows: snapshot.protocols.length,
      candidates: board.length,
      excluded_without_record: excluded.category + excluded.name,
      excluded_by_category: excluded.category,
      excluded_by_name: excluded.name,
      token_records: tokenRecords.length,
      token_records_positive_cap: positiveCaps,
      token_records_nonpositive_or_missing_cap: tokenRecords.length - positiveCaps,
      token_records_null_cap: tokenRecords.filter(protocol => protocol.mcap_usd === null).length,
      token_records_zero_cap: tokenRecords.filter(protocol => protocol.mcap_usd === 0).length,
      token_records_negative_cap: tokenRecords.filter(protocol => (protocol.mcap_usd ?? 0) < 0).length,
      watchlist_covered: watchlistCovered,
    },
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter(row => row.tvl_usd < snapshot.floor_usd).length,
    off_list_size: board.length - watchlistCovered,
    live_size: live.length,
    rows,
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const step of steps) {
      const length = step.trim().length;
      if (length < 20 || length > 600) return `${r.slug} has a farm step of ${length} characters`;
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has implied value ${r.implied_value_usd} above the gate maximum`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
