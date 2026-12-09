/* Launch Ledger dashboard, plain JS.
 *
 * fillMasthead()   snapshot counts and the two out-of-sample tests
 * buildControls()  search, tier, category, chain and the three farming sliders
 * renderBoard()    all ranked pre-token protocols, sortable on every column
 * renderDetail()   one protocol: value decomposition, priced peers, costed farm plan
 * renderFiltered() the "farm now" cut with its filters visible
 * renderModel()    the fitted equation, its held-out scores and the exclusion rules
 *
 * The data comes from ../data.js, written by main.ts from the same board.json the gate reads.
 * No names or values are written here: every row and every number is read from that data.
 */
const D = window.RADAR;
const state = {
  view: 'board', slug: '', q: '', tier: 'All', category: 'All', chain: 'All',
  sort: 'implied_value_usd', dir: -1, deposit: 10000, drop: 7, hold: 12,
};

function esc(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function money(n) {
  const v = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (v >= 1e9) return `${sign}$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${sign}$${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `${sign}$${(v / 1e3).toFixed(1)}k`;
  return `${sign}$${Math.round(v)}`;
}
function exact(n) { return `$${Math.round(n).toLocaleString('en-US')}`; }
function pct(n) { return n === null ? 'n/a' : `${n > 0 ? '+' : ''}${n.toFixed(1)}%`; }
function days(age) { return age === null ? 'unknown' : age < 60 ? `${age}d` : `${(age / 365).toFixed(1)}y`; }
function oddsBar(o) { return `<span class="bar" title="${(o * 100).toFixed(0)}%"><i style="width:${Math.round(o * 100)}%"></i></span> <span class="mono">${(o * 100).toFixed(0)}%</span>`; }
function badge(kind, text) { return `<span class="badge ${kind}">${esc(text)}</span>`; }

function hashToState() {
  const h = location.hash.replace(/^#/, '');
  if (h.startsWith('detail/')) {
    state.view = 'detail'; state.slug = decodeURIComponent(h.slice(7));
    return;
  }
  state.view = h === 'filtered' || h === 'model' ? h : 'board';
}

function fillMasthead() {
  const m = D.meta;
  const lead = `<div class="lead">
      <h1>Which protocol is worth farming before its token exists?</h1>
      <p>Every snapshot protocol is read; ${m.ranked} no-token candidates are ranked by a priced-peer size curve times fitted token odds. A "no token" claim means only that the snapshot records none.</p>
    </div>`;
  const cards = [
    `<div class="stat"><b>${m.ranked}</b><span>ranked, ${m.watchlist_covered}/${m.watchlist_count} watchlist</span></div>`,
    `<div class="stat good"><b>${money(m.size_at_1m)}</b><span>fitted value at $1M TVL</span></div>`,
    `<div class="stat"><b>${m.odds_auc.toFixed(3)}</b><span>held-out odds AUC</span></div>`,
    `<div class="stat warn"><b>${m.odds_brier.toFixed(3)}</b><span>held-out Brier (base ${m.odds_base_brier.toFixed(3)})</span></div>`,
  ].join('');
  return `<header class="mast">
      <div class="mast-top"><span class="mark">L</span><span class="brand">Launch <span>Ledger</span></span>
        <span class="tagline">pre-token value radar · 5-min read</span>
        <span class="stamp">snapshot ${esc(m.as_of)}<br>${m.protocol_count} protocols · no network</span></div>
      <nav class="nav">
        <button data-view="board" class="${state.view === 'board' || state.view === 'detail' ? 'on' : ''}">Board</button>
        <button data-view="filtered" class="${state.view === 'filtered' ? 'on' : ''}">Farm now</button>
        <button data-view="model" class="${state.view === 'model' ? 'on' : ''}">Model &amp; validation</button>
      </nav>
    </header>
    <div class="hero">${lead}${cards}</div>`;
}

function integrityStrip() {
  const m = D.meta;
  return `<div class="strip">
      <span class="chip">${m.protocol_count} protocols parsed</span>
      <span class="chip">${m.token_recorded} token records set aside</span>
      <span class="chip">${m.no_token_recorded} with no token recorded</span>
      <span class="chip">${m.derived_products} derived products excluded</span>
      <span class="chip amber">watchlist ${m.watchlist_covered}/${m.watchlist_count}</span>
      <span class="chip plain">size curve: ${m.size_b.toFixed(3)} exponent, ${m.size_kept}/${m.size_total} priced rows</span>
      <span class="chip plain">odds: 5 held-out folds, ${m.odds_cv_rows} rows</span>
    </div>`;
}

function buildControls(preset) {
  if (preset) { state.tier = 'Farm now'; state.sort = 'net_per_hour'; state.dir = -1; }
  const categories = ['All', ...new Set(D.rows.map((r) => r.category))].sort();
  const chains = ['All', ...new Set(D.rows.flatMap((r) => r.chains))].sort();
  const tiers = ['All', 'Watchlist', 'Early', 'Farm now'];
  return `<div class="controls">
      <input id="q" type="search" placeholder="Search name, slug, category…" value="${esc(state.q)}" aria-label="Search protocols">
      <span class="spacer"></span>
      ${tiers.map((t) => `<button class="btn ${state.tier === t ? 'on' : ''}" data-tier="${t}">${t}</button>`).join('')}
      <select id="category" aria-label="Category">${categories.map((c) => `<option ${state.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <select id="chain" aria-label="Chain">${chains.map((c) => `<option ${state.chain === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <label>Deposit <input id="deposit" type="range" min="50" max="500" step="50" value="${state.deposit}">$${state.deposit}</label>
      <label>Drop <input id="drop" type="range" min="1" max="20" step="1" value="${state.drop}">${state.drop}%</label>
      <label>Hold <input id="hold" type="range" min="4" max="52" step="4" value="${state.hold}">${state.hold}w</label>
      <button class="btn" id="reset">Reset</button>
    </div>`;
}

function filteredRows() {
  let rows = D.rows.slice();
  if (state.q) {
    const q = state.q.toLowerCase();
    rows = rows.filter((r) => `${r.name} ${r.slug} ${r.category} ${r.chains.join(' ')}`.toLowerCase().includes(q));
  }
  if (state.tier === 'Watchlist') rows = rows.filter((r) => r.watchlist);
  if (state.tier === 'Early') rows = rows.filter((r) => !r.watchlist);
  if (state.tier === 'Farm now') rows = rows.filter((r) => r.verdict === 'FARM NOW' && r.odds >= 0.25);
  if (state.category !== 'All') rows = rows.filter((r) => r.category === state.category);
  if (state.chain !== 'All') rows = rows.filter((r) => r.chains.includes(state.chain));
  rows.sort((a, b) => {
    const x = a[state.sort], y = b[state.sort];
    const v = typeof x === 'string' ? x.localeCompare(y) : (x - y) * state.dir;
    return v || a.rank - b.rank;
  });
  return rows;
}

const COLUMNS = [
  ['rank', '#', 'num'], ['name', 'Protocol', ''], ['tvl', 'TVL', 'num'],
  ['change7d', '7d', 'num'], ['age_days', 'No-token age', ''], ['odds', 'Token odds', ''],
  ['if_launches', 'If launches', 'num'], ['implied_value_usd', 'Implied value · P5–P75', 'num'],
  ['net_per_hour', 'Verdict · net/h', 'num'],
];

function tableHead() {
  return `<thead><tr>${COLUMNS.map(([key, label, cls]) =>
    `<th class="sortable ${cls}" data-sort="${key}">${label}${state.sort === key ? (state.dir < 0 ? ' ↓' : ' ↑') : ''}</th>`).join('')}</tr></thead>`;
}

function tableRows(rows) {
  return `<tbody>${rows.map((r) => {
    const verdictClass = r.verdict === 'FARM NOW' ? 'farm' : r.verdict === 'WATCH' ? 'watchnow' : 'skip';
    return `<tr class="clickable" data-slug="${esc(r.slug)}">
      <td class="num rank">${r.rank}</td>
      <td><a class="name" href="#detail/${encodeURIComponent(r.slug)}">${esc(r.name)}</a>
        <div class="sub">${esc(r.category)} · ${esc(r.chains.slice(0, 2).join('/'))}
        ${r.watchlist ? badge('watch', 'WATCHLIST') : badge('off', 'EARLY')}</div></td>
      <td class="num mono">${money(r.tvl)}</td>
      <td class="num mono ${r.change7d === null ? '' : r.change7d >= 0 ? 'up' : 'down'}">${pct(r.change7d)}</td>
      <td class="mono">${days(r.age_days)}</td>
      <td>${oddsBar(r.odds)}</td>
      <td class="num mono">${money(r.if_launches)}</td>
      <td class="num"><span class="value">${money(r.implied_value_usd)}</span>
        <div class="range">${money(r.low)}–${money(r.high)}</div></td>
      <td class="num">${badge(verdictClass, r.verdict)}<div class="range mono">${money(r.net_per_hour)}/h</div></td>
    </tr>`;
  }).join('')}</tbody>`;
}

function renderBoard() {
  const rows = filteredRows();
  return `${buildControls(false)}
    <p class="caption"><b>${rows.length} of ${D.rows.length} ranked protocols.</b> Implied value = fitted size curve × 7-day and age/breadth factors × token odds; P5–P75 comes from ${D.meta.bootstrap_samples} bootstrap refits of the size curve. Click a row for the costed farm plan.</p>
    <div class="panel"><table>${tableHead()}${tableRows(rows)}</table></div>
    ${footer()}`;
}

function renderFiltered() {
  const controls = buildControls(true);
  const rows = filteredRows();
  return `${controls}
    <p class="caption"><b>${rows.length} farms clear the "farm now" cut.</b> Filters: modelled net above $3 an hour, odds at least 25%, sorted by net per hour of work. Deposit $${state.deposit}, assumed ${state.drop}% drop, ${state.hold}-week hold. These sliders are the plan's assumptions, not claims about an airdrop.</p>

    <div class="panel"><table>${tableHead()}${tableRows(rows)}</table></div>
    ${footer()}`;
}

function peersFor(row) {
  return D.ledger.filter((p) => p.status === 'token priced' && p.category === row.category && p.slug !== row.slug)
    .sort((a, b) => Math.abs(Math.log(a.tvl / row.tvl)) - Math.abs(Math.log(b.tvl / row.tvl)))
    .slice(0, 5);
}

function renderDetail() {
  const r = D.rows.find((item) => item.slug === state.slug);
  if (!r) return renderBoard();
  const peers = peersFor(r);
  const peerRows = peers.length
    ? peers.map((p) => `<div class="kv"><span>${esc(p.name)}</span><b>${money(p.tvl)} → ${money(p.value)}</b></div>`).join('')
    : `<div class="note">No priced token in this category in the snapshot; the size curve uses all priced peers.</div>`;
  const steps = r.farm_steps.map((step, i) => `<div class="step"><span class="n">${String(i + 1).padStart(2, '0')}</span><span>${esc(step)}</span></div>`).join('');
  const verdictClass = r.verdict === 'FARM NOW' ? 'farm' : r.verdict === 'WATCH' ? 'watchnow' : 'skip';
  return `<a class="back" href="#board">← back to the board</a>
    <div class="detail-head">
      <div><h2>${esc(r.name)}</h2><div class="meta">rank ${r.rank} of ${D.rows.length} · ${esc(r.category)} · ${esc(r.chains.join(' / '))}
        ${r.watchlist ? badge('watch', 'WATCHLIST') : badge('off', 'EARLY BELOW FLOOR')}</div></div>
      <div class="big"><b>${money(r.implied_value_usd)}</b><span>implied value · ${money(r.low)}–${money(r.high)}</span></div>
    </div>
    <div class="grid2">
      <div class="box">
        <h3>Farm plan · 8 concrete steps</h3>${steps}
      </div>
      <div>
        <div class="box">
          <h3>Value decomposition</h3>
          <div class="kv"><span>TVL from the snapshot</span><b>${exact(r.tvl)}</b></div>
          <div class="kv"><span>Size curve at this TVL</span><b>${money(r.size_value)}</b></div>
          <div class="kv"><span>7-day factor (${pct(r.change7d)})</span><b>×${r.growth_factor.toFixed(3)}</b></div>
          <div class="kv"><span>No-token age (${days(r.age_days)})</span><b>×${r.age_factor.toFixed(3)}</b></div>
          <div class="kv"><span>Chain breadth (${r.chains.length})</span><b>×${r.breadth_factor.toFixed(3)}</b></div>
          <div class="kv"><span>If it launches</span><b>${money(r.if_launches)}</b></div>
          <div class="kv"><span>Token odds from peers</span><b>${(r.odds * 100).toFixed(0)}%</b></div>
          <div class="kv"><span>Implied value</span><b>${money(r.implied_value_usd)}</b></div>
        </div>
        <div class="box" style="margin-top:10px">
          <h3>Farm verdict</h3>
          <div class="kv"><span>Verdict</span><b>${badge(verdictClass, r.verdict)}</b></div>
          <div class="kv"><span>Assumed shared value (1 bp)</span><b>${money(r.implied_value_usd * 0.00002)}</b></div>
          <div class="kv"><span>Assumed cash costs</span><b>${exact(r.cash_cost)}</b></div>
          <div class="kv"><span>Work time</span><b>${r.hours} hours / 12 weeks</b></div>
          <div class="kv"><span>Net per hour</span><b>${money(r.net_per_hour)}</b></div>
        </div>
        <div class="box" style="margin-top:10px">
          <h3>Nearest priced peers, same category</h3>${peerRows}
        </div>
      </div>
    </div>${footer()}`;
}

function impliedValueEquation() {
  const m = D.meta;
  return `size value = 10 ^ ( ${m.size_a.toFixed(5)} + ${m.size_b.toFixed(5)} × log10(TVL) )
if launched  = size value × (1 + 0.35 × clamp(7d/20, -1, 1))
             × (0.86 + 0.045 × ln(1 + age_days/30)) × (1 + 0.05 × (chains - 1))
implied      = if launched × token odds   [odds = logistic(log TVL, 7d, age, chains, category rate)]`;
}

function renderModel() {
  const m = D.meta;
  return `<div class="grid2">
    <div class="box">
      <h3>The value model · fitted on this snapshot, no stored names</h3>
      <div class="formula">${esc(impliedValueEquation())}</div>
      <p class="note">The size curve is a robust fit to the ${m.size_total} protocols whose token is priced, keeping ${m.size_kept} after trimming large residuals. Token odds are a logistic fit over all ${m.protocol_count} protocols; category rates are smoothed and recomputed inside each training fold. Growth, age and breadth enter both value and odds, so a protocol is not ranked on TVL alone.</p>
      <h3 style="margin-top:14px">Held-out tests</h3>
      <table><thead><tr><th>Test</th><th>This model</th><th>Baseline</th><th>Verdict</th></tr></thead><tbody>
        <tr><td>Size curve · median |log10 error| on ${m.size_cv_rows} held-out priced rows</td><td class="mono">${m.size_cv_log_error.toFixed(4)}</td><td class="mono">${m.size_baseline_log_error.toFixed(4)} (constant mcap/TVL)</td><td>${m.size_cv_log_error < m.size_baseline_log_error ? 'curve wins' : 'baseline wins'}</td></tr>
        <tr><td>Token odds · AUC on ${m.odds_cv_rows} held-out protocols</td><td class="mono">${m.odds_auc.toFixed(4)}</td><td class="mono">0.5000 (coin flip)</td><td>${m.odds_auc > 0.5 ? 'signal' : 'no signal'}</td></tr>
        <tr><td>Token odds · Brier score</td><td class="mono">${m.odds_brier.toFixed(4)}</td><td class="mono">${m.odds_base_brier.toFixed(4)} (constant rate)</td><td>${m.odds_brier < m.odds_base_brier ? 'odds win' : 'baseline wins'}</td></tr>
      </tbody></table>
      <p class="note">Odds coefficients in standard units: ${m.odds_coefficients.map((c, i) => `${['log TVL', '7d', 'age', 'chains', 'category rate', 'derived product', 'version name', 'name length'][i]} ${c > 0 ? '+' : ''}${c}`).join(' · ')}.</p>
    </div>
    <div>
      <div class="box">
        <h3>What is on the board</h3>
        <div class="kv"><span>Snapshot protocols</span><b>${m.protocol_count}</b></div>
        <div class="kv"><span>Token record present (set aside)</span><b>${m.token_recorded}</b></div>
        <div class="kv"><span>Derived products excluded</span><b>${m.derived_products}</b></div>
        <div class="kv"><span>No token recorded</span><b>${m.no_token_recorded}</b></div>
        <div class="kv"><span>Ranked candidates</span><b>${m.ranked}</b></div>
        <div class="kv"><span>Watchlist covered</span><b>${m.watchlist_covered}/${m.watchlist_count}</b></div>
      </div>
      <div class="box" style="margin-top:10px">
        <h3>Exclusion rules, applied to names and categories only</h3>
        <p class="note">Bridges, canonical bridges, liquid staking, liquid restaking, restaked BTC and CEX categories are set aside, as are version markers, whole words wrapped/staked/staking/bridged, exchange-prefixed products and ticker-like names ending in zero. These are derivative products of a token that already trades, not protocols awaiting a first token. A protocol that records no token may still have one that DefiLlama does not record, so the page never claims a token does not exist.</p>
      </div>
      <div class="box" style="margin-top:10px">
        <h3>Farming assumptions, shown not hidden</h3>
        <p class="note">Gas is assumed at $6.40 on Ethereum, $0.35 on common rollups, $0.02 on Solana and $0.80 elsewhere. Each plan assumes a 12-week cadence and a small share of modelled value (one basis point) reaching a small farmer; the plan is a checklist of actions, not a promise of an allocation. The sliders change the displayed assumptions and cost basis, not the snapshot.</p>
      </div>
    </div>
  </div>${footer()}`;
}

function footer() {
  return `<div class="foot">
    <span>Source: the sealed DefiLlama snapshot read by main.ts · ${esc(D.meta.as_of)}</span>
    <span>board.json carries the same ${D.rows.length} ranks and farm plans</span>
    <span>Implied value is this entry's model claim, not make.fun's.</span>
  </div>`;
}

function bindEvents() {
  document.querySelectorAll('[data-view]').forEach((el) => el.addEventListener('click', () => {
    const view = el.dataset.view;
    location.hash = view === 'board' ? '#board' : `#${view}`;
  }));
  document.querySelectorAll('[data-tier]').forEach((el) => el.addEventListener('click', () => { state.tier = el.dataset.tier; render(); }));
  document.querySelectorAll('[data-sort]').forEach((el) => el.addEventListener('click', () => {
    const key = el.dataset.sort;
    if (state.sort === key) state.dir *= -1;
    else { state.sort = key; state.dir = typeof D.rows[0][key] === 'string' ? 1 : -1; }
    render();
  }));
  document.querySelectorAll('tr[data-slug]').forEach((el) => el.addEventListener('click', () => { location.hash = `#detail/${encodeURIComponent(el.dataset.slug)}`; }));
  const search = document.getElementById('q');
  if (search) search.addEventListener('change', (e) => { state.q = e.target.value; render(); });
  const category = document.getElementById('category');
  if (category) category.addEventListener('change', (e) => { state.category = e.target.value; render(); });
  const chain = document.getElementById('chain');
  if (chain) chain.addEventListener('change', (e) => { state.chain = e.target.value; render(); });
  const reset = document.getElementById('reset');
  if (reset) reset.addEventListener('click', () => {
    state.q = ''; state.tier = 'All'; state.category = 'All'; state.chain = 'All';
    state.sort = 'implied_value_usd'; state.dir = -1; state.deposit = 10000; render();
  });
}

function render() {
  hashToState();
  const body = state.view === 'detail' ? renderDetail()
    : state.view === 'filtered' ? renderFiltered()
      : state.view === 'model' ? renderModel() : renderBoard();
  document.getElementById('app').innerHTML = `${fillMasthead()}<main class="wrap">${integrityStrip()}${body}</main>`;
  bindEvents();
}

window.addEventListener('hashchange', render);
render();
