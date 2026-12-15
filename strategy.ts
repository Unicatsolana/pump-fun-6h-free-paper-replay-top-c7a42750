// Strategy core, parameterised so tools/sim.ts can sweep it against the dev dataset.
// main.ts runs it with DEFAULT_PARAMS; nothing here reads the clock, env, or randomness.

import { LAMPORTS_PER_SOL, type Batch, type BotState, type OrderInput } from './vendor/makefun-bot.ts';

const SOL = Number(LAMPORTS_PER_SOL);

export interface Params {
  minReserveSol: number;
  maxReserveSol: number;
  maxAgeSlots: number;
  minTrades: number;
  minBuyers: number;
  minBuyShare: number;
  minPriceMult: number;
  maxPriceMult: number;
  targetCostSol: number;
  cashFloorSol: number;
  addMaxDrawdownFromPeak: number;
  addMaxMult: number;
  addMaxReserveSol: number;
  hardStopMult: number;
  trailArmMult: number;
  trailGiveback: number;
  timeStopSlots: number;
  timeStopMinMult: number;
  buySlippageBps: number;
  sellSlippageBps: number;
  flowDecayPerSlot: number;
  minFlowSol: number;
  /** Sell this fraction of the position the first time it reaches partialMult (0 = never). */
  partialFrac: number;
  partialMult: number;
  /**
   * Winner extension: once a held position marks at winnerArmMult or better, its cost target
   * rises from targetCostSol to winnerTargetSol, so size piles into coins already paying.
   * Losers never see the bigger target.
   */
  winnerTargetSol: number;
  winnerArmMult: number;
  /**
   * Drawdown brake: when marked equity falls ddBrakeAt below its peak, every cost target is
   * scaled by ddBrakeScale (and again at twice that drawdown). Keeps an aggressive winner
   * pyramid from breaching the 50% max-drawdown guardrail before a runner pays.
   */
  ddBrakeAt: number;
  ddBrakeScale: number;
}

// Tuned on the kit dev window (see STRATEGY.md): small early stakes, fast time stop, size
// only piles in after a position marks 2.2x, drawdown brake at 22% equity drawdown.
export const DEFAULT_PARAMS: Params = {
  minReserveSol: 0.3,
  maxReserveSol: 8,
  maxAgeSlots: 800,
  minTrades: 3,
  minBuyers: 3,
  minBuyShare: 0.5,
  minPriceMult: 1.5,
  maxPriceMult: 1_000,
  targetCostSol: 0.2,
  cashFloorSol: 0,
  addMaxDrawdownFromPeak: 0.18,
  addMaxMult: 3.5,
  addMaxReserveSol: 50,
  hardStopMult: 0.68,
  trailArmMult: 1.8,
  trailGiveback: 0.22,
  timeStopSlots: 450,
  timeStopMinMult: 1.05,
  buySlippageBps: 3_500,
  sellSlippageBps: 5_000,
  flowDecayPerSlot: 0.997,
  minFlowSol: 0,
  partialFrac: 0.4,
  partialMult: 1.6,
  winnerTargetSol: 2.2,
  winnerArmMult: 2.2,
  ddBrakeAt: 0.22,
  ddBrakeScale: 0.3,
};

const MIN_BUY_SOL = 0.02;

interface CoinStats {
  createdSlot: number;
  launchPrice: number;
  trades: number;
  buyers: Set<string>;
  buySol: number;
  sellSol: number;
  flow: number;
  flowSlot: number;
  peakPrice: number;
  dead: boolean;
}

interface HeldInfo {
  firstBuySlot: number;
  peakValueSol: number;
  partialTaken: boolean;
}

function priceOf(virtualQuote: bigint, virtualToken: bigint): number {
  if (virtualToken === 0n) return 0;
  return Number(virtualQuote) / Number(virtualToken);
}

export function createStrategy(p: Params) {
  const stats = new Map<string, CoinStats>();
  const held = new Map<string, HeldInfo>();
  let peakEquitySol = 0;

  function sellValueSol(state: BotState, mint: string, tokens: bigint): number {
    const curve = state.curves.get(mint);
    if (!curve || tokens === 0n) return 0;
    const vt = Number(curve.virtual_token_reserves);
    const vq = Number(curve.virtual_quote_reserves);
    const t = Number(tokens);
    if (vt <= 0 || vq <= 0) return 0;
    return (vq * t) / (vt + t) / SOL;
  }

  function pendingBuySol(state: BotState, mint: string): number {
    let sum = 0;
    for (const o of state.pending.values()) {
      if (o.order.side === 'buy' && o.order.mint === mint) sum += Number(o.order.quote_lamports) / SOL;
    }
    return sum;
  }

  function hasPendingSell(state: BotState, mint: string): boolean {
    for (const o of state.pending.values()) {
      if (o.order.side === 'sell' && o.order.mint === mint) return true;
    }
    return false;
  }

  function entrySignal(state: BotState, mint: string, slot: number): boolean {
    const s = stats.get(mint);
    const curve = state.curves.get(mint);
    if (!s || !curve || curve.complete || s.dead) return false;
    if (slot - s.createdSlot > p.maxAgeSlots) return false;
    const reserveSol = Number(curve.real_quote_reserves) / SOL;
    if (reserveSol < p.minReserveSol || reserveSol > p.maxReserveSol) return false;
    if (s.trades < p.minTrades || s.buyers.size < p.minBuyers) return false;
    const total = s.buySol + s.sellSol;
    if (total <= 0 || s.buySol / total < p.minBuyShare) return false;
    const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
    if (s.launchPrice <= 0) return false;
    const mult = price / s.launchPrice;
    if (mult < p.minPriceMult || mult > p.maxPriceMult) return false;
    if (s.flow <= p.minFlowSol) return false;
    return true;
  }

  return function onBatch(state: BotState, batch: Batch): OrderInput[] {
    const slot = batch.slot;
    const orders: OrderInput[] = [];
    const maxOrders = state.hello.caps.max_orders_per_batch;

    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        stats.set(e.mint, {
          createdSlot: e.slot,
          launchPrice: priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves)),
          trades: 0,
          buyers: new Set(),
          buySol: 0,
          sellSol: 0,
          flow: 0,
          flowSlot: e.slot,
          peakPrice: 0,
          dead: false,
        });
      } else if (e.event === 'TradeEvent') {
        const s = stats.get(e.mint);
        if (!s) continue;
        const sol = Number(BigInt(e.quote_amount)) / SOL;
        const gap = Math.max(0, e.slot - s.flowSlot);
        s.flow *= Math.pow(p.flowDecayPerSlot, gap);
        s.flowSlot = e.slot;
        s.flow += e.is_buy ? sol : -sol;
        s.trades += 1;
        if (e.is_buy) {
          s.buySol += sol;
          if (s.buyers.size < 64) s.buyers.add(e.user);
        } else {
          s.sellSol += sol;
        }
        const price = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
        if (price > s.peakPrice) s.peakPrice = price;
      } else if (e.event === 'CompleteEvent') {
        const s = stats.get(e.mint);
        if (s) s.dead = true;
      }
    }

    for (const mint of [...held.keys()]) {
      if (!state.positions.has(mint) && !hasPendingSell(state, mint) && pendingBuySol(state, mint) === 0) {
        held.delete(mint);
      }
    }
    for (const mint of state.positions.keys()) {
      if (!held.has(mint)) held.set(mint, { firstBuySlot: slot, peakValueSol: 0, partialTaken: false });
    }

    // Exits first: they free slots and cash for entries in the same reply.
    for (const [mint, pos] of state.positions) {
      if (orders.length >= maxOrders) break;
      if (hasPendingSell(state, mint)) continue;
      const info = held.get(mint);
      const costSol = Number(pos.cost_lamports) / SOL;
      if (costSol <= 0) continue;
      const valueSol = sellValueSol(state, mint, pos.token_amount);
      if (info && valueSol > info.peakValueSol) info.peakValueSol = valueSol;
      const mult = valueSol / costSol;
      const peakMult = info ? info.peakValueSol / costSol : mult;
      const curve = state.curves.get(mint);
      if (curve?.complete) continue; // harness closes these itself
      let sellAll = false;
      if (mult <= p.hardStopMult) sellAll = true;
      else if (peakMult >= p.trailArmMult && info && valueSol <= info.peakValueSol * (1 - p.trailGiveback)) sellAll = true;
      else if (info && slot - info.firstBuySlot > p.timeStopSlots && mult < p.timeStopMinMult && peakMult < p.trailArmMult) sellAll = true;
      if (sellAll) {
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: p.sellSlippageBps });
      } else if (p.partialFrac > 0 && info && !info.partialTaken && mult >= p.partialMult) {
        const part = (pos.token_amount * BigInt(Math.round(p.partialFrac * 1000))) / 1000n;
        if (part > 0n) {
          info.partialTaken = true;
          orders.push({ side: 'sell', mint, token_amount: part, max_slippage_bps: p.sellSlippageBps });
        }
      }
    }

    // Marked equity and the drawdown brake scale for this batch's targets.
    let equitySol = Number(state.cash) / SOL;
    for (const [mint, pos] of state.positions) equitySol += sellValueSol(state, mint, pos.token_amount);
    if (equitySol > peakEquitySol) peakEquitySol = equitySol;
    const drawdown = peakEquitySol > 0 ? 1 - equitySol / peakEquitySol : 0;
    let brake = 1;
    if (drawdown > p.ddBrakeAt * 2) brake = p.ddBrakeScale * p.ddBrakeScale;
    else if (drawdown > p.ddBrakeAt) brake = p.ddBrakeScale;

    let freeCash = Number(state.freeCashLamports()) / SOL;
    let slotsFree = state.hello.caps.max_open_positions - state.committedPositionCount();
    const touched = new Set<string>();
    for (const e of batch.events) if (e.event === 'TradeEvent') touched.add(e.mint);
    const candidates = [...touched].sort((a, b) => (stats.get(b)?.flow ?? 0) - (stats.get(a)?.flow ?? 0));

    for (const mint of candidates) {
      if (orders.length >= maxOrders) break;
      const curve = state.curves.get(mint);
      if (!curve || curve.complete) continue;
      const pos = state.positions.get(mint);
      const isHeld = pos !== undefined || pendingBuySol(state, mint) > 0;
      if (!isHeld) {
        if (slotsFree <= 0) continue;
        if (!entrySignal(state, mint, slot)) continue;
      } else {
        const s = stats.get(mint);
        const reserveSol = Number(curve.real_quote_reserves) / SOL;
        if (reserveSol > p.addMaxReserveSol) continue;
        if (s && s.flow <= p.minFlowSol) continue;
        const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
        if (s && s.peakPrice > 0 && price < s.peakPrice * (1 - p.addMaxDrawdownFromPeak)) continue;
        if (pos) {
          const costSol = Number(pos.cost_lamports) / SOL;
          const mult = costSol > 0 ? sellValueSol(state, mint, pos.token_amount) / costSol : 0;
          if (mult > p.addMaxMult) continue;
        }
      }
      const costSoFar = (pos ? Number(pos.cost_lamports) / SOL : 0) + pendingBuySol(state, mint);
      let target = p.targetCostSol;
      if (pos && p.winnerTargetSol > target) {
        const costSol = Number(pos.cost_lamports) / SOL;
        const mult = costSol > 0 ? sellValueSol(state, mint, pos.token_amount) / costSol : 0;
        if (mult >= p.winnerArmMult) target = p.winnerTargetSol;
      }
      const room = target * brake - costSoFar;
      if (room < MIN_BUY_SOL) continue;
      const capSol = Number(state.maxBuyLamports(mint)) / SOL;
      const amountSol = Math.min(capSol, room, freeCash - p.cashFloorSol);
      if (amountSol < MIN_BUY_SOL) continue;
      const lamports = BigInt(Math.floor(amountSol * SOL));
      if (lamports <= 0n) continue;
      orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlippageBps });
      freeCash -= amountSol;
      if (!isHeld) {
        slotsFree -= 1;
        if (!held.has(mint)) held.set(mint, { firstBuySlot: slot, peakValueSol: 0, partialTaken: false });
      }
    }

    if (stats.size > 4000) {
      for (const [mint, s] of stats) {
        if (slot - s.createdSlot > 30_000 && !state.positions.has(mint)) stats.delete(mint);
        if (stats.size <= 3000) break;
      }
    }

    return orders;
  };
}
