// Fast approximate replay of the kit dev dataset, for parameter sweeps. It mirrors the harness
// rules that move money: 2-slot latency, 1% of real reserve buy cap (enforced by the strategy
// through state.maxBuyLamports), 5 open positions, 125 bps curve fees, 0.000105 SOL tx fee per
// order, slippage rejects, complete/flatten closes. It is an approximation: fills resolve
// against the book before the fill slot's own trades, and a coin's reserves snap back to the
// recorded trades at its next event, so own price impact only persists between events.
// Confirm any winning parameter set with grade-local before trusting it.

import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { BotState, type Batch, type Fill, type Hello } from '../vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS, type Params } from '../strategy.ts';

const KIT = new URL('../../makefun-kit-pump-replay/u-bryanphan-pump-fun-6h-free-paper-replay-top-c7a42750-kit/', import.meta.url).pathname;
const SOL = 1e9;
const FEE = 0.0125;
const TX = 105_000;

interface RawEvent {
  event: string;
  mint: string;
  slot: number;
  is_buy?: boolean;
  user?: string;
  sol_amount?: string;
  virtual_sol_reserves?: string;
  virtual_token_reserves?: string;
  real_sol_reserves?: string;
  real_token_reserves?: string;
  [k: string]: unknown;
}

let cachedBatches: { slot: number; events: RawEvent[]; wire: unknown[] }[] | null = null;

export function loadBatches() {
  if (cachedBatches) return cachedBatches;
  const batches: { slot: number; events: RawEvent[]; wire: unknown[] }[] = [];
  for (const part of ['part-00000', 'part-00001', 'part-00002']) {
    const text = gunzipSync(readFileSync(`${KIT}dataset/events/${part}.ndjson.gz`)).toString('utf8');
    for (const line of text.split('\n')) {
      if (!line) continue;
      const e = JSON.parse(line) as RawEvent;
      const wire = {
        ...e,
        quote_amount: e.sol_amount ?? '0',
        virtual_quote_reserves: e.virtual_sol_reserves ?? '0',
        real_quote_reserves: e.real_sol_reserves ?? '0',
      };
      const last = batches[batches.length - 1];
      if (last && last.slot === e.slot) { last.events.push(e); last.wire.push(wire); }
      else batches.push({ slot: e.slot, events: [e], wire: [wire] });
    }
  }
  cachedBatches = batches;
  return batches;
}

interface Book { vq: number; vt: number; real: number; complete: boolean }
interface Pos { tokens: number; cost: number }
interface Queued {
  side: 'buy' | 'sell';
  mint: string;
  amount: number; // lamports for buy, tokens for sell
  slippageBps: number;
  fillSlot: number;
  decidedSlot: number;
  expectedOut: number;
  clientId: string;
}

export interface SimResult {
  pnlSol: number;
  fills: number;
  coins: number;
  roundTrips: number;
  winRate: number;
  maxDrawdown: number;
  feesSol: number;
  top3Share: number;
  pnlWithoutTop3: number;
  finalCashSol: number;
}

export function runSim(params: Params, fromSlot = -Infinity, toSlot = Infinity): SimResult {
  const batches = loadBatches();
  const hello: Hello = {
    type: 'hello',
    protocol: 'agent-fun/replay/v2',
    seed: '1',
    universe: { program: '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P', quote: 'SOL', mayhem: 'excluded', exclude_cashback: true, sample: { hash: 'sha256', modulus: 1, residue: 0 } },
    capital: { lamports: '10000000000' },
    caps: { max_open_positions: 5, max_order_bps_of_real_reserve: 100, max_orders_per_batch: 16, shorts: false, leverage: false },
    latency_slots: 2,
    fees: { protocol_bps_fallback: 95, creator_bps_fallback: 30, base_fee_lamports: '5000', priority_fee_lamports: '100000', failed_tx_bps: 200 },
  };
  const state = new BotState(hello);
  const onBatch = createStrategy(params);
  const book = new Map<string, Book>();
  const positions = new Map<string, Pos>();
  const coinPnl = new Map<string, number>();
  const coinBuyCost = new Map<string, number>();
  const coinSold = new Set<string>();
  let cash = 10 * SOL;
  let queue: Queued[] = [];
  let fills = 0;
  let fees = 0;
  let seq = 0;
  let peakEquity = 10 * SOL;
  let maxDd = 0;
  let orderCounter = 0;

  const sellGross = (b: Book, tokens: number) => (b.vt + tokens > 0 ? (b.vq * tokens) / (b.vt + tokens) : 0);
  const buyTokens = (b: Book, netLamports: number) => (b.vq + netLamports > 0 ? (b.vt * netLamports) / (b.vq + netLamports) : 0);

  function resolve(q: Queued, slot: number, out: Fill[]) {
    const b = book.get(q.mint);
    const base: Fill = {
      client_id: q.clientId, mint: q.mint, side: q.side, status: 'rejected', reason: null,
      decided_slot: q.decidedSlot, slot, quote_lamports: '0', token_amount: '0',
      fee_lamports: '0', tx_fee_lamports: '0', fee_fallback: false,
    };
    orderCounter += 1;
    if (!b || b.complete) { base.reason = 'token_complete'; out.push(base); return; }
    if (orderCounter % 50 === 0) { // ~2% failed tx, deterministic
      cash -= TX; fees += TX;
      out.push({ ...base, status: 'failed', tx_fee_lamports: String(TX) });
      return;
    }
    if (q.side === 'buy') {
      if (!positions.has(q.mint) && positions.size >= 5) { base.reason = 'max_open_positions'; out.push(base); return; }
      if (cash < q.amount + TX) { base.reason = 'insufficient_cash'; out.push(base); return; }
      const net = q.amount * (1 - FEE);
      const tokens = buyTokens(b, net);
      if (tokens < q.expectedOut * (1 - q.slippageBps / 10_000)) { base.reason = 'max_slippage'; out.push(base); return; }
      b.vq += net; b.vt -= tokens; b.real += net;
      cash -= q.amount + TX;
      fees += q.amount * FEE + TX;
      const pos = positions.get(q.mint) ?? { tokens: 0, cost: 0 };
      pos.tokens += tokens; pos.cost += q.amount + TX;
      positions.set(q.mint, pos);
      coinBuyCost.set(q.mint, (coinBuyCost.get(q.mint) ?? 0) + q.amount);
      fills += 1;
      out.push({ ...base, status: 'filled', quote_lamports: String(Math.round(q.amount)), token_amount: String(Math.round(tokens)), fee_lamports: String(Math.round(q.amount * FEE)), tx_fee_lamports: String(TX) });
    } else {
      const pos = positions.get(q.mint);
      if (!pos || pos.tokens <= 0) { base.reason = 'insufficient_tokens'; out.push(base); return; }
      const tokens = Math.min(q.amount, pos.tokens);
      const gross = sellGross(b, tokens);
      const received = gross * (1 - FEE);
      if (received < q.expectedOut * (1 - q.slippageBps / 10_000)) { base.reason = 'max_slippage'; out.push(base); return; }
      b.vq -= gross; b.vt += tokens; b.real = Math.max(0, b.real - gross);
      cash += received - TX;
      fees += gross * FEE + TX;
      const costOut = pos.cost * (tokens / pos.tokens);
      coinPnl.set(q.mint, (coinPnl.get(q.mint) ?? 0) + received - TX - costOut);
      pos.tokens -= tokens; pos.cost -= costOut;
      if (pos.tokens <= 1) positions.delete(q.mint);
      coinSold.add(q.mint);
      fills += 1;
      out.push({ ...base, status: 'filled', quote_lamports: String(Math.round(received)), token_amount: String(Math.round(tokens)), fee_lamports: String(Math.round(gross * FEE)), tx_fee_lamports: String(TX) });
    }
  }

  function closePosition(mint: string, slot: number, out: Fill[], tag: string) {
    const pos = positions.get(mint);
    const b = book.get(mint);
    if (!pos || !b) return;
    const gross = sellGross(b, pos.tokens);
    const received = gross * (1 - FEE);
    cash += received - TX;
    fees += gross * FEE + TX;
    coinPnl.set(mint, (coinPnl.get(mint) ?? 0) + received - TX - pos.cost);
    coinSold.add(mint);
    fills += 1;
    out.push({
      client_id: tag, mint, side: 'sell', status: 'filled', reason: null, decided_slot: slot, slot,
      quote_lamports: String(Math.round(received)), token_amount: String(Math.round(pos.tokens)),
      fee_lamports: String(Math.round(gross * FEE)), tx_fee_lamports: String(TX), fee_fallback: false,
    });
    positions.delete(mint);
  }

  let pendingCloseFills: Fill[] = [];

  for (const { slot, events, wire } of batches) {
    if (slot < fromSlot) {
      // Still track the book so reserves are right when the window starts.
      for (const e of events) applyToBook(book, e);
      continue;
    }
    if (slot > toSlot) break;

    const batchFills: Fill[] = [...pendingCloseFills];
    pendingCloseFills = [];
    const due = queue.filter((q) => q.fillSlot <= slot);
    queue = queue.filter((q) => q.fillSlot > slot);
    for (const q of due) resolve(q, slot, batchFills);

    // Equity / drawdown after fills.
    let equity = cash;
    for (const [mint, pos] of positions) {
      const b = book.get(mint);
      if (b) equity += sellGross(b, pos.tokens) * (1 - FEE);
    }
    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity > 0 ? (peakEquity - equity) / peakEquity : 0;
    if (dd > maxDd) maxDd = dd;

    const batch: Batch = {
      type: 'batch', seq: seq++, slot,
      events: wire as unknown as Batch['events'],
      marks: [...positions.keys()].flatMap((mint) => {
        const b = book.get(mint);
        return b ? [{ mint, slot, virtual_token_reserves: String(Math.round(b.vt)), virtual_quote_reserves: String(Math.round(b.vq)), real_token_reserves: '0', real_quote_reserves: String(Math.round(b.real)) }] : [];
      }),
      fills: batchFills,
      account: {
        cash_lamports: String(Math.round(cash)),
        positions: [...positions.entries()].map(([mint, pos]) => ({ mint, token_amount: String(Math.round(pos.tokens)), cost_lamports: String(Math.round(pos.cost)) })),
      },
    };
    state.applyBatch(batch);
    for (const e of events) applyToBook(book, e);

    const orders = state.toOrders(onBatch(state, batch));
    state.recordOrders(orders);
    for (const o of orders) {
      const b = book.get(o.mint);
      const expectedOut = !b ? 0 : o.side === 'buy'
        ? buyTokens(b, Number(o.quote_lamports) * (1 - FEE))
        : sellGross(b, Number(o.token_amount)) * (1 - FEE);
      queue.push({
        side: o.side, mint: o.mint,
        amount: o.side === 'buy' ? Number(o.quote_lamports) : Number(o.token_amount),
        slippageBps: o.max_slippage_bps, fillSlot: slot + 2, decidedSlot: slot,
        expectedOut, clientId: o.client_id,
      });
    }

    for (const e of events) {
      if (e.event === 'CompleteEvent') closePosition(e.mint, slot, pendingCloseFills, `_complete_${seq}`);
    }
  }

  // Flatten whatever is left.
  const endFills: Fill[] = [];
  for (const mint of [...positions.keys()]) closePosition(mint, 0, endFills, '_flatten_0');

  const pnls = [...coinPnl.values()].sort((a, b) => b - a);
  const gains = pnls.filter((x) => x > 0).reduce((a, b) => a + b, 0);
  const top3 = pnls.slice(0, 3).reduce((a, b) => a + b, 0);
  const roundTrips = [...coinSold].filter((m) => (coinBuyCost.get(m) ?? 0) >= 0.01 * SOL).length;
  return {
    pnlSol: (cash - 10 * SOL) / SOL,
    fills,
    coins: coinBuyCost.size,
    roundTrips,
    winRate: pnls.length ? pnls.filter((x) => x > 0).length / pnls.length : 0,
    maxDrawdown: maxDd,
    feesSol: fees / SOL,
    top3Share: gains > 0 ? top3 / gains : 0,
    pnlWithoutTop3: (cash - 10 * SOL - top3) / SOL,
    finalCashSol: cash / SOL,
  };
}

function applyToBook(book: Map<string, Book>, e: RawEvent) {
  if (e.event === 'CreateEvent') {
    book.set(e.mint, {
      vq: Number(e.virtual_sol_reserves ?? 0), vt: Number(e.virtual_token_reserves ?? 0),
      real: 0, complete: false,
    });
  } else if (e.event === 'TradeEvent') {
    const b = book.get(e.mint) ?? { vq: 0, vt: 0, real: 0, complete: false };
    b.vq = Number(e.virtual_sol_reserves ?? b.vq);
    b.vt = Number(e.virtual_token_reserves ?? b.vt);
    b.real = Number(e.real_sol_reserves ?? b.real);
    book.set(e.mint, b);
  } else if (e.event === 'CompleteEvent') {
    const b = book.get(e.mint);
    if (b) b.complete = true;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const overrides = process.argv[2] ? JSON.parse(process.argv[2]) : {};
  const params = { ...DEFAULT_PARAMS, ...overrides };
  const t0 = Date.now();
  const r = runSim(params);
  console.log(JSON.stringify({ ...r, ms: Date.now() - t0 }, null, 1));
}
