// Random parameter sweep over the dev dataset via tools/sim.ts. Seeded, so reruns match.
// Usage: node tools/sweep.ts [count] [seed]
// Prints the best configs by full-window PnL among those meeting the guardrails
// (>=20 round trips, drawdown <= 50%), with first/second-half PnL beside each so a config
// that only works on one half of the window is visible as such.

import { runSim, loadBatches } from './sim.ts';
import { DEFAULT_PARAMS, type Params } from '../strategy.ts';

const count = Number(process.argv[2] ?? 120);
let seed = Number(process.argv[3] ?? 42);
const rand = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pick = <T,>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];
const between = (lo: number, hi: number) => lo + rand() * (hi - lo);

function sample(): Params {
  return {
    ...DEFAULT_PARAMS,
    minReserveSol: pick([0.3, 0.5, 1, 2, 3, 5, 8, 12]),
    maxReserveSol: pick([15, 25, 35, 45, 60, 80]),
    maxAgeSlots: pick([800, 1500, 3000, 6000, 12000, 30000]),
    minTrades: pick([3, 5, 8, 12, 20, 30]),
    minBuyers: pick([3, 4, 6, 8, 12, 18]),
    minBuyShare: pick([0.5, 0.55, 0.6, 0.65, 0.7, 0.75]),
    minPriceMult: pick([1.0, 1.2, 1.5, 1.8, 2.5, 3.5, 5]),
    maxPriceMult: pick([4, 8, 15, 1000]),
    targetCostSol: pick([0.15, 0.25, 0.4, 0.6, 0.9, 1.3, 1.8, 2.5]),
    cashFloorSol: pick([0, 0.2, 0.5, 1.5]),
    addMaxDrawdownFromPeak: pick([0.08, 0.12, 0.18, 0.3, 1]),
    addMaxMult: pick([1.5, 2.5, 3.5, 6, 100]),
    addMaxReserveSol: pick([35, 50, 65, 85]),
    hardStopMult: pick([0.5, 0.6, 0.68, 0.75, 0.82, 0.88]),
    trailArmMult: pick([1.25, 1.4, 1.6, 2, 2.5, 3]),
    trailGiveback: pick([0.15, 0.22, 0.3, 0.38, 0.5]),
    timeStopSlots: pick([600, 1200, 2500, 4000, 9000, 100000]),
    timeStopMinMult: pick([0.9, 1.0, 1.1, 1.25]),
    buySlippageBps: pick([800, 1500, 3000, 6000]),
    flowDecayPerSlot: pick([0.98, 0.99, 0.995, 0.999]),
    minFlowSol: pick([0, 0, 0.2, 0.5, 1]),
    partialFrac: pick([0, 0, 0.4, 0.6]),
    partialMult: pick([1.8, 2.5, 3.5]),
  };
}

const batches = loadBatches();
const midSlot = batches[Math.floor(batches.length / 2)].slot;
const results: { params: Params; pnl: number; dd: number; rt: number; coins: number; win: number }[] = [];

for (let i = 0; i < count; i++) {
  const params = i === 0 ? DEFAULT_PARAMS : sample();
  if (params.maxReserveSol <= params.minReserveSol) continue;
  const r = runSim(params);
  results.push({ params, pnl: r.pnlSol, dd: r.maxDrawdown, rt: r.roundTrips, coins: r.coins, win: r.winRate });
  console.log(`${i} pnl=${r.pnlSol.toFixed(3)} dd=${r.maxDrawdown.toFixed(2)} rt=${r.roundTrips} coins=${r.coins} win=${r.winRate.toFixed(2)} target=${params.targetCostSol} minRes=${params.minReserveSol} minMult=${params.minPriceMult} stop=${params.hardStopMult}`);
}

const ok = results.filter((r) => r.rt >= 20 && r.dd <= 0.5).sort((a, b) => b.pnl - a.pnl);
console.log(`\n=== guardrail-ok: ${ok.length}/${results.length}; top 12 with split-half check ===`);
for (const r of ok.slice(0, 12)) {
  const h1 = runSim(r.params, -Infinity, midSlot);
  const h2 = runSim(r.params, midSlot, Infinity);
  console.log(`pnl=${r.pnl.toFixed(3)} h1=${h1.pnlSol.toFixed(3)} (rt ${h1.roundTrips}) h2=${h2.pnlSol.toFixed(3)} (rt ${h2.roundTrips}) dd=${r.dd.toFixed(2)} rt=${r.rt} win=${r.win.toFixed(2)}`);
  console.log(`  ${JSON.stringify(r.params)}`);
}
const bestAny = [...results].sort((a, b) => b.pnl - a.pnl)[0];
console.log(`\nbest regardless of guardrails: pnl=${bestAny.pnl.toFixed(3)} dd=${bestAny.dd.toFixed(2)} rt=${bestAny.rt}`);
console.log(`  ${JSON.stringify(bestAny.params)}`);
