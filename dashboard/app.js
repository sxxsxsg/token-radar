(function () {
  'use strict';

  const byId = id => document.getElementById(id);
  const radar = window.RADAR;
  if (radar?.model_version !== 'radar-6') {
    byId('data-error').hidden = false;
    return;
  }

  const { rows, model, ledger, comparables } = radar;
  const { diagnostics, backtest, odds, ladder, farm_scenario: scenario } = model;
  const categories = [...new Set(rows.map(row => row.category))].sort((left, right) => left.localeCompare(right));
  const slugs = new Set(rows.map(row => row.slug));
  const tabs = [...document.querySelectorAll('[data-tab]')];
  const sorts = {
    implied_value_usd: 'Implied value', launch_odds: 'Launch odds', post_token_value_usd: 'Post-token value',
    tvl_usd: 'TVL', net_per_hour_usd: 'Net per hour',
  };
  const verdicts = ['farm', 'thin', 'skip'];
  const capitalOptions = [100, 500, 1000, 2000, 5000, 10000];
  const shareOptions = [0.01, 0.05, 0.07, 0.1, 0.2];
  const activeMinutes = 36;
  let capital = 1000, share = scenario.airdrop_share, uniform = false;
  let state;

  const dash = '—';
  const numberFormat = new Intl.NumberFormat('en-US');
  const count = value => Number.isFinite(value) ? numberFormat.format(value) : dash;
  const fixed = (value, digits = 3) => Number.isFinite(value) ? value.toFixed(digits).replace(/^-/, '−') : dash;
  const percent = (value, digits = 1) => Number.isFinite(value) ? `${fixed(100 * value, digits)}%` : dash;
  const points = value => Number.isFinite(value) ? `${fixed(value, 0)}%` : dash;
  const factor = value => Number.isFinite(value) ? `×${fixed(value, 2)}` : dash;
  const signed = (value, digits = 0) => `${value > 0 ? '+' : ''}${fixed(value, digits)}`;
  const money = (value, digits = 2) => Number.isFinite(value)
    ? `${value < 0 ? '−' : ''}$${Math.abs(value).toLocaleString('en-US', {minimumFractionDigits: digits, maximumFractionDigits: digits})}` : dash;
  const auditMoney = value => money(value, value && Math.abs(value) < 1 ? 6 : 2);
  const compact = value => {
    if (!Number.isFinite(value)) return dash;
    if (Math.abs(value) >= 1e9) return `$${fixed(value / 1e9, 2)}B`;
    if (Math.abs(value) >= 1e6) return `$${fixed(value / 1e6, 1)}M`;
    if (Math.abs(value) >= 1e3) return `$${fixed(value / 1e3, 1)}K`;
    return money(value, 0);
  };
  const html = value => String(value ?? dash)
    .replace(/https?:\/\/[^\s<>"']*/gi, '[URL omitted]')
    .replace(/[&<>"']/g, character => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[character]);
  const badge = (verdict, text = verdict) => `<span class="verdict ${verdict}" aria-label="${verdict}">${text}</span>`;
  const kept = entry => entry.kept ? 'kept' : 'not kept';
  const change = value => Number.isFinite(value)
    ? `<span class="${value < 0 ? 'down' : value > 0 ? 'up' : 'muted'}">${signed(value, 1)}%</span>` : dash;

  function cell(content, style = '') {
    return `<td${style ? ` class="${style}"` : ''}>${content}</td>`;
  }

  function table(headers, body, { label, id = '', style = '' } = {}) {
    const heading = headers.map(header => Array.isArray(header)
      ? `<th scope="col" class="num">${header[0]}</th>` : `<th scope="col">${header}</th>`).join('');
    return `<div class="table-frame" role="region" aria-label="${label}" tabindex="0">
      <table ${id ? `id="${id}"` : ''} class="report-table ${style}"><thead><tr>${heading}</tr></thead><tbody>${body}</tbody></table></div>`;
  }

  function record(label, ...cells) {
    return `<tr><th scope="row">${label}</th>${cells.join('')}</tr>`;
  }

  function dataList(entries) {
    return `<dl class="data-list">${entries.map(([label, value]) => `<dt>${label}</dt><dd class="num">${value}</dd>`).join('')}</dl>`;
  }

  function farmEconomics(row, deposit, airdropShare) {
    const pool = row.tvl_usd;
    const rewardPool = row.implied_value_usd * airdropShare;
    const reward = rewardPool * deposit / (pool + deposit);
    const drag = deposit * scenario.cash_rate_annual * scenario.hold_days / 365;
    const fee = 3 * (row.chains[0] === 'Ethereum' ? 4 : 1);
    const net = reward - fee - drag;
    const rate = net / (activeMinutes / 60);
    const verdict = rate >= scenario.min_net_per_hour_usd ? 'farm' : net > 0 ? 'thin' : 'skip';
    return {
      capital_usd: deposit, total_time_minutes: activeMinutes, total_cost_usd: fee, modeled_reward_usd: reward,
      cash_drag_usd: drag, net_value_usd: net, net_per_hour_usd: rate, net_verdict: verdict,
      fee_cover_deposit_usd: rewardPool > fee ? pool * fee / (rewardPool - fee) : null,
    };
  }

  const logFloor = Math.floor(Math.log10(Math.min(...rows.map(row => row.band_lo10))));
  const logCeiling = Math.ceil(Math.log10(Math.max(...rows.map(row => row.band_hi90))));
  const bandPosition = value => 100 * (Math.log10(value) - logFloor) / (logCeiling - logFloor);
  const boardValue = rows.reduce((total, row) => total + row.implied_value_usd, 0);

  function band(row) {
    const interval = (low, high) => `left:${fixed(bandPosition(low), 2)}%;width:${fixed(bandPosition(high) - bandPosition(low), 2)}%`;
    return `<div title="P10–P90: ${money(row.band_lo10, 0)} to ${money(row.band_hi90, 0)}">
      <span class="band-track" aria-hidden="true"><i style="${interval(row.band_lo10, row.band_hi90)}"></i>
      <i class="band-mid" style="${interval(row.band_lo25, row.band_hi75)}"></i><b style="left:${fixed(bandPosition(row.implied_value_usd), 2)}%"></b></span>
      <span class="band-values"><span class="muted">P25–P75</span> ${compact(row.band_lo25)} – ${compact(row.band_hi75)}</span>
    </div>`;
  }

  function renderKpis(entries) {
    const totals = { farm: 0, thin: 0, skip: 0 };
    entries.forEach(({farm}) => { totals[farm.net_verdict] += 1; });
    const {timeSplit, walkForward, loo} = backtest;
    const items = [
      ['Targets on board', `${count(radar.watchlist_size)}/${count(radar.watchlist_size)}`],
      ['Board rows', count(radar.board_size)],
      ['Farm / Thin / Skip', verdicts.map(verdict => `<span class="${verdict}">${count(totals[verdict])}</span>`).join(' / ')],
      ['Time split / Walk-forward', `${factor(timeSplit.medianAbsFactor)} / ${factor(walkForward.summary.medianAbsFactor)}`],
      ['Leave-one-out', factor(loo.medianAbsFactor)],
      ['Offline size budgets', '<span class="budget">Dashboard source ≤ 64 KiB<br>Dossier target ≤ 1 MB</span>'],
    ];
    byId('kpis').innerHTML = items.map(([label, value]) => `<div class="kpi"><span>${label}</span><strong>${value}</strong></div>`).join('');
    byId('kpis').hidden = false;
  }

  function select(id, label, options) {
    return `<label>${label}<select id="${id}">${options.map(([value, text]) => `<option value="${html(value)}">${html(text)}</option>`).join('')}</select></label>`;
  }

  function boardControls() {
    byId('board-controls').innerHTML = `<div class="control-group"><div class="control-fields">
      ${select('capital', 'Capital', capitalOptions.map(value => [value, money(value, 0)]))}
      ${select('share', 'Airdrop share', shareOptions.map(value => [value, percent(value, 0)]))}
      <button type="button" id="scenario-toggle" class="action"></button></div>
      <p class="control-note"><span id="scenario-mode" class="scenario-mode"></span> Uniform runs use one capital amount; published rows use TVL-tiered capital from <code>data.js</code>. Recalculation follows <code>model.ts farmEconomics</code>, with the fee priced on the first listed chain (Ethereum $4/step, otherwise $1/step).</p></div>
      <div class="control-group filter-group"><div class="control-fields">
      ${select('sort', 'Sort by (high to low)', Object.entries(sorts))}
      ${select('category', 'Category', [['', 'All categories'], ...categories.map(value => [value, value])])}
      ${select('verdict', 'Verdict', [['', 'All verdicts'], ...verdicts.map(value => [value, value])])}
      ${select('data', '7d growth data', [['', 'Any'], ['present', 'Available'], ['missing', 'Missing']])}</div>
      <p class="control-note">Select a protocol to audit its score and farm assumptions. Rank always reflects published implied value.</p></div>`;
    byId('capital').value = capital;
    byId('share').value = share;
  }

  function boardRow(row, farm) {
    const expanded = row.slug === state.row;
    const slug = html(row.slug);
    return `<tr data-row="${slug}" data-verdict="${farm.net_verdict}"${expanded ? ' class="is-open"' : ''}>
      ${cell(count(row.rank), 'rank num')}<th scope="row"><button type="button" class="protocol" aria-expanded="${expanded}"${expanded ? ' aria-controls="row-detail"' : ''}><span class="chevron" aria-hidden="true">›</span><span>${html(row.name)}</span></button><span class="category">${html(row.category)}</span></th>
      ${cell(compact(row.tvl_usd), 'num')}${cell(change(row.change_7d), 'num')}${cell(compact(row.post_token_value_usd), 'num')}
      ${cell(percent(row.launch_odds), 'num')}${cell(compact(row.implied_value_usd), 'implied num')}${cell(band(row))}
      ${cell(`${money(farm.net_value_usd)}<small>${money(farm.net_per_hour_usd)}/h</small>`, 'money-stack num')}${cell(badge(farm.net_verdict))}</tr>
      ${expanded ? `<tr><td colspan="10" class="detail-cell">${rowDetail(row, farm)}</td></tr>` : ''}`;
  }

  function renderBoard(entries) {
    for (const key of ['sort', 'category', 'verdict', 'data']) byId(key).value = state[key];
    byId('scenario-toggle').textContent = uniform ? 'Reset to published' : 'Apply uniform capital';
    byId('scenario-mode').textContent = uniform
      ? `Uniform: ${money(capital, 0)} at ${percent(share, 0)}.` : 'Showing published tiers.';
    const shown = entries.filter(({row, farm}) =>
      (!state.category || row.category === state.category) && (!state.verdict || farm.net_verdict === state.verdict)
      && (!state.data || (state.data === 'present' ? row.change_7d != null : row.change_7d == null)));
    const metric = ({row, farm}) => state.sort === 'net_per_hour_usd' ? farm.net_per_hour_usd : row[state.sort];
    shown.sort((left, right) => metric(right) - metric(left) || left.row.rank - right.row.rank);
    byId('board-summary').textContent = `${count(shown.length)} of ${count(radar.board_size)} rows · ${compact(boardValue)} total implied on board`;
    byId('board-body').innerHTML = shown.length ? shown.map(({row, farm}) => boardRow(row, farm)).join('')
      : '<tr><td colspan="10" class="empty">No protocols match these filters.</td></tr>';
  }

  function matchLine(label, recalculated, published, format) {
    const matches = recalculated === published || (Number.isFinite(recalculated) && Number.isFinite(published)
      && Math.abs(recalculated - published) <= 0.001 * Math.abs(published));
    return record(label, cell(format(recalculated), 'num'), cell(format(published), 'num'),
      cell(`<span aria-label="${matches ? 'Match' : 'Mismatch'}">${matches ? '✓' : '✗'}</span>`, matches ? 'pass' : 'fail'));
  }

  function audit(row, logit) {
    const published = row.farm_economics;
    const recalculated = farmEconomics(row, published.capital_usd, scenario.airdrop_share);
    const post = row.base_value_usd * row.factors.sibling * row.factors.family;
    const implied = Math.max(1, Math.round(post * row.launch_odds));
    const detail = [
      matchLine('Post-token value', post, row.post_token_value_usd, auditMoney),
      matchLine('Implied value', implied, row.implied_value_usd, auditMoney),
      matchLine('Launch odds', 1 / (1 + Math.exp(-logit)), row.launch_odds, value => percent(value, 4)),
    ];
    const fields = [
      ['Fees', 'total_cost_usd'], ['Reward', 'modeled_reward_usd'], ['Cash drag', 'cash_drag_usd'],
      ['Net', 'net_value_usd'], ['Net per hour', 'net_per_hour_usd'], ['Fee-cover deposit', 'fee_cover_deposit_usd'],
      ['Verdict', 'net_verdict', value => badge(value)],
    ];
    fields.forEach(([label, key, format = auditMoney]) => detail.push(matchLine(label, recalculated[key], published[key], format)));
    return `<section class="card">
      <h4>MATCH · published vs recalculated</h4>
      <p class="prose">Post = base value × sibling × family. Implied = max($1, round(post × launch odds)). Odds = 1 / (1 + exp(−logit)). Numeric tolerance: 0.1% relative.</p>
      <p class="prose">Farm check uses the published capital of ${money(published.capital_usd, 0)} and ${percent(scenario.airdrop_share, 0)} share. ${count(activeMinutes)} active minutes.</p>
      ${table(['Check', ['Recalculated'], ['Published'], 'Match'], detail.join(''), {label: 'MATCH checks', style: 'match-table'})}
    </section>`;
  }

  function rowDetail(row, farm) {
    let logit = odds.coefficients.intercept;
    const inputs = odds.features.map(feature => {
      const raw = row.odds_features[feature];
      const standardized = (raw - odds.means[feature]) / odds.sds[feature];
      const term = odds.coefficients[feature] * standardized;
      logit += term;
      return record(`<code>${html(feature)}</code>`, cell(fixed(raw, 5), 'num'), cell(fixed(standardized, 5), 'num'), cell(signed(term, 5), 'num'));
    }).join('');
    const familyGroup = model.families[row.category]?.group;
    const valueFactors = [
      ['Curve (post-token before multipliers)', auditMoney(row.factors.curve)],
      ['Base value', auditMoney(row.base_value_usd)], ['Base multiple (reference)', `×${fixed(row.base_multiple, 4)}`],
      ['Family factor (not used)', factor(row.factors.family)], ['Category factor (not used)', factor(row.category_factor)],
      ['Sibling factor', factor(row.factors.sibling)], ['Chains multiplier (not used)', factor(row.chains_multiplier)],
      ['Growth multiplier (not used)', factor(row.growth_multiplier)], ['Maturity multiplier (not used)', factor(row.maturity_multiplier)],
      ['Post-token value', auditMoney(row.post_token_value_usd)], ['Launch odds', percent(row.launch_odds, 4)],
      ['Implied value', auditMoney(row.implied_value_usd)],
    ];
    const peers = comparables.filter(peer => peer.category === row.category).slice(0, 5);
    const peerRows = peers.map(peer => record(html(peer.name), cell(compact(peer.tvl_usd), 'num'),
      cell(compact(peer.mcap_usd), 'num'), cell(factor(peer.mcap_usd / peer.tvl_usd), 'num'))).join('');
    const sensitivityShares = [0.05, scenario.airdrop_share, 0.1];
    const sensitivity = [1000, 5000, 10000].map(deposit => record(money(deposit, 0), ...sensitivityShares.map(airdropShare => {
      const result = farmEconomics(row, deposit, airdropShare);
      return cell(`${money(result.net_value_usd)} ${badge(result.net_verdict, result.net_verdict[0].toUpperCase())}`, 'num');
    }))).join('');
    const caveat = row.slug === 'bittensor-dtao'
      ? '<p class="note caution">Round-1 caveat: Bittensor dTAO had the widest rank spread across other lists, from 1st to 7th. Launch odds are the most sensitive assumption in this row’s implied value.</p>' : '';
    return `<article id="row-detail" class="detail" aria-labelledby="row-detail-title">
      <header class="detail-header"><h3 id="row-detail-title">${html(row.name)} <small>· rank ${count(row.rank)}</small></h3>
      <p class="muted">${html(row.category)} · ${html(row.chains.length ? row.chains.join(', ') : null)}</p></header>
      ${caveat}
      <p class="note">${uniform ? 'Uniform scenario' : 'Published tier'}: ${money(farm.capital_usd, 0)} at ${percent(uniform ? share : scenario.airdrop_share, 0)} share · ${money(farm.total_cost_usd)} fees · ${money(farm.net_value_usd)} net · ${money(farm.net_per_hour_usd)}/h ${badge(farm.net_verdict)}.</p>
      <div class="detail-grid">
        <section class="card"><h4>Value factors</h4>${dataList(valueFactors)}
        ${familyGroup ? `<p class="prose">Family group: ${html(familyGroup)}. It is descriptive only.</p>` : ''}
        <p class="prose">${html(model.sibling_note)}</p></section>
        <section class="card"><h4>Launch odds inputs</h4>
        ${table(['Feature', ['Raw'], ['Standardized'], ['Logit term']], inputs, {label: 'Odds inputs'})}
        <p class="prose">Logit starts at ${fixed(odds.coefficients.intercept, 5)} and adds coefficient × (raw − mean) / SD for every feature.</p>
        ${dataList([['Recalculated logit', fixed(logit, 6)], ['Recalculated odds', percent(1 / (1 + Math.exp(-logit)), 4)],
          ['Published odds', percent(row.launch_odds, 4)], ['Category token share (not used)', percent(odds.category_token_share[row.category])]])}</section>
        ${audit(row, logit)}
        <section class="card"><h4>Value ladder decisions</h4>${table(['Factor', 'Decision', 'Reason'], ladder.value.map(entry =>
          record(`<code>${html(entry.term)}</code>`, cell(kept(entry), entry.kept ? 'pass' : 'muted'), cell(html(entry.reason), 'reason'))).join(''), {label: 'Protocol value ladder'})}</section>
        <section class="card"><h4>Peers · fitted comparables</h4>${peers.length
          ? table(['Name', ['TVL'], ['Market cap'], ['Mcap / TVL']], peerRows, {label: 'Same-category peers'})
          : '<p class="prose">No fitted comparables in this category.</p>'}</section>
        <section class="card"><h4>Sensitivity · net by deposit and share</h4>
        ${table(['Capital', ...sensitivityShares.map(value => [percent(value, 0)])], sensitivity, {label: 'Farm sensitivity'})}
        <p class="prose">F = farm, T = thin, S = skip. These scenarios use the dashboard fee rule.</p></section>
      </div>
    </article>`;
  }

  function heading(title, description) {
    return `<header class="report-header"><h2 id="report-title">${title}</h2><p>${description}</p></header>`;
  }

  function valueCurve() {
    const priced = comparables.filter(peer => peer.tvl_usd > 0 && peer.mcap_usd > 0)
      .sort((left, right) => left.tvl_usd - right.tvl_usd);
    if (!priced.length) return '';
    const size = Math.min(36, priced.length);
    const sample = Array.from({length: size}, (_, index) => priced[Math.round(index * (priced.length - 1) / Math.max(size - 1, 1))]);
    const xMin = Math.floor(Math.log10(priced[0].tvl_usd));
    const xMax = Math.max(xMin + 1, Math.ceil(Math.log10(priced.at(-1).tvl_usd)));
    const fitted = logTvl => model.a + model.b * logTvl;
    const yMin = Math.floor(Math.min(fitted(xMin), ...priced.map(peer => Math.log10(peer.mcap_usd))));
    const yMax = Math.max(yMin + 1, Math.ceil(Math.max(fitted(xMax), ...priced.map(peer => Math.log10(peer.mcap_usd)))));
    const xAt = value => fixed(67 + 391 * (value - xMin) / (xMax - xMin), 2);
    const yAt = value => fixed(130 - 108 * (value - yMin) / (yMax - yMin), 2);
    const dots = sample.map(peer => `<circle cx="${xAt(Math.log10(peer.tvl_usd))}" cy="${yAt(Math.log10(peer.mcap_usd))}" r="2.3" fill="#a9dfce" opacity=".75"/>`).join('');
    return `<svg class="mini-chart" viewBox="0 0 480 158" role="img" aria-label="Market cap versus TVL, both on log scales; dots are sampled comparables and the line is the fitted value curve">
      <path d="M67 22 V130 H458 M67 76 H458" stroke="#4c645a" fill="none"/>
      <path d="M${xAt(xMin)} ${yAt(fitted(xMin))} L${xAt(xMax)} ${yAt(fitted(xMax))}" stroke="#f0cb87" stroke-width="1.7"/>
      ${dots}
      <g fill="#a8bdb2" font-size="11"><text x="67" y="14">Market cap · log scale</text>
      <text x="61" y="26" text-anchor="end">${compact(10 ** yMax)}</text><text x="61" y="133" text-anchor="end">${compact(10 ** yMin)}</text>
      <text x="67" y="149">${compact(10 ** xMin)}</text><text x="263" y="149" text-anchor="middle">TVL · log scale</text>
      <text x="458" y="149" text-anchor="end">${compact(10 ** xMax)}</text></g></svg>
      <p class="prose">${count(size)} sampled comparables · amber line is the fitted size curve.</p>`;
  }

  function fitReport() {
    const diag = diagnostics;
    return `<section class="card"><h3>Value curve fit</h3>
      <p class="prose">log₁₀(post-token size estimate) = a + b × log₁₀(TVL). This is the size curve before any sibling discount.</p>
      ${dataList([
        ['Intercept (a)', fixed(diag.a, 4)], ['Slope (b)', fixed(diag.b, 4)], ['Fitted comparables (n)', count(diag.n)],
        ['R²', fixed(diag.r2)], ['Median market cap / TVL', `×${fixed(diag.medianRatio, 4)}`],
        ['Time split · train / test', `${count(diag.nTrain)} / ${count(diag.nTest)}`],
        ['Out-of-sample log RMSE', fixed(diag.oosRmse)], ['Out-of-sample mean log error', fixed(diag.oosMeanErr)],
        ['Unpriced excluded', count(diag.excluded_unpriced)], ['Nonpositive excluded', count(diag.excluded_nonpositive)],
      ])}
      <p class="prose">${html(diag.exclusion_rule)}</p>${valueCurve()}</section>`;
  }

  function oddsBars() {
    const scores = [odds.brier, odds.base_brier, odds.walk_forward_brier, odds.walk_forward_base_brier];
    const scale = 208 / Math.max(...scores);
    const bar = (value, y, fill) => `<rect x="106" y="${y}" width="${fixed(value * scale, 2)}" height="5" rx="2" fill="${fill}"/>`;
    return `<svg class="mini-chart odds-chart" viewBox="0 0 408 61" role="img" aria-label="Brier score bars, lower is better, model compared with flat base rate">
      <g fill="#a8bdb2" font-size="11"><text x="7" y="17">Leave-one-out</text><text x="7" y="43">Walk-forward</text>
      <text x="331" y="15" fill="#a9dfce">Model</text><text x="331" y="32">Base rate</text></g>
      ${bar(scores[0], 8, '#a9dfce')}${bar(scores[1], 16, '#80958c')}${bar(scores[2], 34, '#a9dfce')}${bar(scores[3], 42, '#80958c')}
    </svg>`;
  }

  function oddsReport() {
    const walk = odds.walk_forward;
    const coefficients = ['intercept', ...odds.features].map(feature => record(`<code>${html(feature)}</code>`,
      cell(fixed(odds.coefficients[feature], 4), 'num'), cell(fixed(odds.means[feature], 4), 'num'), cell(fixed(odds.sds[feature], 4), 'num'))).join('');
    const folds = walk.folds.map(fold => record(html(fold.cutoff), cell(count(fold.nTrain), 'num'),
      cell(count(fold.nTest), 'num'), cell(fixed(fold.brier, 4), 'num'), cell(fixed(fold.base_brier, 4), 'num'))).join('');
    return `<section class="card"><h3>Launch odds model</h3>
      <p class="prose">Features: ${odds.features.map(feature => `<code>${html(feature)}</code>`).join(', ')}. Coefficients apply to standardized inputs.</p>
      ${table(['Term', ['Coefficient'], ['Mean'], ['SD']], coefficients, {label: 'Odds model parameters'})}
      ${dataList([
        ['Base rate', percent(odds.base_rate)], ['Observations / positives', `${count(odds.n)} / ${count(odds.positives)}`],
        ['LOO Brier / flat base rate', `${fixed(odds.brier, 4)} / ${fixed(odds.base_brier, 4)}`],
        [`WF Brier / flat base rate (n = ${count(walk.summary.nTest)})`, `${fixed(odds.walk_forward_brier, 4)} / ${fixed(odds.walk_forward_base_brier, 4)}`],
      ])}
      ${oddsBars()}
      ${table(['WF cutoff', ['Train'], ['Test'], ['Brier'], ['Base Brier']], folds, {label: 'Odds walk-forward folds'})}
      <p class="prose">${count(walk.undated_excluded)} undated excluded; warm-up: ${count(walk.warmup)}. ${html(odds.feature_rules)}</p></section>`;
  }

  function valueBacktests() {
    const {loo, timeSplit, walkForward: walk, bandCoverage, residual_quantiles_log10: residuals, loo_residual_factor_check: correlations} = backtest;
    const newest = walk.folds.at(-1);
    const newestWorst = walk.folds.length > 1 && walk.folds.slice(0, -1).every(fold => newest.medianAbsFactor > fold.medianAbsFactor);
    const score = (label, test) => record(label, cell(count(test.nTrain), 'num'), cell(count(test.nTest), 'num'),
      cell(factor(test.medianAbsFactor), 'num'), cell(factor(test.flat), 'num'), cell(fixed(test.rmse), 'num'), cell(fixed(test.meanError), 'num'));
    const summary = [score('Leave-one-out (LOO)', loo), score(`Time split · ${html(timeSplit.cutoff)}`, timeSplit),
      score('Walk-forward (WF) pooled', walk.summary),
      ...walk.folds.map(fold => score(`WF · ${html(fold.cutoff)} → ${fold.end ? html(fold.end) : 'latest'}`, fold))].join('');
    const coverage = [['LOO', bandCoverage.loo], ['WF', bandCoverage.walkForward]].map(([label, test]) =>
      record(label, cell(count(test.n), 'num'), cell(percent(test.p25_p75), 'num'), cell(percent(test.p10_p90), 'num'))).join('');
    return `<section class="card report-block"><h3>Value backtests</h3>
      <p class="prose">Lower median absolute error factors and log RMSE are better. The flat baseline has no TVL curve.</p>
      ${table(['Test', ['Train'], ['Test'], ['Median factor'], ['Flat factor'], ['Log RMSE'], ['Mean log error']], summary, {label: 'Value backtests'})}
      <p class="note caution">${html(newest.cutoff.slice(0, 4))} fold: ${factor(newest.medianAbsFactor)} vs flat ${factor(newest.flat)}. The model ${newest.medianAbsFactor < newest.flat ? 'still beats' : newest.medianAbsFactor > newest.flat ? 'does not beat' : 'ties'} the flat baseline${newestWorst ? ', but this is the worst model error factor of the walk-forward folds' : ''} (n = ${count(newest.nTest)}).</p>
      <p class="prose">Walk-forward warm-up: ${count(walk.warmup)} · undated excluded: ${count(walk.undated_excluded)} · future excluded: ${count(walk.future_excluded)}.</p>
      <div class="report-grid">
        <section class="card"><h4>Observed band coverage</h4>
        ${table(['Test', ['n'], ['P25–P75'], ['P10–P90']], coverage, {label: 'Band coverage'})}</section>
        <section class="card"><h4>Residual diagnostics</h4>
        ${dataList(Object.entries(residuals).map(([key, value]) => [`${html(key.toUpperCase())} residual (log₁₀)`, fixed(value)]))}
        <p class="prose">LOO residual-factor check: growth ${fixed(correlations.growth)}; log age ${fixed(correlations.log_age)}.</p></section>
      </div></section>`;
  }

  function ladderTable(entries, isValue) {
    const format = isValue ? factor : value => fixed(value, 4);
    const scores = (current, previous, rmse, oldRmse) => `${format(current)}<span class="prior">prev. ${format(previous)}</span>${isValue
      ? `<span class="prior">RMSE ${fixed(rmse)} · prev. ${fixed(oldRmse)}</span>` : ''}`;
    const body = entries.map(entry => record(`<code>${html(entry.term)}</code>`, cell(kept(entry), entry.kept ? 'pass' : 'muted'),
      cell(scores(entry.loo, entry.previous_loo, entry.loo_rmse, entry.previous_loo_rmse), 'num'),
      cell(scores(entry.walk_forward, entry.previous_walk_forward, entry.walk_forward_rmse, entry.previous_walk_forward_rmse), 'num'),
      cell(entry.folds.map(format).join(' / '), 'num'), cell(points(entry.bootstrap_sign_hold_pct), 'num'),
      cell(signed(entry.sign), 'num'), cell(html(entry.reason), 'reason'))).join('');
    return table(['Term', 'Decision', ['LOO'], ['Walk-forward'], ['WF folds'], ['Sign hold'], ['Sign'], 'Reason'], body,
      {label: isValue ? 'Value ablation ladder' : 'Odds ablation ladder', style: 'ladder-table'});
  }

  function selectionReport() {
    return `<section class="card report-block"><h3>Double-blind selection ladder</h3>
      <p class="prose"><strong>${count(ladder.bootstrap_resamples)}</strong> bootstrap resamples · sign-hold threshold <strong>${points(ladder.sign_hold_threshold_pct)}</strong>. Previous scores are the accepted reference at each step. Low values are better.</p>
      <h4>Value · median factor and log RMSE</h4>${ladderTable(ladder.value, true)}
      <h4>Odds · Brier score</h4>${ladderTable(ladder.odds, false)}
      <h4>Placebo control</h4>
      <p class="note"><code>placebo_ok</code> = ${html(ladder.placebo_ok)} · diagnostic WF both-improved rate: ${fixed(ladder.placebo_wf_both_improved_rate, 2)} (${percent(ladder.placebo_wf_both_improved_rate, 0)}). ${html(ladder.status)}</p>
      <p class="prose">${html(ladder.placebo_method)}</p></section>`;
  }

  function familyAndFarm() {
    const groupHolds = Object.entries(ladder.family_sign_hold_by_group_pct).sort(([left], [right]) => left.localeCompare(right))
      .map(([group, hold]) => record(html(group), cell(points(hold), 'num'))).join('');
    const family = ladder.value.find(entry => entry.term === 'family');
    const curve = ladder.value.find(entry => entry.term === 'size_curve');
    const newestYear = backtest.walkForward.folds.at(-1).cutoff.slice(0, 4);
    const familyScore = family.folds.at(-1);
    const curveScore = curve.folds.at(-1);
    return `<div class="report-grid">
      <section class="card"><h3>Family ablation</h3>
      <p class="prose"><code>family_kept</code> = ${html(model.family_kept)}. ${html(model.family_reason)}</p>
      <p class="note caution">${html(newestYear)} fold: adding family ${familyScore > curveScore ? 'worsened' : familyScore < curveScore ? 'improved' : 'left unchanged'} the median error factor, from ${factor(curveScore)} for size only to ${factor(familyScore)} with family.</p>
      ${table(['Family group', ['Bootstrap sign hold']], groupHolds, {label: 'Family sign hold'})}</section>
      <section class="card"><h3>Farm assumptions</h3><p class="prose">${html(scenario.fee_basis)}</p>
      <p class="prose">The scenario allocates ${percent(scenario.airdrop_share, 0)} of implied value to the reward pool and scales the reward by capital ÷ (TVL + capital). It is an illustration, not a quoted or guaranteed return.</p>
      ${dataList([['Farm threshold', `${money(scenario.min_net_per_hour_usd, 0)}/h`], ['Cash drag · annual', percent(scenario.cash_rate_annual, 0)],
        ['Holding period', `${count(scenario.hold_days)} days`]])}
      <p class="prose">At or above the hourly threshold: farm. Below it with positive net: thin. Otherwise: skip. Fee-cover deposit ignores time and cash drag.</p></section>
    </div>`;
  }

  function methodReport() {
    return `${heading('Method & validation', 'How the size curve and launch odds are fitted, compared with baselines, and tested out of sample.')}
      <div class="report-grid report-block">${fitReport()}${oddsReport()}</div>
      ${valueBacktests()}${selectionReport()}${familyAndFarm()}`;
  }

  function liveReport() {
    const body = radar.live.map(row => record(html(row.name), cell(`<code>${html(row.slug)}</code>`, 'slug'), cell(html(row.category)),
      cell(compact(row.tvl_usd), 'num'), cell(compact(row.mcap_usd), 'num'), cell(change(row.change_7d), 'num'))).join('');
    return `${heading('Live token reference', `${count(radar.live_size)} display rows. The ledger counts ${count(ledger.live_token)} tokenized protocols in total.`)}
      ${table(['Name', 'Slug', 'Category', ['TVL'], ['Market cap'], ['7d change']], body, {id: 'live-table', label: 'Live token reference', style: 'live-table'})}`;
  }

  function ledgerReport() {
    const buckets = [['watchlist', 'Targets'], ['early', 'Early'], ['live_token', 'Live token'], ['other', 'Other']];
    const total = buckets.reduce((sum, [key]) => sum + ledger[key], 0);
    const balanced = total === ledger.total;
    const bucketRows = buckets.map(([key, label]) => record(`<span class="ledger-${key}">${label}</span>`, cell(count(ledger[key]), 'num'))).join('');
    const strip = buckets.map(([key]) => `<span class="ledger-${key}" style="flex-grow:${ledger[key]}"></span>`).join('');
    return `${heading('Universe ledger', `${count(ledger.total)} protocols reconciled across four snapshot buckets.`)}
      <div class="report-grid">
        <section class="card"><h3>Snapshot reconciliation</h3>
        <div class="ledger-strip" aria-hidden="true">${strip}</div>
        ${table(['Bucket', ['Rows']], bucketRows + record('Ledger total', cell(count(ledger.total), 'num')), {label: 'Ledger buckets'})}
        <p class="note ${balanced ? 'pass' : 'fail'}">${buckets.map(([key]) => count(ledger[key])).join(' + ')} ${balanced ? '=' : '≠'} ${count(ledger.total)} · ${balanced ? 'Balanced' : 'Check total'}</p></section>
        <section class="card"><h3>What goes on the board</h3>
        <p class="prose">All ${count(radar.watchlist_size)} targets are on the board, joined by ${count(radar.early_size)} early protocols, for ${count(radar.board_size)} board rows. Published rank sorts by implied value and does not identify watchlist membership.</p>
        <p class="prose">Other remains a single ledger bucket (${count(ledger.other)} rows). The Live page shows ${count(radar.live_size)} display rows; the full live-token ledger bucket is ${count(ledger.live_token)}.</p></section>
      </div>`;
  }

  const reports = {method: methodReport, live: liveReport, ledger: ledgerReport};

  function readHash() {
    const hash = new URLSearchParams(location.hash.slice(1));
    const tab = hash.get('tab');
    const row = hash.get('row');
    const sort = hash.get('sort');
    const category = hash.get('cat');
    const verdict = hash.get('verdict');
    const data = hash.get('data');
    return {
      tab: Object.hasOwn(reports, tab) ? tab : 'board', row: slugs.has(row) ? row : '',
      sort: Object.hasOwn(sorts, sort) ? sort : 'implied_value_usd', category: categories.includes(category) ? category : '',
      verdict: verdicts.includes(verdict) ? verdict : '', data: ['present', 'missing'].includes(data) ? data : '',
    };
  }

  function makeHash(next) {
    const hash = new URLSearchParams({tab: next.tab});
    if (next.row) hash.set('row', next.row);
    if (next.sort !== 'implied_value_usd') hash.set('sort', next.sort);
    if (next.category) hash.set('cat', next.category);
    if (next.verdict) hash.set('verdict', next.verdict);
    if (next.data) hash.set('data', next.data);
    return `#${hash}`;
  }

  function refresh() {
    const entries = rows.map(row => ({row, farm: uniform ? farmEconomics(row, capital, share) : row.farm_economics}));
    renderKpis(entries);
    const board = state.tab === 'board';
    byId('board-panel').hidden = !board;
    byId('report').hidden = board;
    if (board) renderBoard(entries);
    else byId('report').innerHTML = reports[state.tab]();
  }

  function syncHash(reveal = true) {
    const previous = state;
    state = readHash();
    for (const tab of tabs) {
      if (tab.dataset.tab === state.tab) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
      tab.href = makeHash({...state, tab: tab.dataset.tab});
    }
    refresh();
    if (previous && previous.tab !== state.tab) window.scrollTo(0, 0);
    if (reveal && state.tab === 'board' && state.row && (previous?.row !== state.row || previous?.tab !== state.tab)) {
      document.querySelector('#board-body tr.is-open')?.scrollIntoView({block: 'nearest', inline: 'nearest'});
    }
  }

  function setHash(changes) {
    const hash = makeHash({...state, ...changes});
    if (hash === location.hash) return;
    history.pushState(null, '', hash);
    syncHash(false);
  }

  byId('snapshot').innerHTML = `<strong>${html(radar.model_version)} · ${html(radar.as_of)}</strong>
    <span>DefiLlama snapshot · ${compact(radar.floor_usd)} TVL floor</span>`;
  boardControls();
  byId('board-controls').addEventListener('submit', event => event.preventDefault());
  byId('board-controls').addEventListener('change', event => {
    const {id, value} = event.target;
    if (id === 'capital' || id === 'share') {
      capital = Number(byId('capital').value);
      share = Number(byId('share').value);
      uniform = true;
      refresh();
    } else setHash({[id]: value});
  });
  byId('scenario-toggle').addEventListener('click', () => {
    uniform = !uniform;
    if (!uniform) {
      capital = 1000;
      share = scenario.airdrop_share;
      byId('capital').value = capital;
      byId('share').value = share;
    }
    refresh();
  });
  byId('board-body').addEventListener('click', event => {
    const selected = event.target.closest('tr[data-row]');
    if (!selected) return;
    const slug = selected.dataset.row;
    const restoreFocus = selected.querySelector('.protocol') === document.activeElement;
    setHash({row: slug === state.row ? '' : slug});
    if (restoreFocus) byId('board-body').querySelector(`tr[data-row="${CSS.escape(slug)}"] .protocol`)?.focus({preventScroll: true});
  });
  document.querySelector('.skip-link').addEventListener('click', event => {
    event.preventDefault();
    byId('content').focus();
  });
  window.addEventListener('hashchange', () => syncHash());
  syncHash();
}());
