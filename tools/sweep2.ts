// Second sweep: early-entry, small-stake, fast-exit space, scored on 6h quarters of the dev
// window because the final is 6h and the paid places sit in the right tail. A config that
// loses a little in three quarters and prints +4 in one beats a config that loses 0.2 in all
// four: only the first can reach a paid place. Guardrails are checked per quarter too
// (>=20 round trips, drawdown <= 50%), since that is the window they will be judged on.
//
// Usage: node tools/sweep2.ts [count] [seed]

import { runSim, loadBatches } from './sim.ts';
import { DEFAULT_PARAMS, type Params } from '../strategy.ts';

const count = Number(process.argv[2] ?? 80);
let seed = Number(process.argv[3] ?? 7);
const rand = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pick = <T,>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];

function sample(): Params {
  return {
    ...DEFAULT_PARAMS,
    minReserveSol: pick([0.2, 0.4, 0.7, 1, 1.5, 2.5]),
    maxReserveSol: pick([3, 5, 8, 12, 20]),
    maxAgeSlots: pick([300, 600, 1000, 1800, 3000]),
    minTrades: pick([2, 3, 4, 6, 8]),
    minBuyers: pick([2, 3, 4, 5, 7]),
    minBuyShare: pick([0.5, 0.6, 0.7, 0.8, 0.9]),
    minPriceMult: pick([1.0, 1.05, 1.15, 1.3, 1.6]),
    maxPriceMult: pick([1.8, 2.5, 4, 1000]),
    targetCostSol: pick([0.1, 0.15, 0.2, 0.3, 0.45, 0.7, 1.0]),
    cashFloorSol: pick([0, 0.3, 1]),
    addMaxDrawdownFromPeak: pick([0.1, 0.18, 0.3, 1]),
    addMaxMult: pick([2, 3.5, 6, 100]),
    addMaxReserveSol: pick([20, 35, 50, 85]),
    hardStopMult: pick([0.55, 0.65, 0.72, 0.8, 0.87]),
    trailArmMult: pick([1.3, 1.5, 1.8, 2.2]),
    trailGiveback: pick([0.2, 0.28, 0.36, 0.45]),
    timeStopSlots: pick([250, 450, 800, 1400, 2500]),
    timeStopMinMult: pick([0.95, 1.05, 1.15]),
    buySlippageBps: pick([1000, 2000, 3500]),
    flowDecayPerSlot: pick([0.985, 0.992, 0.997]),
    minFlowSol: pick([0, 0, 0.1, 0.3]),
    partialFrac: pick([0, 0.5, 0.5]),
    partialMult: pick([1.8, 2.5, 3.5]),
  };
}

const batches = loadBatches();
const start = batches[0].slot;
const span = batches[batches.length - 1].slot - start;
const quarters = [0, 1, 2, 3].map((k) => [start + (span * k) / 4, start + (span * (k + 1)) / 4] as const);

interface Scored {
  params: Params;
  qPnl: number[];
  qRt: number[];
  qDd: number[];
  score: number;
}

const scored: Scored[] = [];
for (let i = 0; i < count; i++) {
  const params = sample();
  if (params.maxReserveSol <= params.minReserveSol) continue;
  const qPnl: number[] = [];
  const qRt: number[] = [];
  const qDd: number[] = [];
  for (const [from, to] of quarters) {
    const r = runSim(params, from, to);
    qPnl.push(r.pnlSol);
    qRt.push(r.roundTrips);
    qDd.push(r.maxDrawdown);
  }
  const best = Math.max(...qPnl);
  const mean = qPnl.reduce((a, b) => a + b, 0) / 4;
  const guardrailQuarters = qRt.filter((rt, k) => rt >= 20 && qDd[k] <= 0.5).length;
  // Right-tail first, ruin and guardrail misses penalised.
  const score = best + 0.5 * mean - (4 - guardrailQuarters) * 1.5;
  scored.push({ params, qPnl, qRt, qDd, score });
  console.log(`${i} q=[${qPnl.map((x) => x.toFixed(2)).join(',')}] rt=[${qRt.join(',')}] dd=[${qDd.map((x) => x.toFixed(2)).join(',')}] score=${score.toFixed(2)} target=${params.targetCostSol} res=${params.minReserveSol}-${params.maxReserveSol} age=${params.maxAgeSlots}`);
}

scored.sort((a, b) => b.score - a.score);
console.log('\n=== top 10 by right-tail score ===');
for (const s of scored.slice(0, 10)) {
  console.log(`score=${s.score.toFixed(2)} q=[${s.qPnl.map((x) => x.toFixed(3)).join(', ')}] rt=[${s.qRt.join(',')}] dd=[${s.qDd.map((x) => x.toFixed(2)).join(',')}]`);
  console.log(`  ${JSON.stringify(s.params)}`);
}
