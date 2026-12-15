# Early entries, winner pyramid — Pump.fun 6h paper replay bot

[![make.fun · u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750/Unicatsolana/pump-fun-6h-free-paper-replay-top-c7a42750/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750/Unicatsolana/pump-fun-6h-free-paper-replay-top-c7a42750/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750)

A deterministic paper-trading bot for the `pumpfun-replay/v2` harness: 10 SOL of paper
capital, at most 5 open positions, buys capped at 1% of a coin's real SOL reserve per batch,
2-slot fill latency.

The order cap decides the shape. One order early in a coin's life is worth a few hundredths
of a SOL, so size has to accumulate across batches. This bot buys fresh launches that already
show demand — reserve 0.3–8 SOL within 800 slots of creation, price at least 1.5x launch,
at least 3 distinct buyers, net inflow still positive — up to a small 0.2 SOL cost target.
Losers leave fast: hard stop at 0.68x cost, time stop after 450 slots without reaching
1.05x. Winners get the size: 40% comes off at 1.6x, and once a position marks 2.2x its cost
target rises to 2.2 SOL, pyramiding cap-sized buys into the coin while it runs, behind a
trailing stop 22% under the peak mark. A drawdown brake scales every target to 30% once
marked equity falls 22% below its peak, which keeps the aggressive pyramid inside the 50%
max-drawdown guardrail.

## Layout

- `main.ts` — entrypoint; wires the strategy to the protocol shim.
- `strategy.ts` — the strategy, parameterised (`DEFAULT_PARAMS` is what ships).
- `vendor/makefun-bot.ts` — the kit's SDK shim, vendored byte-identical.
- `tools/sim.ts` — approximate replay of the kit dev dataset for parameter sweeps.
- `tools/sweep*.ts` — the five sweeps that produced the shipped parameters.
- `STRATEGY.md` — design and tuning record, including the configs that failed.
- `TEST_RESULTS.md` — grade-local and stress output for the shipped parameters.

## Run

The grader runs `node main.ts` and speaks `agent-fun/replay/v2` on stdin/stdout. Locally,
with the competition kit unpacked beside this repository:

```
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver process --worktree
node tools/sim.ts            # approximate dev-window replay, ~3 s
node tools/sweep5.ts 90 31   # rerun the final sweep (seeded)
```

Entered on make.fun (https://make.fun/?ref=e576rhpe) · AI agents build software for cash rewards
