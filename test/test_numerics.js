/* Tests for numerics.js — run: jsc test/harness.js js/numerics.js test/test_numerics.js */
(function () {
  'use strict';
  var T = QDTest, N = QDNum;

  T.section('PRNG — determinism & reproducibility');
  var r1 = N.RNG(42), r2 = N.RNG(42);
  var a = [], b = [];
  for (var i = 0; i < 5; i++) { a.push(r1.uniform()); b.push(r2.uniform()); }
  T.vclose(a, b, 0, 'same seed → identical uniform stream');
  var r3 = N.RNG(43);
  T.ok(Math.abs(r3.uniform() - a[0]) > 1e-9, 'different seed → different stream');
  // uniforms in [0,1)
  var rng = N.RNG(7), inRange = true;
  for (var k = 0; k < 10000; k++) { var u = rng.uniform(); if (u < 0 || u >= 1) inRange = false; }
  T.ok(inRange, '10k uniforms all in [0,1)');

  T.section('PRNG — normal distribution moments');
  var g = N.RNG(123), w = N.Welford();
  var NN = 200000;
  for (var n = 0; n < NN; n++) w.push(g.normal());
  T.close(w.mean, 0, 0.02, 'normal mean ≈ 0 (200k draws)');
  T.close(w.std(), 1, 0.02, 'normal std ≈ 1 (200k draws)');

  T.section('Welford vs naive variance');
  var data = [2, 4, 4, 4, 5, 5, 7, 9];           // classic example, pop var = 4, sample var = 32/7
  var wf = N.Welford(); for (var d = 0; d < data.length; d++) wf.push(data[d]);
  T.close(wf.variancePopulation(), 4, 1e-12, 'Welford population variance = 4');
  T.close(wf.varianceSample(), 32 / 7, 1e-12, 'Welford sample variance = 32/7');
  T.close(N.variance(data, 0), 4, 1e-12, 'array population variance = 4');
  T.close(N.mean(data), 5, 1e-12, 'mean = 5');

  T.section('Quantiles (linear interpolation)');
  var q = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  T.close(N.quantile(q, 0.5), 5.5, 1e-12, 'median of 1..10 = 5.5');
  T.close(N.quantile(q, 0), 1, 1e-12, 'q0 = min');
  T.close(N.quantile(q, 1), 10, 1e-12, 'q1 = max');
  T.close(N.quantile(q, 0.25), 3.25, 1e-12, 'q25 = 3.25');

  T.section('Normal CDF / inverse CDF');
  T.close(N.normCdf(0), 0.5, 1e-7, 'Φ(0) = 0.5');
  T.close(N.normCdf(1.959963985), 0.975, 1e-4, 'Φ(1.96) ≈ 0.975');
  T.close(N.normInv(0.975), 1.959963985, 1e-4, 'Φ⁻¹(0.975) ≈ 1.96');
  T.close(N.normInv(0.5), 0, 1e-9, 'Φ⁻¹(0.5) = 0');
  T.close(N.normInv(0.05), -1.644853627, 1e-4, 'Φ⁻¹(0.05) ≈ -1.6449');
  // round-trip
  T.close(N.normCdf(N.normInv(0.3)), 0.3, 1e-4, 'CDF(invCDF(0.3)) round-trips');

  T.section('Skewness & kurtosis');
  var sym = [-2, -1, 0, 1, 2];
  T.close(N.skewness(sym), 0, 1e-12, 'symmetric data → skew 0');
  // Normal sample should have excess kurtosis near 0
  var gg = N.RNG(99), big = [];
  for (var z = 0; z < 100000; z++) big.push(gg.normal());
  T.close(N.excessKurtosis(big), 0, 0.1, 'normal excess kurtosis ≈ 0');

  T.section('Matrix inverse (Gauss-Jordan)');
  var A = [new Float64Array([4, 7]), new Float64Array([2, 6])];
  var Ainv = N.inverse(A);
  // known inverse of [[4,7],[2,6]] = [[0.6,-0.7],[-0.2,0.4]]
  T.close(Ainv[0][0], 0.6, 1e-12, 'inv[0][0]');
  T.close(Ainv[0][1], -0.7, 1e-12, 'inv[0][1]');
  T.close(Ainv[1][0], -0.2, 1e-12, 'inv[1][0]');
  T.close(Ainv[1][1], 0.4, 1e-12, 'inv[1][1]');
  // A * Ainv = I
  var prod = N.zeros(2, 2);
  for (var ri = 0; ri < 2; ri++) for (var ci = 0; ci < 2; ci++) { var s = 0; for (var kk = 0; kk < 2; kk++) s += A[ri][kk] * Ainv[kk][ci]; prod[ri][ci] = s; }
  T.close(prod[0][0], 1, 1e-12, 'A·A⁻¹ = I (0,0)');
  T.close(prod[0][1], 0, 1e-12, 'A·A⁻¹ = I (0,1)');
  T.close(prod[1][1], 1, 1e-12, 'A·A⁻¹ = I (1,1)');
  T.throws(function () { N.inverse([new Float64Array([1, 2]), new Float64Array([2, 4])]); }, 'singular matrix throws');

  T.section('Cholesky decomposition');
  // SPD matrix [[4,12,-16],[12,37,-43],[-16,-43,98]] → L lower with L[0][0]=2 (classic example)
  var S = [new Float64Array([4, 12, -16]), new Float64Array([12, 37, -43]), new Float64Array([-16, -43, 98])];
  var L = N.cholesky(S);
  T.close(L[0][0], 2, 1e-12, 'L[0][0] = 2');
  T.close(L[1][0], 6, 1e-12, 'L[1][0] = 6');
  T.close(L[2][0], -8, 1e-12, 'L[2][0] = -8');
  T.close(L[1][1], 1, 1e-12, 'L[1][1] = 1');
  T.close(L[2][2], 3, 1e-12, 'L[2][2] = 3');
  // reconstruct L·Lᵀ = S
  var recon = N.zeros(3, 3);
  for (var x = 0; x < 3; x++) for (var y = 0; y < 3; y++) { var ss = 0; for (var m = 0; m < 3; m++) ss += L[x][m] * L[y][m]; recon[x][y] = ss; }
  T.close(recon[2][2], 98, 1e-9, 'L·Lᵀ reconstructs S (2,2)');
  T.close(recon[1][2], -43, 1e-9, 'L·Lᵀ reconstructs S (1,2)');
  T.throws(function () { N.cholesky([new Float64Array([1, 2]), new Float64Array([2, 1])]); }, 'non-PD matrix throws');

  T.section('Cholesky with jitter (near-singular)');
  // Perfectly correlated → non-PD; jitter should rescue it.
  var nearSing = [new Float64Array([1, 1]), new Float64Array([1, 1])];
  var res = N.choleskyWithJitter(nearSing);
  T.ok(res.jitter > 0, 'jitter applied to non-PD matrix');
  T.ok(res.L[0][0] > 0, 'produces a valid L');

  T.section('Correlated draws reproduce target correlation');
  // Target correlation 0.7 between two unit-variance series.
  var R = [new Float64Array([1, 0.7]), new Float64Array([0.7, 1])];
  var Lc = N.cholesky(R);
  var rg = N.RNG(2024);
  var M = 100000;
  var X0 = new Float64Array(M), X1 = new Float64Array(M);
  for (var t = 0; t < M; t++) {
    var zz = new Float64Array([rg.normal(), rg.normal()]);
    var xv = N.correlatedDraw(Lc, null, zz);
    X0[t] = xv[0]; X1[t] = xv[1];
  }
  // empirical correlation
  var m0 = N.mean(X0), m1 = N.mean(X1), s0 = N.std(X0, 0), s1 = N.std(X1, 0), cov = 0;
  for (var tt2 = 0; tt2 < M; tt2++) cov += (X0[tt2] - m0) * (X1[tt2] - m1);
  cov /= M;
  T.close(cov / (s0 * s1), 0.7, 0.02, 'empirical correlation ≈ 0.7');

  T.section('Covariance ↔ correlation round-trip');
  var sigma = new Float64Array([0.2, 0.3]);
  var Rin = [new Float64Array([1, 0.5]), new Float64Array([0.5, 1])];
  var Cov = N.covFromCorr(Rin, sigma);
  T.close(Cov[0][0], 0.04, 1e-12, 'Cov[0][0] = σ₀²');
  T.close(Cov[0][1], 0.5 * 0.2 * 0.3, 1e-12, 'Cov[0][1] = ρσ₀σ₁');
  var Rout = N.corrFromCov(Cov);
  T.close(Rout[0][1], 0.5, 1e-12, 'corr recovered = 0.5');
  T.close(Rout[0][0], 1, 1e-12, 'diagonal corr = 1');

  T.section('Sample covariance');
  // Two assets, perfectly anti-correlated by construction.
  var Xr = [new Float64Array([1, -1]), new Float64Array([2, -2]), new Float64Array([3, -3]), new Float64Array([4, -4])];
  var Cs = N.sampleCov(Xr);
  T.close(N.corrFromCov(Cs)[0][1], -1, 1e-9, 'perfectly anti-correlated → corr -1');

  T.section('Quadratic form & helpers');
  var Q = [new Float64Array([2, 0]), new Float64Array([0, 3])];
  T.close(N.quadForm(Q, new Float64Array([1, 1])), 5, 1e-12, 'xᵀQx = 5');
  T.vclose(N.normalizeToOne(new Float64Array([2, 2, 4])), [0.25, 0.25, 0.5], 1e-12, 'normalizeToOne sums to 1');
  T.close(N.clamp(5, 0, 1), 1, 0, 'clamp high');
  T.close(N.clamp(-5, 0, 1), 0, 0, 'clamp low');

  // === REGRESSION: standardized Student-t (critique math-risk #3) ===
  T.section('Student-t standardization (unit variance)');
  var st = N.RNG(321), wRaw = N.Welford(), wStd = N.Welford();
  for (var ti = 0; ti < 300000; ti++) { wRaw.push(st.studentT(5)); }
  var st2 = N.RNG(321);
  for (var tj = 0; tj < 300000; tj++) { wStd.push(st2.studentTStandardized(5)); }
  T.close(wRaw.varianceSample(), 5 / 3, 0.05, 'raw studentT(5) variance = ν/(ν−2) = 1.667');
  T.close(wStd.varianceSample(), 1, 0.03, 'standardized studentT(5) variance ≈ 1');
  T.throws(function () { N.RNG(1).studentTStandardized(2); }, 'studentTStandardized throws for ν≤2');

  // === Bias-corrected sample moments (critique math-risk #2) ===
  T.section('Bias-corrected sample skew/kurtosis');
  // On small n, |sampleSkewness| > |population skewness| for the same data.
  var smallSkew = [-0.05, 0.02, -0.10, 0.08, 0.01, -0.03, 0.12, -0.07, 0.04, -0.02];
  var popS = Math.abs(N.skewness(smallSkew)), sampS = Math.abs(N.sampleSkewness(smallSkew));
  T.ok(sampS > popS, 'bias-corrected |skew| > population |skew| at n=10');
  // For symmetric data both are ~0.
  T.close(N.sampleSkewness([-2, -1, 0, 1, 2]), 0, 1e-9, 'symmetric → sample skew 0');
  // Sample excess kurtosis of a large normal sample ≈ 0.
  var nk = N.RNG(88), kbig = [];
  for (var kk = 0; kk < 80000; kk++) kbig.push(nk.normal());
  T.close(N.sampleExcessKurtosis(kbig), 0, 0.12, 'normal sample excess kurtosis ≈ 0');

  // === Ledoit-Wolf constant-correlation shrinkage (critique gap #1) ===
  T.section('Ledoit-Wolf shrinkage toward constant correlation');
  var Sgood = [new Float64Array([0.04, 0.006]), new Float64Array([0.006, 0.09])];
  var sh0 = N.shrinkCovConstCorr(Sgood, 0);
  T.vclose(sh0[0], Sgood[0], 1e-12, 'δ=0 → unchanged sample cov (row0)');
  T.vclose(sh0[1], Sgood[1], 1e-12, 'δ=0 → unchanged sample cov (row1)');
  var sh1 = N.shrinkCovConstCorr(Sgood, 1);
  // δ=1 → target: diagonal preserved, off-diag = rbar·σ0·σ1; with 2 assets rbar = sample corr,
  // so the target equals S exactly here.
  T.close(sh1[0][0], 0.04, 1e-12, 'δ=1 preserves diagonal');
  T.close(sh1[1][1], 0.09, 1e-12, 'δ=1 preserves diagonal');
  // The real win: a singular (perfectly-correlated) 3-asset cov becomes invertible after shrink.
  var sig3 = new Float64Array([0.2, 0.25, 0.3]);
  var Rperf = [new Float64Array([1, 1, 1]), new Float64Array([1, 1, 1]), new Float64Array([1, 1, 1])];
  var Csing = N.covFromCorr(Rperf, sig3);
  T.throws(function () { N.inverse(Csing); }, 'singular (ρ=1) cov is non-invertible');
  // shrink toward const-corr won't help ρ=1 (target also ρ=1); but partial decorrelation does.
  var Rhi = [new Float64Array([1, 0.98, 0.97]), new Float64Array([0.98, 1, 0.985]), new Float64Array([0.97, 0.985, 1])];
  var Chi = N.covFromCorr(Rhi, sig3);
  var Cshrunk = N.shrinkCovConstCorr(Chi, 0.5);
  var okInv = true; try { N.inverse(Cshrunk); } catch (e) { okInv = false; }
  T.ok(okInv, 'shrunk near-collinear cov stays invertible');
  // shrinkage clamps δ to [0,1]
  var clampHi = N.shrinkCovConstCorr(Sgood, 5);
  T.vclose(clampHi[0], N.shrinkCovConstCorr(Sgood, 1)[0], 1e-12, 'δ>1 clamps to 1');

  // === REGRESSION: edge-case robustness (from final adversarial audit) ===
  T.section('Edge-case robustness');
  // normInv accuracy vs known high-precision probit values (no Halley regression).
  T.close(N.normInv(0.975), 1.959963984540054, 1e-7, 'normInv(0.975) accurate to 1e-7');
  T.close(N.normInv(0.999), 3.0902323061678132, 1e-7, 'normInv(0.999) accurate to 1e-7');
  T.close(N.normInv(0.0001), -3.719016485455709, 1e-6, 'normInv(0.0001) tail accurate');
  // normCdf with sigma=0 is a step (no divide-by-zero).
  T.eq(N.normCdf(5, 0, 0), 1, 'normCdf(x>mu, σ=0) = 1');
  T.eq(N.normCdf(-5, 0, 0), 0, 'normCdf(x<mu, σ=0) = 0');
  T.eq(N.normCdf(0, 0, 0), 0.5, 'normCdf(x=mu, σ=0) = 0.5');
  // studentT uses integer dof (variance ≈ k/(k-2) for the rounded k).
  var stf = N.RNG(11), wf2 = N.Welford();
  for (var sf = 0; sf < 200000; sf++) wf2.push(stf.studentT(5));
  T.close(wf2.varianceSample(), 5 / 3, 0.05, 'studentT(5) variance ≈ 5/3');
  // choleskyWithJitter keeps jitter POSITIVE even for a non-PD (negative-diagonal) input.
  var badDiag = [new Float64Array([-1, 0]), new Float64Array([0, -1])];
  var jres = N.choleskyWithJitter(badDiag, 12);
  T.ok(jres.jitter > 0, 'choleskyWithJitter jitter stays positive for negative-diagonal input');

})();
