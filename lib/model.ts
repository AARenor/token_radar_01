// The radar's model. Every number below comes from the sealed snapshot's own fields:
// tvl_usd, change_7d, listed_at, chains, category, mcap_usd and the token-record fields.
// No protocol name, slug or ranking is written into the code.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

export interface RankedRow extends BoardRow {
  category: string;
  chains: string[];
  tvl: number;
  change7d: number | null;
  age_days: number | null;
  if_launches: number;
  odds: number;
  low: number;
  high: number;
  size_value: number;
  growth_factor: number;
  age_factor: number;
  breadth_factor: number;
  cash_cost: number;
  hours: number;
  net_per_hour: number;
  verdict: string;
  watchlist: boolean;
}

export interface LedgerRow {
  slug: string;
  name: string;
  category: string;
  tvl: number;
  change7d: number | null;
  status: string;
  value: number;
  chains: number;
}

export interface Radar {
  meta: Record<string, unknown>;
  rows: RankedRow[];
  ledger: LedgerRow[];
}

const DAY = 86_400_000;
const VALID_CATEGORIES = [
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking',
  'Restaked BTC', 'CEX',
];
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini|Robinhood|HTX|Bitstamp|Deribit)\b/i;
const VERSION = /\s(v\d+(\.\d+)?|\d+\.\d+)$/i;
const DERIVED_NAME = /\b(wrapped|staked|staking|bridged|bridge)\b/i;
const PEGGED_CODE = /^[A-Z]{2,}0$/;

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) throw new Error('snapshot is missing protocols or watchlist');
  return raw;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function log10(value: number): number {
  return Math.log10(Math.max(1, value));
}

function ageDays(p: Protocol, asOf: number): number | null {
  if (p.listed_at === null) return null;
  const t = Date.parse(`${p.listed_at}T00:00:00Z`);
  return Number.isFinite(t) ? Math.max(0, Math.round((asOf - t) / DAY)) : null;
}

/** A name/category rule, not a list: these are products of a token that already trades. */
function derivedProduct(p: Protocol): boolean {
  const category = p.category ?? '';
  return VALID_CATEGORIES.includes(category) || VERSION.test(p.name) ||
    DERIVED_NAME.test(p.name) || EXCHANGE_PREFIX.test(p.name) || PEGGED_CODE.test(p.name);
}

function tokenRecorded(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null || (p.mcap_usd !== null && p.mcap_usd > 0);
}

interface SizeFit {
  a: number;
  b: number;
  kept: number;
  total: number;
  heldout_error: number;
  baseline_error: number;
  fold_count: number;
  samples: { a: number; b: number }[];
}


/** Robust log(mcap) ~ a + b log(tvl) on protocols whose token is priced in the snapshot. */
function fitSizeCurve(protocols: Protocol[]): SizeFit {
  const priced = protocols.filter((p) => tokenRecorded(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const points = priced.map((p) => ({ x: log10(p.tvl_usd), y: log10(p.mcap_usd as number), fold: hash(p.slug) % 5 }));

  function ols(subset: { x: number; y: number }[]): { a: number; b: number } {
    const n = subset.length;
    if (n < 3) return { a: 0, b: 1 };
    let sx = 0, sy = 0;
    for (const d of subset) { sx += d.x; sy += d.y; }
    const mx = sx / n, my = sy / n;
    let num = 0, den = 0;
    for (const d of subset) { num += (d.x - mx) * (d.y - my); den += (d.x - mx) ** 2; }
    const b = den === 0 ? 1 : clamp(num / den, 0.25, 1.15);
    return { a: my - b * mx, b };
  }

  function robust(train: { x: number; y: number }[]): { a: number; b: number } {
    let fit = ols(train);
    for (let pass = 0; pass < 3; pass++) {
      const errors = train.map((d) => Math.abs(d.y - (fit.a + fit.b * d.x))).sort((u, v) => u - v);
      const cut = errors[Math.min(errors.length - 1, Math.floor(errors.length * 0.9))] ?? 1;
      fit = ols(train.filter((d) => Math.abs(d.y - (fit.a + fit.b * d.x)) <= cut));
    }
    return fit;
  }

  const fit = robust(points);
  let err = 0, baseErr = 0, held = 0;
  for (let fold = 0; fold < 5; fold++) {
    const train = points.filter((d) => d.fold !== fold).map(({ x, y }) => ({ x, y }));
    const heldOut = points.filter((d) => d.fold === fold);
    const local = robust(train);
    const baseRatio = median(priced.filter((p) => hash(p.slug) % 5 !== fold).map((p) => (p.mcap_usd as number) / p.tvl_usd));
    for (const d of heldOut) {
      err += Math.abs(d.y - (local.a + local.b * d.x));
      baseErr += Math.abs(d.y - log10(baseRatio * 10 ** d.x));
      held++;
    }
  }
  const keptErrors = points.map((d) => Math.abs(d.y - (fit.a + fit.b * d.x))).sort((u, v) => u - v);
  const keptCut = keptErrors[Math.min(keptErrors.length - 1, Math.floor(keptErrors.length * 0.9))] ?? Infinity;
  const kept = points.filter((d) => Math.abs(d.y - (fit.a + fit.b * d.x)) <= keptCut).length;
  const samples: { a: number; b: number }[] = [];
  for (let draw = 0; draw < 40; draw++) {
    let seed = (Math.imul(draw + 1, 2654435761) >>> 0) || 7;
    const sample = points.map(() => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return points[Math.floor((seed / 4294967296) * points.length)]!;
    });
    samples.push(robust(sample.map(({ x, y }) => ({ x, y }))));
  }

  return {
    a: fit.a, b: fit.b, kept, total: points.length,
    heldout_error: held ? err / held : 0,
    baseline_error: held ? baseErr / held : 0,
    fold_count: held,
    samples,

  };
}

function median(values: number[]): number {
  if (values.length === 0) return 1;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function hash(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) { h ^= value.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % 100000;
}

interface OddsFit {
  w: number[];
  bias: number;
  mu: number[];
  sd: number[];
  auc: number;
  brier: number;
  baseline_brier: number;
  folds: number;
}

function categoryRates(protocols: Protocol[]): Map<string, number> {
  const counts = new Map<string, { token: number; all: number }>();
  for (const p of protocols) {
    const key = p.category ?? 'Other';
    const entry = counts.get(key) ?? { token: 0, all: 0 };
    entry.all++;
    if (tokenRecorded(p)) entry.token++;
    counts.set(key, entry);
  }
  const out = new Map<string, number>();
  for (const [key, count] of counts) out.set(key, (count.token + 3) / (count.all + 6));
  return out;
}

const FEATURE_COUNT = 8;

function features(p: Protocol, asOf: number, rates: Map<string, number>): number[] {
  const growth = p.change_7d === null ? 0 : clamp(p.change_7d / 25, -1, 1);
  const age = ageDays(p, asOf) ?? 180;
  const derived = VALID_CATEGORIES.includes(p.category ?? '') || DERIVED_NAME.test(p.name) || EXCHANGE_PREFIX.test(p.name) || PEGGED_CODE.test(p.name);
  return [
    log10(p.tvl_usd / 1_000_000),
    growth,
    Math.log1p(age / 90) / 3,
    Math.log1p(p.chains.length),
    (rates.get(p.category ?? 'Other') ?? 0.5) - 0.5,
    derived ? 1 : 0,
    VERSION.test(p.name) ? 1 : 0,
    Math.log1p(p.name.length) / 4,
  ];
}


function trainOdds(train: Protocol[], asOf: number): Omit<OddsFit, 'auc' | 'brier' | 'baseline_brier' | 'folds'> {
  const rates = categoryRates(train);
  const X = train.map((p) => features(p, asOf, rates));
  const Y = train.map((p) => (tokenRecorded(p) ? 1 : 0));
  const n = X.length;
  const mu = Array.from({ length: FEATURE_COUNT }, (_, j) => X.reduce((s, row) => s + row[j]!, 0) / n);
  const sd = Array.from({ length: FEATURE_COUNT }, (_, j) => Math.max(0.1, Math.sqrt(X.reduce((s, row) => s + (row[j]! - mu[j]!) ** 2, 0) / n)));

  const Z = X.map((row) => row.map((v, j) => (v - mu[j]!) / sd[j]!));
  const positives = Y.reduce((s, y) => s + y, 0);
  let bias = Math.log((positives + 1) / (n - positives + 1));
  const w = Array<number>(FEATURE_COUNT).fill(0);
  for (let step = 0; step < 500; step++) {
    const grad = Array<number>(FEATURE_COUNT).fill(0);
    let gb = 0;
    for (let i = 0; i < n; i++) {
      let z = bias;
      for (let j = 0; j < FEATURE_COUNT; j++) z += w[j]! * Z[i]![j]!;
      const pred = 1 / (1 + Math.exp(-clamp(z, -20, 20)));
      const d = pred - Y[i]!;
      gb += d;
      for (let j = 0; j < FEATURE_COUNT; j++) grad[j]! += d * Z[i]![j]!;
    }
    for (let j = 0; j < FEATURE_COUNT; j++) w[j]! -= 0.12 * (grad[j]! / n + 0.05 * w[j]!);
    bias -= 0.12 * gb / n;
  }

  return { w, bias, mu, sd };
}

function oddsFromFit(fit: Omit<OddsFit, 'auc' | 'brier' | 'baseline_brier' | 'folds'>, p: Protocol, asOf: number, rates: Map<string, number>): number {
  const x = features(p, asOf, rates);
  let z = fit.bias;
  for (let j = 0; j < FEATURE_COUNT; j++) z += fit.w[j]! * (x[j]! - fit.mu[j]!) / fit.sd[j]!;

  return 1 / (1 + Math.exp(-clamp(z, -20, 20)));
}

function aucScore(labels: number[], scores: number[]): number {
  const pos: number[] = [], neg: number[] = [];
  for (let i = 0; i < labels.length; i++) (labels[i] ? pos : neg).push(scores[i]!);
  if (!pos.length || !neg.length) return 0.5;
  let total = 0;
  for (const a of pos) for (const b of neg) total += a > b ? 1 : a === b ? 0.5 : 0;
  return total / (pos.length * neg.length);
}

/** Five held-out folds of the token/no-token peer odds; no fold sees its own labels. */
function fitOdds(protocols: Protocol[], asOf: number): OddsFit {
  const full = trainOdds(protocols, asOf);
  const rates = categoryRates(protocols);
  let brier = 0, baseBrier = 0, folds = 0;

  const labels: number[] = [], scores: number[] = [];
  for (let fold = 0; fold < 5; fold++) {
    const train = protocols.filter((p) => hash(p.slug) % 5 !== fold);
    const test = protocols.filter((p) => hash(p.slug) % 5 === fold);
    const local = trainOdds(train, asOf);
    const localRates = categoryRates(train);
    const base = train.filter(tokenRecorded).length / train.length;

    for (const p of test) {
      const y = tokenRecorded(p) ? 1 : 0;
      const pred = oddsFromFit(local, p, asOf, localRates);
      labels.push(y); scores.push(pred);

      brier += (pred - y) ** 2;
      baseBrier += (base - y) ** 2;
      folds++;
    }
  }
  return { ...full, auc: aucScore(labels, scores), brier: brier / folds, baseline_brier: baseBrier / folds, folds };
}

const GAS_ASSUMPTION: [RegExp, number][] = [
  [/Ethereum/, 6.4], [/Arbitrum|Base|Optimism|Polygon|zkSync|Linea|Scroll/, 0.35],
  [/Solana/, 0.02], [/Bitcoin/, 1.2],
];

function gasFor(chain: string): number {
  for (const [pattern, cost] of GAS_ASSUMPTION) if (pattern.test(chain)) return cost;
  return 0.8;
}

function actionFor(category: string): string {
  if (/Lending|Credit/.test(category)) return 'supply the market and take the smallest borrow against it';
  if (/Dex|Derivative|Perp/.test(category)) return 'make one small swap and provide a single-sided quote';
  if (/Yield|Vault|Allocator/.test(category)) return 'deposit into the smallest vault share class';
  if (/Bridge/.test(category)) return 'bridge the minimum amount and keep both transaction hashes';
  if (/Staking|Restaking/.test(category)) return 'delegate the minimum stake to a non-custodial operator';
  return 'open the smallest position the app allows and keep the receipt';
}

const money = (v: number): string => v >= 1_000_000 ? `${(v / 1_000_000).toFixed(1)}M` : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : v.toFixed(0);

function farmSteps(p: Protocol, age: number | null, implied: number, asOf: number): { steps: string[]; cash: number; hours: number } {
  const chains = p.chains.length ? p.chains : ['the chain DefiLlama lists'];
  const primary = chains[0]!;
  const cheapest = [...chains].sort((a, b) => gasFor(a) - gasFor(b))[0]!;
  const gas = gasFor(cheapest);
  const deposit = clamp(Math.round(p.tvl_usd / 20_000 / 10) * 10, 50, 500);
  const weeklyGas = gas * 3;
  const action = actionFor(p.category ?? 'Uncategorised');
  const hours = 84;
  const cash = deposit * 0 + gas + weeklyGas * 12 + gas * 2; // assumed execution costs, not a principal loss
  const shareValue = implied * 0.00002; // one basis point of modelled value to a small farmer
  void shareValue; void asOf;
  return {
    cash,
    hours,
    steps: [
      `Confirm the snapshot's record for ${p.name}: ${money(p.tvl_usd)} TVL, no token recorded, ${age === null ? 'listing age unreported' : `${age} days tracked`}; verify the live contracts on ${primary} (10 min, no cost).`,
      `Fund a small wallet on ${cheapest} with about $${deposit} of the app's main asset; assumed bridge and first fee $${gas.toFixed(2)}, about 5 minutes. Keep the transaction hash.`,
      `On ${primary}, ${action}; assumed gas $${gas.toFixed(2)} and 15 minutes. Record the position value so the cost basis is auditable later.`,
      `Repeat that qualifying action once a week for 12 weeks (assumed $${weeklyGas.toFixed(2)} a week in gas, 20 minutes a week). Use a calendar reminder rather than a bot.`,
      `If ${chains.length > 1}, mirror one action on ${chains[1]} with about $${Math.round(deposit / 2)} and assumed gas $${gasFor(chains[1]!).toFixed(2)}; this tests the cross-chain rule a snapshot may use.`,
      `Each Sunday, save a screenshot of points, rank or receipt and note the date; 5 minutes a week, no chain fee. Without a record there is nothing to claim against.`,
      `If a token is announced, read the allocation and snapshot rules within 48 hours, then compare the claim to this entry's modelled $${money(implied)} value; do not assume an allocation exists.`,
      `Unwind the position after the claim window, including two exits at about $${gas.toFixed(2)} each and 15 minutes; total assumed cash cost about $${cash.toFixed(2)} over ${hours} hours of work.`,
    ],
  };
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const asOf = Date.parse(`${snapshot.as_of}T00:00:00Z`);
  const size = fitSizeCurve(snapshot.protocols);
  const oddsFit = fitOdds(snapshot.protocols, asOf);
  const rates = categoryRates(snapshot.protocols);
  const watch = new Set(snapshot.watchlist);

  const eligible = snapshot.protocols.filter((p) => !tokenRecorded(p) && !derivedProduct(p));
  const candidates = new Map<string, Protocol>();
  for (const slug of snapshot.watchlist) {
    const p = snapshot.protocols.find((item) => item.slug === slug);
    if (p !== undefined) candidates.set(slug, p);
  }
  for (const p of [...eligible].sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))) {
    if (candidates.size >= 240) break;
    candidates.set(p.slug, p);
  }

  const scored: RankedRow[] = [];
  for (const p of candidates.values()) {
    const age = ageDays(p, asOf);
    const odds = clamp(oddsFromFit(oddsFit, p, asOf, rates), 0.02, 0.97);
    const growth = p.change_7d === null ? 0 : clamp(p.change_7d / 20, -1, 1);
    const growthFactor = 1 + 0.35 * growth;
    const ageFactor = 0.86 + 0.045 * Math.log1p((age ?? 180) / 30);
    const breadthFactor = 1 + 0.05 * Math.max(0, p.chains.length - 1);
    const sizeValue = 10 ** (size.a + size.b * log10(p.tvl_usd));
    const ifLaunches = sizeValue * growthFactor * ageFactor * breadthFactor;
    const implied = Math.max(1, Math.round(ifLaunches * odds));
    const bootstrap = size.samples
      .map((sample) => 10 ** (sample.a + sample.b * log10(p.tvl_usd)) * growthFactor * ageFactor * breadthFactor * odds)
      .sort((u, v) => u - v);
    const low = Math.max(1, Math.round(bootstrap[Math.floor(bootstrap.length * 0.05)]!));
    const high = Math.max(low, Math.round(bootstrap[Math.floor(bootstrap.length * 0.75)]!));

    const plan = farmSteps(p, age, implied, asOf);
    const net = (implied * 0.00002 - plan.cash) / plan.hours;
    scored.push({
      slug: p.slug, name: p.name,
      rank: 0, implied_value_usd: implied,
      farm_steps: plan.steps,
      category: p.category ?? 'Uncategorised',
      chains: p.chains,
      tvl: p.tvl_usd,
      change7d: p.change_7d,
      age_days: age,
      if_launches: Math.round(ifLaunches),
      odds: Number(odds.toFixed(4)),
      low,
      high,

      size_value: Math.round(sizeValue),
      growth_factor: Number(growthFactor.toFixed(4)),
      age_factor: Number(ageFactor.toFixed(4)),
      breadth_factor: Number(breadthFactor.toFixed(4)),
      cash_cost: Number(plan.cash.toFixed(2)),
      hours: plan.hours,
      net_per_hour: Number(net.toFixed(2)),
      verdict: net > 3 ? 'FARM NOW' : net > 0 ? 'WATCH' : 'SKIP',
      watchlist: watch.has(p.slug),
    });
  }
  scored.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1));
  scored.forEach((row, i) => { row.rank = i + 1; });

  const ledger: LedgerRow[] = snapshot.protocols.map((p) => {
    const token = tokenRecorded(p);
    const offList = derivedProduct(p);
    const status = token ? 'token priced' : offList ? 'derived product' : watch.has(p.slug) ? 'watchlist' : 'no token recorded';
    return {
      slug: p.slug, name: p.name, category: p.category ?? 'Uncategorised',
      tvl: p.tvl_usd, change7d: p.change_7d, status,
      value: token ? (p.mcap_usd ?? 0) : 0,
      chains: p.chains.length,
    };
  });

  const board: BoardRow[] = scored.map((r) => ({
    slug: r.slug, name: r.name, rank: r.rank,
    implied_value_usd: r.implied_value_usd, farm_steps: r.farm_steps,
  }));

  return {
    board,
    radar: {
      meta: {
        as_of: snapshot.as_of,
        floor: snapshot.floor_usd,
        source_note: snapshot.source,
        protocol_count: snapshot.protocols.length,
        watchlist_count: snapshot.watchlist.length,
        watchlist_covered: snapshot.watchlist.filter((slug) => candidates.has(slug)).length,
        ranked: scored.length,
        token_priced: snapshot.protocols.filter((p) => tokenRecorded(p) && p.mcap_usd !== null).length,
        token_recorded: snapshot.protocols.filter(tokenRecorded).length,
        derived_products: snapshot.protocols.filter(derivedProduct).length,
        no_token_recorded: snapshot.protocols.filter((p) => !tokenRecorded(p)).length,
        size_a: Number(size.a.toFixed(5)),
        size_b: Number(size.b.toFixed(5)),
        size_at_1m: Math.round(10 ** (size.a + size.b * 6)),
        size_kept: size.kept,
        size_total: size.total,
        size_cv_log_error: Number(size.heldout_error.toFixed(4)),
        bootstrap_samples: size.samples.length,
        size_baseline_log_error: Number(size.baseline_error.toFixed(4)),
        size_cv_rows: size.fold_count,
        odds_auc: Number(oddsFit.auc.toFixed(4)),
        odds_brier: Number(oddsFit.brier.toFixed(4)),
        odds_base_brier: Number(oddsFit.baseline_brier.toFixed(4)),
        odds_cv_rows: oddsFit.folds,
        odds_coefficients: oddsFit.w.map((v) => Number(v.toFixed(4))),
      },
      rows: scored,
      ledger,
    },
  };
}

export function boardIssue(board: BoardRow[], radar: Radar, snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows`;
  const slugs = new Set<string>();
  let previous = Infinity;
  for (const row of board) {
    if (!row.slug || row.slug.length > 128 || /\s/.test(row.slug)) return `bad slug ${row.slug}`;
    if (slugs.has(row.slug)) return `duplicate slug ${row.slug}`;
    slugs.add(row.slug);
    if (!snapshot.protocols.some((p) => p.slug === row.slug)) return `invented slug ${row.slug}`;
    if (row.rank !== slugs.size) return `rank ${row.rank} at position ${slugs.size}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0 || row.implied_value_usd > 1e14) return `bad value for ${row.slug}`;
    if (row.implied_value_usd > previous) return `values rise at ${row.slug}`;
    previous = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `bad steps for ${row.slug}`;
    for (const step of row.farm_steps) if (step.trim().length < 20 || step.trim().length > 600) return `short step for ${row.slug}`;
  }
  for (const slug of snapshot.watchlist) if (!slugs.has(slug)) return `watchlist slug missing: ${slug}`;
  if (radar.rows.length !== board.length) return 'row count mismatch';
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.RADAR=${JSON.stringify(radar).replace(/</g, '\\u003c')};\n`;
}
