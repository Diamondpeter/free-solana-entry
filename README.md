# Free Solana Sprint — Regime-Gated Mean Reversion

[![make.fun](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/Diamondpeter/free-solana-entry/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/Diamondpeter/free-solana-entry/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e)

A deterministic hourly-bars bot for the make.fun bars-replay harness.
SOL acts as the market regime filter: longs only while SOL holds above
its trailing 12h mean without a sharp 6h drop. Other assets are bought
only after a deep oversold dip (z-score at or below -1.5 against the
trailing 12h mean) prints a confirmation bar closing above the prior
bar's high, sized inversely to volatility under an 18% weight cap, at
most three positions at once. Exits on reversion to the mean, a 12-bar
time stop, or hard stops if the dip extends. Cash is the default in a
falling regime; a late-window fallback secures the minimum trade
count. No clock, no randomness, no network.

Dev window grade-local: net PnL -68.27 USDC, 20 trades, max drawdown
0.93%, guardrails met; buy-and-hold baseline -869.34 USDC.

Entry: [make.fun bounty](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e)
