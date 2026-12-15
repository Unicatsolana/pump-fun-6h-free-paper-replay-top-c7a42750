// Third sweep: loose exits. Sweep2's tight trailing/time stops cut every runner before its
// curve completed, so no 6h quarter printed above +0.23 SOL. Here positions are held toward
// completion behind only a deep hard stop, and size accumulates by pyramiding as the reserve
// (and therefore the 1% order cap) grows. Scored like sweep2: right tail per 6h quarter,
// guardrails checked per quarter.
//
// Usage: node tools/sweep3.ts [count] [seed]

import { runSim, loadBatches } from './sim.ts';
import { DEFAULT_PARAMS, type Params } from '../strategy.ts';

const count = Number(process.argv[2] ?? 80);
let seed = Number(process.argv[3] ?? 11);
const rand = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pick = <T,>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];

function sample(): Params {
  return {
    ...DEFAULT_PARAMS,
    minReserveSol: pick([0.3, 0.5, 0.8, 1.2, 2, 3]),
    maxReserveSol: pick([4, 6, 10, 16, 25]),
    maxAgeSlots: pick([400, 800, 1500, 3000, 6000]),
    minTrades: pick([2, 3, 4, 6, 10]),
    minBuyers: pick([2, 3, 4, 6, 9]),
    minBuyShare: pick([0.55, 0.65, 0.75, 0.85]),
    minPriceMult: pick([1.0, 1.1, 1.25, 1.5]),
    maxPriceMult: pick([2.5, 4, 1000]),
    targetCostSol: pick([0.2, 0.3, 0.45, 0.65, 0.9, 1.3]),
    cashFloorSol: pick([0, 0.3]),
    addMaxDrawdownFromPeak: pick([0.25, 0.4, 0.6, 1]),
    addMaxMult: pick([4, 8, 100]),
    addMaxReserveSol: pick([50, 70, 85]),
    hardStopMult: pick([0.3, 0.4, 0.5, 0.6, 0.7]),
    trailArmMult: pick([2.5, 4, 7, 100]),
    trailGiveback: pick([0.45, 0.6, 0.75]),
    timeStopSlots: pick([3000, 8000, 100000]),
    timeStopMinMult: pick([0.9, 1.05]),
    buySlippageBps: pick([1500, 2500, 4000]),
    flowDecayPerSlot: pick([0.99, 0.995, 0.999]),
    minFlowSol: pick([0, 0, 0.15]),
    partialFrac: pick([0, 0, 0.5]),
    partialMult: pick([3, 5]),
  };
}

const batches = loadBatches();
const start = batches[0].slot;
const span = batches[batches.length - 1].slot - start;
const quarters = [0, 1, 2, 3].map((k) => [start + (span * k) / 4, start + (span * (k + 1)) / 4] as const);

interface Scored { params: Params; qPnl: number[]; qRt: number[]; qDd: number[]; score: number }
const scored: Scored[] = [];
for (let i = 0; i < count; i++) {
  const params = sample();
  if (params.maxReserveSol <= params.minReserveSol) continue;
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
  console.log(`${i} q=[${qPnl.map((x) => x.toFixed(2)).join(',')}] rt=[${qRt.join(',')}] dd=[${qDd.map((x) => x.toFixed(2)).join(',')}] score=${score.toFixed(2)} target=${params.targetCostSol} stop=${params.hardStopMult} trail=${params.trailArmMult}/${params.trailGiveback}`);
}

scored.sort((a, b) => b.score - a.score);
console.log('\n=== top 10 by right-tail score ===');
for (const s of scored.slice(0, 10)) {
  console.log(`score=${s.score.toFixed(2)} q=[${s.qPnl.map((x) => x.toFixed(3)).join(', ')}] rt=[${s.qRt.join(',')}] dd=[${s.qDd.map((x) => x.toFixed(2)).join(',')}]`);
  console.log(`  ${JSON.stringify(s.params)}`);
}
