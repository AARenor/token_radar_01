/* Launch Ledger dashboard, plain offline JavaScript.
 * renderBoard()    every ranked protocol, sortable and filterable
 * renderFiltered() the farm cut plus the close markets that miss the hurdle
 * renderDetail()   one protocol: plan, fitted value, peer comps, cost sensitivity
 * renderModel()    the fitted equation, its two held-out tests and the term gate
 * Sliders recompute net per hour from each row's own snapshot-derived economics.
 */
const D = window.RADAR;
const state = {
  view: 'board', slug: '', q: '', tier: 'All', category: 'All', chain: 'All',
  sort: 'implied_value_usd', dir: -1, deposit: 10000, drop: 7, hold: 12,
};

function esc(v) {
  return String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function money(n) {
  const v = Math.abs(n), sign = n < 0 ? '-' : '';
  if (v >= 1e9) return `${sign}$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${sign}$${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `${sign}$${(v / 1e3).toFixed(1)}k`;
  return `${sign}$${Math.round(v)}`;
}
function exact(n) { return `$${Math.round(n).toLocaleString('en-US')}`; }
function pct(n) { return n === null ? 'n/a' : `${n > 0 ? '+' : ''}${n.toFixed(1)}%`; }
function days(age) { return age === null ? 'unknown' : age < 60 ? `${age}d` : `${(age / 365).toFixed(1)}y`; }
function oddsBar(o) {
  return `<span class="bar" title="${(o * 100).toFixed(0)}%"><i style="width:${Math.round(o * 100)}%"></i></span> <span class="mono">${(o * 100).toFixed(0)}%</span>`;
}
function badge(kind, text) { return `<span class="badge ${kind}">${esc(text)}</span>`; }

/* The same pro-rata share, chain costs and T-bill hurdle the entrypoint used. */
function netAt(r) {
  const deposit = Math.min(state.deposit, r.max_deposit);
  const weeks = state.hold;
  const tx = weeks + 2 + (r.chains.length > 1 ? 1 : 0);
  const cash = r.gas * tx;
  const share = r.if_launches * deposit / r.tvl * r.odds * (1 - state.drop / 100);
  const hurdle = deposit * 0.04 * weeks / 52;
  const hours = 1.5 + weeks * 0.5 + 1;
  return { net: (share - cash - hurdle) / hours, cash, share, hurdle, hours, deposit };
}
function verdictAt(r) {
  const net = netAt(r).net;
  return net > 3 && r.odds >= 0.25 ? 'FARM NOW' : net > 0 ? 'WATCH' : 'SKIP';
}

function hashToState() {
  const h = location.hash.replace(/^#/, '');
  if (h.startsWith('detail/')) { state.view = 'detail'; state.slug = decodeURIComponent(h.slice(7)); return; }
  state.view = h === 'filtered' || h === 'model' ? h : 'board';
}

function masthead() {
  const m = D.meta;
  const cards = [
    `<div class="stat"><b>${m.ranked}</b><span>ranked · ${m.watchlist_covered}/${m.watchlist_count} watchlist</span></div>`,
    `<div class="stat good"><b>${money(m.value_at_1m)}</b><span>fitted launch value at $1M TVL</span></div>`,
    `<div class="stat"><b>${(m.value_cv_base / m.value_cv_mae).toFixed(2)}×</b><span>held-out gain vs flat ratio</span></div>`,
    `<div class="stat"><b>${m.odds_auc.toFixed(3)}</b><span>held-out odds AUC</span></div>`,
  ].join('');
  return `<header class="mast">
      <div class="mast-top"><span class="mark">L</span><span class="brand">Launch <span>Ledger</span></span>
        <span class="tagline">pre-token value radar · evidence edition</span>
        <span class="stamp">snapshot ${esc(m.as_of)}<br>${m.protocol_count} protocols · no network</span></div>
      <nav class="nav">
        <button data-view="board" class="${state.view === 'board' || state.view === 'detail' ? 'on' : ''}">Board</button>
        <button data-view="filtered" class="${state.view === 'filtered' ? 'on' : ''}">Farm now</button>
        <button data-view="model" class="${state.view === 'model' ? 'on' : ''}">Model &amp; tests</button>
      </nav>
    </header>
    <div class="hero"><div class="lead">
      <h1>Which protocol is worth farming before a token exists?</h1>
      <p>Every snapshot protocol is read. The board ranks ${m.ranked} no-token candidates by fitted launch size × token odds; growth and listing age enter the odds. "No token recorded" is a fact about this snapshot, not a claim that none exists.</p>
    </div>${cards}</div>`;
}

function strip() {
  const m = D.meta;
  return `<div class="strip">
    <span class="chip">${m.protocol_count} protocols parsed</span>
    <span class="chip">${m.token_priced} priced peers fit the size curve</span>
    <span class="chip">${m.derived_products} derived products set aside</span>
    <span class="chip">${m.no_token_recorded} with no token recorded</span>
    <span class="chip amber">watchlist ${m.watchlist_covered}/${m.watchlist_count}</span>
    <span class="chip plain">walk-forward miss ${m.value_wf_mae.toFixed(3)} vs ${m.value_wf_base.toFixed(3)}</span>
    <span class="chip plain">odds ${m.odds_cv_rows} folds · ${m.odds_wf_rows} walk-forward rows</span>
    <span class="chip">${m.farm_now} farm-now verdicts</span>
  </div>`;
}

function controls(preset) {
  if (preset) { state.tier = 'Farm now'; state.sort = 'net_per_hour'; state.dir = -1; }
  const categories = ['All', ...new Set(D.rows.map((r) => r.category))].sort();
  const chains = ['All', ...new Set(D.rows.flatMap((r) => r.chains))].sort();
  const tiers = ['All', 'Watchlist', 'Early', 'Farm now'];
  return `<div class="controls">
    <input id="q" type="search" placeholder="Search name, slug, category…" value="${esc(state.q)}" aria-label="Search protocols">
    ${tiers.map((t) => `<button class="btn ${state.tier === t ? 'on' : ''}" data-tier="${t}">${t}</button>`).join('')}
    <select id="category" aria-label="Category">${categories.map((c) => `<option ${state.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
    <select id="chain" aria-label="Chain">${chains.map((c) => `<option ${state.chain === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
    <button class="btn" id="reset">Reset</button>
    <button class="btn" id="csv">CSV</button><button class="btn" id="json">JSON</button>
    <div class="sliders">
      <label>Deposit <input id="deposit" type="range" min="100" max="20000" step="100" value="${state.deposit}"> ${money(state.deposit)}</label>
      <label>Drop <input id="drop" type="range" min="3" max="20" step="1" value="${state.drop}"> ${state.drop}%</label>
      <label>Hold <input id="hold" type="range" min="4" max="52" step="4" value="${state.hold}"> ${state.hold}w</label>
    </div>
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
  if (state.tier === 'Farm now') rows = rows.filter((r) => verdictAt(r) === 'FARM NOW');
  if (state.category !== 'All') rows = rows.filter((r) => r.category === state.category);
  if (state.chain !== 'All') rows = rows.filter((r) => r.chains.includes(state.chain));
  rows.sort((a, b) => {
    const key = (r) => state.sort === 'net_per_hour' ? netAt(r).net : r[state.sort];
    const x = key(a), y = key(b);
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

function table(rows) {
  const head = `<thead><tr>${COLUMNS.map(([key, label, cls]) =>
    `<th class="sortable ${cls}" data-sort="${key}">${label}${state.sort === key ? (state.dir < 0 ? ' ↓' : ' ↑') : ''}</th>`).join('')}</tr></thead>`;
  const body = rows.map((r) => {
    const e = netAt(r), verdict = verdictAt(r), kind = verdict === 'FARM NOW' ? 'farm' : verdict === 'WATCH' ? 'watchnow' : 'skip';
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
      <td class="num"><span class="value">${money(r.implied_value_usd)}</span><div class="range">${money(r.low)}–${money(r.high)}</div></td>
      <td class="num">${badge(kind, verdict)}<div class="range mono">${money(e.net)}/h</div></td>
    </tr>`;
  }).join('');
  return `<div class="panel"><table>${head}<tbody>${body}</tbody></table></div>`;
}

function renderBoard() {
  const rows = filteredRows();
  return `${controls(false)}
    <p class="caption"><b>${rows.length} of ${D.rows.length} ranked protocols.</b> Implied value = fitted launch size from priced peers × token odds from all ${D.meta.protocol_count} protocols; P5–P75 comes from ${D.meta.bootstrap_samples} bootstrap refits. The sliders recompute the farm verdict from deposit, drop and holding period. Click a row for its costed plan.</p>
    ${table(rows)}${footer()}`;
}

function renderFiltered() {
  const controlsHtml = controls(true);
  const rows = filteredRows();
  const close = D.rows.filter((r) => verdictAt(r) === 'WATCH')
    .sort((a, b) => netAt(b).net - netAt(a).net).slice(0, 8);
  return `${controlsHtml}
    <p class="caption"><b>${rows.length} farms clear this scenario.</b> At $${money(state.deposit)} capped to each protocol's size, a ${state.drop}% drop and a ${state.hold}-week hold, a farm clears when it earns above $3 an hour after chain fees and a 4% T-bill hurdle. These are assumptions, not a promise of an allocation.</p>
    ${table(rows)}
    <h3 class="section">Close markets · the next farms if the hurdle falls</h3>
    <p class="caption">The best protocols that do not clear today's hurdle, ordered by net per hour. Lower gas or a larger allocation would move them onto the board above.</p>
    ${table(close)}${footer()}`;
}

function peersFor(r) {
  return D.ledger.filter((p) => p.status === 'token priced' && p.category === r.category && p.slug !== r.slug)
    .sort((a, b) => Math.abs(Math.log(a.tvl / r.tvl)) - Math.abs(Math.log(b.tvl / r.tvl)))
    .slice(0, 5);
}

function curveChart(r) {
  const m = D.meta, exp = m.value_beta[1], at1m = m.value_at_1m;
  const w = 440, h = 128, left = 44, top = 10, right = 8, bottom = 18;
  const x = (tvl) => left + (Math.log10(Math.max(1e5, tvl)) - 5) / 6 * (w - left - right);
  const y = (v) => h - bottom - (Math.log10(Math.max(1, v)) - 5) / 6 * (h - top - bottom);
  const points = D.ledger.filter((p) => p.status === 'token priced' && p.tvl >= 1e5 && p.value >= 1e5).slice(0, 130);
  const dots = points.map((p) => `<circle cx="${x(p.tvl).toFixed(1)}" cy="${y(p.value).toFixed(1)}" r="2" fill="#75958d" opacity=".55"/>`).join('');
  const line = Array.from({ length: 30 }, (_, i) => {
    const tvl = 10 ** (5 + i / 29 * 6);
    return `${x(tvl).toFixed(1)},${y(at1m * (tvl / 1e6) ** exp).toFixed(1)}`;
  }).join(' ');
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="128" role="img" aria-label="Fitted size curve against priced peers">
    <rect x="0" y="0" width="${w}" height="${h}" fill="#f6f7f1"/>
    ${[5, 7, 9, 11].map((g) => `<line x1="${left}" y1="${y(10 ** g)}" x2="${w - right}" y2="${y(10 ** g)}" stroke="#dde2d8"/>
      <text x="4" y="${y(10 ** g) + 3}" font-size="8" fill="#65736f">$${money(10 ** g)}</text>`).join('')}
    ${dots}<polyline points="${line}" fill="none" stroke="#087e70" stroke-width="2"/>
    <circle cx="${x(r.tvl).toFixed(1)}" cy="${y(r.if_launches).toFixed(1)}" r="4.5" fill="#be6b24"/>
    <text x="${Math.min(w - 130, x(r.tvl) + 7).toFixed(1)}" y="${Math.max(12, y(r.if_launches) - 5).toFixed(1)}" font-size="8" fill="#8a4c19">${esc(r.name.slice(0, 18))}</text>
    <text x="${left}" y="${h - 5}" font-size="8" fill="#65736f">TVL $100k → $10B, log scale</text>
  </svg>`;
}

function renderDetail() {
  const r = D.rows.find((item) => item.slug === state.slug);
  if (!r) return renderBoard();
  const e = netAt(r), verdict = verdictAt(r);
  const peers = peersFor(r);
  const peerRows = peers.length
    ? peers.map((p) => `<div class="kv"><span>${esc(p.name)}</span><b>${money(p.tvl)} → ${money(p.value)}</b></div>`).join('')
    : '<div class="note">No priced peer in this category; the size curve uses all priced peers.</div>';
  const steps = r.farm_steps.map((step, i) => `<div class="step"><span class="n">${String(i + 1).padStart(2, '0')}</span><span>${esc(step)}</span></div>`).join('');
  const sens = `<table class="sens"><thead><tr><th>Share drop</th><th>Net / hour</th></tr></thead><tbody>${r.sensitivity.map((s) =>
    `<tr class="${s.drop === state.drop ? 'sel' : ''}"><td>${s.drop}%</td><td class="mono">${money(s.net)}/h</td></tr>`).join('')}</tbody></table>`;
  return `<a class="back" href="#board">← back to the board</a>
    <div class="detail-head">
      <div><h2>${esc(r.name)}</h2><div class="meta">rank ${r.rank} of ${D.rows.length} · ${esc(r.category)} · ${esc(r.chains.join(' / '))}
        ${r.watchlist ? badge('watch', 'WATCHLIST') : badge('off', 'EARLY BELOW FLOOR')}</div></div>
      <div class="big"><b>${money(r.implied_value_usd)}</b><span>implied value · ${money(r.low)}–${money(r.high)}</span></div>
    </div>
    <div class="grid2">
      <div class="box"><h3>Farm plan · eight costed steps</h3>${steps}</div>
      <div>
        <div class="box"><h3>Value decomposition</h3>
          <div class="kv"><span>TVL from the snapshot</span><b>${exact(r.tvl)}</b></div>
          <div class="kv"><span>Fitted launch value at this TVL</span><b>${money(r.if_launches)}</b></div>
          <div class="kv"><span>Token odds (TVL, 7d, age, chains, category)</span><b>${(r.odds * 100).toFixed(0)}%</b></div>
          <div class="kv"><span>Implied value</span><b>${money(r.implied_value_usd)}</b></div>
          <div class="kv"><span>Bootstrap P5–P75</span><b>${money(r.low)} – ${money(r.high)}</b></div>
        </div>
        <div class="box" style="margin-top:8px"><h3>Farm economics at your scenario</h3>
          <div class="kv"><span>Verdict</span><b>${badge(verdict === 'FARM NOW' ? 'farm' : verdict === 'WATCH' ? 'watchnow' : 'skip', verdict)}</b></div>
          <div class="kv"><span>Deposit (capped by size)</span><b>${exact(e.deposit)}</b></div>
          <div class="kv"><span>Expected pro-rata share</span><b>${money(e.share)}</b></div>
          <div class="kv"><span>Chain fees over ${state.hold} weeks</span><b>${money(e.cash)}</b></div>
          <div class="kv"><span>T-bill hurdle (4%)</span><b>${money(e.hurdle)}</b></div>
          <div class="kv"><span>Net per hour of work</span><b>${money(e.net)}/h</b></div>
          ${sens}
        </div>
        <div class="box" style="margin-top:8px"><h3>Size curve against priced peers</h3>${curveChart(r)}
          <p class="note">Green: fitted launch value. Orange: this protocol. Grey: priced peers.</p></div>
        <div class="box" style="margin-top:10px"><h3>Nearest priced peers, same category</h3>${peerRows}</div>
      </div>
    </div>${footer()}`;
}

function renderModel() {
  const m = D.meta;
  const gate = m.value_gate.map((g) => `<tr>
    <td>${esc(g.term)}</td><td class="mono">${g.cv_before.toFixed(3)} → ${g.cv_after.toFixed(3)}</td>
    <td class="mono">${g.wf_before.toFixed(3)} → ${g.wf_after.toFixed(3)}</td>
    <td>${g.kept ? '<b class="up">kept</b>' : 'rejected'}</td></tr>`).join('');
  const tests = [
    [`Five-fold size curve · log10 miss on ${m.value_cv_rows} priced rows`, m.value_cv_mae, m.value_cv_base, 'flat mcap/TVL ratio'],
    [`Walk-forward size curve · miss on ${m.value_wf_rows} newest listings`, m.value_wf_mae, m.value_wf_base, 'flat mcap/TVL ratio'],
    [`Five-fold token odds · AUC on ${m.odds_cv_rows} protocols`, m.odds_auc, 0.5, 'coin flip', true],
    [`Walk-forward token odds · AUC on ${m.odds_wf_rows} newest listings`, m.odds_wf_auc, 0.5, 'coin flip', true],
    [`Five-fold token odds · Brier`, m.odds_brier, m.odds_base_brier, 'constant rate'],
  ].map(([label, ours, base, baseName, higher]) => `<tr><td>${label}</td><td class="mono">${Number(ours).toFixed(4)}</td>
    <td class="mono">${Number(base).toFixed(4)} (${baseName})</td>
    <td>${(higher ? Number(ours) > Number(base) : Number(ours) < Number(base)) ? '<b class="up">model wins</b>' : 'no gain'}</td></tr>`).join('');
  const equation = `launch value = 10 ^ ( ${m.value_beta[0].toFixed(5)} + ${m.value_beta[1].toFixed(5)} × log10(TVL) )
expected value = launch value × token odds
token odds   = logistic(log TVL, 7d change, listing age, chains, category rate, product rule)
farm verdict = (pro-rata share × odds after drop − chain fees − 4% T-bill hurdle) ÷ hours`;
  return `<div class="grid2"><div class="box">
      <h3>The model · fitted on this snapshot, no stored names</h3>
      <div class="formula">${esc(equation)}</div>
      <p class="note">A robust fit on the ${m.token_priced} priced protocols keeps ${m.value_kept_rows} after trimming large residuals. Growth and listing age failed the value-curve gate, so they enter expected value through the fitted odds instead of an untested multiplier.</p>
      <h3 style="margin-top:14px">Term gate · median log10 error, with and without each term</h3>
      <table><thead><tr><th>Candidate term</th><th>Five-fold</th><th>Walk-forward</th><th>Verdict</th></tr></thead><tbody>${gate}</tbody></table>
      <h3 style="margin-top:14px">Out-of-sample tests</h3>
      <table><thead><tr><th>Test</th><th>This model</th><th>Baseline</th><th>Result</th></tr></thead><tbody>${tests}</tbody></table>
      <p class="note">Odds coefficients in standard units: ${m.odds_coefficients.map((c, i) => `${['log TVL', '7d', 'age', 'chains', 'category', 'derived rule', 'version name', 'name length'][i]} ${c > 0 ? '+' : ''}${c}`).join(' · ')}.</p>
    </div><div>
      <div class="box"><h3>What the board accounts for</h3>
        <div class="kv"><span>Snapshot protocols</span><b>${m.protocol_count}</b></div>
        <div class="kv"><span>Record a token (set aside)</span><b>${m.token_recorded}</b></div>
        <div class="kv"><span>Record no token</span><b>${m.no_token_recorded}</b></div>
        <div class="kv"><span>Derived products excluded</span><b>${m.derived_products}</b></div>
        <div class="kv"><span>Ranked candidates</span><b>${m.ranked}</b></div>
        <div class="kv"><span>Watchlist covered</span><b>${m.watchlist_covered}/${m.watchlist_count}</b></div>
        <div class="kv"><span>Farm-now verdicts at baseline</span><b>${m.farm_now}</b></div>
      </div>
      <div class="box" style="margin-top:10px"><h3>Exclusion rules, on names and categories only</h3>
        <p class="note">Bridges, canonical bridges, liquid staking, liquid restaking, restaked BTC and CEX categories are set aside, along with version markers, whole words wrapped/staked/staking/bridged, exchange prefixes and ticker-like names ending in zero. These are products of a token that already trades. A protocol that records no token may still have one the snapshot does not record.</p>
      </div>
      <div class="box" style="margin-top:10px"><h3>Assumptions, shown not hidden</h3>
        <p class="note">Gas is assumed at $3.40 per Ethereum transaction, $0.25 on common rollups, $0.02 on Solana, $1.20 on Bitcoin and $0.60 elsewhere. A plan is 14 transactions over 12 weeks, 8.5 hours of work, a deposit of one thousandth of TVL capped at $10,000, a 7% share drop and a 4% annual T-bill hurdle. The sliders change the scenario; they change neither the snapshot nor the ranking.</p>
      </div>
    </div></div>${footer()}`;
}

function footer() {
  return `<div class="foot">
    <span>Source: the sealed DefiLlama snapshot read by main.ts · ${esc(D.meta.as_of)}</span>
    <span>board.json carries the same ${D.rows.length} ranks and farm plans</span>
    <span>Implied value is this entry's model claim, not make.fun's.</span>
  </div>`;
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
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
  document.querySelectorAll('tr[data-slug]').forEach((el) => el.addEventListener('click', () => {
    location.hash = `#detail/${encodeURIComponent(el.dataset.slug)}`;
  }));
  const search = document.getElementById('q');
  if (search) search.addEventListener('change', (e) => { state.q = e.target.value; render(); });
  const category = document.getElementById('category');
  if (category) category.addEventListener('change', (e) => { state.category = e.target.value; render(); });
  const chain = document.getElementById('chain');
  if (chain) chain.addEventListener('change', (e) => { state.chain = e.target.value; render(); });
  for (const id of ['deposit', 'drop', 'hold']) {
    const el = document.getElementById(id);
    if (el) el.addEventListener('input', (e) => { state[id] = Number(e.target.value); render(); });
  }
  const reset = document.getElementById('reset');
  if (reset) reset.addEventListener('click', () => {
    state.q = ''; state.tier = 'All'; state.category = 'All'; state.chain = 'All';
    state.sort = 'implied_value_usd'; state.dir = -1;
    state.deposit = 10000; state.drop = 7; state.hold = 12; render();
  });
  const csv = document.getElementById('csv');
  if (csv) csv.addEventListener('click', () => {
    const head = 'rank,slug,name,tvl,odds,implied_value,farm_now,net_per_hour';
    const lines = D.rows.map((r) => [r.rank, r.slug, `"${r.name.replace(/"/g, '""')}"`, r.tvl, r.odds,
      r.implied_value_usd, verdictAt(r), netAt(r).net.toFixed(2)].join(','));
    download('launch-ledger.csv', [head, ...lines].join('\n'), 'text/csv');
  });
  const json = document.getElementById('json');
  if (json) json.addEventListener('click', () => download('launch-ledger.json', JSON.stringify(D.rows), 'application/json'));
}

function render() {
  hashToState();
  const body = state.view === 'detail' ? renderDetail()
    : state.view === 'filtered' ? renderFiltered()
      : state.view === 'model' ? renderModel() : renderBoard();
  document.getElementById('app').innerHTML = `${masthead()}<main class="wrap">${strip()}${body}</main>`;
  bindEvents();
}

window.addEventListener('hashchange', render);
render();
