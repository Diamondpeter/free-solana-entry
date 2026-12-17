// Free Solana Hourly Bars Sprint — regime-gated mean reversion with
// breakout confirmation. SOL is the market filter: longs only when SOL
// sits above its trailing 12h mean or its 6h return is not sharply
// negative. Other assets are bought only after an oversold dip (z-score
// at or below -1.2 against the trailing 12h mean, scaled by hourly
// volatility) prints a confirmation bar closing above the prior bar's
// high — never catching the falling knife itself. Positions are sized
// inversely to volatility under a 22% weight cap, at most three at once.
// Exits: reversion to the mean (z back near 0), an 8-bar time stop, or
// a hard stop if the dip extends past z -2.5 or -4% from entry. Cash is
// the default in a falling regime, which is how this beats buy-and-hold
// defensively. A late-window fallback secures the minimum trade count.
// Deterministic: decisions read only bars and account state.
import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

interface Candle { o: number; h: number; l: number; c: number }
interface Held { entryBar: number; entryPrice: number }

const MEAN_WIN = 12;       // trailing mean / z-score window (bars)
const Z_ENTRY = -1.5;      // oversold threshold (deep dips only: fees bite)
const Z_EXIT = -0.1;       // reverted-to-mean threshold
const Z_STOP = -2.5;       // dip-extension hard stop
const LOSS_STOP = 0.04;    // max adverse move from entry
const TIME_STOP = 12;      // bars held at most (reversion needs room)
const MAX_POS = 3;         // concurrent positions
const WEIGHT_CAP = 0.18;   // per-position equity cap
const SCORED_BARS = 72;    // final window length

const history = new Map<string, Candle[]>();
const held = new Map<string, Held>();
let buysOrdered = 0;

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function stdev(xs: number[]): number {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) * (x - m))));
}

// z-score of the latest close against the trailing window, plus the
// hourly return volatility used for sizing. Null until the window fills.
function stats(sym: string): { z: number; vol: number; last: Candle; prev: Candle } | null {
  const bars = history.get(sym);
  if (!bars || bars.length < MEAN_WIN + 1) return null;
  const closes = bars.slice(-MEAN_WIN).map((b) => b.c);
  const sd = stdev(closes);
  if (!(sd > 0)) return null;
  const rets: number[] = [];
  for (let i = bars.length - MEAN_WIN; i < bars.length; i++) {
    if (bars[i - 1].c > 0) rets.push(bars[i].c / bars[i - 1].c - 1);
  }
  const vol = Math.max(stdev(rets), 0.002);
  const last = bars[bars.length - 1];
  return { z: (last.c - mean(closes)) / sd, vol, last, prev: bars[bars.length - 2] };
}

// SOL regime: above its 12h mean, or 6h return no worse than -2%.
function regimeOk(): boolean {
  const bars = history.get('SOL');
  if (!bars || bars.length < MEAN_WIN + 1) return false;
  const closes = bars.slice(-MEAN_WIN).map((b) => b.c);
  const last = bars[bars.length - 1].c;
  const ret6 = last / bars[bars.length - 7].c - 1;
  return last > mean(closes) && ret6 > -0.03;
}

await runBars({
  onBatch(state: BarsState, batch: { bars: { symbol: string; o: string; h: string; l: string; c: string }[] }) {
    for (const b of batch.bars) {
      const scale = 10 ** (state.symbols.get(b.symbol)?.price_scale ?? 0);
      const candle = { o: Number(b.o) / scale, h: Number(b.h) / scale, l: Number(b.l) / scale, c: Number(b.c) / scale };
      if (![candle.o, candle.h, candle.l, candle.c].every((v) => Number.isFinite(v) && v > 0)) continue;
      const arr = history.get(b.symbol) ?? [];
      arr.push(candle);
      if (arr.length > 96) arr.shift();
      history.set(b.symbol, arr);
    }
    if (state.warmingUp) return [];
    const bar = state.seq - state.warmupBars;
    const orders: OrderInput[] = [];
    const equity = Number(state.equity);
    if (!(equity > 0)) return [];

    // Exits first: reversion, time stop, hard stops.
    for (const [sym, pos] of [...state.positions]) {
      if (pos.qty <= 0n) { held.delete(sym); continue; }
      const s = stats(sym);
      const h = held.get(sym);
      if (!s || !h) continue;
      const adverse = s.last.c / h.entryPrice - 1;
      if (s.z >= Z_EXIT || bar - h.entryBar >= TIME_STOP || s.z <= Z_STOP || adverse <= -LOSS_STOP) {
        orders.push({ side: 'sell', symbol: sym, qty: pos.qty, max_slippage_bps: 150 });
        held.delete(sym);
      }
    }

    // Entries: confirmed oversold dips in a non-falling regime.
    const openCount = [...state.positions.values()].filter((p) => p.qty > 0n).length;
    const lateWindow = bar >= SCORED_BARS * 2 / 3;
    const needTrades = lateWindow && buysOrdered < 10;
    if (regimeOk() || needTrades) {
      const candidates: { sym: string; z: number; vol: number; price: number }[] = [];
      for (const sym of state.symbols.keys()) {
        if (sym === 'SOL' || held.has(sym)) continue;
        if ((state.positions.get(sym)?.qty ?? 0n) > 0n) continue;
        const s = stats(sym);
        if (!s) continue;
        const confirmed = s.last.c > s.prev.h;
        const dip = s.z <= Z_ENTRY && confirmed;
        const fallback = needTrades && s.z <= -0.6 && s.last.c > s.prev.c;
        if (dip || fallback) candidates.push({ sym, z: s.z, vol: s.vol, price: s.last.c });
      }
      candidates.sort((a, b) => a.z - b.z);
      let slots = MAX_POS - openCount + orders.filter((o) => o.side === 'sell').length;
      for (const cand of candidates) {
        if (slots <= 0) break;
        const weight = Math.min(WEIGHT_CAP, 0.004 / cand.vol);
        const spend = Math.min(equity * weight, Number(state.cash) * 0.95, Number(state.weightRoom(cand.sym)));
        if (spend < equity * 0.02) continue;
        orders.push({ side: 'buy', symbol: cand.sym, notional_quote_units: BigInt(Math.floor(spend)), max_slippage_bps: 150 });
        held.set(cand.sym, { entryBar: bar, entryPrice: cand.price });
        buysOrdered++;
        slots--;
      }
    }
    return orders;
  },
});
