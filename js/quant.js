/*
 * QuantDesk — quant.js
 * ====================
 * Portfolio analytics engine built on QDNum. Pure JS, dual-export (browser + jsc).
 *
 * Conventions (these are the bugs people actually hit, so they're stated loudly):
 *   - Expected returns `mu` and vols `sigma` passed to the optimizer are ANNUAL,
 *     in decimal (0.10 = 10%). Covariance is therefore an ANNUAL covariance.
 *   - Risk-free rate `rf` is annual decimal.
 *   - Return SERIES passed to metrics are PERIODIC simple returns (e.g. daily).
 *     Annualization uses `periodsPerYear` (252 trading days by default).
 *   - Sharpe/Sortino are computed on periodic excess returns then annualized by
 *     sqrt(periodsPerYear) — NOT by annualizing mean and vol separately with
 *     different conventions (a classic inconsistency).
 */
var QDQuant = (function () {
  'use strict';
  var N = (typeof QDNum !== 'undefined') ? QDNum : (typeof require !== 'undefined' ? require('./numerics.js') : null);
  if (!N) throw new Error('QDQuant requires QDNum (numerics.js) to be loaded first');

  // ===========================================================================
  // PORTFOLIO-LEVEL MOMENTS
  // ===========================================================================
  // Expected portfolio return = wᵀ μ
  function portfolioReturn(w, mu) { return N.dot(w, mu); }
  // Portfolio variance = wᵀ Σ w ; vol = sqrt(variance)
  function portfolioVariance(w, cov) { return N.quadForm(cov, w); }
  function portfolioVol(w, cov) { return Math.sqrt(Math.max(0, portfolioVariance(w, cov))); }
  // Sharpe of a weight vector given annual μ, Σ, rf.
  function portfolioSharpe(w, mu, cov, rf) {
    rf = rf || 0;
    var vol = portfolioVol(w, cov);
    return vol === 0 ? 0 : (portfolioReturn(w, mu) - rf) / vol;
  }

  // ===========================================================================
  // CLOSED-FORM PORTFOLIOS (unconstrained: weights sum to 1, shorts allowed)
  // Reference: standard mean-variance algebra with Σ⁻¹.
  // ===========================================================================
  // Global minimum-variance portfolio: w = Σ⁻¹1 / (1ᵀ Σ⁻¹ 1)
  function globalMinVariance(cov) {
    var n = cov.length;
    var inv = N.inverse(cov);
    var ones = new Float64Array(n); for (var i = 0; i < n; i++) ones[i] = 1;
    var invOnes = N.matVec(inv, ones);
    var denom = N.dot(ones, invOnes);
    return N.scale(invOnes, 1 / denom);
  }
  // Tangency (max-Sharpe) portfolio with a risk-free asset:
  //   w ∝ Σ⁻¹ (μ − rf·1), normalized to sum 1.
  // Note: if every asset's excess return is negative this can produce a
  // degenerate/short solution — caller should prefer the long-only optimizer then.
  function tangencyPortfolio(mu, cov, rf) {
    rf = rf || 0;
    var n = cov.length;
    var inv = N.inverse(cov);
    var excess = new Float64Array(n); for (var i = 0; i < n; i++) excess[i] = mu[i] - rf;
    var raw = N.matVec(inv, excess);
    var s = N.sum(raw);
    if (Math.abs(s) < 1e-12) throw new Error('tangencyPortfolio: degenerate (excess returns sum near zero)');
    return N.scale(raw, 1 / s);
  }

  // ===========================================================================
  // LONG-ONLY OPTIMIZER (weights ≥ 0, sum = 1)
  // Closed-form can go short; real retail portfolios are long-only. We use a
  // projected-gradient ascent on Sharpe with simplex projection. Deterministic,
  // converges fast for the small N (≤ ~30) this app handles.
  // ===========================================================================
  // Euclidean projection of a vector onto the probability simplex {w≥0, Σw=1}.
  // Algorithm: Wang & Carreira-Perpiñán (2013), exact O(n log n).
  function projectToSimplex(v) {
    var n = v.length;
    var u = Float64Array.from(v).sort(function (a, b) { return b - a; }); // desc
    var cssv = 0, rho = -1, theta = 0;
    for (var i = 0; i < n; i++) {
      cssv += u[i];
      var t = (cssv - 1) / (i + 1);
      if (u[i] - t > 0) { rho = i; theta = t; }
    }
    var w = new Float64Array(n);
    for (var j = 0; j < n; j++) { var val = v[j] - theta; w[j] = val > 0 ? val : 0; }
    return w;
  }

  // Maximize Sharpe subject to long-only + fully-invested via projected gradient.
  // Returns {weights, ret, vol, sharpe, iterations}.
  function maxSharpeLongOnly(mu, cov, rf, opts) {
    rf = rf || 0;
    opts = opts || {};
    var n = mu.length;
    var iters = opts.iterations || 4000;
    var lr = opts.lr || 0.05;
    // start at equal weight
    var w = new Float64Array(n); for (var i = 0; i < n; i++) w[i] = 1 / n;
    var bestW = Float64Array.from(w), bestSharpe = portfolioSharpe(w, mu, cov, rf);

    function sharpeGrad(w) {
      // d/dw [ (wᵀμ − rf) / sqrt(wᵀΣw) ]
      var ret = portfolioReturn(w, mu);
      var varr = portfolioVariance(w, cov);
      var vol = Math.sqrt(Math.max(1e-18, varr));
      var Sw = N.matVec(cov, w);               // Σw
      var excess = ret - rf;
      var g = new Float64Array(n);
      for (var k = 0; k < n; k++) {
        // grad = (μ_k·vol − excess·(Σw)_k/vol) / vol²
        g[k] = (mu[k] * vol - excess * (Sw[k] / vol)) / (vol * vol);
      }
      return g;
    }

    for (var it = 0; it < iters; it++) {
      var g = sharpeGrad(w);
      var step = lr / (1 + it * 0.001);        // decaying step for stability
      var trial = new Float64Array(n);
      for (var m = 0; m < n; m++) trial[m] = w[m] + step * g[m];
      w = projectToSimplex(trial);
      var sh = portfolioSharpe(w, mu, cov, rf);
      if (sh > bestSharpe) { bestSharpe = sh; bestW = Float64Array.from(w); }
    }
    return {
      weights: bestW,
      ret: portfolioReturn(bestW, mu),
      vol: portfolioVol(bestW, cov),
      sharpe: bestSharpe,
      iterations: iters,
    };
  }

  // Minimum-variance long-only (projected gradient DESCENT on variance).
  function minVarLongOnly(cov, opts) {
    opts = opts || {};
    var n = cov.length;
    var iters = opts.iterations || 3000;
    var lr = opts.lr || 0.1;
    var w = new Float64Array(n); for (var i = 0; i < n; i++) w[i] = 1 / n;
    var bestW = Float64Array.from(w), bestVar = portfolioVariance(w, cov);
    for (var it = 0; it < iters; it++) {
      var grad = N.scale(N.matVec(cov, w), 2);  // d/dw wᵀΣw = 2Σw
      var step = lr / (1 + it * 0.001);
      var trial = new Float64Array(n);
      for (var k = 0; k < n; k++) trial[k] = w[k] - step * grad[k];
      w = projectToSimplex(trial);
      var v = portfolioVariance(w, cov);
      if (v < bestVar) { bestVar = v; bestW = Float64Array.from(w); }
    }
    return { weights: bestW, vol: Math.sqrt(Math.max(0, bestVar)), variance: bestVar };
  }

  // ===========================================================================
  // EFFICIENT FRONTIER
  // Two complementary views:
  //  (a) frontierLongOnly: target-return sweep, each point min-variance long-only.
  //  (b) randomPortfolios: Monte-Carlo cloud (Dirichlet-ish) for the scatter plot.
  // ===========================================================================
  // For a target return, minimize variance s.t. long-only & sum=1 via penalty
  // on the return constraint inside projected-gradient descent.
  function minVarForTargetReturn(mu, cov, target, opts) {
    opts = opts || {};
    var n = mu.length;
    var iters = opts.iterations || 2500;
    var lr = opts.lr || 0.08;
    var penalty = opts.penalty || 50;          // weight on (wᵀμ − target)²
    var w = new Float64Array(n); for (var i = 0; i < n; i++) w[i] = 1 / n;
    var best = null, bestObj = Infinity;
    for (var it = 0; it < iters; it++) {
      var Sw = N.matVec(cov, w);
      var ret = portfolioReturn(w, mu);
      var rdiff = ret - target;
      var grad = new Float64Array(n);
      for (var k = 0; k < n; k++) grad[k] = 2 * Sw[k] + 2 * penalty * rdiff * mu[k];
      var step = lr / (1 + it * 0.001);
      var trial = new Float64Array(n);
      for (var m = 0; m < n; m++) trial[m] = w[m] - step * grad[m];
      w = projectToSimplex(trial);
      var vv = portfolioVariance(w, cov);
      var obj = vv + penalty * Math.pow(portfolioReturn(w, mu) - target, 2);
      if (obj < bestObj) { bestObj = obj; best = Float64Array.from(w); }
    }
    return {
      weights: best,
      ret: portfolioReturn(best, mu),
      vol: portfolioVol(best, cov),
    };
  }

  function frontierLongOnly(mu, cov, rf, points) {
    points = points || 40;
    var n = mu.length;
    // span targets from min asset return to max asset return
    var lo = Infinity, hi = -Infinity;
    for (var i = 0; i < n; i++) { if (mu[i] < lo) lo = mu[i]; if (mu[i] > hi) hi = mu[i]; }
    var out = [];
    for (var p = 0; p < points; p++) {
      var target = lo + (hi - lo) * (p / (points - 1));
      var pt = minVarForTargetReturn(mu, cov, target);
      out.push({ ret: pt.ret, vol: pt.vol, sharpe: pt.vol > 0 ? (pt.ret - rf) / pt.vol : 0, weights: pt.weights });
    }
    // sort by vol so the frontier line draws cleanly
    out.sort(function (a, b) { return a.vol - b.vol; });
    return out;
  }

  // Random long-only portfolios for the scatter cloud. Uses exponential trick
  // to sample roughly uniformly over the simplex (Dirichlet(1,...,1)).
  function randomPortfolios(mu, cov, rf, count, seed) {
    rf = rf || 0;
    var n = mu.length;
    var rng = N.RNG(seed == null ? 1 : seed);
    var pts = [];
    for (var c = 0; c < count; c++) {
      var w = new Float64Array(n), s = 0;
      for (var i = 0; i < n; i++) { var e = -Math.log(1 - rng.uniform()); w[i] = e; s += e; }
      for (var k = 0; k < n; k++) w[k] /= s;
      var ret = portfolioReturn(w, mu), vol = portfolioVol(w, cov);
      pts.push({ ret: ret, vol: vol, sharpe: vol > 0 ? (ret - rf) / vol : 0, weights: w });
    }
    return pts;
  }

  // ===========================================================================
  // CLOSED-FORM TWO-FUND FRONTIER (unconstrained, shorts allowed)
  // Exact Markowitz algebra. Given Σ⁻¹, μ, 1:
  //   A = 1ᵀΣ⁻¹1 , B = 1ᵀΣ⁻¹μ , C = μᵀΣ⁻¹μ , D = AC − B²
  // For a target mean m*, the min-variance frontier portfolio has
  //   variance σ²(m*) = (A·m*² − 2B·m* + C) / D
  // GMV sits at m* = B/A. This is the EXACT frontier (no optimizer error), which
  // lets us draw the smooth hyperbola and assert exact reference values in tests.
  // ===========================================================================
  function frontierScalars(mu, cov) {
    var n = cov.length;
    var inv = N.inverse(cov);
    var ones = new Float64Array(n); for (var i = 0; i < n; i++) ones[i] = 1;
    var invOnes = N.matVec(inv, ones);
    var invMu = N.matVec(inv, mu);
    var A = N.dot(ones, invOnes);
    var B = N.dot(ones, invMu);
    var C = N.dot(mu, invMu);
    var D = A * C - B * B;
    return { A: A, B: B, C: C, D: D, gmvReturn: B / A, gmvVariance: 1 / A };
  }
  // Variance of the frontier portfolio achieving expected return m* (closed form).
  function frontierVarianceForReturn(sc, m) {
    return (sc.A * m * m - 2 * sc.B * m + sc.C) / sc.D;
  }
  // Sample points along the exact unconstrained frontier between two return bounds.
  function frontierCurve(mu, cov, loRet, hiRet, points) {
    points = points || 60;
    var sc = frontierScalars(mu, cov);
    var out = [];
    for (var p = 0; p < points; p++) {
      var m = loRet + (hiRet - loRet) * (p / (points - 1));
      var v = frontierVarianceForReturn(sc, m);
      out.push({ ret: m, vol: Math.sqrt(Math.max(0, v)) });
    }
    return out;
  }

  // ===========================================================================
  // DIVERSIFICATION DIAGNOSTICS
  // ===========================================================================
  // Effective number of holdings (inverse Herfindahl): 1 / Σ wᵢ².
  // Equals N for equal weights, →1 for a single dominant position.
  function effectiveHoldingsHHI(weights) {
    var s = 0; for (var i = 0; i < weights.length; i++) s += weights[i] * weights[i];
    return s === 0 ? 0 : 1 / s;
  }
  // Correlation-adjusted effective bets: the diversification ratio squared.
  //   DR = (Σ wᵢσᵢ) / σ_portfolio  ;  we report DR (≥1; =1 means no diversification).
  // This is the honest number for a highly-correlated book — it collapses toward
  // 1 when everything moves together, even if HHI looks diversified.
  function diversificationRatio(weights, cov) {
    var n = weights.length;
    var weightedVol = 0;
    for (var i = 0; i < n; i++) weightedVol += weights[i] * Math.sqrt(cov[i][i]);
    var portVol = portfolioVol(weights, cov);
    return portVol === 0 ? 0 : weightedVol / portVol;
  }

  // ===========================================================================
  // GOAL-SEEK — the "honesty" reframe. When P(reach target) is low, answer the
  // actionable question instead: how much more must you contribute, or how many
  // more years, to hit the goal on the MEDIAN path?
  // Uses a deterministic future-value model with MONTHLY compounding to stay
  // internally consistent with the simulator's monthly stepping.
  // ===========================================================================
  // FV of initial P plus monthly contribution c over `years` at annual return r.
  // Uses CONTINUOUS month count (no rounding) so FV is monotone-continuous in
  // `years` — this is what makes requiredYears() solvable to the target exactly
  // (a rounded month count makes FV a step function that the solver can't hit).
  function futureValueMonthly(P, cMonthly, annualReturn, years) {
    var iM = Math.pow(1 + annualReturn, 1 / 12) - 1;   // monthly rate
    var nM = years * 12;
    if (Math.abs(iM) < 1e-12) return P + cMonthly * nM;
    var grow = Math.pow(1 + iM, nM);
    return P * grow + cMonthly * ((grow - 1) / iM);
  }
  // Required MONTHLY contribution to reach `target` from `initial` over `years`.
  function requiredMonthlyContribution(initial, target, annualReturn, years) {
    var iM = Math.pow(1 + annualReturn, 1 / 12) - 1;
    var nM = years * 12;
    var grow = Math.pow(1 + iM, nM);
    var fvInitial = initial * grow;
    if (target <= fvInitial) return 0;                 // already gets there
    if (Math.abs(iM) < 1e-12) return (target - initial) / nM;
    return (target - fvInitial) * iM / (grow - 1);
  }
  // Required YEARS to reach target given fixed monthly contribution (bisection;
  // returns Infinity if unreachable, e.g. zero/negative growth & contributions).
  function requiredYears(initial, target, monthlyContribution, annualReturn) {
    if (target <= initial) return 0;
    var lo = 0, hi = 100;
    if (futureValueMonthly(initial, monthlyContribution, annualReturn, hi) < target) return Infinity;
    for (var iter = 0; iter < 200; iter++) {
      var mid = (lo + hi) / 2;
      if (futureValueMonthly(initial, monthlyContribution, annualReturn, mid) < target) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }
  // Median annual growth of a lognormal whose ARITHMETIC mean return is `mu` and
  // whose annual variance is `var`. The simulator draws lognormal steps, so its
  // terminal MEDIAN grows at this rate, NOT at (1+mu). Using this for the
  // deterministic projection keeps goalSeek consistent with the MC median fan it
  // sits beside (compounding the arithmetic mean would overstate the median by
  // the variance-drag factor — large for a ~30%-vol book).
  //   median growth = (1+mu) / sqrt(1 + var/(1+mu)^2)   (per year)
  function medianAnnualReturn(arithReturn, annualVol) {
    if (!annualVol) return arithReturn;
    var onePlus = 1 + arithReturn;
    var med = onePlus / Math.sqrt(1 + (annualVol * annualVol) / (onePlus * onePlus));
    return med - 1;
  }
  // Bundle: given the FIRE scenario, report the deterministic-median feasibility
  // and the two levers. Pass annualVol to make `deterministicFinal` the MEDIAN
  // path (consistent with simulateFIRE); omit it to fall back to the mean path.
  function goalSeek(params) {
    var initial = params.initial || 0;
    var target = params.target || 0;
    var years = params.years || 0;
    // Use the median growth rate when vol is supplied so this matches the MC P50.
    var medR = medianAnnualReturn(params.annualReturn, params.annualVol);
    var monthly = params.contribMonthly != null ? params.contribMonthly : (params.contribAnnual || 0) / 12;
    var fvMedian = futureValueMonthly(initial, monthly, medR, years);
    return {
      medianAnnualReturn: medR,
      deterministicFinal: fvMedian,
      reachesTarget: fvMedian >= target,
      gap: target - fvMedian,
      requiredMonthly: requiredMonthlyContribution(initial, target, medR, years),
      requiredYears: requiredYears(initial, target, monthly, medR),
      currentMonthly: monthly,
      annualReturn: params.annualReturn,
    };
  }

  // ===========================================================================
  // RISK / RETURN METRICS on a periodic simple-return series.
  // ===========================================================================
  // Convert a price series to periodic simple returns.
  function pricesToReturns(prices) {
    var out = new Float64Array(prices.length - 1);
    for (var i = 1; i < prices.length; i++) out[i - 1] = prices[i] / prices[i - 1] - 1;
    return out;
  }
  // Cumulative growth of $1 (equity curve) from a return series.
  function equityCurve(returns, start) {
    start = start == null ? 1 : start;
    var curve = new Float64Array(returns.length + 1);
    curve[0] = start;
    for (var i = 0; i < returns.length; i++) curve[i + 1] = curve[i] * (1 + returns[i]);
    return curve;
  }
  // Annualized return (geometric / CAGR) from a periodic series.
  function annualizedReturn(returns, periodsPerYear) {
    periodsPerYear = periodsPerYear || 252;
    var growth = 1;
    for (var i = 0; i < returns.length; i++) growth *= (1 + returns[i]);
    var years = returns.length / periodsPerYear;
    if (years <= 0) return 0;
    return Math.pow(growth, 1 / years) - 1;
  }
  // Annualized volatility = periodic std × sqrt(periodsPerYear).
  function annualizedVol(returns, periodsPerYear) {
    periodsPerYear = periodsPerYear || 252;
    return N.std(returns, 1) * Math.sqrt(periodsPerYear);
  }
  // Annualized Sharpe from periodic returns and an ANNUAL rf.
  function sharpeRatio(returns, rfAnnual, periodsPerYear) {
    periodsPerYear = periodsPerYear || 252;
    rfAnnual = rfAnnual || 0;
    var rfPeriod = Math.pow(1 + rfAnnual, 1 / periodsPerYear) - 1;
    var excess = new Float64Array(returns.length);
    for (var i = 0; i < returns.length; i++) excess[i] = returns[i] - rfPeriod;
    var sd = N.std(excess, 1);
    if (sd === 0) return 0;
    return (N.mean(excess) / sd) * Math.sqrt(periodsPerYear);
  }
  // Sortino: like Sharpe but denominator is downside deviation vs a MAR (annual).
  function sortinoRatio(returns, rfAnnual, periodsPerYear, marAnnual) {
    periodsPerYear = periodsPerYear || 252;
    rfAnnual = rfAnnual || 0;
    var marPeriod = Math.pow(1 + (marAnnual == null ? rfAnnual : marAnnual), 1 / periodsPerYear) - 1;
    var rfPeriod = Math.pow(1 + rfAnnual, 1 / periodsPerYear) - 1;
    var meanExcess = N.mean(returns) - rfPeriod;
    // downside deviation: sqrt(mean of min(0, r − MAR)²) — denominator uses N, not N−1.
    var acc = 0, cnt = returns.length;
    for (var i = 0; i < cnt; i++) { var d = Math.min(0, returns[i] - marPeriod); acc += d * d; }
    var dd = Math.sqrt(acc / cnt);
    if (dd === 0) return 0;
    return (meanExcess / dd) * Math.sqrt(periodsPerYear);
  }
  // Maximum drawdown from a return series. Returns {maxDrawdown (negative), peakIdx, troughIdx}.
  function maxDrawdown(returns) {
    var curve = equityCurve(returns);
    var peak = curve[0], peakIdx = 0, maxDD = 0, mddPeak = 0, mddTrough = 0;
    for (var i = 0; i < curve.length; i++) {
      if (curve[i] > peak) { peak = curve[i]; peakIdx = i; }
      var dd = curve[i] / peak - 1;            // ≤ 0
      if (dd < maxDD) { maxDD = dd; mddPeak = peakIdx; mddTrough = i; }
    }
    return { maxDrawdown: maxDD, peakIdx: mddPeak, troughIdx: mddTrough };
  }
  // Calmar = annualized return / |max drawdown|.
  function calmarRatio(returns, periodsPerYear) {
    var mdd = Math.abs(maxDrawdown(returns).maxDrawdown);
    if (mdd === 0) return 0;
    return annualizedReturn(returns, periodsPerYear) / mdd;
  }
  // Beta & alpha (annualized) vs a benchmark return series (same length).
  // beta = cov(r, b)/var(b); alpha_annual = (mean(r) − rfP) − beta·(mean(b) − rfP), annualized ×ppy.
  function betaAlpha(returns, benchmark, rfAnnual, periodsPerYear) {
    periodsPerYear = periodsPerYear || 252;
    rfAnnual = rfAnnual || 0;
    var n = Math.min(returns.length, benchmark.length);
    var rfPeriod = Math.pow(1 + rfAnnual, 1 / periodsPerYear) - 1;
    var mr = 0, mb = 0;
    for (var i = 0; i < n; i++) { mr += returns[i]; mb += benchmark[i]; }
    mr /= n; mb /= n;
    var cov = 0, varb = 0;
    for (var j = 0; j < n; j++) { var db = benchmark[j] - mb; cov += (returns[j] - mr) * db; varb += db * db; }
    cov /= (n - 1); varb /= (n - 1);
    var beta = varb === 0 ? 0 : cov / varb;
    var alphaPeriod = (mr - rfPeriod) - beta * (mb - rfPeriod);
    return { beta: beta, alpha: alphaPeriod * periodsPerYear };
  }

  // ===========================================================================
  // VALUE-AT-RISK & EXPECTED SHORTFALL
  // Sign convention: VaR/ES returned as POSITIVE numbers = magnitude of loss at
  // the given confidence (e.g. 0.95). All on the periodic-return horizon.
  // ===========================================================================
  // Historical VaR: the (1−conf) empirical quantile of returns, sign-flipped.
  function historicalVaR(returns, conf) {
    conf = conf || 0.95;
    var qLoss = N.quantile(returns, 1 - conf);   // a low (often negative) return
    return -qLoss;
  }
  // Historical Expected Shortfall (CVaR). Pinned estimator: average of the
  //   k = ceil(α·N)  WORST observations (α = 1−conf). This guarantees CVaR ≥ VaR
  // on every sample (the bug with "≤ interpolated quantile" is that the count of
  // points averaged is sample-dependent and can make CVaR understate VaR on tiny
  // tails). Averaging a fixed count of the worst order statistics is the standard
  // Acerbi-Tasche estimator and is monotone with VaR by construction.
  function historicalCVaR(returns, conf) {
    conf = conf || 0.95;
    var n = returns.length;
    if (n === 0) return NaN;
    var sorted = Array.prototype.slice.call(returns).sort(function (a, b) { return a - b; });
    // k = ceil(α·N) worst observations. The −1e-9 guard prevents IEEE-754 drift
    // (e.g. 0.05·20 = 1.0000000000000002) from bumping an exact integer up to k+1.
    var k = Math.max(1, Math.ceil((1 - conf) * n - 1e-9));
    var sum = 0;
    for (var i = 0; i < k; i++) sum += sorted[i];
    return -(sum / k);                                 // positive loss magnitude
  }
  // Parametric (Gaussian) VaR: −(μ + zα·σ), zα = Φ⁻¹(1−conf) (negative).
  function parametricVaR(returns, conf) {
    conf = conf || 0.95;
    var mu = N.mean(returns), sd = N.std(returns, 1);
    var z = N.normInv(1 - conf);                 // negative
    return -(mu + z * sd);
  }
  // Parametric Gaussian ES: −(μ − σ·φ(zα)/(1−conf)).
  function parametricCVaR(returns, conf) {
    conf = conf || 0.95;
    var mu = N.mean(returns), sd = N.std(returns, 1);
    var alpha = 1 - conf;
    var z = N.normInv(alpha);
    var pdf = Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
    return -(mu - sd * pdf / alpha);
  }
  // Cornish-Fisher (modified) VaR — adjusts the Gaussian quantile for skew &
  // excess kurtosis. Better for fat-tailed return series. Uses BIAS-CORRECTED
  // (Fisher-Pearson) sample skew/kurtosis, which matters at the small n a retail
  // user pastes (monthly, n≈12–60); population moments understate the tail.
  function cornishFisherVaR(returns, conf) {
    conf = conf || 0.95;
    var mu = N.mean(returns), sd = N.std(returns, 1);
    var S = N.sampleSkewness(returns), K = N.sampleExcessKurtosis(returns);
    var z = N.normInv(1 - conf);
    var zCF = z
      + (1 / 6) * (z * z - 1) * S
      + (1 / 24) * (z * z * z - 3 * z) * K
      - (1 / 36) * (2 * z * z * z - 5 * z) * S * S;
    return -(mu + zCF * sd);
  }

  // ===========================================================================
  // FULL METRIC BUNDLE for a return series — what the dashboard displays.
  // ===========================================================================
  function metricsBundle(returns, opts) {
    opts = opts || {};
    var ppy = opts.periodsPerYear || 252;
    var rf = opts.rfAnnual || 0;
    var conf = opts.varConf || 0.95;
    var bundle = {
      n: returns.length,
      annReturn: annualizedReturn(returns, ppy),
      annVol: annualizedVol(returns, ppy),
      sharpe: sharpeRatio(returns, rf, ppy),
      sortino: sortinoRatio(returns, rf, ppy),
      calmar: calmarRatio(returns, ppy),
      maxDrawdown: maxDrawdown(returns).maxDrawdown,
      varHist: historicalVaR(returns, conf),
      cvarHist: historicalCVaR(returns, conf),
      varGauss: parametricVaR(returns, conf),
      varCornishFisher: cornishFisherVaR(returns, conf),
      skew: N.skewness(returns),
      excessKurtosis: N.excessKurtosis(returns),
      varConf: conf,
    };
    if (opts.benchmark) {
      var ba = betaAlpha(returns, opts.benchmark, rf, ppy);
      bundle.beta = ba.beta; bundle.alpha = ba.alpha;
    }
    return bundle;
  }

  // ===========================================================================
  // MONTE CARLO — FIRE accumulation + withdrawal simulator.
  // Multi-asset, Cholesky-correlated, with periodic contributions, inflation,
  // and optional fat tails (Student-t). Reports the full path distribution.
  // ===========================================================================
  /*
   * params = {
   *   weights:        Float64Array,   // portfolio weights (sum 1)
   *   mu:             Float64Array,   // ANNUAL expected simple returns per asset
   *   cov:            number[][],     // ANNUAL covariance matrix
   *   initial:        number,         // starting net worth ($)
   *   contribAnnual:  number,         // contribution per year during accumulation ($)
   *   years:          number,         // horizon
   *   stepsPerYear:   number,         // 12 = monthly (default), 1 = annual
   *   paths:          number,         // # simulated paths
   *   seed:           number,
   *   inflation:      number,         // annual inflation for real-terms (default 0.025)
   *   realTerms:      boolean,        // if true, deflate to today's dollars
   *   target:         number,         // goal net worth for P(success)
   *   withdrawalRate: number,         // annual withdrawal as frac of balance-at-retirement (4% rule). 0 = pure accumulation
   *   retireAtYear:   number,         // when contributions stop & withdrawals begin (default = years, i.e. accumulation only)
   *   fatTailDF:      number,         // if set, draws are Student-t with this dof instead of Gaussian
   * }
   */
  function simulateFIRE(params) {
    var weights = params.weights;
    var mu = params.mu;
    var cov = params.cov;
    var initial = params.initial || 0;
    var contribAnnual = params.contribAnnual || 0;
    var years = params.years || 20;
    var spy = params.stepsPerYear || 12;
    var paths = params.paths || 2000;
    var seed = params.seed == null ? 12345 : params.seed;
    var inflation = params.inflation == null ? 0.025 : params.inflation;
    var realTerms = !!params.realTerms;
    var target = params.target || 0;
    var wRate = params.withdrawalRate || 0;
    var retireAtYear = params.retireAtYear == null ? years : params.retireAtYear;
    var fatTailDF = params.fatTailDF || 0;

    var nAssets = weights.length;
    var totalSteps = Math.round(years * spy);
    var retireStep = Math.round(retireAtYear * spy);

    // Per-step portfolio drift & vol from annual asset moments + weights.
    // Portfolio annual mean & vol:
    var portMuAnnual = N.dot(weights, mu);
    var portVarAnnual = N.quadForm(cov, weights);
    var portVolAnnual = Math.sqrt(Math.max(0, portVarAnnual));

    // We simulate the PORTFOLIO return directly (1-D) using its aggregate
    // mean/vol — correlations are already baked into portVar via wᵀΣw. We map the
    // arithmetic annual moments (μ, σ²) onto lognormal step params so the
    // simulated arithmetic mean is unbiased (E[annual growth] = 1+μ exactly):
    //   per-step log vol   sigmaL = sqrt(ln(1 + σ²/(1+μ)²)) / sqrt(spy)
    //   per-step log mean  muL    = (ln(1+μ) − ½·sigmaL²·spy) / spy
    var sigmaL = Math.sqrt(Math.log(1 + portVarAnnual / Math.pow(1 + portMuAnnual, 2))) / Math.sqrt(spy);
    var muL = (Math.log(1 + portMuAnnual) - 0.5 * sigmaL * sigmaL * spy) / spy;

    var contribPerStep = contribAnnual / spy;
    var inflStep = Math.pow(1 + inflation, 1 / spy);

    var rng = N.RNG(seed);
    // Record per-step balances for ALL paths to build percentile fans.
    // Memory: paths × (totalSteps+1) Float64 — fine for a few thousand × few hundred.
    var balances = new Array(totalSteps + 1);
    for (var s = 0; s <= totalSteps; s++) balances[s] = new Float64Array(paths);

    var finalVals = new Float64Array(paths);
    var successes = 0;
    var ruinCount = 0;                 // ran out of money during withdrawal

    // Fat-tail draws now route through QDNum.studentTStandardized (unit variance
    // at the primitive level), so no scaling is needed here.

    for (var p = 0; p < paths; p++) {
      // `bal` is ALWAYS nominal inside the loop; deflation happens only at store
      // time (for display). Keeping the mechanics nominal avoids mixing real and
      // nominal dollars in the contribution/withdrawal arithmetic.
      var bal = initial;
      balances[0][p] = bal;
      var cumInfl = 1;
      var cumInflAtRetire = 1;       // inflation factor captured at retirement
      var balNomAtRetire = bal;      // NOMINAL balance captured at retirement
      var ruined = false;
      for (var step = 1; step <= totalSteps; step++) {
        cumInfl *= inflStep;
        // draw a shock (standardized fat-tail draw has unit variance, so it is
        // directly comparable to the Gaussian shock at the same sigma)
        var z = fatTailDF > 2 ? rng.studentTStandardized(fatTailDF) : rng.normal();
        var stepLogRet = muL + sigmaL * z;
        var growth = Math.exp(stepLogRet);
        bal *= growth;
        // capture the nominal retirement balance exactly once, at the boundary
        if (step === retireStep) { balNomAtRetire = bal; cumInflAtRetire = cumInfl; }
        if (step <= retireStep) {
          // accumulation: a constant NOMINAL contribution each step (you save the
          // same dollar amount; deflation for display happens at store time).
          bal += contribPerStep;
        } else if (wRate > 0) {
          // withdrawal (4% rule): nominal base = wRate × nominal balance at
          // retirement, then grown with inflation AFTER retirement. All nominal.
          var wAnnualBase = balNomAtRetire * wRate;
          var wStep = (wAnnualBase / spy) * (cumInfl / cumInflAtRetire);
          bal -= wStep;
          if (bal < 0) { bal = 0; if (!ruined) { ruined = true; ruinCount++; } }
        }
        balances[step][p] = realTerms ? bal / cumInfl : bal;
      }
      var fv = balances[totalSteps][p];
      finalVals[p] = fv;
      if (target > 0 && fv >= target) successes++;
    }

    // Percentile fan over time.
    var pcts = [10, 25, 50, 75, 90];
    var fan = {};
    for (var pi = 0; pi < pcts.length; pi++) fan[pcts[pi]] = new Float64Array(totalSteps + 1);
    for (var st = 0; st <= totalSteps; st++) {
      var col = balances[st];
      for (var pj = 0; pj < pcts.length; pj++) fan[pcts[pj]][st] = N.quantile(col, pcts[pj] / 100);
    }

    return {
      fan: fan,
      pcts: pcts,
      finalVals: finalVals,
      stepsPerYear: spy,
      totalSteps: totalSteps,
      years: years,
      median: N.quantile(finalVals, 0.5),
      p10: N.quantile(finalVals, 0.1),
      p90: N.quantile(finalVals, 0.9),
      mean: N.mean(finalVals),
      probTarget: target > 0 ? successes / paths : null,
      probRuin: wRate > 0 ? ruinCount / paths : null,
      portMuAnnual: portMuAnnual,
      portVolAnnual: portVolAnnual,
      realTerms: realTerms,
      target: target,
    };
  }

  return {
    // moments
    portfolioReturn: portfolioReturn, portfolioVariance: portfolioVariance,
    portfolioVol: portfolioVol, portfolioSharpe: portfolioSharpe,
    // optimizers
    globalMinVariance: globalMinVariance, tangencyPortfolio: tangencyPortfolio,
    projectToSimplex: projectToSimplex, maxSharpeLongOnly: maxSharpeLongOnly,
    minVarLongOnly: minVarLongOnly, minVarForTargetReturn: minVarForTargetReturn,
    frontierLongOnly: frontierLongOnly, randomPortfolios: randomPortfolios,
    // closed-form frontier + diagnostics + goal-seek
    frontierScalars: frontierScalars, frontierVarianceForReturn: frontierVarianceForReturn,
    frontierCurve: frontierCurve,
    effectiveHoldingsHHI: effectiveHoldingsHHI, diversificationRatio: diversificationRatio,
    futureValueMonthly: futureValueMonthly, requiredMonthlyContribution: requiredMonthlyContribution,
    requiredYears: requiredYears, goalSeek: goalSeek, medianAnnualReturn: medianAnnualReturn,
    // metrics
    pricesToReturns: pricesToReturns, equityCurve: equityCurve,
    annualizedReturn: annualizedReturn, annualizedVol: annualizedVol,
    sharpeRatio: sharpeRatio, sortinoRatio: sortinoRatio, calmarRatio: calmarRatio,
    maxDrawdown: maxDrawdown, betaAlpha: betaAlpha,
    historicalVaR: historicalVaR, historicalCVaR: historicalCVaR,
    parametricVaR: parametricVaR, parametricCVaR: parametricCVaR,
    cornishFisherVaR: cornishFisherVaR, metricsBundle: metricsBundle,
    // monte carlo
    simulateFIRE: simulateFIRE,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = QDQuant;
if (typeof globalThis !== 'undefined') globalThis.QDQuant = QDQuant;
