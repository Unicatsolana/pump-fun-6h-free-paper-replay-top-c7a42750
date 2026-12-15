# Test results

All runs on the kit dev window (24h, 128,058 events, 1,222 coins) unless a 6h quarter is
named. The final window is a fresh 6h of chain data that does not exist yet, so these
numbers measure shape and guardrail headroom, not the final score.

## V1 (first build, before tuning)

Momentum pyramid: reserve 2–45 SOL, price ≥1.8x launch, 1.8 SOL cost target, 0.68x hard
stop, 4,000-slot time stop.

```
grade-local --driver process --worktree
net PnL   -9.583297929 SOL  (return -0.958, 90% interval -18.817 .. 1.046 SOL)
trading   578 fills over 48 coins, 48 round trips, win rate 0.167, max drawdown 0.971
guardrails NOT met (drawdown > 0.50)
```

## Shipped parameters

Entry age ≤800 slots, reserve 0.3–8 SOL, price ≥1.5x, ≥3 buyers, 0.2 SOL target, winner
extension to 2.2 SOL at 2.2x mark, 40% partial at 1.6x, 0.68x hard stop, 450-slot time
stop, trailing stop 1.8x arm / 22% giveback, drawdown brake at 22%.

```
grade-local --driver process --worktree
net PnL   -1.966393207 SOL  (return -0.197, 90% interval -4.791 .. 2.033 SOL)
top coins 3 coins made 48% of the gains; without them net PnL is -4.40 SOL
trading   1311 fills over 285 coins, 533 round trips, win rate 0.163, max drawdown 0.368
fees      1.113173894 SOL curve + 0.140700000 SOL tx
guardrails met (285 coins with a round trip >= 0.01 SOL, drawdown ok)
L1 regrade reproduced byte for byte
```

Process driver, not docker (no docker on this machine): the score stands, the
result_sha256 differs from the server's for that reason alone.

## Simulator cross-check (tools/sim.ts)

The approximate replay put V1 at −9.581 SOL against grade-local's −9.583, and the shipped
config at −2.152 against −1.966, close enough to rank parameters. Per 6h quarter, the
shipped config in the simulator:

| Quarter | PnL (SOL) | Round trips | Max drawdown |
|---|---|---|---|
| 1 | −1.02 | 51 | 0.16 |
| 2 | −2.09 | 59 | 0.21 |
| 3 | −2.46 | 104 | 0.25 |
| 4 | +1.91 | 72 | 0.09 |

## Stress copies (partial)

`grade-local --stress 8 --stress-jobs 4` was stopped at a 280 s timeout after 2 of 8
rebuilt copies: −4.11 SOL and −3.94 SOL. Both rebuilt 24h windows lose more than the dev
window itself, which matches the quarter table: the dev score leans on the coins that
happened to run in it. A full 20-copy stress run takes roughly 15–20 minutes on this
machine and was not completed.

## House pilots on the same window, for scale

| Bot | Net PnL (SOL) | Coins | Max drawdown | Guardrails |
|---|---|---|---|---|
| baseline-equal-weight | −0.019 | 5 | 0.009 | not met (coins) |
| pilot/sniper | −0.484 | 348 | 0.053 | met |
| pilot/reversion | −3.942 | 198 | 0.488 | met |
| pilot/momentum | −9.438 | 47 | 0.955 | not met (drawdown) |
| this entry | −1.966 | 285 | 0.368 | met |
