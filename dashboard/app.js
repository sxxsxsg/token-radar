(() => {
  'use strict';

  const data = window.RADAR;
  if (!data) return;
  const { audit, diagnostics, model, farm_defaults: defaults } = data;
  const root = document.getElementById('view');
  const verdicts = { farm: 'Farm', thin: 'Marginal', skip: 'Skip' };
  const usdFormatter = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  const decimalFormatter = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
  const floor = compact(data.floor_usd);
  const cFormula = `C = TVL × ${model.multiple_at_reference_tvl.toFixed(6)} × (TVL / ${compact(model.reference_tvl_usd)})^(${model.slope.toFixed(6)})`;
  const sFormula = 'S = C × (0.8 + 0.4 × s)';
  const bandNote = '区间是 C 的经验残差带，不是保证覆盖率的置信区间。';
  const baseline = diagnostics.price_backtest.ablations[0];
  const scale = diagnostics.price_backtest.ablations[1];
  const backtestLine = `留一：×${baseline.median_factor[0].toFixed(2)} → ×${scale.median_factor[0].toFixed(2)}`;

  function auditPanel() {
    const buckets = [
      ['候选', audit.candidates, 'candidate'],
      ['无记录、筛除', Math.max(0, audit.excluded_without_record), 'excluded'],
      ['有记录、正市值', audit.token_records_positive_cap, 'live'],
      ['有记录、无正市值', audit.token_records_nonpositive_or_missing_cap, 'missing'],
    ];
    return node('section', { class: 'audit', 'aria-label': '快照分桶审计' }, [
      text('h2', `${audit.snapshot_rows} 行快照审计`),
      node('div', { class: 'audit-bar', 'aria-hidden': 'true' }, buckets.map(([, count, tone]) =>
        node('span', { class: tone, style: `flex-grow:${count}` }))),
      node('ul', { class: 'audit-legend' }, buckets.map(([label, count, tone]) =>
        node('li', { class: tone }, [text('strong', count), text('span', label)]))),
      text('p', `有记录 ${audit.token_records} = 正市值 ${audit.token_records_positive_cap} + 无正市值 ${audit.token_records_nonpositive_or_missing_cap}（缺失 ${audit.token_records_null_cap}、零 ${audit.token_records_zero_cap}、负 ${audit.token_records_negative_cap}）`),
    ]);
  }

  function formulaPanel() {
    return node('div', { class: 'formula-panel' }, [
      node('div', {}, [text('strong', cFormula, 'formula'), text('span', 'C：有代币条件下的估值，只用 TVL。')]),
      node('div', {}, [text('strong', sFormula, 'formula'), text('span', 'S：正式排序值，最多调整 ±20%；缺 s 时 S = C。')]),
    ]);
  }

  function methodView() {
    const { price_backtest: price, record_backtest: record } = diagnostics;
    const coeff = model.record_coefficients;
    const splits = ['留一', '2025-01-01 切分', '2023–2026 滚动'];
    const labels = ['平倍数', '尺度', '尺度＋7 日', '尺度＋年龄', '尺度＋链数', '尺度＋类别', '尺度＋全部', '尺度＋固定随机噪声'];
    const bandHits = (hits, total) => `${hits}/${total}（${(100 * hits / total).toFixed(1)}%）`;
    return [
      heading('模型与审计', `价值估计不等于市价；记录分数不预测未来发币或空投。`),
      formulaPanel(),
      panel('条件价值 C 与排序 S', [
        text('p', `用 ${diagnostics.n} 个正市值且正 TVL 的同侪，对 ln(市值 / TVL) 与 x = ln(TVL / ${compact(model.reference_tvl_usd)}) 做普通最小二乘。截距 ${model.intercept.toFixed(6)}，斜率 ${model.slope.toFixed(6)}；${compact(model.reference_tvl_usd)} TVL 对应 ${compact(model.reference_tvl_usd * model.multiple_at_reference_tvl)} 的 C。`),
        text('p', `样本内 R²：log 市值 ${diagnostics.r2_log_cap.toFixed(4)}、log 倍数 ${diagnostics.r2_log_multiple.toFixed(4)}；中位市值／TVL ×${diagnostics.median_multiple.toFixed(6)}。`),
        text('p', `s = sigmoid(${coeff.intercept} + ${coeff.age} × ln(1 + 跟踪年数) + ${coeff.size} × x − ${Math.abs(coeff.growth)} × asinh(7 日变化百分数 / 10))`, 'formula'),
        text('p', `跟踪年数 = 跟踪天数 / 365.25。系数冻结自 ${record.n} 个公开筛选、有日期同侪的岭罚 4 逻辑回归，目标是快照是否有 token 记录，不是发币概率。缺追踪日期时 s 不可用；7 日数据缺失只能在 s 中以 0 代入。`),
      ]),
      panel('价值回测与消融', [
        text('p', `V7 研究回测数据（非运行时重算）：${price.n} 个有日期的正市值同侪。表内每格为「中位倍误差 / log MAE」，越低越好。`),
        table('价值模型消融', ['模型', ...splits], price.ablations.map((row, index) => [labels[index],
          ...row.median_factor.map((factor, split) => `×${factor.toFixed(2)} / ${row.log_mae[split].toFixed(4)}`)])),
        text('p', '7 日项使留一 log MAE 变差；类别在滚动验证中使中位倍误差和 log MAE 都略差。因此两者不进入 C，C 也不用年龄或链数。'),
      ]),
      panel('区间覆盖与样本外解释力', [
        text('p', `${bandNote} 区间因子来自 ${diagnostics.n} 个价格同侪的五折 token 分组留出残差：${Object.entries(model.interval_factors).map(([key, value]) => `${key.toUpperCase()} ×${value}`).join('；')}。`),
        table('残差覆盖和样本外解释力', ['切分', '样本外 log 市值 R²', 'P25–P75', 'P10–P90'], price.splits.map((row, index) => [
          splits[index], row.r2_log_cap.toFixed(3), bandHits(row.p25_p75_hits, row.n), bandHits(row.p10_p90_hits, row.n),
        ])),
        text('p', '样本外绝对解释力仍弱；名义 80% 档在 2025 年及以后队列偏窄。'),
      ]),
      panel('记录分数回测', [
        text('p', `样本内 Brier ${record.brier.toFixed(5)}，AUROC ${record.auroc.toFixed(5)}，仅衡量对「有 token 记录」的拟合。`),
        table('记录分数回测', ['切分', '完整 Brier', '仅年龄 Brier', '7 日项带来的 Brier 改善'], record.splits.map((row, index) => [
          index === 0 ? '同侪分组 10 折' : splits[index], row.brier.toFixed(4), row.age_only_brier.toFixed(4), row.brier_gain_from_7d?.toFixed(5) ?? '—',
        ])),
        text('p', `${record.shuffle.permutations} 次折内洗牌的上尾诊断：10 折 ${record.shuffle.upper_tail_10_fold}、滚动 ${record.shuffle.upper_tail_walk_forward}；不是正式显著性检验。`),
      ]),
      auditPanel(),
      text('p', `凡 gecko_id 或 symbol 非空即有 token 记录。无记录协议须通过公开筛选（排除桥、流动性质押、再质押、再质押 BTC、CEX 及名称中的包装、质押、版本后缀和指定交易所前缀），或在 Watchlist 内。Watchlist ${audit.watchlist_covered}/${data.watchlist_size} 全部无记录且入榜；Early 指 TVL < ${floor}，可与其他分组重叠。`, 'muted'),
      panel('费用、工时与 verdict 门槛', [
        text('p', `默认本金 ${usd(defaults.principal_usd)}，drop 份额 ${percent(defaults.drop_share)}，周期 ${defaults.weeks} 周，年化机会成本率 ${percent(defaults.annual_opportunity_rate)}。${feeNote()}`),
        text('p', '情景 drop = S × drop 份额 × 本金 / (TVL + 本金)。扣费净额 = drop − 费用；机会成本 = 本金 × 年化率 × 周数 / 52。总主动工时 =（一次性分钟数＋每周分钟数 × 周数）× 主动工时倍率，不含被动持有。'),
        text('p', 'S 较高的行往往 TVL 较大，情景 drop 被分母 (TVL + 本金) 稀释，因此头部多为 skip，farm 集中在中小 TVL 行。默认情景下，按 S 排序的前 5 名全为 skip，首个 farm 是第 71 名 origami-finance，Watchlist 40 行中无一为 farm。'),
        text('p', `Farm：扣费净额 > 机会成本，且扣机会成本后每主动小时净额 > ${usd(defaults.farm_min_net_per_hour_usd)}；Marginal：扣费净额 > 0 但未达 Farm；Skip：扣费净额 ≤ 0。只模拟已具备资格并按资金比例分配的情景，不是收益预测或操作建议。`),
      ]),
    ];
  }

  function initialScenario() {
    return {
      amount: defaults.principal_usd, drop: Number((defaults.drop_share * 100).toFixed(10)), weeks: defaults.weeks,
      setup: Math.max(...defaults.one_time_fee_range_usd), trip: Math.max(...defaults.round_trip_fee_range_usd),
      annual: defaults.annual_opportunity_rate * 100, effort: 100,
    };
  }

  function economics(row) {
    const original = row.farm_economics;
    const { amount, drop, weeks, setup, trip, annual, effort } = state.scenario;
    const totalFees = setup + trip;
    const position = amount / (row.tvl_usd + amount);
    const s = row.model.rank_value_usd;
    const scenarioDrop = s * (drop / 100) * position;
    const netFees = scenarioDrop - totalFees;
    const opportunity = amount * (annual / 100) * (weeks / 52);
    const net = netFees - opportunity;
    const minutes = (original.one_time_minutes + weeks * original.weekly_minutes) * (effort / 100);
    const hourly = minutes <= 0 ? 0 : net / (minutes / 60);
    const verdict = net > 0 && hourly > defaults.farm_min_net_per_hour_usd ? 'farm' : netFees > 0 ? 'thin' : 'skip';
    return {
      one_time_fee_usd: setup, round_trip_fee_usd: trip, total_cost_usd: totalFees,
      position_share: position, scenario_drop_usd: scenarioDrop, net_after_fees_usd: netFees,
      opportunity_cost_usd: opportunity, net_after_opportunity_usd: net, total_time_minutes: minutes,
      net_per_active_hour_usd: hourly, net_verdict: verdict,
    };
  }

  function feeNote() {
    const range = values => values.map(value => usd(value)).join('–');
    return `费用待核对：默认一次性 ${range(defaults.one_time_fee_range_usd)}，往返合计 ${range(defaults.round_trip_fee_range_usd)}；默认按两项上界入账，非报价。`;
  }

  const routes = { board: '#/', farm: '#/farm', method: '#/method', live: '#/live' };
  const freshFilters = () => ({ search: '', category: 'all', chain: 'all', segment: 'all', verdict: 'all', sort: 's' });
  const state = { filters: freshFilters(), scenario: initialScenario(), back: 'board' };
  const rowsBySlug = new Map(data.rows.map(row => [row.slug, row]));
  const categoryOf = row => row.category ?? '未分类';
  const categories = [...new Set(data.rows.map(categoryOf))].sort();
  const chains = [...new Set(data.rows.flatMap(row => row.chains))].sort();

  function node(tag, attrs = {}, children = []) {
    const element = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (key === 'text') element.textContent = value;
      else if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
      else if (value !== null && value !== undefined) element.setAttribute(key, value);
    }
    for (const child of children) if (child != null) element.append(child);
    return element;
  }

  function text(tag, value, className) {
    return node(tag, { text: value, class: className });
  }

  function usd(value) {
    return Number.isFinite(value) ? usdFormatter.format(value === 0 ? 0 : value) : '—';
  }

  function compact(value) {
    for (const [unit, suffix] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']]) {
      if (Math.abs(value) >= unit) return `${value < 0 ? '−' : ''}$${Number((Math.abs(value) / unit).toFixed(2))}${suffix}`;
    }
    return usd(value);
  }

  function percent(value, digits = 2) {
    return Number.isFinite(value) ? `${Number((value * 100).toFixed(digits))}%` : '—';
  }

  function heading(title, subtitle, extra) {
    return node('div', { class: 'heading' }, [
      node('div', {}, [text('h1', title), subtitle ? text('p', subtitle) : null]), extra,
    ]);
  }

  function panel(title, children) {
    return node('section', { class: 'panel' }, [text('h2', title), ...children]);
  }

  function stat(label, value) {
    return node('div', {}, [text('dt', label), text('dd', value)]);
  }

  function stats(entries) {
    return node('dl', { class: 'stats' }, entries.map(([label, value]) => stat(label, value)));
  }

  function table(label, headers, rows, ranks = []) {
    return node('div', { class: 'table-wrap', role: 'region', 'aria-label': label, tabindex: '0' }, [
      node('table', {}, [text('caption', label, 'sr-only'),
        node('thead', {}, [node('tr', {}, headers.map(header => {
          const [name, order] = Array.isArray(header) ? header : [header];
          return node('th', { scope: 'col', text: name, 'aria-sort': order });
        }))]),
        node('tbody', {}, rows.length ? rows.map((cells, index) => node('tr', { 'data-rank': ranks[index] },
          cells.map(cell => typeof cell === 'object' ? node('td', {}, [cell]) : text('td', cell))))
          : [node('tr', {}, [node('td', { colspan: headers.length, class: 'empty', text: '没有匹配结果。请放宽条件或重置筛选。' })])]),
      ]),
    ]);
  }

  function masthead(active) {
    const pages = [['board', '总榜'], ['farm', '挖矿'], ['method', '方法'], ['live', `Live ${data.live_size}`]];
    document.getElementById('masthead').replaceChildren(node('div', { class: 'mast-inner' }, [
      node('a', { class: 'brand', href: routes.board }, [text('span', 'V7', 'mark'), text('strong', 'Token Radar')]),
      node('nav', { 'aria-label': '看板导航' }, pages.map(([key, label]) =>
        node('a', { href: routes[key], text: label, 'aria-current': active === key ? 'page' : null }))),
      node('div', { class: 'timestamp' }, [text('span', '快照时点'), node('time', { datetime: data.as_of, text: data.as_of })]),
    ]));
  }

  function overview() {
    return node('section', { class: 'overview', 'aria-label': '排名概览' }, [
      node('div', { class: 'overview-heading' }, [
        node('div', {}, [text('h1', '未发币协议观察榜'), text('p', '条件估值与有界排序，不是市价或发币预测。')]),
        stats([['Watchlist 覆盖', `${audit.watchlist_covered}/${data.watchlist_size}`], ['候选行', data.board_size]]),
      ]),
      auditPanel(),
      node('div', { class: 'overview-footer' }, [formulaPanel(), node('a', { class: 'backtest', href: routes.method }, [
        text('span', '回测中位倍误差'), text('strong', backtestLine),
      ])]),
    ]);
  }

  function scenarioControls(refresh) {
    const issue = node('p', { class: 'input-issue', role: 'status' });
    const fields = [
      ['amount', '本金（USD）', 1, 1e12], ['drop', 'Drop 份额（%）', 0, 100], ['weeks', '周期（周）', 1, 520],
      ['setup', '一次性入账（USD）', 0, 1e9], ['trip', '往返合计入账（USD）', 0, 1e9],
      ['annual', '年化机会成本率（%）', 0, 100], ['effort', '主动工时倍率（%）', 1, 1000],
    ].map(([id, label, min, max]) => field(label, node('input', {
      id, type: 'number', min, max, step: 'any', value: state.scenario[id],
      oninput: event => {
        const input = event.currentTarget;
        if (!input.validity.valid || !Number.isFinite(input.valueAsNumber)) {
          input.setAttribute('aria-invalid', 'true');
          issue.textContent = `${label}须为 ${min}–${max} 之间的数字；仍使用上一有效值。`;
          return;
        }
        input.removeAttribute('aria-invalid');
        issue.textContent = '';
        state.scenario[id] = input.valueAsNumber;
        refresh();
      },
    })));
    return node('section', { class: 'scenario', 'aria-label': '挖矿情景参数' }, [
      node('div', { class: 'scenario-main' }, fields.slice(0, 3)),
      node('details', {}, [text('summary', '费用待核对｜年化率与工时假设'), text('p', feeNote()),
        node('div', { class: 'scenario-advanced' }, fields.slice(3)),
        text('p', '主动工时倍率仅影响浏览器展示，不影响 board.json 中的正式判定。'),
      ]),
      issue,
    ]);
  }

  function field(label, control) {
    return node('label', { class: 'field', for: control.id }, [text('span', label), control]);
  }

  function selection(id, label, options, refresh) {
    const select = node('select', { id, onchange: event => { state.filters[id] = event.currentTarget.value; refresh(); } },
      options.map(([value, name]) => node('option', { value, text: name })));
    select.value = state.filters[id];
    return field(label, select);
  }

  function filterControls(farm, refresh) {
    const { filters } = state;
    const search = node('input', {
      id: 'search', type: 'search', value: filters.search, placeholder: '名称 / 链 / 类别', autocomplete: 'off',
      oninput: event => { state.filters.search = event.currentTarget.value; refresh(); },
    });
    return node('div', { class: 'filters', role: 'group', 'aria-label': '筛选与排序' }, [
      field('搜索', search),
      selection('verdict', 'Verdict', [['all', 'All'], ...Object.entries(verdicts)], refresh),
      selection('segment', '分组', [['all', 'All'], ['watchlist', 'Watchlist'], ['early', `Early (<${floor})`], ['off-list', 'Off-list']], refresh),
      selection('category', '类别', [['all', '全部类别'], ...categories.map(name => [name, name])], refresh),
      selection('chain', '链', [['all', '全部链'], ...chains.map(name => [name, name])], refresh),
      farm ? null : selection('sort', '排序', [['s', '正式 S'], ['c', '纯 C']], refresh),
    ]);
  }

  function boardRows(farm) {
    const { search, category, chain, segment, verdict, sort } = state.filters;
    const words = search.toLowerCase().trim().split(/\s+/).filter(Boolean);
    return data.rows.filter(row => {
      if (segment === 'watchlist' && !row.is_watchlist || segment === 'off-list' && row.is_watchlist || segment === 'early' && row.tvl_usd >= data.floor_usd) return false;
      if (category !== 'all' && categoryOf(row) !== category || chain !== 'all' && !row.chains.includes(chain)) return false;
      const searchText = [row.name, row.slug, categoryOf(row), ...row.chains].join(' ').toLowerCase();
      return words.every(word => searchText.includes(word));
    }).map(row => ({ row, econ: farm ? economics(row) : row.farm_economics }))
      .filter(({ econ }) => verdict === 'all' || econ.net_verdict === verdict)
      .sort((left, right) => (farm ? right.econ.net_per_active_hour_usd - left.econ.net_per_active_hour_usd
        : sort === 'c' ? left.row.model.conditional_rank - right.row.model.conditional_rank : 0) || left.row.rank - right.row.rank);
  }

  function verdictBadge(verdict) {
    return text('span', verdicts[verdict], `verdict ${verdict}`);
  }

  function protocolName(row) {
    const chainsShown = row.chains.slice(0, 2).join('、') || '链未知';
    const chainCount = row.chains.length > 2 ? ` +${row.chains.length - 2}` : '';
    const flags = [row.is_watchlist ? 'Watchlist' : 'Off-list', row.tvl_usd < data.floor_usd ? 'Early' : null].filter(Boolean);
    return node('div', { class: 'protocol' }, [
      node('a', { href: `#/protocol/${encodeURIComponent(row.slug)}`, text: row.name }),
      text('small', `${categoryOf(row)} / ${chainsShown}${chainCount} / ${flags.join(' + ')}`),
    ]);
  }

  function boardTable(results, farm) {
    const sort = state.filters.sort;
    const headers = farm
      ? ['挖矿序', '正式 Rank', '协议', ['扣机会后 / 小时 ↓', 'descending'], 'Drop', '费用', '扣费净额', '机会成本', '扣机会后', 'Verdict']
      : ['正式 Rank', '协议', 'TVL', sort === 'c' ? ['C ↓', 'descending'] : 'C', sort === 's' ? ['正式 S ↓', 'descending'] : '正式 S', 'Verdict'];
    return table(farm ? '挖矿情景排序' : '候选协议排名', headers, results.map(({ row, econ }, index) => farm ? [
      index + 1, row.rank, protocolName(row), text('strong', usd(econ.net_per_active_hour_usd), 'key-number'),
      usd(econ.scenario_drop_usd), usd(econ.total_cost_usd), usd(econ.net_after_fees_usd), usd(econ.opportunity_cost_usd), usd(econ.net_after_opportunity_usd), verdictBadge(econ.net_verdict),
    ] : [row.rank, protocolName(row), compact(row.tvl_usd),
      text('span', compact(row.model.conditional_value_usd), sort === 'c' ? 'key-number' : null),
      text('span', compact(row.implied_value_usd), sort === 's' ? 'key-number' : null), verdictBadge(econ.net_verdict),
    ]), results.map(({ row }) => row.rank));
  }

  function csvCell(value) {
    const raw = String(value ?? '');
    const safe = typeof value === 'string' && /^[\s]*[=+@-]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replaceAll('"', '""')}"`;
  }

  function download(format, results, farm) {
    const order = farm ? 'net_per_active_hour_usd' : state.filters.sort.toUpperCase();
    const scenario = farm ? state.scenario : initialScenario();
    const economicsKeys = ['scenario_drop_usd', 'total_cost_usd', 'net_after_fees_usd', 'opportunity_cost_usd',
      'net_after_opportunity_usd', 'total_time_minutes', 'net_per_active_hour_usd', 'net_verdict'];
    const content = format === 'json' ? `${JSON.stringify({ as_of: data.as_of, order, scenario,
      rows: results.map(({ row, econ }) => farm ? { ...row, scenario_farm_economics: econ } : row),
    }, null, 2)}\n` : [
      ['rank', 'slug', 'name', 'category', 'chains', 'watchlist', 'tvl_usd', 'conditional_value_usd', 'implied_value_usd', ...economicsKeys],
      ...results.map(({ row, econ }) => [row.rank, row.slug, row.name, row.category, row.chains.join(';'), row.is_watchlist,
        row.tvl_usd, row.model.conditional_value_usd, row.implied_value_usd, ...economicsKeys.map(key => econ[key])]),
    ].map(line => line.map(csvCell).join(',')).join('\r\n') + '\r\n';
    const url = URL.createObjectURL(new Blob([content], { type: format === 'json' ? 'application/json' : 'text/csv;charset=utf-8' }));
    const link = node('a', { href: url, download: `radar-v7-${farm ? 'farm' : 'board'}-${data.as_of.slice(0, 10)}.${format}` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function boardView(farm) {
    let results;
    const count = node('p', { class: 'result-count', role: 'status' });
    const resultTable = node('div');
    const refresh = () => {
      results = boardRows(farm);
      const counts = { farm: 0, thin: 0, skip: 0 };
      for (const { econ } of results) counts[econ.net_verdict]++;
      count.textContent = `显示 ${results.length}/${data.board_size} 行　Farm ${counts.farm} / Marginal ${counts.thin} / Skip ${counts.skip}`;
      resultTable.replaceChildren(boardTable(results, farm));
    };
    refresh();
    const bar = node('div', { class: 'actions' }, [count, node('div', { class: 'buttons' }, [
      node('button', { type: 'button', id: 'reset', text: '重置', onclick: () => {
        state.filters = freshFilters();
        if (farm) state.scenario = initialScenario();
        render();
        document.getElementById('reset').focus();
      } }),
      ...['csv', 'json'].map(format => node('button', { type: 'button', id: `export-${format}`, text: `导出 ${format.toUpperCase()}`, onclick: () => download(format, results, farm) })),
    ])]);
    return [farm ? heading('挖矿情景排序', '按扣机会成本后每主动小时净额降序。仅重算浏览器展示；正式 Rank 始终按 S。Verdict 按当前情景重算，默认情景下与快照判定一致（125 farm / 68 thin / 5 skip）；改动参数后不再等同正式判定。') : overview(),
      farm ? scenarioControls(refresh) : null, filterControls(farm, refresh), bar, resultTable,
    ];
  }

  function liveView() {
    const summary = data.live_summary;
    return [heading('Live 同侪', '只列快照市场值，按市值降序。不进入总榜或挖矿排名。'),
      stats([['正市值同侪', summary.count], ['市值合计', compact(summary.total_market_cap_usd)], ['市值中位数', compact(summary.median_market_cap_usd)]]),
      table('正市值同侪', ['协议', '类别', ['市场值 ↓', 'descending']], data.live.map(peer => [peer.name, categoryOf(peer), usd(peer.mcap_usd)])),
    ];
  }

  function decomposition(row) {
    const values = row.model;
    const x = Math.log(row.tvl_usd / model.reference_tvl_usd);
    const logMultiple = model.intercept + model.slope * x;
    const multiple = Math.exp(logMultiple);
    const coeff = model.record_coefficients;
    const note = values.change_7d_note ? '7 日数据缺失（s 计算若适用则以 0 代入）' : `7 日变化 ${row.change_7d}%`;
    const lines = [
      ['规模 x', `ln(${usd(row.tvl_usd)} / ${usd(model.reference_tvl_usd)}) = ${x.toFixed(6)}`],
      ['估值倍数', `exp(${model.intercept.toFixed(6)} + (${model.slope.toFixed(6)}) × ${x.toFixed(6)}) = ${multiple.toFixed(6)}`],
      ['条件价值 C', `${usd(row.tvl_usd)} × ${multiple.toFixed(6)} ≈ ${usd(values.conditional_value_usd)}`],
    ];
    if (values.record_score === null) lines.push(['记录分数 s', `无追踪日期，不评分。${note}。`]);
    else {
      const ageTerm = coeff.age * Math.log1p(row.age_days / 365.25);
      const sizeTerm = coeff.size * x;
      const growthTerm = coeff.growth * Math.asinh((row.change_7d ?? 0) / 10);
      lines.push(['记录分数 s', `sigmoid(${coeff.intercept} + (${ageTerm.toFixed(6)}) + (${sizeTerm.toFixed(6)}) + (${growthTerm.toFixed(6)})) = ${values.record_score.toFixed(6)}；跟踪 ${row.age_days} 天；${note}。`]);
    }
    lines.push(['排序乘子', values.record_score === null ? '无 s，回退 ×1' : `0.8 + 0.4 × s ≈ ${values.rank_multiplier.toFixed(6)}`],
      ['正式 S', `${usd(values.conditional_value_usd)} × ${values.rank_multiplier.toFixed(6)} ≈ ${usd(values.rank_value_usd)}；榜单存 ${usd(row.implied_value_usd)}（整美元）`]);
    return panel('逐项复算：C → S', [node('ol', { class: 'calculation' }, lines.map(([label, line]) =>
      node('li', {}, [text('strong', label), text('span', line)])))]);
  }

  function intervals(row) {
    return panel('条件价值区间', [stats(Object.entries(row.model.interval_usd).map(([key, value]) =>
      [`${key.toUpperCase()}（C × ${model.interval_factors[key]}）`, usd(value)])), text('p', bandNote)]);
  }

  function peerPanel(row) {
    const group = data.comparables_summary.find(item => item.category === (row.category ?? ''));
    if (!group) return panel('同类可比项', [text('p', '快照没有同类别的正市值同侪；不作外推。')]);
    const peers = data.live.filter(peer => peer.category === row.category);
    return panel('同类可比项', [
      text('p', `${categoryOf(row)}：${group.n} 个同侪，市值／TVL 中位数 ×${group.medianRatio.toFixed(3)}。同类数据仅供比较，不是 C 的类别乘子。`),
      table('同类别的正市值同侪', ['协议', 'TVL', '市场值', '市值 / TVL'], peers.map(peer => [
        peer.name, usd(peer.tvl_usd), usd(peer.mcap_usd), `×${(peer.mcap_usd / peer.tvl_usd).toFixed(3)}`,
      ])),
    ]);
  }

  function farmDetail(row) {
    const result = node('div');
    const refresh = () => {
      const econ = economics(row);
      const { setup, trip, annual, amount, drop, weeks, effort } = state.scenario;
      const cost = econ.total_cost_usd + econ.opportunity_cost_usd;
      const sPerShare = row.model.rank_value_usd * econ.position_share;
      const threshold = share => {
        const participation = (share / 100) * econ.position_share;
        return participation > 0 ? [usd(econ.total_cost_usd / participation), usd(cost / participation)] : ['无法以 drop 回本', '无法以 drop 回本'];
      };
      const waterfall = [
        ['情景 Drop', usd(econ.scenario_drop_usd), usd(econ.scenario_drop_usd)],
        ['一次性费用', usd(-setup), usd(econ.scenario_drop_usd - setup)],
        ['往返费用 → 扣费净额', usd(-trip), usd(econ.net_after_fees_usd)],
        ['机会成本 → 扣机会后净额', usd(-econ.opportunity_cost_usd), usd(econ.net_after_opportunity_usd)],
      ];
      result.replaceChildren(
        stats([['当前情景', verdicts[econ.net_verdict]], ['扣机会后 / 主动小时', `${usd(econ.net_per_active_hour_usd)}/h`], ['主动工时', `${decimalFormatter.format(econ.total_time_minutes)} 分钟`]]),
        text('p', `Drop：S × ${drop}% × ${percent(econ.position_share, 6)}（本金占比）。机会成本：${usd(amount)} × ${annual}% × ${weeks}/52。主动时间：(${row.farm_economics.one_time_minutes} + ${row.farm_economics.weekly_minutes} × ${weeks}) × ${effort}%。`),
        table('费用瀑布', ['费用瀑布阶段', '变动', '累计'], waterfall),
        panel('盈亏平衡', [
          text('p', `不合资格或 $0 drop：扣费后 ${usd(-econ.total_cost_usd)}，扣机会成本后 ${usd(-cost)}。按当前 S，回收费用所需份额 ${percent(econ.total_cost_usd / sPerShare)}，含机会成本需 ${percent(cost / sPerShare)}。`),
          table('不同 drop 份额的回本门槛', ['Drop 份额', '仅费用：最低 S', '含机会成本：最低 S'], [
            ['低 · 3%', ...threshold(3)], [`中 · ${drop}%（当前）`, ...threshold(drop)], ['高 · 12%', ...threshold(12)],
          ]),
        ]),
        panel('退出信号', [text('p', `计划第 ${weeks} 周退出。资格失效、费用上涨或流动性恶化导致无法覆盖费用与机会成本时，提前评估退出；暂停或锁仓挡住退出时停止追加，并核查恢复流程。`)]),
      );
    };
    refresh();
    return panel('费用瀑布与挖矿情景', [
      text('p', '假设具备资格且按资金比例分配。费用待核对；估算按整美元展示，不能作为收益预测。'),
      scenarioControls(refresh), result,
    ]);
  }

  function detailView(row) {
    const back = node('a', { href: routes[state.back], class: 'back-link', text: state.back === 'farm' ? '返回挖矿' : '返回总榜' });
    if (!row) return [back, heading('找不到协议', '该协议不在当前快照的候选榜中。')];
    return [back,
      heading(row.name, [categoryOf(row), ...row.chains].join(' / '),
        node('div', { class: 'default-verdict' }, [text('span', '默认情景'), verdictBadge(row.farm_economics.net_verdict)])),
      stats([['正式 Rank', `#${row.rank}`], ['纯 C 名次', `#${row.model.conditional_rank}`], ['TVL', usd(row.tvl_usd)],
        ['条件价值 C', usd(row.model.conditional_value_usd)], ['正式 S', usd(row.implied_value_usd)]]),
      decomposition(row), intervals(row), farmDetail(row), peerPanel(row),
      panel('挖矿步骤（快照默认情景）', [text('p', '计划中的本金、费用和周期沿用快照默认值；调整上方参数只更新情景估算。'),
        node('ol', { class: 'steps', lang: 'en' }, row.farm_steps.map(step => text('li', step))),
      ]),
    ];
  }

  function render(moveFocus = false) {
    const hash = window.location.hash;
    const protocolPrefix = '#/protocol/';
    let active = Object.keys(routes).find(key => routes[key] === hash) ?? 'board';
    let content;
    if (hash.startsWith(protocolPrefix)) {
      let slug = hash.slice(protocolPrefix.length);
      try { slug = decodeURIComponent(slug); } catch { slug = ''; }
      active = state.back;
      content = detailView(rowsBySlug.get(slug));
    } else if (active === 'method') content = methodView();
    else if (active === 'live') content = liveView();
    else {
      state.back = active;
      content = boardView(active === 'farm');
    }
    masthead(active);
    root.replaceChildren(...content.filter(Boolean));
    if (moveFocus) {
      window.scrollTo(0, 0);
      root.focus({ preventScroll: true });
    }
  }

  render();
  document.querySelector('.skip-link').addEventListener('click', event => {
    event.preventDefault();
    root.focus();
  });
  window.addEventListener('hashchange', () => render(true));
})();
