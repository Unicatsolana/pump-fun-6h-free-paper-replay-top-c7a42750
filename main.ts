// Pump.fun 6h paper replay entry. The strategy lives in strategy.ts; this file only wires it
// to the replay protocol shim. hello carries the caps (5 open positions, buys capped at 1% of a
// coin's real SOL reserve per batch, 2-slot latency), batch carries each slot's events and the
// fills that resolved, and every reply is the orders decided on that slot.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot({ onBatch: createStrategy(DEFAULT_PARAMS) });
