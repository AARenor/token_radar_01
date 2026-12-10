// Launch Ledger's offline model. Nothing names a protocol: the watchlist, the fitted
// curves, the odds and every farm step are derived from the sealed snapshot's own fields.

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
  deposit: number;
  max_deposit: number;
  gas: number;
  cash_cost: number;
  hours: number;
  expected_share: number;
  hurdle: number;
  net_per_hour: number;
  sensitivity: { drop: number; net: number }[];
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
  age: number | null;
}

export interface Radar {
  meta: Record<string, unknown>;
  rows: RankedRow[];
  ledger: LedgerRow[];
}

const DAY = 86_400_000;
const DERIVED_CATEGORIES = [
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking',
  'Restaked BTC', 'CEX',
];
const VALUE_TERMS = ['intercept', 'log TVL', '7d growth', 'no-token age', 'chain breadth', 'category rate'];
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini|Robinhood|HTX|Bitstamp|Deribit)\b/i;
const VERSION = /\s(v\d+(\.\d+)?|\d+\.\d+)$/i;
const DERIVED_NAME = /\b(wrapped|staked|staking|bridged|bridge)\b/i;
const PEGGED_CODE = /^[A-Z]{2,}0$/;

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot is missing protocols or watchlist');
  }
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

function hash(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) { h ^= value.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % 100000;
}

function derivedProduct(p: Protocol): boolean {
  const category = p.category ?? '';
  return DERIVED_CATEGORIES.includes(category) || VERSION.test(p.name) ||
    DERIVED_NAME.test(p.name) || EXCHANGE_PREFIX.test(p.name) || PEGGED_CODE.test(p.name);
}

function tokenRecorded(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null || (p.mcap_usd !== null && p.mcap_usd > 0);
}

function median(values: number[]): number {
  if (values.length === 0) return 1;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function categoryRates(protocols: Protocol[]): Map<string, number> {
  const counts = new Map<string, { token: number; all: number }>();
  for (const p of protocols) {
    const key = p.category ?? 'Other';
    const count = counts.get(key) ?? { token: 0, all: 0 };
    count.all++;
    if (tokenRecorded(p)) count.token++;
    counts.set(key, count);
  }
  const rates = new Map<string, number>();
  for (const [key, count] of counts) rates.set(key, (count.token + 3) / (count.all + 6));
  return rates;
}

// ---- Value curve: fitted on priced peers, with a term gate and two held-out tests ----

interface Point {
  x: number[];          // intercept + the five candidate terms
  y: number;            // log10(market cap)
  fold: number;
  day: number;
  ratio: number;
}

interface ValueFit {
  beta: number[];
  active: boolean[];
  gate: { term: string; cv_before: number; cv_after: number; wf_before: number; wf_after: number; kept: boolean }[];
  cv_mae: number;
  cv_base: number;
  wf_mae: number;
  wf_base: number;
  cv_rows: number;
  wf_rows: number;
  kept_rows: number;
  total_rows: number;
  samples: number[][];
  points: Point[];
}

function solve(matrix: number[][], rhs: number[]): number[] {
  const n = rhs.length;
  const a = matrix.map((row, i) => [...row, rhs[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(a[row]![col]!) > Math.abs(a[pivot]![col]!)) pivot = row;
    const tmp = a[col]; a[col] = a[pivot]!; a[pivot] = tmp!;
    const diag = a[col]![col]!;
    if (Math.abs(diag) < 1e-9) continue;
    for (let j = col; j <= n; j++) a[col]![j]! /= diag;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = a[row]![col]!;
      if (factor === 0) continue;
      for (let j = col; j <= n; j++) a[row]![j]! -= factor * a[col]![j]!;
    }
  }
  return a.map((row) => row[n] ?? 0);
}

function fitLinear(rows: Point[], active: boolean[]): number[] {
  const width = active.filter(Boolean).length;
  if (rows.length < width + 2) return Array.from({ length: 6 }, (_, i) => i === 0 ? 0 : 1);
  function leastSquares(sample: Point[]): number[] {
    const size = 6;
    const matrix = Array.from({ length: size }, () => Array<number>(size).fill(0));
    const rhs = Array<number>(size).fill(0);
    for (const p of sample) {
      for (let i = 0; i < size; i++) {
        if (!active[i] || (i > 0 && active[i] === false)) continue;
        rhs[i] += p.x[i]! * p.y;
        for (let j = 0; j < size; j++) if (active[j]) matrix[i]![j]! += p.x[i]! * p.x[j]!;
      }
    }
    for (let i = 0; i < size; i++) if (active[i]) matrix[i]![i]! += 1e-6;
    const out = Array<number>(size).fill(0);
    const reduced = solve(matrix, rhs);
    for (let i = 0; i < size; i++) if (active[i]) out[i] = reduced[i]!;
    return out;
  }
  let beta = leastSquares(rows);
  for (let pass = 0; pass < 3; pass++) {
    const errors = rows.map((p) => Math.abs(p.y - dot(beta, p.x))).sort((a, b) => a - b);
    const cut = errors[Math.min(errors.length - 1, Math.floor(errors.length * 0.9))] ?? 1;
    beta = leastSquares(rows.filter((p) => Math.abs(p.y - dot(beta, p.x)) <= cut));
  }
  return beta;
}

function dot(beta: number[], x: number[]): number {
  let total = 0;
  for (let i = 0; i < beta.length; i++) total += beta[i]! * x[i]!;
  return total;
}

function ratioMae(rows: Point[], ratio: number): number {
  return rows.reduce((sum, p) => sum + Math.abs(p.y - log10(ratio * 10 ** p.x[1]!)), 0) / Math.max(1, rows.length);
}

function fitMae(train: Point[], test: Point[], active: boolean[]): number {
  const beta = fitLinear(train, active);
  return test.reduce((sum, p) => sum + Math.abs(p.y - dot(beta, p.x)), 0) / Math.max(1, test.length);
}

function fitValue(protocols: Protocol[], asOf: number): ValueFit {
  const priced = protocols.filter((p) => tokenRecorded(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const rates = categoryRates(priced);
  const points: Point[] = priced.map((p) => {
    const age = ageDays(p, asOf) ?? 180;
    return {
      x: [
        1,
        log10(p.tvl_usd),
        p.change_7d === null ? 0 : clamp(p.change_7d / 20, -1, 1),
        Math.log1p(age / 30) / 2,
        Math.log1p(Math.max(0, p.chains.length - 1)),
        (rates.get(p.category ?? 'Other') ?? 0.5) - 0.5,
      ],
      y: log10(p.mcap_usd as number),
      fold: hash(p.slug) % 5,
      day: p.listed_at === null ? Number.MAX_SAFE_INTEGER : Date.parse(`${p.listed_at}T00:00:00Z`),
      ratio: (p.mcap_usd as number) / p.tvl_usd,
    };
  });
  const byHash = (fold: number) => [points.filter((p) => p.fold !== fold), points.filter((p) => p.fold === fold)];
  const chronological = (() => {
    const sorted = [...points].sort((a, b) => a.day - b.day);
    const cut = Math.floor(sorted.length * 0.7);
    return [sorted.slice(0, cut), sorted.slice(cut)] as [Point[], Point[]];
  })();

  const active = [true, true, false, false, false];
  const gate: ValueFit['gate'] = [];
  const scores = (flags: boolean[]) => {
    let cv = 0, wf = 0, rows = 0;
    for (let fold = 0; fold < 5; fold++) {
      const [train, test] = byHash(fold);
      cv += fitMae(train, test, flags) * test.length;
      rows += test.length;
    }
    const [train, test] = chronological;
    wf = fitMae(train, test, flags);
    return { cv: cv / Math.max(1, rows), wf, rows };
  };
  for (let term = 2; term < 6; term++) {
    const before = scores(active);
    active[term] = true;
    const after = scores(active);
    const kept = after.cv < before.cv - 0.0005 || after.wf < before.wf - 0.0005;
    if (!kept) active[term] = false;
    gate.push({
      term: VALUE_TERMS[term]!, cv_before: before.cv, cv_after: after.cv,
      wf_before: before.wf, wf_after: after.wf, kept,
    });
  }
  const final = scores(active);
  let cvBase = 0, wfBase = 0;
  for (let fold = 0; fold < 5; fold++) {
    const [train, test] = byHash(fold);
    cvBase += ratioMae(test, median(train.map((p) => p.ratio))) * test.length;
  }
  cvBase /= Math.max(1, points.length);
  wfBase = ratioMae(chronological[1], median(chronological[0].map((p) => p.ratio)));

  const samples: number[][] = [];
  for (let draw = 0; draw < 40; draw++) {
    let seed = (Math.imul(draw + 1, 2654435761) >>> 0) || 7;
    const sample = points.map(() => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return points[Math.floor((seed / 4294967296) * points.length)]!;
    });
    samples.push(fitLinear(sample, active));
  }
  const beta = fitLinear(points, active);
  const errors = points.map((p) => Math.abs(p.y - dot(beta, p.x))).sort((a, b) => a - b);
  const cut = errors[Math.min(errors.length - 1, Math.floor(errors.length * 0.9))] ?? 1;
  return {
    beta, active, gate,
    cv_mae: final.cv, cv_base: cvBase, wf_mae: final.wf, wf_base: wfBase,
    cv_rows: final.rows, wf_rows: chronological[1].length,
    kept_rows: points.filter((p) => Math.abs(p.y - dot(beta, p.x)) <= cut).length,
    total_rows: points.length, samples, points,
  };
}

function valueFeatures(p: Protocol, age: number | null, rates: Map<string, number>): number[] {
  return [
    1,
    log10(p.tvl_usd),
    p.change_7d === null ? 0 : clamp(p.change_7d / 20, -1, 1),
    Math.log1p((age ?? 180) / 30) / 2,
    Math.log1p(Math.max(0, p.chains.length - 1)),
    (rates.get(p.category ?? 'Other') ?? 0.5) - 0.5,
  ];
}

function valueAt(fit: ValueFit, p: Protocol, age: number | null, rates: Map<string, number>, beta: number[]): number {
  return 10 ** clamp(dot(beta, valueFeatures(p, age, rates)), -2, 13);
}

// ---- Token odds: logistic fit over all protocols, with a second walk-forward test ----

const FEATURES = 8;

interface OddsFit {
  w: number[];
  bias: number;
  mu: number[];
  sd: number[];
  auc: number;
  brier: number;
  base_brier: number;
  wf_auc: number;
  wf_brier: number;
  wf_base_brier: number;
  folds: number;
  wf_rows: number;
}

function oddsFeatures(p: Protocol, asOf: number, rates: Map<string, number>): number[] {
  const age = ageDays(p, asOf) ?? 180;
  return [
    log10(p.tvl_usd / 1_000_000),
    p.change_7d === null ? 0 : clamp(p.change_7d / 25, -1, 1),
    Math.log1p(age / 90) / 3,
    Math.log1p(p.chains.length),
    (rates.get(p.category ?? 'Other') ?? 0.5) - 0.5,
    DERIVED_CATEGORIES.includes(p.category ?? '') || DERIVED_NAME.test(p.name) ||
      EXCHANGE_PREFIX.test(p.name) || PEGGED_CODE.test(p.name) ? 1 : 0,
    VERSION.test(p.name) ? 1 : 0,
    Math.log1p(p.name.length) / 4,
  ];
}

function trainOdds(train: Protocol[], asOf: number): Omit<OddsFit, 'auc' | 'brier' | 'base_brier' | 'wf_auc' | 'wf_brier' | 'wf_base_brier' | 'folds' | 'wf_rows'> {
  const rates = categoryRates(train);
  const X = train.map((p) => oddsFeatures(p, asOf, rates));
  const Y = train.map((p) => tokenRecorded(p) ? 1 : 0);
  const n = Math.max(1, X.length);
  const mu = Array.from({ length: FEATURES }, (_, j) => X.reduce((s, row) => s + row[j]!, 0) / n);
  const sd = Array.from({ length: FEATURES }, (_, j) => Math.max(0.1, Math.sqrt(X.reduce((s, row) => s + (row[j]! - mu[j]!) ** 2, 0) / n)));
  const Z = X.map((row) => row.map((v, j) => (v - mu[j]!) / sd[j]!));
  const positives = Y.reduce((s, y) => s + y, 0);
  let bias = Math.log((positives + 1) / (n - positives + 1));
  const w = Array<number>(FEATURES).fill(0);
  for (let step = 0; step < 600; step++) {
    const grad = Array<number>(FEATURES).fill(0);
    let gb = 0;
    for (let i = 0; i < n; i++) {
      let z = bias;
      for (let j = 0; j < FEATURES; j++) z += w[j]! * Z[i]![j]!;
      const pred = 1 / (1 + Math.exp(-clamp(z, -20, 20)));
      const d = pred - Y[i]!;
      gb += d;
      for (let j = 0; j < FEATURES; j++) grad[j]! += d * Z[i]![j]!;
    }
    for (let j = 0; j < FEATURES; j++) w[j]! -= 0.12 * (grad[j]! / n + 0.05 * w[j]!);
    bias -= 0.12 * gb / n;
  }
  return { w, bias, mu, sd };
}

type OddsCore = ReturnType<typeof trainOdds>;

function oddsFromFit(fit: OddsCore, p: Protocol, asOf: number, rates: Map<string, number>): number {
  const x = oddsFeatures(p, asOf, rates);
  let z = fit.bias;
  for (let j = 0; j < FEATURES; j++) z += fit.w[j]! * (x[j]! - fit.mu[j]!) / fit.sd[j]!;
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

function fitOdds(protocols: Protocol[], asOf: number): OddsFit {
  const full = trainOdds(protocols, asOf);
  const rates = categoryRates(protocols);
  const labels: number[] = [], scores: number[] = [];
  let brier = 0, baseBrier = 0, folds = 0;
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
  const dated = [...protocols].sort((a, b) => {
    const da = a.listed_at === null ? Number.MAX_SAFE_INTEGER : Date.parse(a.listed_at);
    const db = b.listed_at === null ? Number.MAX_SAFE_INTEGER : Date.parse(b.listed_at);
    return da - db;
  });
  const cut = Math.floor(dated.length * 0.7);
  const older = dated.slice(0, cut), newer = dated.slice(cut);
  const walk = trainOdds(older, asOf);
  const walkRates = categoryRates(older);
  const walkBase = older.filter(tokenRecorded).length / older.length;
  const wfLabels: number[] = [], wfScores: number[] = [];
  let wfBrier = 0, wfBase = 0;
  for (const p of newer) {
    const y = tokenRecorded(p) ? 1 : 0;
    const pred = oddsFromFit(walk, p, asOf, walkRates);
    wfLabels.push(y); wfScores.push(pred);
    wfBrier += (pred - y) ** 2;
    wfBase += (walkBase - y) ** 2;
  }
  return {
    ...full,
    auc: aucScore(labels, scores), brier: brier / folds, base_brier: baseBrier / folds, folds,
    wf_auc: aucScore(wfLabels, wfScores),
    wf_brier: wfBrier / Math.max(1, newer.length),
    wf_base_brier: wfBase / Math.max(1, newer.length),
    wf_rows: newer.length,
  };
}

// ---- Farm economics: pro-rata share, chain gas, T-bill hurdle, sensitivity ----

const GAS: [RegExp, number][] = [
  [/Ethereum/, 3.4],
  [/Arbitrum|Base|Optimism|Polygon|zkSync|Linea|Scroll|Blast|Mantle/, 0.25],
  [/Solana/, 0.02],
  [/Bitcoin/, 1.2],
];

function gasFor(chain: string): number {
  for (const [pattern, cost] of GAS) if (pattern.test(chain)) return cost;
  return 0.6;
}

function actionFor(category: string): string {
  if (/Lending|Credit/.test(category)) return 'supply the lending market and take the smallest borrow against it';
  if (/Dex|Derivative|Perp/.test(category)) return 'make one small swap and provide a single-sided quote';
  if (/Yield|Vault|Allocator/.test(category)) return 'deposit into the smallest vault share class';
  if (/Bridge/.test(category)) return 'bridge the minimum balance and keep both transaction hashes';
  if (/Staking|Restaking/.test(category)) return 'delegate the minimum stake to a non-custodial operator';
  return 'open the smallest position the app allows and keep the receipt';
}

const money = (v: number): string => v >= 1e9 ? `${(v / 1e9).toFixed(2)}B`
  : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M`
    : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : v.toFixed(0);

function economics(ifLaunches: number, odds: number, tvl: number, gas: number, extraChain: boolean) {
  const maxDeposit = clamp(Math.round(tvl / 1000 / 100) * 100, 100, 20_000);
  const deposit = Math.min(10_000, maxDeposit);
  const weeks = 12;
  const transactions = 1 + weeks + 1 + (extraChain ? 1 : 0);
  const cash = gas * transactions;
  const hours = 1.5 + weeks * 0.5 + 1;
  const share = ifLaunches * Math.min(deposit, tvl) / tvl;
  const expected = share * odds * (1 - 0.07);
  const hurdle = deposit * 0.04 * weeks / 52;
  const net = (expected - cash - hurdle) / hours;
  const sensitivity = [0.03, 0.05, 0.07, 0.10, 0.15, 0.20].map((drop) => ({
    drop,
    net: (share * odds * (1 - drop) - cash - hurdle) / hours,
  }));
  return { maxDeposit, deposit, cash, hours, expected, hurdle, net, sensitivity };
}

function farmSteps(p: Protocol, age: number | null, econ: ReturnType<typeof economics>, gas: number): string[] {
  const chains = p.chains.length ? p.chains : ['the chain in the snapshot'];
  const primary = chains[0]!;
  const cheap = [...chains].sort((a, b) => gasFor(a) - gasFor(b))[0]!;
  const cheapGas = gasFor(cheap);
  const action = actionFor(p.category ?? 'Uncategorised');
  const days = age === null ? 'tracking age unreported' : `${age} days tracked`;
  return [
    `Check the snapshot record for ${p.name}: ${money(p.tvl_usd)} TVL, no token recorded, ${days}; confirm the live contracts on ${primary} (10 minutes, no chain fee).`,
    `Fund one wallet on ${cheap} with about $${econ.deposit} of the app's main asset — sized at one thousandth of TVL, capped at $10,000; assumed first fee $${cheapGas.toFixed(2)}, 15 minutes. Keep the hash.`,
    `On ${primary}, ${action}; assumed gas $${gas.toFixed(2)} and 20 minutes. Save the position size as the cost basis for any later allocation rule.`,
    `Repeat that qualifying action weekly for 12 weeks at about $${gas.toFixed(2)} a week and 20 minutes a week; use a calendar reminder, never a bot.`,
    chains.length > 1
      ? `Mirror one action on ${chains[1]} with about $${Math.round(econ.deposit / 2)} and assumed gas $${gasFor(chains[1]!).toFixed(2)}; 15 minutes. This tests a cross-chain snapshot rule if one appears.`
      : `Keep one action per week on ${primary} only; the snapshot lists no second chain, so do not invent cross-chain activity.`,
    `Every week record a screenshot of points, rank or receipts with the date; 5 minutes, no chain fee. Without that record there is nothing to claim against.`,
    `If a token is announced, read allocation and snapshot rules within 48 hours (60 minutes). The model's pro-rata share is deposit ÷ TVL × fitted launch value × token odds; no allocation is promised.`,
    `After the claim window, unwind with two exits at about $${gas.toFixed(2)} each and 15 minutes. Total assumed cash cost $${econ.cash.toFixed(2)} over ${econ.hours} hours; the 12-week T-bill hurdle is $${econ.hurdle.toFixed(2)}.`,
  ];
}

// ---- Board construction and the gate's shape ----

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const asOf = Date.parse(`${snapshot.as_of}T00:00:00Z`);
  const value = fitValue(snapshot.protocols, asOf);
  const oddsFit = fitOdds(snapshot.protocols, asOf);
  const rates = categoryRates(snapshot.protocols);
  const watch = new Set(snapshot.watchlist);

  const eligible = snapshot.protocols.filter((p) => !tokenRecorded(p) && !derivedProduct(p));
  const candidates = new Map<string, Protocol>();
  for (const slug of snapshot.watchlist) {
    const p = snapshot.protocols.find((item) => item.slug === slug);
    if (p !== undefined) candidates.set(slug, p);
  }
  for (const p of [...eligible].sort((a, b) => b.tvl_usd - a.tvl_usd || a.slug.localeCompare(b.slug))) {
    if (candidates.size >= 198) break;
    candidates.set(p.slug, p);
  }

  const scored: RankedRow[] = [];
  for (const p of candidates.values()) {
    const age = ageDays(p, asOf);
    const odds = clamp(oddsFromFit(oddsFit, p, asOf, rates), 0.02, 0.97);
    const ifLaunches = Math.round(valueAt(value, p, age, rates, value.beta));
    const implied = Math.max(1, Math.round(ifLaunches * odds));
    const bootstrap = value.samples
      .map((beta) => valueAt(value, p, age, rates, beta) * odds)
      .sort((a, b) => a - b);
    const low = Math.max(1, Math.round(bootstrap[Math.floor(bootstrap.length * 0.05)]!));
    const high = Math.max(low, Math.round(bootstrap[Math.floor(bootstrap.length * 0.75)]!));
    const chains = p.chains.length ? p.chains : ['unknown'];
    const gas = Math.min(...chains.map(gasFor));
    const econ = economics(ifLaunches, odds, p.tvl_usd, gas, chains.length > 1);
    const verdict = econ.net > 3 && odds >= 0.25 ? 'FARM NOW' : econ.net > 0 ? 'WATCH' : 'SKIP';
    scored.push({
      slug: p.slug, name: p.name,
      rank: 0, implied_value_usd: implied,
      farm_steps: farmSteps(p, age, econ, gas),
      category: p.category ?? 'Uncategorised',
      chains: p.chains, tvl: p.tvl_usd, change7d: p.change_7d, age_days: age,
      if_launches: ifLaunches, odds: Number(odds.toFixed(4)), low, high,
      deposit: econ.deposit, max_deposit: econ.maxDeposit, gas,
      cash_cost: Number(econ.cash.toFixed(2)), hours: econ.hours,
      expected_share: Math.round(econ.expected), hurdle: Number(econ.hurdle.toFixed(2)),
      net_per_hour: Number(econ.net.toFixed(2)),
      sensitivity: econ.sensitivity.map((s) => ({ drop: s.drop, net: Number(s.net.toFixed(2)) })),
      verdict, watchlist: watch.has(p.slug),
    });
  }
  scored.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  scored.forEach((row, i) => { row.rank = i + 1; });

  const ledger: LedgerRow[] = snapshot.protocols.map((p) => ({
    slug: p.slug, name: p.name, category: p.category ?? 'Uncategorised',
    tvl: p.tvl_usd, change7d: p.change_7d,
    status: tokenRecorded(p) ? 'token priced'
      : derivedProduct(p) ? 'derived product'
        : watch.has(p.slug) ? 'watchlist' : 'no token recorded',
    value: p.mcap_usd ?? 0, chains: p.chains.length, age: ageDays(p, asOf),
  }));

  const board: BoardRow[] = scored.map((r) => ({
    slug: r.slug, name: r.name, rank: r.rank,
    implied_value_usd: r.implied_value_usd, farm_steps: r.farm_steps,
  }));

  return {
    board,
    radar: {
      meta: {
        as_of: snapshot.as_of, floor: snapshot.floor_usd, source_note: snapshot.source,
        protocol_count: snapshot.protocols.length, watchlist_count: snapshot.watchlist.length,
        watchlist_covered: snapshot.watchlist.filter((slug) => candidates.has(slug)).length,
        ranked: scored.length, farm_now: scored.filter((r) => r.verdict === 'FARM NOW').length,
        token_recorded: snapshot.protocols.filter(tokenRecorded).length,
        token_priced: value.total_rows,
        no_token_recorded: snapshot.protocols.filter((p) => !tokenRecorded(p)).length,
        derived_products: snapshot.protocols.filter(derivedProduct).length,
        value_terms: VALUE_TERMS,
        value_beta: value.beta.map((v) => Number(v.toFixed(5))),
        value_active: value.active,
        value_gate: value.gate.map((g) => ({
          term: g.term, kept: g.kept,
          cv_before: Number(g.cv_before.toFixed(4)), cv_after: Number(g.cv_after.toFixed(4)),
          wf_before: Number(g.wf_before.toFixed(4)), wf_after: Number(g.wf_after.toFixed(4)),
        })),
        value_at_1m: Math.round(valueAt(value, {
          slug: 'reference', name: 'reference', category: null, chains: ['Ethereum'],
          tvl_usd: 1_000_000, change_7d: 0, mcap_usd: null, listed_at: snapshot.as_of,
          gecko_id: null, symbol: null,
        }, 365, rates, value.beta)),
        value_cv_mae: Number(value.cv_mae.toFixed(4)),
        value_cv_base: Number(value.cv_base.toFixed(4)),
        value_wf_mae: Number(value.wf_mae.toFixed(4)),
        value_wf_base: Number(value.wf_base.toFixed(4)),
        value_cv_rows: value.cv_rows, value_wf_rows: value.wf_rows,
        value_kept_rows: value.kept_rows, bootstrap_samples: value.samples.length,
        odds_auc: Number(oddsFit.auc.toFixed(4)),
        odds_brier: Number(oddsFit.brier.toFixed(4)),
        odds_base_brier: Number(oddsFit.base_brier.toFixed(4)),
        odds_wf_auc: Number(oddsFit.wf_auc.toFixed(4)),
        odds_wf_brier: Number(oddsFit.wf_brier.toFixed(4)),
        odds_wf_base_brier: Number(oddsFit.wf_base_brier.toFixed(4)),
        odds_cv_rows: oddsFit.folds, odds_wf_rows: oddsFit.wf_rows,
        odds_coefficients: oddsFit.w.map((v) => Number(v.toFixed(4))),
        gas_assumptions: GAS.map(([pattern, cost]) => [String(pattern), cost]),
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
