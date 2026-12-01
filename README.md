# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/sxxsxsg/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/sxxsxsg/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Radar radar-6 builds a 198-row board covering all 40/40 watchlist entries, plus 158 early pre-token rows below the $50M TVL floor. The ledger accounts for all 758 snapshot protocols — 40 watchlist, 158 early, 144 live-token and 416 other — and the Live tab shows a top-24 sample of the live set by market cap (excluding CEX). Every row includes a costed farm plan, and the static offline dashboard has Board, Method, Live and Ledger tabs with expandable protocol detail views.

## Model

Two stages. The post-token value is the fitted log-log curve `log10(mcap_usd) = a + b * log10(tvl_usd)` over 128 live comparables: `a ≈ 3.025`, `b ≈ 0.522`, `R² ≈ 0.194`; the overall median market-cap/TVL ratio is approximately 0.214. The fit is weak, so implied values are order-of-magnitude estimates.

The implied value is the post-token value multiplied by the launch odds from a ridge logit fitted on the snapshot's own 758 peers (144 already have tokens, base rate ≈ 19.0%): `log age` and `ln TVL` are kept; 7-day growth and category token share are dropped; a noise control is dropped because it must fail. Brier 0.146 against 0.154 for the base rate, and 0.104 against 0.117 on walk-forward. Watchlist protocols that share a parent with a traded token take a ×0.5 sibling discount (6 rows).

No other adjustment survives. Family, growth, maturity and chain-count factors were all tested and rejected by the double-blind rule — a term is kept only if it improves both the median miss and the log-RMSE on leave-one-out and on pooled walk-forward, with a 90% bootstrap sign hold. The family factor is the close call: it improves walk-forward (×2.83 vs ×3.08) but worsens leave-one-out (×3.50 vs ×3.40) and holds its sign in only 39% of refits, so the board ships the size curve only.

Backtest: leave-one-out median miss ×3.40 against a flat ×5.07. The time split trains on 64 comparables listed before 2025-01-01 and tests on 31 listed on or after that date; undated comparables enter neither split. Out-of-sample log10 RMSE is approximately 0.977, and the median absolute error factor is approximately 3.08× against a flat ×5.35. Walk-forward across the 2024, 2025 and 2026 listing cohorts is ×3.08 against a flat ×5.43 (folds ×2.81, ×2.55 and ×7.09 — the newest listings are the hardest). Bands: the P25–P75 band covers 49% of leave-one-out checks and 51% of walk-forward checks; P10–P90 covers 80% and 75%.

## Net verdict

Let `reward = 7% × implied value × capital / (TVL + capital)` and `net = reward − fees − cash drag` (4% annual over a 28-day hold). A row is **farm** if it nets at least $20 per active hour, **thin** if net is positive, otherwise **skip**. Across the 198 rows in `out/board.json`: **66 farm / 32 thin / 100 skip**. The top five rows are all skip; the first farm is #14 ink-bridge.

Defaults: a 7% airdrop share; deposits sized by TVL band ($10,000 / $5,000 / $2,000 / $1,000) and capped at $10,000; fees of $12 on Ethereum and $3 elsewhere — an illustrative December 2026 route budget, not measured quotes; 36 active minutes per plan; a 75% TVL stop.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=9wx9xbdw&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
