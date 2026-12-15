// Fourth sweep: around sweep2's best shape (early entry, 0.3 SOL target, 250-slot time stop,
// partial at 1.8x), varying the winner-extension target that only unlocks after a position is
// already in profit, plus stake/exit tweaks. Scored per 6h quarter like sweep2/sweep3.
//
// Usage: node tools/sweep4.ts [count] [seed]

import { runSim, loadBatches } from './sim.ts';
import type { Params } from '../strategy.ts';

const BASE: Params = {
  minReserveSol: 0.4, maxReserveSol: 5, maxAgeSlots: 3000, minTrades: 3, minBuyers: 2,
  minBuyShare: 0.5, minPriceMult: 1.3, maxPriceMult: 1000, targetCostSol: 0.3, cashFloorSol: 0,
  addMaxDrawdownFromPeak: 0.18, addMaxMult: 6, addMaxReserveSol: 20, hardStopMult: 0.72,
  trailArmMult: 1.8, trailGiveback: 0.2, timeStopSlots: 250, timeStopMinMult: 1.05,
  buySlippageBps: 3500, sellSlippageBps: 5000, flowDecayPerSlot: 0.997, minFlowSol: 0,
  partialFrac: 0.5, partialMult: 1.8, winnerTargetSol: 0.3, winnerArmMult: 1.8,
};

const count = Number(process.argv[2] ?? 80);
let seed = Number(process.argv[3] ?? 23);
const rand = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pick = <T,>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];

function sample(): Params {
  return {
    ...BASE,
    minReserveSol: pick([0.3, 0.4, 0.7, 1]),
    maxReserveSol: pick([3, 5, 8]),
    maxAgeSlots: pick([800, 1500, 3000]),
    minBuyers: pick([2, 3, 4]),
    minPriceMult: pick([1.1, 1.3, 1.5]),
    targetCostSol: pick([0.2, 0.25, 0.3, 0.4]),
    winnerTargetSol: pick([0.3, 0.6, 1.0, 1.5, 2.2, 3.0]),
    winnerArmMult: pick([1.3, 1.5, 1.8, 2.2]),
    addMaxReserveSol: pick([20, 35, 50, 70]),
    addMaxMult: pick([3.5, 6, 100]),
    hardStopMult: pick([0.6, 0.68, 0.72, 0.8]),
    trailArmMult: pick([1.5, 1.8, 2.2]),
    trailGiveback: pick([0.18, 0.24, 0.3, 0.38]),
    timeStopSlots: pick([250, 450, 800]),
    partialFrac: pick([0, 0.4, 0.5]),
    partialMult: pick([1.6, 1.8, 2.2, 2.8]),
  };
}

const batches = loadBatches();
const start = batches[0].slot;
const span = batches[batches.length - 1].slot - start;
const quarters = [0, 1, 2, 3].map((k) => [start + (span * k) / 4, start + (span * (k + 1)) / 4] as const);

interface Scored { params: Params; qPnl: number[]; qRt: number[]; qDd: number[]; score: number }
const scored: Scored[] = [];
for (let i = 0; i < count; i++) {
  const params = i === 0 ? BASE : sample();
  const qPnl: number[] = [];
  const qRt: number[] = [];
  const qDd: number[] = [];
  for (const [from, to] of quarters) {
    const r = runSim(params, from, to);
    qPnl.push(r.pnlSol); qRt.push(r.roundTrips); qDd.push(r.maxDrawdown);
  }
  const best = Math.max(...qPnl);
  const mean = qPnl.reduce((a, b) => a + b, 0) / 4;
  const guardrailQuarters = qRt.filter((rt, k) => rt >= 20 && qDd[k] <= 0.5).length;
  const score = best + 0.5 * mean - (4 - guardrailQuarters) * 1.5;
  scored.push({ params, qPnl, qRt, qDd, score });
  console.log(`${i} q=[${qPnl.map((x) => x.toFixed(2)).join(',')}] rt=[${qRt.join(',')}] score=${score.toFixed(2)} target=${params.targetCostSol} winTarget=${params.winnerTargetSol}@${params.winnerArmMult} partial=${params.partialFrac}@${params.partialMult}`);
}

scored.sort((a, b) => b.score - a.score);
console.log('\n=== top 10 by right-tail score ===');
for (const s of scored.slice(0, 10)) {
  console.log(`score=${s.score.toFixed(2)} q=[${s.qPnl.map((x) => x.toFixed(3)).join(', ')}] rt=[${s.qRt.join(',')}] dd=[${s.qDd.map((x) => x.toFixed(2)).join(',')}]`);
  console.log(`  ${JSON.stringify(s.params)}`);
}
