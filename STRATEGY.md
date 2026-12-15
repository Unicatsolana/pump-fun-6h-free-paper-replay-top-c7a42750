# Strategy and tuning record

## Constraints that shaped the design

- 10 SOL paper capital, 5 open positions, buys capped at 1% of a coin's real SOL reserve
  per batch, 2-slot latency, ~1.25% curve fees each side.
- Guardrails: at least 20 coins with a round trip of 0.01 SOL or more, max drawdown 50%.
  Entries missing either rank below every entry that meets both, and a prize needs net
  PnL above 0.
- Paid cutoff in the two earlier pump replays this account entered: +6.076 SOL (Pump
  Sprint, our entry +0.150, rank 175/3,650) and +4.849 SOL at rank 8 (Pump Sharpest, our
  entry +0.919, rank 98/3,221; winner +26.156). Both entries sized too small to reach the
  cutoff even when they picked a runner.

## What the dev window says

The kit dev dataset is 24h, 1,222 coins, 35 curve completions. Every shape tested loses
money on it in expectation; the house pilots confirm the window is hard (momentum pilot
−9.44 SOL, sniper −0.48, reversion −3.94, equal-weight hold −0.02 over 5 coins). The final
is a fresh 6h window, and paid places sit in the right tail, so parameters were scored on
the four 6h quarters of the dev window: best quarter first, mean quarter second, a penalty
for any quarter missing the guardrails. A config losing 0.2 SOL every quarter can never
take a paid place; a config losing 2 SOL in three quarters and printing +2 to +8 in one
can, when the final window holds a runner it catches.

## Tuning path

1. **V1, pyramid into momentum** (reserve 2–45 SOL, price ≥1.8x, 1.8 SOL target, 0.68x
   stop): grade-local **−9.583 SOL**, 48 coins, win rate 17%, drawdown 97%. Buying size
   after a coin has already moved, with 2-slot latency, buys tops.
2. **Sweep 1** (120 random configs, full window): nothing positive; the least-bad
   guardrail-ok config lost 0.97 SOL with 0.15 SOL stakes. Smaller and earlier beat
   bigger and later at every size tested.
3. **Sweep 2** (early entry, 0.1–0.4 SOL stakes, fast time stops, scored per 6h quarter):
   best quarter +0.23 SOL. Tight trailing stops (20–36% giveback) and partials cut every
   runner before completion; the right tail never formed.
4. **Sweep 3** (loose exits, hold toward completion): worse. Losers held to −50% or more
   ate the bankroll; best score below sweep 2.
5. **Winner extension** (new mechanism): cost target stays small (0.2 SOL) until a held
   position marks a set multiple, then rises to 1–3 SOL so cap-sized buys pyramid only
   into coins already paying. Sweep 4 found a quarter at **+7.87 SOL** (3 SOL target
   armed at 1.3x) with the other quarters −5 to −9.5 and drawdown over the guardrail.
6. **Drawdown brake** (new mechanism): targets scale to 30% once marked equity is 22%
   below peak (again at 44%). Sweep 5 plus a focused grid around the best shape gave the
   shipped parameters.

## Shipped parameters

Entry: age ≤800 slots, reserve 0.3–8 SOL, ≥3 trades, ≥3 distinct buyers, buys ≥50% of
traded SOL, price ≥1.5x launch, decayed net inflow positive. Stake target 0.2 SOL,
reached by repeated cap-sized buys; add-ons stop if price falls 18% from its peak, the
position marks over 3.5x, or reserve passes 50 SOL. Exits: hard stop 0.68x, time stop
450 slots under 1.05x, 40% partial at 1.6x, trailing stop armed at 1.8x with 22%
giveback. Winner extension: target 2.2 SOL once the position marks 2.2x. Brake: 22%
drawdown → targets ×0.3. Buy slippage tolerance 35%, sell 50% — exits must fill.

## Expected distribution, stated plainly

On the dev window's four 6h quarters the shipped config prints −1.02, −2.09, −2.46,
+1.91 SOL (simulator; see TEST_RESULTS.md for grade-local on the full 24h), with 51–104
round trips and drawdown 16–25% per quarter, so guardrails hold with room. Median 6h
outcome is a loss near 2 SOL. The paid cutoff near +5 SOL needs a final window where a
coin this bot holds early runs to completion while the winner pyramid is armed; the
+7.87 SOL quarter in sweep 4 shows that path exists in this data, and the shipped config
trades some of that tail for drawdown control. This is a variance-seeking entry for a
top-10-of-~6,000 ranking, not a positive-expectancy strategy, and the numbers above are
the honest basis for that call.
