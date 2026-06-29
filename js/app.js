/*
 * QuantDesk — app.js
 * ==================
 * The controller. Wires the editable data model (QDData) through the quant
 * engine (QDQuant / QDNum) into the Canvas charts (QDChart) and the DOM.
 *
 * Design: a single recompute() recomputes all derived analytics from the
 * current scenario and repaints whatever the active tab needs. Inputs debounce
 * into recompute(). No framework, no build — just classic DOM.
 */
(function () {
  'use strict';
  var N = QDNum, Q = QDQuant, C = QDChart, D = QDData;
  var $ = function (id) { return document.getElementById(id); };
  var fmtMoney = C.fmtMoney, fmtPct = C.fmtPct;

  // Generate an illustrative DAILY return series for the portfolio, so the Risk
  // tab has something concrete. Built from the portfolio's annual mu/vol with a
  // mild negative-skew/fat-tail flavor (markets fall faster than they rise).
  // periodsPerYear=252 and the series is daily → bases are consistent.
  function buildDailySeries(annualMu, annualVol, days, seed) {
    var rng = N.RNG(seed);
    var muD = annualMu / 252;
    var volD = annualVol / Math.sqrt(252);
    var out = new Float64Array(days);
    for (var i = 0; i < days; i++) {
      // Student-t(6) standardized → fat tails; small negative skew via asymmetric scale.
      var z = rng.studentTStandardized(6);
      var r = muD + volD * z;
      if (z < 0) r += volD * z * 0.18;   // amplify down-moves slightly (negative skew)
      out[i] = r;
    }
    return out;
  }

  var state = {
    series: null,           // illustrative daily series
    benchmark: null,        // illustrative benchmark (VOO-like) daily series
    lastSim: null,
  };

  // -------------------------------------------------------------------------
  // CORE RECOMPUTE
  // -------------------------------------------------------------------------
  function recompute() {
    var w = D.weightsF64(), mu = D.muF64(), cov = D.cov(), rf = D.config.rfAnnual;
    var ret = Q.portfolioReturn(w, mu);
    var vol = Q.portfolioVol(w, cov);
    var sharpe = Q.portfolioSharpe(w, mu, cov, rf);
    var tv = D.totalValue();

    // KPI strip
    $('kpiValue').textContent = fmtMoney(tv);
    $('kpiReturn').textContent = fmtPct(ret, 1);
    $('kpiVol').textContent = fmtPct(vol, 1);
    $('kpiSharpe').textContent = sharpe.toFixed(2);
    $('kpiGoal').textContent = fmtPct(tv / D.plan.target, 1);

    // Refresh illustrative series whenever portfolio moments change.
    state.series = buildDailySeries(ret, vol, 756, 4242);     // ~3y daily
    state.benchmark = buildDailySeries(0.08, 0.16, 756, 99);  // VOO-like

    renderActiveTab();
  }

  // -------------------------------------------------------------------------
  // POSITIONS
  // -------------------------------------------------------------------------
  function renderPositions() {
    var body = $('blotterBody');
    var w = D.weights(), vals = D.values();
    body.innerHTML = '';
    var esc = function (s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
    D.holdings.forEach(function (h, i) {
      var tr = document.createElement('tr');
      var canRemove = D.holdings.length > 1;
      tr.innerHTML =
        '<td class="tk">' + esc(h.ticker) + '</td>' +
        '<td style="text-align:left;color:var(--text-lo)">' + esc(h.name) + '</td>' +
        '<td class="num"><input data-i="' + i + '" data-f="shares" value="' + h.shares + '" inputmode="decimal" aria-label="' + esc(h.ticker) + ' shares"></td>' +
        '<td class="num"><input data-i="' + i + '" data-f="price" value="' + h.price + '" inputmode="decimal" aria-label="' + esc(h.ticker) + ' price"></td>' +
        '<td class="num">' + fmtMoney(vals[i]) + '</td>' +
        '<td class="num">' + fmtPct(w[i], 1) + '</td>' +
        '<td class="num"><input data-i="' + i + '" data-f="expReturn" value="' + (h.expReturn * 100).toFixed(1) + '" inputmode="decimal" aria-label="' + esc(h.ticker) + ' expected return percent"></td>' +
        '<td class="num"><input data-i="' + i + '" data-f="vol" value="' + (h.vol * 100).toFixed(1) + '" inputmode="decimal" aria-label="' + esc(h.ticker) + ' volatility percent"></td>' +
        '<td style="text-align:left;color:var(--text-lo);font-size:11px">' + esc(h.bucket) + '</td>' +
        '<td>' + (canRemove ? '<button class="btn-remove" data-remove="' + esc(h.ticker) + '" aria-label="Remove ' + esc(h.ticker) + '" title="Remove ' + esc(h.ticker) + '">×</button>' : '') + '</td>';
      body.appendChild(tr);
    });
    // footer
    var cov = D.cov(), mu = D.muF64(), wf = D.weightsF64();
    $('totVal').textContent = fmtMoney(D.totalValue());
    $('totRet').textContent = fmtPct(Q.portfolioReturn(wf, mu), 1);
    $('totVol').textContent = fmtPct(Q.portfolioVol(wf, cov), 1);

    // wire inputs
    Array.prototype.forEach.call(body.querySelectorAll('input'), function (inp) {
      inp.addEventListener('change', function () {
        var i = +inp.getAttribute('data-i'), f = inp.getAttribute('data-f');
        var v = parseFloat(inp.value);
        if (isNaN(v)) return;
        if (f === 'expReturn' || f === 'vol') v = v / 100;   // percent → decimal
        if ((f === 'vol' || f === 'price' || f === 'shares') && v < 0) v = 0;
        D.holdings[i][f] = v;
        recompute();
      });
    });
    // wire remove buttons
    Array.prototype.forEach.call(body.querySelectorAll('button[data-remove]'), function (btn) {
      btn.addEventListener('click', function () {
        if (D.removeHolding(btn.getAttribute('data-remove'))) {
          announce(btn.getAttribute('data-remove') + ' removed. ' + D.holdings.length + ' holdings.');
          recompute();
          var addInp = $('addTicker'); if (addInp) addInp.focus();   // return focus
        }
      });
    });
    // PD-conditioning note (honest about when the correlation matrix was nudged)
    var pd = $('pdNote');
    if (pd) {
      if (!D.rawCovIsPD()) {
        pd.textContent = 'Note: your correlation matrix was not positive-definite, so it was lightly conditioned (shrunk toward a consistent target) to keep the optimizer stable. Edit correlations in the heatmap.';
        pd.style.color = 'var(--gold)';
      } else { pd.textContent = ''; }
    }
  }

  // -------------------------------------------------------------------------
  // ALLOCATION
  // -------------------------------------------------------------------------
  var BUCKET_COLORS = { 'US Broad': '#4ea1ff', 'Nasdaq Tech': '#b48cff', 'Semiconductors': '#e3b341', 'Single-name Tech': '#f0883e' };
  function renderAllocation() {
    var bw = D.bucketWeights();
    var bar = $('concBar'), legend = $('concLegend');
    bar.innerHTML = ''; legend.innerHTML = '';
    var techShare = 0;
    Object.keys(bw).forEach(function (b) {
      var pct = bw[b];
      if (b !== 'US Broad') techShare += pct;
      var seg = document.createElement('div');
      seg.className = 'seg';
      seg.style.width = (pct * 100) + '%';
      seg.style.background = BUCKET_COLORS[b] || '#888';
      seg.textContent = pct > 0.08 ? Math.round(pct * 100) + '%' : '';
      seg.title = b + ': ' + fmtPct(pct, 1);
      bar.appendChild(seg);
      var item = document.createElement('div');
      item.className = 'item';
      item.innerHTML = '<span class="swatch" style="background:' + (BUCKET_COLORS[b] || '#888') + '"></span>' + b + ' <span class="num dim">' + fmtPct(pct, 1) + '</span>';
      legend.appendChild(item);
    });
    $('concCallout').innerHTML = '<b>Concentration:</b> ~' + fmtPct(techShare, 0) +
      ' of the book is tech / semiconductor / AI exposure. A single AI-capex or rate shock hits most positions at once.';

    // diversification metrics
    var w = D.weightsF64(), cov = D.cov(), R = D.corr(), n = R.length;
    $('mHoldings').textContent = n;
    $('mEffHoldings').textContent = Q.effectiveHoldingsHHI(w).toFixed(1);
    $('mDivRatio').textContent = Q.diversificationRatio(w, cov).toFixed(2);
    // average off-diagonal correlation
    var s = 0, c = 0;
    for (var i = 0; i < n; i++) for (var j = i + 1; j < n; j++) { s += R[i][j]; c++; }
    var avgCorr = s / c;
    $('mAvgCorr').textContent = avgCorr.toFixed(2);
    $('divCallout').innerHTML = '<b>Reality check:</b> the diversification ratio of <b>' + Q.diversificationRatio(w, cov).toFixed(2) +
      '</b> (1.0 = none) and avg pairwise correlation of <b>' + avgCorr.toFixed(2) +
      '</b> mean these ' + n + ' names behave like far fewer independent bets.';

    // heatmap
    C.Heatmap($('heatmap'), R, D.tickers());
    renderHeatmapFallback(R, D.tickers());
  }

  // Set both a descriptive aria-label AND populate a <details> data table so the
  // canvas content is available to assistive tech (canvas pixels are not).
  function setChartA11y(canvasId, label, tableId, tableHtml) {
    var c = $(canvasId); if (c) c.setAttribute('aria-label', label);
    var t = $(tableId); if (t && tableHtml != null) t.innerHTML = tableHtml;
  }

  function renderHeatmapFallback(R, tk) {
    var html = '<table><thead><tr><th></th>' + tk.map(function (t) { return '<th>' + t + '</th>'; }).join('') + '</tr></thead><tbody>';
    for (var i = 0; i < R.length; i++) {
      html += '<tr><th>' + tk[i] + '</th>' + Array.prototype.map.call(R[i], function (v) { return '<td>' + v.toFixed(2) + '</td>'; }).join('') + '</tr>';
    }
    html += '</tbody></table>';
    $('heatmapTable').innerHTML = html;
  }

  // -------------------------------------------------------------------------
  // OPTIMIZE
  // -------------------------------------------------------------------------
  function renderOptimize() {
    var mu = D.muF64(), cov = D.cov(), rf = D.config.rfAnnual, tk = D.tickers();
    var delta = D.config.shrinkDelta;
    var shrunk = N.shrinkCovConstCorr(cov, delta);

    // cloud + frontier + key points
    var cloud = Q.randomPortfolios(mu, shrunk, rf, 1500, 7);
    var sc = Q.frontierScalars(mu, shrunk);
    var loR = sc.gmvReturn, hiR = -Infinity;
    for (var i = 0; i < mu.length; i++) if (mu[i] > hiR) hiR = mu[i];
    var frontier = Q.frontierCurve(mu, shrunk, loR, hiR, 60).filter(function (p) { return isFinite(p.vol); });

    var gmv = Q.globalMinVariance(shrunk);
    var ms = Q.maxSharpeLongOnly(mu, shrunk, rf);
    var wCur = D.weightsF64();
    var points = [
      { vol: Q.portfolioVol(gmv, shrunk), ret: Q.portfolioReturn(gmv, mu), sharpe: Q.portfolioSharpe(gmv, mu, shrunk, rf), label: 'GMV', color: '#4ea1ff' },
      { vol: ms.vol, ret: ms.ret, sharpe: ms.sharpe, label: 'Max-Sharpe', color: '#e3b341' },
      { vol: Q.portfolioVol(wCur, shrunk), ret: Q.portfolioReturn(wCur, mu), sharpe: Q.portfolioSharpe(wCur, mu, shrunk, rf), label: 'You', color: '#f0883e' },
    ];
    C.Scatter($('frontier'), { cloud: cloud, frontier: frontier, points: points });
    setChartA11y('frontier',
      'Efficient frontier. Your portfolio: return ' + fmtPct(points[2].ret, 1) + ', vol ' + fmtPct(points[2].vol, 1) +
      ', Sharpe ' + points[2].sharpe.toFixed(2) + '. Max-Sharpe portfolio: return ' + fmtPct(ms.ret, 1) + ', vol ' + fmtPct(ms.vol, 1) +
      ', Sharpe ' + ms.sharpe.toFixed(2) + '. GMV vol ' + fmtPct(points[0].vol, 1) + '.',
      'frontierTable',
      '<table><thead><tr><th>Portfolio</th><th>Return</th><th>Vol</th><th>Sharpe</th></tr></thead><tbody>' +
      points.map(function (p) { return '<tr><th>' + p.label + '</th><td>' + fmtPct(p.ret, 1) + '</td><td>' + fmtPct(p.vol, 1) + '</td><td>' + (p.sharpe != null ? p.sharpe.toFixed(2) : '—') + '</td></tr>'; }).join('') +
      '</tbody></table>');

    // optimal weights (top holdings)
    var ow = $('optWeights'); ow.innerHTML = '';
    var pairs = tk.map(function (t, i) { return { t: t, w: ms.weights[i] }; }).sort(function (a, b) { return b.w - a.w; });
    pairs.slice(0, 6).forEach(function (p) {
      var d = document.createElement('div'); d.className = 'metric';
      d.innerHTML = '<div class="k">' + p.t + '</div><div class="v">' + fmtPct(p.w, 0) + '</div>';
      ow.appendChild(d);
    });

    // stats
    var os = $('optStats'); os.innerHTML = '';
    function card(k, v, x) { return '<div class="metric"><div class="k">' + k + '</div><div class="v">' + v + '</div><div class="x">' + (x || '') + '</div></div>'; }
    os.innerHTML =
      card('Max Sharpe', ms.sharpe.toFixed(2), 'long-only') +
      card('Exp. return', fmtPct(ms.ret, 1), '') +
      card('Volatility', fmtPct(ms.vol, 1), '') +
      card('GMV vol', fmtPct(Q.portfolioVol(gmv, shrunk), 1), 'min variance') +
      card('Your Sharpe', Q.portfolioSharpe(wCur, mu, shrunk, rf).toFixed(2), 'current');
    $('optCallout').innerHTML = '<b>Read:</b> the optimizer concentrates into the best risk-adjusted names — exactly why long-only + shrinkage matters. At δ=0 the raw covariance is near-singular for ' + tk.length + ' correlated names and the weights would be unstable. <i>Optimal ≠ advisable; an optimizer over illustrative inputs is a teaching tool, not a recommendation.</i>';
  }

  // -------------------------------------------------------------------------
  // RISK
  // -------------------------------------------------------------------------
  function renderRisk() {
    var ppy = D.config.periodsPerYear, rf = D.config.rfAnnual, conf = D.config.varConf;
    var bundle = Q.metricsBundle(state.series, { periodsPerYear: ppy, rfAnnual: rf, varConf: conf, benchmark: state.benchmark });
    var rm = $('riskMetrics'); rm.innerHTML = '';
    function card(k, v, x) { return '<div class="metric"><div class="k">' + k + '</div><div class="v">' + v + '</div><div class="x">' + (x || '') + '</div></div>'; }
    rm.innerHTML =
      card('Ann. return', fmtPct(bundle.annReturn, 1), 'CAGR') +
      card('Ann. vol', fmtPct(bundle.annVol, 1), '√t') +
      card('Sharpe', bundle.sharpe.toFixed(2), 'rf=' + fmtPct(rf, 1)) +
      card('Sortino', bundle.sortino.toFixed(2), 'downside') +
      card('Calmar', bundle.calmar.toFixed(2), 'ret/maxDD') +
      card('Max DD', fmtPct(bundle.maxDrawdown, 1), 'peak→trough') +
      card('Beta', (bundle.beta != null ? bundle.beta.toFixed(2) : '—'), 'vs VOO-like') +
      card('Alpha', (bundle.alpha != null ? fmtPct(bundle.alpha, 1) : '—'), 'annualized') +
      card('Skew', bundle.skew.toFixed(2), 'sample') +
      card('Ex.Kurt', bundle.excessKurtosis.toFixed(2), 'fat tails');

    var vm = $('varMetrics'); vm.innerHTML =
      card('Historical', fmtPct(bundle.varHist, 2), 'empirical') +
      card('Gaussian', fmtPct(bundle.varGauss, 2), 'parametric') +
      card('Cornish-Fisher', fmtPct(bundle.varCornishFisher, 2), 'skew+kurt') +
      card('CVaR (hist)', fmtPct(bundle.cvarHist, 2), 'expected shortfall');
    $('varNote').innerHTML = 'The Cornish-Fisher VaR exceeds the Gaussian VaR by ' +
      fmtPct(bundle.varCornishFisher - bundle.varGauss, 2) + ' here — that gap is the fat-tail penalty the normal assumption misses. ' +
      'Series is illustrative daily data (n=' + bundle.n + '); historical VaR on small samples is noisy.';

    C.Histogram($('histogram'), state.series, { bins: 50, xFmt: function (v) { return (v * 100).toFixed(1) + '%'; }, xLabel: 'Daily return', median: N.quantile(state.series, 0.5), target: 0 });
    setChartA11y('histogram',
      'Daily return distribution (illustrative, n=' + bundle.n + '). Annualized return ' + fmtPct(bundle.annReturn, 1) +
      ', vol ' + fmtPct(bundle.annVol, 1) + ', skew ' + bundle.skew.toFixed(2) + ', excess kurtosis ' + bundle.excessKurtosis.toFixed(2) + '.',
      'histogramTable',
      '<table><tbody>' +
      '<tr><th>Annualized return</th><td>' + fmtPct(bundle.annReturn, 1) + '</td></tr>' +
      '<tr><th>Annualized vol</th><td>' + fmtPct(bundle.annVol, 1) + '</td></tr>' +
      '<tr><th>Skewness</th><td>' + bundle.skew.toFixed(2) + '</td></tr>' +
      '<tr><th>Excess kurtosis</th><td>' + bundle.excessKurtosis.toFixed(2) + '</td></tr>' +
      '<tr><th>1-day 95% VaR (Cornish-Fisher)</th><td>' + fmtPct(bundle.varCornishFisher, 2) + '</td></tr>' +
      '<tr><th>1-day 95% CVaR</th><td>' + fmtPct(bundle.cvarHist, 2) + '</td></tr>' +
      '</tbody></table>');
  }

  // -------------------------------------------------------------------------
  // FIRE PLAN
  // -------------------------------------------------------------------------
  function runSimulation() {
    var w = D.weightsF64(), mu = D.muF64(), cov = D.cov();
    var p = D.plan;
    var sim = Q.simulateFIRE({
      weights: w, mu: mu, cov: cov,
      initial: p.initial, contribAnnual: p.contribAnnual, years: p.years,
      stepsPerYear: p.stepsPerYear, paths: p.paths, seed: p.seed,
      inflation: p.inflation, realTerms: p.realTerms, target: p.target,
      fatTailDF: p.fatTailDF,
    });
    state.lastSim = sim;
    return sim;
  }

  function renderPlan() {
    var p = D.plan;
    // sync slider displays
    $('sInit').value = p.initial; $('vInit').textContent = fmtMoney(p.initial);
    $('sContrib').value = p.contribAnnual; $('vContrib').textContent = fmtMoney(p.contribAnnual) + '/yr';
    $('sYears').value = p.years; $('vYears').textContent = p.years + 'y';
    $('sTarget').value = p.target; $('vTarget').textContent = fmtMoney(p.target);
    $('sEngine').value = String(p.fatTailDF);
    $('sReal').checked = !!p.realTerms;
    $('planMeta').textContent = p.paths + ' paths · ' + p.stepsPerYear + '/yr steps · seed ' + p.seed;

    var sim = runSimulation();
    var ps = $('planStats'); ps.innerHTML = '';
    function card(k, v, x) { return '<div class="metric"><div class="k">' + k + '</div><div class="v">' + v + '</div><div class="x">' + (x || '') + '</div></div>'; }
    ps.innerHTML =
      card('P(≥ target)', fmtPct(sim.probTarget, 1), 'of ' + p.paths + ' paths') +
      card('Median', fmtMoney(sim.median), 'P50') +
      card('P10', fmtMoney(sim.p10), 'bad case') +
      card('P90', fmtMoney(sim.p90), 'good case');

    var dollars = p.realTerms ? "today's dollars" : 'nominal dollars';
    $('planCallout').innerHTML = '<b>Base case:</b> median terminal net worth ≈ <span class="big">' + fmtMoney(sim.median) + '</span> in ' + dollars +
      ' after ' + p.years + ' years. Probability of reaching ' + fmtMoney(p.target) + ': <b>' + fmtPct(sim.probTarget, 1) + '</b>.';

    // goal-seek honesty reframe
    var w = D.weightsF64(), mu = D.muF64();
    var annR = Q.portfolioReturn(w, mu);
    var annVol = Q.portfolioVol(w, D.cov());
    // pass annualVol so deterministicFinal is the MEDIAN path (consistent with
    // the MC P50 shown beside it), not the variance-inflated mean path
    var gs = Q.goalSeek({ initial: p.initial, target: p.target, years: p.years, annualReturn: annR, annualVol: annVol, contribAnnual: p.contribAnnual });
    var gsEl = $('goalSeekCallout');
    if (sim.probTarget < 0.5) {
      var reqMonthly = gs.requiredMonthly, reqYears = gs.requiredYears;
      gsEl.style.display = 'block';
      gsEl.innerHTML = '<b>Honesty check — the levers to close the gap:</b><br>' +
        'On the median path you reach ' + fmtMoney(gs.deterministicFinal) + ', short of ' + fmtMoney(p.target) + '.<br>' +
        '• Keep ' + p.years + 'y → contribute <b>' + fmtMoney(reqMonthly) + '/mo</b> (vs ' + fmtMoney(p.contribAnnual / 12) + '/mo now)<br>' +
        '• Keep ' + fmtMoney(p.contribAnnual / 12) + '/mo → need <b>' + (isFinite(reqYears) ? reqYears.toFixed(1) + ' years' : 'more than a lifetime') + '</b><br>' +
        '<span class="dim">Assumes ' + fmtPct(annR, 1) + ' annual return (your portfolio\'s expected return), monthly compounding.</span>';
    } else {
      gsEl.style.display = 'block';
      gsEl.style.borderLeftColor = 'var(--up)';
      gsEl.innerHTML = '<b>On track:</b> at these inputs the median path reaches ' + fmtMoney(gs.deterministicFinal) + ' — at or above target. Sequence-of-returns risk still matters; watch the P10 path.';
    }

    // fan chart
    C.LineFan($('fan'), sim, { target: p.target, targetLabel: 'FIRE', yLabel: 'Net worth' });
    setChartA11y('fan',
      'Net-worth percentile fan over ' + p.years + ' years. Final median ' + fmtMoney(sim.median) +
      ', P10 ' + fmtMoney(sim.p10) + ', P90 ' + fmtMoney(sim.p90) + '. Probability of reaching ' + fmtMoney(p.target) + ': ' + fmtPct(sim.probTarget, 1) + '.',
      'fanTable',
      '<table><thead><tr><th>Percentile</th><th>Final net worth</th></tr></thead><tbody>' +
      '<tr><th>P10</th><td>' + fmtMoney(sim.fan[10][sim.totalSteps]) + '</td></tr>' +
      '<tr><th>P25</th><td>' + fmtMoney(sim.fan[25][sim.totalSteps]) + '</td></tr>' +
      '<tr><th>P50 (median)</th><td>' + fmtMoney(sim.median) + '</td></tr>' +
      '<tr><th>P75</th><td>' + fmtMoney(sim.fan[75][sim.totalSteps]) + '</td></tr>' +
      '<tr><th>P90</th><td>' + fmtMoney(sim.fan[90][sim.totalSteps]) + '</td></tr>' +
      '<tr><th>P(≥ ' + fmtMoney(p.target) + ')</th><td>' + fmtPct(sim.probTarget, 1) + '</td></tr>' +
      '</tbody></table>');

    renderDeployment();
  }

  function renderDeployment() {
    var dep = D.deployment;
    $('sDeploy').value = dep.vooPct;
    $('vDeploy').textContent = fmtPct(dep.vooPct, 0);
    $('vDeployQ').textContent = fmtPct(1 - dep.vooPct, 0);
    var ds = $('deployStats');
    function card(k, val, x) { return '<div class="metric"><div class="k">' + k + '</div><div class="v">' + val + '</div><div class="x">' + (x || '') + '</div></div>'; }
    // two-asset blend, defaulting to VOO + QQQM but falling back to the first two
    // holdings if those were removed (so the panel never breaks).
    var tk = D.tickers();
    var idxV = tk.indexOf('VOO'), idxQ = tk.indexOf('QQQM');
    var labV = 'VOO', labQ = 'QQQM';
    if (idxV < 0 || idxQ < 0) {
      if (tk.length < 2) { ds.innerHTML = card('Deploy', '—', 'add ≥2 holdings'); return; }
      idxV = 0; idxQ = 1; labV = tk[0]; labQ = tk[1];
    }
    var mu = D.muF64(), vol = D.volF64(), R = D.corr();
    var wv = dep.vooPct, wq = 1 - wv;
    var ret = wv * mu[idxV] + wq * mu[idxQ];
    var varr = wv * wv * vol[idxV] * vol[idxV] + wq * wq * vol[idxQ] * vol[idxQ] + 2 * wv * wq * R[idxV][idxQ] * vol[idxV] * vol[idxQ];
    var v = Math.sqrt(varr);
    ds.innerHTML =
      card('Blend return', fmtPct(ret, 1), labV + '/' + labQ) +
      card('Blend vol', fmtPct(v, 1), '') +
      card('Sharpe', ((ret - D.config.rfAnnual) / v).toFixed(2), 'rf-adj') +
      card('Deploy', fmtMoney(dep.amount * dep.vooPct) + ' / ' + fmtMoney(dep.amount * (1 - dep.vooPct)), labV + ' / ' + labQ);
  }

  // -------------------------------------------------------------------------
  // SETTINGS
  // -------------------------------------------------------------------------
  function renderSettings() {
    $('cPalette').value = D.config.palette;
    $('cRf').value = D.config.rfAnnual; $('vRf').textContent = fmtPct(D.config.rfAnnual, 1);
    $('cConf').value = D.config.varConf; $('vConf').textContent = fmtPct(D.config.varConf, 0);
  }

  // -------------------------------------------------------------------------
  // TAB ROUTING
  // -------------------------------------------------------------------------
  var TAB_RENDER = {
    'panel-positions': renderPositions,
    'panel-allocation': renderAllocation,
    'panel-optimize': renderOptimize,
    'panel-risk': renderRisk,
    'panel-plan': renderPlan,
    'panel-settings': renderSettings,
  };
  function activeTabPanel() {
    var sel = document.querySelector('.tabpanel.active');
    return sel ? sel.id : 'panel-positions';
  }
  function renderActiveTab() {
    var fn = TAB_RENDER[activeTabPanel()];
    if (fn) fn();
  }
  function selectTab(tabBtn) {
    var tabs = document.querySelectorAll('nav.tabs button');
    Array.prototype.forEach.call(tabs, function (t) {
      var on = t === tabBtn;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
    });
    var panelId = tabBtn.getAttribute('aria-controls');
    Array.prototype.forEach.call(document.querySelectorAll('.tabpanel'), function (p) {
      p.classList.toggle('active', p.id === panelId);
    });
    renderActiveTab();
  }

  // -------------------------------------------------------------------------
  // WIRING
  // -------------------------------------------------------------------------
  var debounceTimer = null;
  function debounce(fn) { clearTimeout(debounceTimer); debounceTimer = setTimeout(fn, 60); }

  function wireTabs() {
    var tabs = Array.prototype.slice.call(document.querySelectorAll('nav.tabs button'));
    tabs.forEach(function (t, idx) {
      t.addEventListener('click', function () { selectTab(t); });
      // roving tabindex + arrow-key nav (WAI-ARIA tabs pattern)
      t.addEventListener('keydown', function (e) {
        var dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!dir) return;
        e.preventDefault();
        var next = tabs[(idx + dir + tabs.length) % tabs.length];
        next.focus(); selectTab(next);
      });
    });
  }

  function wirePlanControls() {
    function bind(id, fn) { $(id).addEventListener('input', function () { fn(parseFloat(this.value)); debounce(renderPlan); }); }
    bind('sInit', function (v) { D.plan.initial = v; });
    bind('sContrib', function (v) { D.plan.contribAnnual = v; });
    bind('sYears', function (v) { D.plan.years = v; });
    bind('sTarget', function (v) { D.plan.target = v; });
    $('sEngine').addEventListener('change', function () { D.plan.fatTailDF = parseInt(this.value, 10); renderPlan(); });
    $('sReal').addEventListener('change', function () { D.plan.realTerms = this.checked; renderPlan(); });
    $('sDeploy').addEventListener('input', function () { D.deployment.vooPct = parseFloat(this.value); renderDeployment(); });
  }

  function wireOptimize() {
    $('shrinkSlider').addEventListener('input', function () {
      D.config.shrinkDelta = parseFloat(this.value);
      $('shrinkVal').textContent = D.config.shrinkDelta.toFixed(2);
      debounce(renderOptimize);
    });
  }

  // ---- Live price refresh (optional; graceful degradation) ----------------
  function wirePriceRefresh() {
    var btn = $('refreshBtn'), status = $('priceStatus');
    if (!btn) return;
    // On file://, label the button as unavailable up front (honest UX).
    if (typeof QDPrices !== 'undefined' && QDPrices.isFileProtocol()) {
      btn.disabled = true;
      btn.title = 'Live prices need the page served over http(s). See README → hosting.';
      if (status) status.textContent = 'Live prices are available when QuantDesk is hosted online (not from a file). Everything else works offline.';
    }
    btn.addEventListener('click', function () {
      if (typeof QDPrices === 'undefined') return;
      var tickers = D.holdings.map(function (h) { return h.ticker; });
      btn.disabled = true; var oldLabel = btn.textContent; btn.textContent = '↻ Refreshing…';
      if (status) status.textContent = 'Fetching ' + tickers.length + ' quotes…';
      QDPrices.refresh(tickers, {
        onProgress: function (done, total) { if (status) status.textContent = 'Fetching quotes… ' + done + '/' + total; },
      }).then(function (res) {
        // apply updated prices to holdings
        res.updated.forEach(function (u) {
          var h = D.holdings.filter(function (x) { return x.ticker === u.ticker; })[0];
          if (h) h.price = u.price;
        });
        btn.disabled = false; btn.textContent = oldLabel;
        if (status) status.textContent = QDPrices.statusMessage(res);
        announce(QDPrices.statusMessage(res));
        if (res.updated.length) recompute();
      });
    });
  }

  // ---- aria-live announcer (offscreen region created lazily) --------------
  var _liveRegion = null;
  function announce(msg) {
    if (!_liveRegion) {
      _liveRegion = document.createElement('div');
      _liveRegion.setAttribute('aria-live', 'polite');
      _liveRegion.className = 'visually-hidden';
      document.body.appendChild(_liveRegion);
    }
    _liveRegion.textContent = '';                 // reset so repeats re-announce
    setTimeout(function () { _liveRegion.textContent = msg; }, 30);
  }

  // ---- Add-a-stock: offline autocomplete + add/remove ---------------------
  function wireAddRemove() {
    var input = $('addTicker'), list = $('acList'), form = $('addForm');
    if (!input || !list || !form) return;
    var matches = [], active = -1;

    function close() { list.hidden = true; list.innerHTML = ''; active = -1; input.setAttribute('aria-expanded', 'false'); }
    function highlight(sym, q) {
      var i = sym.indexOf(q.toUpperCase());
      if (i < 0) return sym;
      return sym.slice(0, i) + '<mark>' + sym.slice(i, i + q.length) + '</mark>' + sym.slice(i + q.length);
    }
    function open(q) {
      matches = (typeof QDUniverse !== 'undefined') ? QDUniverse.search(q, 8) : [];
      if (!matches.length) { close(); return; }
      list.innerHTML = matches.map(function (m, idx) {
        return '<li class="ac-item" role="option" id="ac-' + idx + '" data-idx="' + idx + '" aria-selected="false">' +
          '<span class="sym">' + highlight(m.ticker, q) + '</span>' +
          '<span class="nm">' + m.name + '</span>' +
          '<span class="sec">' + m.sector + '</span></li>';
      }).join('');
      list.hidden = false; active = -1; input.setAttribute('aria-expanded', 'true');
      Array.prototype.forEach.call(list.querySelectorAll('.ac-item'), function (li) {
        li.addEventListener('mousedown', function (e) { e.preventDefault(); choose(+li.getAttribute('data-idx')); });
      });
    }
    function setActive(i) {
      var items = list.querySelectorAll('.ac-item');
      if (!items.length) return;
      active = (i + items.length) % items.length;
      Array.prototype.forEach.call(items, function (li, idx) {
        var on = idx === active;
        li.classList.toggle('active', on);
        li.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      input.setAttribute('aria-activedescendant', 'ac-' + active);
    }
    function choose(idx) {
      var m = matches[idx]; if (!m) return;
      addByTicker(m.ticker);
      input.value = ''; close();
    }
    function addByTicker(sym) {
      sym = String(sym || input.value).toUpperCase().trim();
      if (!sym) return;
      var meta = (typeof QDUniverse !== 'undefined') ? QDUniverse.get(sym) : null;
      var before = D.holdings.length;
      var h = D.addHolding(meta ? {
        ticker: meta.ticker, name: meta.name, sector: meta.sector,
        expReturn: meta.expReturn, vol: meta.vol, shares: 0, price: 100,
      } : { ticker: sym });            // arbitrary symbol → defaults
      if (D.holdings.length === before) {
        announce(sym + ' is already in your portfolio.');
        $('addHint').textContent = sym + ' already added';
      } else {
        announce(sym + ' added' + (meta ? '' : ' (unknown ticker — using default assumptions)') + '. ' + D.holdings.length + ' holdings. Set its share count in the blotter.');
        $('addHint').textContent = (typeof QDUniverse !== 'undefined' ? QDUniverse.count : 0) + ' tickers offline · or type any symbol';
        recompute();
      }
    }

    input.addEventListener('input', function () { var q = input.value.trim(); if (q) open(q); else close(); });
    input.addEventListener('keydown', function (e) {
      if (list.hidden) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive(active + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
      else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); choose(active); }
      else if (e.key === 'Escape') { close(); }
    });
    input.addEventListener('blur', function () { setTimeout(close, 150); });   // allow click
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (active >= 0 && !list.hidden) choose(active);
      else addByTicker();
    });
  }

  function wireSettings() {
    $('cPalette').addEventListener('change', function () {
      D.config.palette = this.value;
      document.body.setAttribute('data-palette', this.value);
      C.setPalette(this.value);
      renderActiveTab();
    });
    $('cRf').addEventListener('input', function () { D.config.rfAnnual = parseFloat(this.value); $('vRf').textContent = fmtPct(D.config.rfAnnual, 1); debounce(recompute); });
    $('cConf').addEventListener('input', function () { D.config.varConf = parseFloat(this.value); $('vConf').textContent = fmtPct(D.config.varConf, 0); debounce(renderRisk); });
    $('btnSave').addEventListener('click', function () {
      var ok = D.save();
      $('saveStatus').textContent = ok ? 'Saved to this browser ✓' : 'Storage unavailable (file:// / private mode) — edits stay in memory only.';
    });
    $('btnReset').addEventListener('click', function () {
      D.reset();
      $('saveStatus').textContent = 'Defaults restored on next reload.';
      location.reload();
    });
  }

  // -------------------------------------------------------------------------
  // INIT
  // -------------------------------------------------------------------------
  function init() {
    D.load();                                   // restore saved scenario if any
    document.body.setAttribute('data-palette', D.config.palette);
    C.setPalette(D.config.palette);
    wireTabs();
    wirePlanControls();
    wireOptimize();
    wireSettings();
    wireAddRemove();
    wirePriceRefresh();
    // initial slider value sync that doesn't depend on a tab being open
    $('shrinkSlider').value = D.config.shrinkDelta;
    $('shrinkVal').textContent = D.config.shrinkDelta.toFixed(2);
    recompute();
    // deep-link: #optimize / #plan etc. selects that tab on load
    var hash = (location.hash || '').replace('#', '');
    if (hash) { var deepTab = $('tab-' + hash); if (deepTab) selectTab(deepTab); }
    window.addEventListener('hashchange', function () {
      var h = (location.hash || '').replace('#', ''); var t = $('tab-' + h); if (t) selectTab(t);
    });
    // repaint charts on resize (debounced) so HiDPI stays crisp
    window.addEventListener('resize', function () { debounce(renderActiveTab); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // expose for debugging / console exploration
  window.QDApp = { recompute: recompute, state: state };
})();
