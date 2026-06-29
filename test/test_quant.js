/* Tests for quant.js — run: jsc test/harness.js js/numerics.js js/quant.js test/test_quant.js */
(function () {
  'use strict';
  var T = QDTest, N = QDNum, Q = QDQuant;

  // ---------------------------------------------------------------------------
  T.section('Portfolio moments');
  var mu = new Float64Array([0.10, 0.15]);
  // cov: vols 20% & 30%, corr 0.25
  var sig = new Float64Array([0.20, 0.30]);
  var R = [new Float64Array([1, 0.25]), new Float64Array([0.25, 1])];
  var cov = N.covFromCorr(R, sig);
  var wEq = new Float64Array([0.5, 0.5]);
  T.close(Q.portfolioReturn(wEq, mu), 0.125, 1e-12, 'equal-weight return = 12.5%');
  // var = 0.5²·0.04 + 0.5²·0.09 + 2·0.5·0.5·(0.25·0.2·0.3)
  var expectVar = 0.25 * 0.04 + 0.25 * 0.09 + 2 * 0.25 * (0.25 * 0.2 * 0.3);
  T.close(Q.portfolioVariance(wEq, cov), expectVar, 1e-12, 'equal-weight variance matches hand calc');
  T.close(Q.portfolioVol(wEq, cov), Math.sqrt(expectVar), 1e-12, 'vol = sqrt(var)');

  // ---------------------------------------------------------------------------
  T.section('Global minimum-variance (closed form)');
  // For 2 assets, GMV weight on asset 0 = (σ₁² − ρσ₀σ₁)/(σ₀²+σ₁²−2ρσ₀σ₁).
  var rho = 0.25, s0 = 0.20, s1 = 0.30;
  var cov01 = rho * s0 * s1;
  var wAnalytic0 = (s1 * s1 - cov01) / (s0 * s0 + s1 * s1 - 2 * cov01);
  var gmv = Q.globalMinVariance(cov);
  T.close(gmv[0], wAnalytic0, 1e-9, 'GMV w0 matches closed-form 2-asset formula');
  T.close(gmv[0] + gmv[1], 1, 1e-12, 'GMV weights sum to 1');
  // GMV variance ≤ equal-weight variance
  T.ok(Q.portfolioVariance(gmv, cov) <= Q.portfolioVariance(wEq, cov) + 1e-12, 'GMV variance ≤ equal-weight');

  // ---------------------------------------------------------------------------
  T.section('GMV is the min-variance point (numeric vs closed-form)');
  var gmvNumeric = Q.minVarLongOnly(cov);
  // closed-form GMV here is interior (both weights positive), so long-only should match.
  T.close(gmvNumeric.weights[0], gmv[0], 1e-3, 'long-only minVar ≈ closed-form GMV (interior case)');

  // ---------------------------------------------------------------------------
  T.section('Simplex projection');
  var proj = Q.projectToSimplex(new Float64Array([0.5, 0.2, 0.1]));
  T.close(N.sum(proj), 1, 1e-12, 'projection sums to 1');
  var proj2 = Q.projectToSimplex(new Float64Array([-1, -1, 5]));
  T.close(N.sum(proj2), 1, 1e-12, 'projection of mixed signs sums to 1');
  T.ok(proj2[0] >= 0 && proj2[1] >= 0 && proj2[2] >= 0, 'projection is non-negative');
  T.close(proj2[2], 1, 1e-12, 'dominant component → ~1, others 0');
  // already-on-simplex vector is unchanged
  var onSimplex = new Float64Array([0.3, 0.3, 0.4]);
  T.vclose(Q.projectToSimplex(onSimplex), onSimplex, 1e-9, 'on-simplex vector unchanged');

  // ---------------------------------------------------------------------------
  T.section('Max-Sharpe long-only optimizer');
  var rf = 0.03;
  var ms = Q.maxSharpeLongOnly(mu, cov, rf);
  T.close(N.sum(ms.weights), 1, 1e-9, 'max-Sharpe weights sum to 1');
  T.ok(ms.weights[0] >= -1e-9 && ms.weights[1] >= -1e-9, 'max-Sharpe weights non-negative');
  // Optimizer Sharpe should beat equal-weight and GMV Sharpe.
  var eqSharpe = Q.portfolioSharpe(wEq, mu, cov, rf);
  var gmvSharpe = Q.portfolioSharpe(gmv, mu, cov, rf);
  T.ok(ms.sharpe >= eqSharpe - 1e-6, 'max-Sharpe ≥ equal-weight Sharpe');
  T.ok(ms.sharpe >= gmvSharpe - 1e-6, 'max-Sharpe ≥ GMV Sharpe');
  // Compare to unconstrained tangency (interior → should be close in Sharpe).
  var tan = Q.tangencyPortfolio(mu, cov, rf);
  var tanSharpe = Q.portfolioSharpe(tan, mu, cov, rf);
  // long-only Sharpe cannot exceed unconstrained tangency Sharpe (within tol)
  T.ok(ms.sharpe <= tanSharpe + 1e-3, 'long-only Sharpe ≤ unconstrained tangency Sharpe');

  // ---------------------------------------------------------------------------
  T.section('Efficient frontier monotonicity');
  var frontier = Q.frontierLongOnly(mu, cov, rf, 25);
  T.ok(frontier.length === 25, 'frontier has requested points');
  // sorted by vol ascending; on the efficient half, higher vol → higher return generally.
  var volsSorted = true;
  for (var i = 1; i < frontier.length; i++) if (frontier[i].vol < frontier[i - 1].vol - 1e-9) volsSorted = false;
  T.ok(volsSorted, 'frontier sorted by ascending vol');
  // min vol on frontier ≈ GMV vol
  var minFrontierVol = frontier[0].vol;
  T.close(minFrontierVol, Q.portfolioVol(gmv, cov), 5e-3, 'frontier min-vol ≈ GMV vol');
  // max Sharpe over frontier points should be ≤ tangency Sharpe
  var bestFrontierSharpe = 0;
  for (var f = 0; f < frontier.length; f++) if (frontier[f].sharpe > bestFrontierSharpe) bestFrontierSharpe = frontier[f].sharpe;
  T.ok(bestFrontierSharpe <= tanSharpe + 1e-2, 'frontier best Sharpe ≤ tangency Sharpe');

  // ---------------------------------------------------------------------------
  T.section('Random portfolios are dominated by the frontier');
  var rand = Q.randomPortfolios(mu, cov, rf, 500, 7);
  T.ok(rand.length === 500, 'generated 500 random portfolios');
  var allOnSimplex = true, maxRandSharpe = 0;
  for (var r2 = 0; r2 < rand.length; r2++) {
    if (Math.abs(N.sum(rand[r2].weights) - 1) > 1e-9) allOnSimplex = false;
    if (rand[r2].sharpe > maxRandSharpe) maxRandSharpe = rand[r2].sharpe;
  }
  T.ok(allOnSimplex, 'all random portfolios sum to 1');
  T.ok(maxRandSharpe <= ms.sharpe + 1e-2, 'no random portfolio beats optimized max-Sharpe');

  // ---------------------------------------------------------------------------
  T.section('Return-series metrics (analytic checks)');
  // Constant +1% per period: annualized return = 1.01^252 − 1, vol = 0, maxDD = 0.
  var constR = new Float64Array(252); for (var c = 0; c < 252; c++) constR[c] = 0.01;
  T.close(Q.annualizedReturn(constR, 252), Math.pow(1.01, 252) - 1, 1e-9, 'CAGR of constant 1%/day');
  T.close(Q.annualizedVol(constR, 252), 0, 1e-12, 'zero vol for constant returns');
  T.close(Q.maxDrawdown(constR).maxDrawdown, 0, 1e-12, 'no drawdown when monotonically rising');

  // Known drawdown: +10%, then −50% → curve 1, 1.1, 0.55 → maxDD = 0.55/1.1 − 1 = −0.5.
  var ddR = new Float64Array([0.10, -0.50]);
  T.close(Q.maxDrawdown(ddR).maxDrawdown, -0.5, 1e-12, 'maxDD = −50% on +10%,−50%');

  // Sharpe with rf=0: annualized mean/vol × sqrt(ppy).
  var gg = N.RNG(11), series = new Float64Array(2000);
  for (var s2 = 0; s2 < 2000; s2++) series[s2] = 0.0004 + 0.01 * gg.normal(); // ~10%/yr drift, ~16% vol
  var sh = Q.sharpeRatio(series, 0, 252);
  // expected Sharpe ≈ (mean/std)·sqrt(252)
  var expSh = (N.mean(series) / N.std(series, 1)) * Math.sqrt(252);
  T.close(sh, expSh, 1e-9, 'Sharpe (rf=0) = mean/std·√ppy');
  T.ok(sh > 0, 'positive-drift series → positive Sharpe');

  // Sortino ≥ ... downside dev ≤ total dev so Sortino ≥ Sharpe-like magnitude generally; just sanity:
  var sortino = Q.sortinoRatio(series, 0, 252);
  T.ok(isFinite(sortino) && sortino > 0, 'Sortino finite & positive for positive-drift series');

  // ---------------------------------------------------------------------------
  T.section('Beta / alpha vs benchmark');
  // Construct r = 1.5·b + noise → beta ≈ 1.5, alpha ≈ 0.
  var bench = new Float64Array(3000), port = new Float64Array(3000), rgb = N.RNG(55);
  for (var b = 0; b < 3000; b++) { var bm = 0.0003 + 0.009 * rgb.normal(); bench[b] = bm; port[b] = 1.5 * bm + 0.001 * rgb.normal(); }
  var ba = Q.betaAlpha(port, bench, 0, 252);
  T.close(ba.beta, 1.5, 0.05, 'beta ≈ 1.5');
  T.close(ba.alpha, 0, 0.05, 'alpha ≈ 0 (annualized)');
  // beta of benchmark vs itself = 1
  var baSelf = Q.betaAlpha(bench, bench, 0, 252);
  T.close(baSelf.beta, 1, 1e-9, 'beta of benchmark vs itself = 1');

  // ---------------------------------------------------------------------------
  T.section('VaR / CVaR sign conventions & ordering');
  // Gaussian-ish series, conf 95%.
  var vg = N.RNG(77), vseries = new Float64Array(50000);
  for (var v = 0; v < 50000; v++) vseries[v] = 0.0005 + 0.012 * vg.normal();
  var vHist = Q.historicalVaR(vseries, 0.95);
  var vGauss = Q.parametricVaR(vseries, 0.95);
  var cHist = Q.historicalCVaR(vseries, 0.95);
  T.ok(vHist > 0, 'historical VaR reported positive (loss magnitude)');
  T.ok(vGauss > 0, 'parametric VaR positive');
  T.close(vHist, vGauss, 0.0015, 'hist VaR ≈ Gaussian VaR for near-normal data');
  T.ok(cHist >= vHist - 1e-9, 'CVaR ≥ VaR (expected shortfall is deeper)');
  // For a standard normal series, 95% parametric VaR ≈ 1.645σ − μ.
  T.close(vGauss, 1.6448536 * N.std(vseries, 1) - N.mean(vseries), 1e-6, 'Gaussian VaR = 1.645σ − μ');
  // Cornish-Fisher reduces to Gaussian when skew/kurt ≈ 0
  var cf = Q.cornishFisherVaR(vseries, 0.95);
  T.close(cf, vGauss, 5e-4, 'Cornish-Fisher ≈ Gaussian for near-normal data');

  // ---------------------------------------------------------------------------
  T.section('Metrics bundle integrity');
  var bundle = Q.metricsBundle(vseries, { periodsPerYear: 252, rfAnnual: 0.03, varConf: 0.95, benchmark: bench.subarray(0, vseries.length) });
  T.ok(isFinite(bundle.annReturn) && isFinite(bundle.annVol) && isFinite(bundle.sharpe), 'core metrics finite');
  T.ok(bundle.maxDrawdown <= 0, 'maxDrawdown ≤ 0');
  T.ok(bundle.cvarHist >= bundle.varHist - 1e-9, 'bundle CVaR ≥ VaR');
  T.ok('beta' in bundle && 'alpha' in bundle, 'beta/alpha present when benchmark provided');

  // ---------------------------------------------------------------------------
  T.section('Monte Carlo FIRE — determinism & sanity');
  var fireParams = {
    weights: new Float64Array([0.6, 0.4]),
    mu: new Float64Array([0.09, 0.12]),
    cov: cov,
    initial: 14300,
    contribAnnual: 20000,
    years: 10,
    stepsPerYear: 12,
    paths: 1500,
    seed: 2026,
    inflation: 0.025,
    realTerms: false,
    target: 1000000,
  };
  var simA = Q.simulateFIRE(fireParams);
  var simB = Q.simulateFIRE(fireParams);
  T.close(simA.median, simB.median, 0, 'same seed → identical median (deterministic)');
  T.close(simA.probTarget, simB.probTarget, 0, 'same seed → identical P(target)');
  var simC = Q.simulateFIRE(Object.assign({}, fireParams, { seed: 9999 }));
  T.ok(Math.abs(simC.median - simA.median) > 1, 'different seed → different median');

  // Monotone percentiles: p10 ≤ p50 ≤ p90 at the final step.
  T.ok(simA.p10 <= simA.median + 1e-6 && simA.median <= simA.p90 + 1e-6, 'final p10 ≤ p50 ≤ p90');
  // Fan monotonic in time at median (with contributions, should grow on average)
  var fan50 = simA.fan[50];
  T.ok(fan50[fan50.length - 1] > fan50[0], 'median balance grows over the horizon');
  // probTarget is a valid probability
  T.ok(simA.probTarget >= 0 && simA.probTarget <= 1, 'P(target) ∈ [0,1]');

  // Zero-vol, zero-return, no-contrib portfolio should stay flat.
  var flatCov = [new Float64Array([0, 0]), new Float64Array([0, 0])];
  var simFlat = Q.simulateFIRE({
    weights: new Float64Array([0.5, 0.5]), mu: new Float64Array([0, 0]), cov: flatCov,
    initial: 100000, contribAnnual: 0, years: 5, stepsPerYear: 12, paths: 200, seed: 1,
  });
  T.close(simFlat.median, 100000, 1, 'zero return/vol/contrib → balance stays at initial');

  // Deterministic growth check: zero vol, fixed return, no contributions →
  // balance = initial·(1+μ)^years (within lognormal-conversion tolerance).
  var simDet = Q.simulateFIRE({
    weights: new Float64Array([1, 0]), mu: new Float64Array([0.08, 0]),
    cov: [new Float64Array([0, 0]), new Float64Array([0, 0])],
    initial: 1000, contribAnnual: 0, years: 10, stepsPerYear: 12, paths: 50, seed: 3,
  });
  T.close(simDet.median, 1000 * Math.pow(1.08, 10), 1, 'zero-vol growth compounds at μ');

  // Withdrawal phase: a tiny portfolio with high withdrawal should sometimes ruin.
  var simRuin = Q.simulateFIRE({
    weights: new Float64Array([1, 0]), mu: new Float64Array([0.05, 0]), cov: cov,
    initial: 100000, contribAnnual: 0, years: 40, stepsPerYear: 12, paths: 1000, seed: 4,
    withdrawalRate: 0.12, retireAtYear: 0,           // retire immediately, withdraw 12%/yr
  });
  T.ok(simRuin.probRuin !== null && simRuin.probRuin >= 0 && simRuin.probRuin <= 1, 'probRuin is a valid probability');

  // === REGRESSION: FIRE drift is unbiased (critique math-risk #1) ===
  // The empirical 1-year mean growth must match the target ARITHMETIC return,
  // i.e. no double Itô-drift correction. Verified: recovers ~0.0997 for target 0.10.
  T.section('FIRE drift is unbiased (no double Itô correction)');
  var driftSim = Q.simulateFIRE({
    weights: new Float64Array([1]), mu: new Float64Array([0.10]),
    cov: [new Float64Array([0.18 * 0.18])],
    initial: 1, contribAnnual: 0, years: 1, stepsPerYear: 12, paths: 300000, seed: 5,
  });
  T.close(driftSim.mean - 1, 0.10, 0.003, 'empirical 1y mean ≈ target arithmetic 0.10 (±0.3pp)');

  // Fat-tail engine should have wider tails but the SAME drift (unit-variance t).
  var fatSim = Q.simulateFIRE({
    weights: new Float64Array([1]), mu: new Float64Array([0.10]),
    cov: [new Float64Array([0.18 * 0.18])],
    initial: 1, contribAnnual: 0, years: 1, stepsPerYear: 12, paths: 300000, seed: 6, fatTailDF: 5,
  });
  T.close(fatSim.mean - 1, 0.10, 0.006, 'fat-tail engine preserves drift (±0.6pp)');

  // === Closed-form two-fund frontier (critique math-risk #4, gap #9) ===
  T.section('Closed-form frontier scalars & exactness');
  var sc = Q.frontierScalars(mu, cov);
  // GMV from scalars must equal the closed-form globalMinVariance vol.
  T.close(Math.sqrt(sc.gmvVariance), Q.portfolioVol(gmv, cov), 1e-9, 'frontier GMV variance = closed-form GMV variance');
  T.close(sc.gmvReturn, Q.portfolioReturn(gmv, mu), 1e-9, 'frontier GMV return = B/A matches GMV portfolio');
  // Frontier variance at a target return is EXACT (unlike the penalty method).
  // Build the analytic min-var portfolio at a target and compare vol.
  var tgt = 0.13;
  var vFromScalars = Q.frontierVarianceForReturn(sc, tgt);
  T.ok(vFromScalars >= sc.gmvVariance - 1e-12, 'frontier variance ≥ GMV variance (parabola minimum at GMV)');
  // The frontier curve passes through GMV at its minimum.
  var curve = Q.frontierCurve(mu, cov, 0.10, 0.15, 50);
  var minVolPt = curve[0]; for (var ci = 1; ci < curve.length; ci++) if (curve[ci].vol < minVolPt.vol) minVolPt = curve[ci];
  T.close(minVolPt.vol, Math.sqrt(sc.gmvVariance), 2e-3, 'curve minimum vol ≈ GMV vol');
  T.close(minVolPt.ret, sc.gmvReturn, 5e-3, 'curve minimum is at GMV return');

  // === Diversification diagnostics (critique gap #4) ===
  T.section('Effective holdings & diversification ratio');
  T.close(Q.effectiveHoldingsHHI(new Float64Array([0.25, 0.25, 0.25, 0.25])), 4, 1e-9, 'equal 4-weight → 4 effective holdings');
  T.close(Q.effectiveHoldingsHHI(new Float64Array([1, 0, 0, 0])), 1, 1e-9, 'single position → 1 effective holding');
  T.ok(Q.effectiveHoldingsHHI(new Float64Array([0.7, 0.1, 0.1, 0.1])) < 2, 'concentrated → <2 effective holdings');
  // Diversification ratio = 1 when single asset; >1 when imperfectly correlated.
  T.close(Q.diversificationRatio(new Float64Array([1, 0]), cov), 1, 1e-9, 'single-asset DR = 1');
  T.ok(Q.diversificationRatio(wEq, cov) > 1, 'diversified blend DR > 1');
  // Perfectly correlated 2-asset book → DR collapses toward 1.
  var Rperf2 = [new Float64Array([1, 1]), new Float64Array([1, 1])];
  var covPerf = N.covFromCorr(Rperf2, sig);
  T.close(Q.diversificationRatio(wEq, covPerf), 1, 1e-9, 'ρ=1 book → DR = 1 (no diversification)');

  // === Goal-seek honesty math (critique gap #7, #9) ===
  T.section('Goal-seek: FV, required contribution, required years');
  // FV of $0 + $1000/mo at 0% for 10y = $120,000.
  T.close(Q.futureValueMonthly(0, 1000, 0, 10), 120000, 1e-6, 'FV at 0% = sum of contributions');
  // FV with positive return ≥ the zero-return FV.
  T.ok(Q.futureValueMonthly(0, 1000, 0.07, 10) > 120000, 'positive return grows FV beyond contributions');
  // requiredMonthly should produce exactly the target when fed back into FV.
  var reqM = Q.requiredMonthlyContribution(14300, 1000000, 0.08, 7);
  var fvCheck = Q.futureValueMonthly(14300, reqM, 0.08, 7);
  T.close(fvCheck, 1000000, 1, 'required monthly contribution hits target exactly');
  T.ok(reqM > 0, 'gap to $1M requires positive contribution');
  // If already past target, required monthly is 0.
  T.close(Q.requiredMonthlyContribution(2000000, 1000000, 0.08, 7), 0, 1e-9, 'already past target → 0 required');
  // requiredYears: feeding the FV at that horizon back hits the target EXACTLY.
  // (Regression for the month-quantization bug: continuous month count makes FV
  // monotone-continuous, so the solver lands on the target to the cent.)
  var reqY = Q.requiredYears(14300, 1000000, 1500, 0.08);
  T.ok(isFinite(reqY) && reqY > 0, 'finite positive required years for reachable goal');
  T.close(Q.futureValueMonthly(14300, 1500, 0.08, reqY), 1000000, 0.01, 'FV at requiredYears hits target to the cent');
  // a few more adversarial cases the reviewer flagged as off by hundreds-thousands
  [[0,500000,800,0.06],[50000,200000,500,0.05],[10000,100000,300,0.07]].forEach(function (c) {
    var y = Q.requiredYears(c[0], c[1], c[2], c[3]);
    if (isFinite(y)) T.close(Q.futureValueMonthly(c[0], c[2], c[3], y), c[1], 0.01, 'requiredYears exact: ' + JSON.stringify(c));
  });
  // Unreachable (0% return, 0 contribution) → Infinity.
  T.ok(!isFinite(Q.requiredYears(1000, 1000000, 0, 0)), 'unreachable goal → Infinity years');
  // goalSeek bundle wiring.
  var gs = Q.goalSeek({ initial: 14300, target: 1000000, years: 7, annualReturn: 0.08, contribAnnual: 24000 });
  T.ok(typeof gs.deterministicFinal === 'number' && typeof gs.requiredMonthly === 'number', 'goalSeek returns numeric levers');
  T.eq(gs.reachesTarget, gs.deterministicFinal >= 1000000, 'reachesTarget flag consistent with FV');

  // === REGRESSION: goalSeek deterministicFinal is the MEDIAN, not the mean ===
  // With annualVol supplied, the deterministic projection must match the MC P50
  // (lognormal median growth), NOT the variance-inflated mean.
  T.section('goalSeek median path matches MC P50');
  var hvMu = 0.146, hvVol = 0.30, hvP = 14300, hvYrs = 10;
  var hvCov = [new Float64Array([hvVol * hvVol])];
  var hvSim = Q.simulateFIRE({ weights: new Float64Array([1]), mu: new Float64Array([hvMu]), cov: hvCov, initial: hvP, contribAnnual: 0, years: hvYrs, stepsPerYear: 12, paths: 40000, seed: 7 });
  var hvGs = Q.goalSeek({ initial: hvP, target: 1e6, years: hvYrs, annualReturn: hvMu, annualVol: hvVol, contribAnnual: 0 });
  T.close(hvGs.deterministicFinal / hvSim.median, 1, 0.02, 'goalSeek median ≈ MC P50 (within 2%)');
  T.ok(hvGs.deterministicFinal < hvSim.mean * 0.95, 'median is well below the (old buggy) mean target');
  // median growth rate < arithmetic return (variance drag)
  T.ok(hvGs.medianAnnualReturn < hvMu, 'median annual return < arithmetic return (variance drag)');
  // with zero vol, median == arithmetic (no drag)
  var zvGs = Q.goalSeek({ initial: 1000, target: 1e6, years: 10, annualReturn: 0.08, annualVol: 0, contribAnnual: 0 });
  T.close(zvGs.medianAnnualReturn, 0.08, 1e-12, 'zero vol → median return = arithmetic return');

  // === REGRESSION: CVaR ≥ VaR on adversarial small samples (critique math-risk #6) ===
  T.section('Historical CVaR ≥ VaR (adversarial small samples)');
  function checkCvarVar(arr, conf, label) {
    var v = Q.historicalVaR(arr, conf), c = Q.historicalCVaR(arr, conf);
    T.ok(c >= v - 1e-12, label + ' (CVaR=' + c.toFixed(4) + ' ≥ VaR=' + v.toFixed(4) + ')');
  }
  checkCvarVar(new Float64Array([-0.20, -0.10, -0.05, 0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08, 0.09, 0.10, 0.11, 0.12, 0.13, 0.14, 0.15, 0.16, 0.17]), 0.95, 'n=20 sample');
  checkCvarVar(new Float64Array([-0.5, -0.5, -0.5, 0.1, 0.2]), 0.95, 'ties in tail');
  checkCvarVar(new Float64Array([-0.1, -0.2, -0.3, -0.4, -0.05]), 0.90, 'all-negative tail');
  // n=20 @ 95% → k=ceil(0.05·20)=1 → CVaR = worst observation = -(-0.20) = 0.20.
  T.close(Q.historicalCVaR(new Float64Array([-0.20, -0.10, -0.05, 0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08, 0.09, 0.10, 0.11, 0.12, 0.13, 0.14, 0.15, 0.16, 0.17]), 0.95), 0.20, 1e-9, 'n=20 @95% CVaR = worst obs');

})();
